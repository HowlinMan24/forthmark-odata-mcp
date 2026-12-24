import { readFileSync } from "node:fs";
import { SapClient } from "../src/sap.js";

export const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8");

export interface Call { url: string; method: string; headers: Record<string, string> }

/** A fake fetch that answers by entity set and records every call. */
export function fakeSap(routes: Record<string, { status?: number; body?: string }>) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET", headers: (init?.headers ?? {}) as Record<string, string> });
    const entity = new URL(url).pathname.split("/").pop()!;
    const route = routes[entity];
    if (!route) return new Response("not found", { status: 404 });
    return new Response(route.body ?? "{}", { status: route.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const sap = new SapClient({ baseUrl: "https://sap.example/odata/sap/", apiKey: "test-key", fetchImpl });
  return { sap, calls };
}

export const decodedQuery = (url: string) => decodeURIComponent(new URL(url).search);
