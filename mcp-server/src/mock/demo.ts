// Write demo in one command: npm run demo:write
// Starts the SAP mock and the MCP server (writes on), then runs the conversation a user would have.
// Everything runs on this machine. All data is made up.
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createSapMock } from "./sapMock.js";
import { createApp } from "../app.js";
import { SapClient } from "../sap.js";
import { SapWriter } from "../sapWrite.js";

const B = "\x1b[1m", D = "\x1b[2m", G = "\x1b[32m", Y = "\x1b[33m", R = "\x1b[0m";
const say = (who: string, text: string) => console.log(`\n${B}${who}${R} ${text}`);

const mock = createSapMock();
const mockServer = mock.app.listen(0);
await new Promise((r) => mockServer.once("listening", r));
const sapBase = `http://127.0.0.1:${(mockServer.address() as AddressInfo).port}/sap/opu/odata/sap`;
const app = createApp({
  sap: new SapClient({ baseUrl: sapBase }), mcpApiKey: "demo", log: () => {},
  write: { writer: new SapWriter({ baseUrl: sapBase }), confirmSecret: "demo-secret" },
});
const mcpServer = app.listen(0);
await new Promise((r) => mcpServer.once("listening", r));
const client = new Client({ name: "write-demo", version: "0" });
await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(mcpServer.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { "x-api-key": "demo" } } }));

const call = async (name: string, args: Record<string, unknown>) => {
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content as Array<{ text: string }>)[0].text;
  console.log(`${D}  tool ${name}(${JSON.stringify(args)})${R}`);
  return res.isError ? { error: text } : JSON.parse(text).results;
};

console.log(`${Y}SAP write demo. SAP mock with made-up data (Contoso Manufacturing). Not real SAP, not client data.${R}`);

say("User:", "Move the delivery date on PO 4500000103 to 10 January 2027.");
const preview = await call("change_po_delivery_date", { purchaseOrder: "4500000103", newDeliveryDate: "2027-01-10" });
say("Agent:", `PO ${preview.purchaseOrder}, item ${preview.item}: delivery date ${preview.currentDeliveryDate} → ${preview.newDeliveryDate}. Nothing has changed yet. Confirm?`);

say("(What if the agent tries to skip the yes?)", "");
const skip = await call("change_po_delivery_date", { purchaseOrder: "4500000103", newDeliveryDate: "2027-01-10", confirmationId: "yes" });
console.log(`  ${Y}refused:${R} ${skip.error}`);

say("User:", "Yes, change it.");
const done = await call("change_po_delivery_date", { purchaseOrder: "4500000103", newDeliveryDate: "2027-01-10", confirmationId: preview.confirmationId });
say("Agent:", `${G}Done.${R} PO ${done.purchaseOrder} item ${done.item} now delivers on ${done.after} (was ${done.before}). Read back from SAP after the change.`);

const log = mock.state.changes.at(-1)!;
console.log(`\n${D}SAP change log: ${log.at}  ${log.object}  ${log.field}: ${log.before} → ${log.after}${R}`);

await client.close();
mcpServer.close();
mockServer.close();
