import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { InputError, safeId } from "../odata.js";
import type { SapWriter } from "../sapWrite.js";

// Two steps, enforced by the server, not only by the agent's instructions:
// 1. Call without confirmationId: you get a preview and a confirmationId. Nothing changes.
// 2. Call again with that confirmationId, only after the user said yes.
// The confirmationId is signed and carries SAP's ETag from the preview. If the order changed in SAP
// after the preview, SAP rejects the write (HTTP 412) and nothing changes.

export const changeDeliveryDateInput = {
  purchaseOrder: z.string().describe("Purchase order number, e.g. 4500000101."),
  item: z.string().optional().describe("Item number on the order. Default 10."),
  newDeliveryDate: z.string().describe("New delivery date as YYYY-MM-DD."),
  confirmationId: z.string().optional().describe("Leave out on the first call (you get a preview). Send the confirmationId from the preview ONLY after the user has said yes."),
};

export type ChangeResult =
  | { status: "needs_confirmation"; purchaseOrder: string; item: string; currentDeliveryDate: string; newDeliveryDate: string; confirmationId: string; instruction: string }
  | { status: "no_change"; purchaseOrder: string; item: string; deliveryDate: string }
  | { status: "changed"; purchaseOrder: string; item: string; before: string; after: string };

function checkDate(value: string, today: string): string {
  const v = value.trim();
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
  if (!ok) throw new InputError(`"${value}" is not a valid date. Use YYYY-MM-DD.`);
  if (v < today) throw new InputError(`The new delivery date ${v} is in the past.`);
  return v;
}

const sign = (secret: string, parts: string[]) => createHmac("sha256", secret).update(parts.join("|")).digest("base64url");

export function makeConfirmationId(secret: string, po: string, item: string, date: string, etag: string): string {
  return `${Buffer.from(etag).toString("base64url")}.${sign(secret, [po, item, date, etag])}`;
}

/** Returns the ETag inside a valid confirmationId for exactly this change, or throws. */
export function readConfirmationId(secret: string, id: string, po: string, item: string, date: string): string {
  const [e, mac] = id.split(".");
  const etag = e ? Buffer.from(e, "base64url").toString() : "";
  const want = Buffer.from(sign(secret, [po, item, date, etag]));
  const got = Buffer.from(mac ?? "");
  if (!etag || want.length !== got.length || !timingSafeEqual(want, got)) {
    throw new InputError("This confirmationId does not match this change. Ask for a new preview and confirm again. Nothing was changed.");
  }
  return etag;
}

export async function changeDeliveryDate(
  writer: SapWriter,
  secret: string,
  args: { purchaseOrder: string; item?: string; newDeliveryDate: string; confirmationId?: string },
  today: string = new Date().toISOString().slice(0, 10),
): Promise<ChangeResult> {
  const po = safeId(args.purchaseOrder, "Purchase order");
  const item = args.item ? safeId(args.item, "Item") : "10";
  const date = checkDate(args.newDeliveryDate, today);

  if (!args.confirmationId) {
    const { info } = await writer.readScheduleLine(po, item);
    if (info.deliveryDate === date) return { status: "no_change", purchaseOrder: po, item, deliveryDate: date };
    return {
      status: "needs_confirmation", purchaseOrder: po, item, currentDeliveryDate: info.deliveryDate, newDeliveryDate: date,
      confirmationId: makeConfirmationId(secret, po, item, date, info.etag),
      instruction: "Nothing has changed yet. Show the user the current and new date and ask them to confirm. Only after they say yes, call again with this confirmationId.",
    };
  }
  const etag = readConfirmationId(secret, args.confirmationId, po, item, date);
  const { before, after } = await writer.changeDeliveryDate(po, item, date, etag);
  return { status: "changed", purchaseOrder: po, item, before: before.deliveryDate, after: after.deliveryDate };
}
