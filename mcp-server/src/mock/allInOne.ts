// Demo hosting: SAP mock + MCP server in ONE container.
// The mock listens on 127.0.0.1 only, so nothing outside this container can reach it.
// The normal server entry (index.ts) is unchanged; this file only sets SAP_BASE_URL first.
import { createSapMock } from "./sapMock.js";

const port = 4004;
await new Promise<void>((resolve) => { createSapMock().app.listen(port, "127.0.0.1", () => resolve()); });
process.env.SAP_BASE_URL = `http://127.0.0.1:${port}/sap/opu/odata/sap`;
console.log(`SAP mock (made-up data) on 127.0.0.1:${port}, only reachable inside this container`);
await import("../index.js");
