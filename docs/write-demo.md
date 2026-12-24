# Write demo: the agent changes SAP, after the user confirms

Reading SAP is half the value. The other half is changing it: moving a delivery date, blocking a supplier, creating an order.
This demo shows one write action done safely: **change the delivery date on a purchase order item.**

SAP's public sandbox only allows reading, so the demo runs against a **SAP mock** in this repo (`mcp-server/src/mock/sapMock.ts`).
The mock copies the real S/4HANA purchase order API (`API_PURCHASEORDER_PROCESS_SRV`, entity `A_PurchaseOrderScheduleLine`) and SAP's write rules. All data is made up (Contoso Manufacturing).

## Run it (1 command)
```bash
cd mcp-server && npm install
npm run demo:write
```
You see the whole conversation: request → preview → a skipped "yes" is refused → user says yes → change made → read back → SAP change log.

## How it stays safe
1. **Off by default.** The MCP server only adds the write tool with `ALLOW_WRITES=true`. The read client (`SapClient`) still has no write method. Writes live in a separate `SapWriter`.
2. **Preview first, enforced by the server.** The first call only reads and returns a preview plus a signed `confirmationId`. The change only runs when that exact `confirmationId` comes back. It is tied to the PO, item and new date, so the agent can't skip the user's "yes" or reuse it for another change.
3. **No overwriting someone else's change.** The `confirmationId` carries SAP's ETag from the preview. The write sends it as `If-Match`. If anyone changed the order after the preview, SAP answers `412` and nothing changes.
4. **SAP's own write rules.** A CSRF token and session cookie are fetched first, as SAP Gateway requires. Without them SAP refuses with `403`.
5. **Read back after the change.** The answer shows the value as SAP has it after the write, not what we hoped we wrote.
6. **Marked as a write.** The tool has `readOnlyHint: false, destructiveHint: true`, so MCP clients can ask before running it. In Copilot Studio, also switch on the tool's "ask the user before running" (confirmation) setting.
7. **Input checks.** PO and item must be plain IDs. The date must be a real `YYYY-MM-DD` and not in the past.

Tests: `mcp-server/test/write.test.ts` (CSRF, ETag, preview does not write, made-up or reused IDs refused, stale preview refused, end to end over MCP).

## Run it as a server (for MCP Inspector or Claude)
```bash
npm run mock-sap                                   # SAP mock on http://localhost:4004
SAP_BASE_URL=http://localhost:4004/sap/opu/odata/sap ALLOW_WRITES=true ALLOW_NO_AUTH=true npm run dev
npx @modelcontextprotocol/inspector                # connect to http://localhost:3000/mcp
```
Try: preview `change_po_delivery_date` for PO `4500000101` → copy the `confirmationId` → call again with it.

## Host it
Copilot Studio needs a public HTTPS URL. Run the Docker image wherever you host containers and send the key as `x-api-key`. For the write demo, the SAP mock can run inside the same container on `127.0.0.1` only (`dist/mock/allInOne.js`), so no real SAP is touched. The mock's made-up data resets when the container restarts.

## In Copilot Studio
Tested 2026-12-08 (the screens change often):
1. Save the agent first. A new, unsaved agent silently drops the tool.
2. Tools > + > Add > Model Context Protocol (MCP). Server name: letters, numbers, `-` and `_` only (for example `SAP-purchasing-write-demo`). URL: the `/mcp` endpoint. Authentication: API key, Header, `x-api-key`.
3. Create the connection and paste the key. Copy it without a newline at the end.
4. Open the tool: all 4 tools should be listed. For a demo set Authentication to "Shared account" with the working connection.
5. Agent instructions: the change rules from `agent/instructions.md`.

The new tool screen only turns tools on or off; it has no "ask before running" switch. The confirm step is enforced by the server (signed `confirmationId`) and the instructions.
If tools don't load, check the server log: a rejected call logs `401 ... x-api-key sent, length N` (never the key). The real key is 64 characters.

## On a real SAP system
- **Per-user sign-in.** Each person changes SAP with their own SAP user (Entra ID SSO to SAP), so nobody can change more than they can in SAP today. SAP's change documents then show the real person, not a technical user.
- **SAP side:** in S/4HANA Cloud, the purchase order API needs its communication arrangement (check the API's page on api.sap.com). On-prem, the OData service must be activated and the user's role must allow the change.
- **Licence:** documents created in SAP from outside SAP can count for SAP Digital Access. What counts for a change to an existing document depends on the client's SAP contract. Check with their SAP team before go-live.
- **Test on the client's test system first,** with the business owner signing off on each write action.
