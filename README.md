# Ask SAP in Teams: Copilot Studio + SAP S/4HANA

A Copilot agent in Microsoft Teams that answers questions straight from SAP S/4HANA, and can **change** SAP after the user confirms. It uses only SAP's standard OData APIs. Nothing is installed inside SAP.

The agent does not need one hand-built flow per question. A small catalogue describes which SAP data it may read (8 datasets in the demo: suppliers, purchase orders, PO items, PO schedule lines, stock, supplier invoices, sales orders, inbound deliveries). Four generic tools let it look up names, build a safe query and read the answer.

> "Show me the last 5 purchase orders for supplier Domestic US Supplier 1."
> "What's the status of sales order 1?"
> "Move the delivery date on PO 4500000103 to 2027-01-10." → *"Delivery date 2026-12-16 → 2027-01-10. Nothing has changed yet. Confirm?"* ([write demo](docs/write-demo.md), against a SAP mock)

> "Who did we spend the most with on supplier invoices this month?" → a bar chart, 3 facts worked out in code, and "Based on all 800 matching rows". ([charts in every channel](docs/charts-and-channels.md))

▶ **See it run:** [forthmarksystems.com/try](https://forthmarksystems.com/try/) shows recorded runs against the SAP sandbox: the question, the tool calls and the answer.

This is the open starter we began with in December 2026. You can run it against SAP's public sandbox today. Our own product, an app for Microsoft Teams that answers questions from SAP, grew out of it and isn't in this repo.

There are two ways to connect the agent to SAP. This repo has both:

| | Part 1: Custom connector | Part 2: MCP server |
|---|---|---|
| What | A Power Platform connector, ready to import | `forthmark-odata-mcp`, a TypeScript MCP server |
| Folder | [`connector/`](connector/) | [`mcp-server/`](mcp-server/) |
| Best for | Fast start, no hosting | Any question over the catalogued data, input checks, logging, tests, works with any MCP client (Claude, VS Code) |

See the [architecture](docs/architecture.md).

## Quick start
1. **SAP sandbox key:** make a free account at [api.sap.com](https://api.sap.com), open any API and click **Show API Key**.
2. **Check the data:**
   ```bash
   cp mcp-server/.env.example mcp-server/.env   # add SAP_API_KEY
   node --env-file=mcp-server/.env scripts/fetch-samples.mjs
   ```
3. **Copilot Studio:** follow [docs/setup-copilot-studio.md](docs/setup-copilot-studio.md). It covers importing the connector, creating the agent and publishing to Teams.
4. **MCP server (optional):** see [mcp-server/README.md](mcp-server/README.md).

## How a question gets answered (MCP server)
1. `sap_list_datasets`: what data exists, with synonyms and example questions.
2. `sap_describe_dataset`: fields, allowed operators, what codes mean.
3. `sap_lookup`: turns a name into an ID ("Domestic US Supplier 1" → supplier number). Asks the user to pick if several match.
4. `sap_query`: structured filters, never raw `$filter`. The server checks every field and operator against the catalogue, builds the OData query and returns the rows plus the filter in plain words.

5. `sap_chart`: groups and adds up rows, draws the chart and states the facts and coverage. Returns a Teams Adaptive Card, a PNG, a Vega-Lite spec and CSV, so the same answer works in Teams, Claude, email, Slack, Excel and Power BI. See [docs/charts-and-channels.md](docs/charts-and-channels.md) and `npm run demo:charts`.

Tests, all in `mcp-server/`:
- **Readiness set, 50 cases** ([src/eval/testset.ts](mcp-server/src/eval/testset.ts)): 26 normal questions, 12 calls that must fail with a message that says how to fix them, and 12 attack attempts (OData injection through text, number, date and field names, hidden fields such as bank details, injected sort options, control characters, huge values, a million rows, too many filters). Plus a check that instructions hidden inside SAP data are passed on as data only. Runs offline in `npm test`: 50/50.
- **Live:** `npm run eval:live` runs the 14 catalog examples and `npm run eval:live -- --readiness` runs the 26 normal questions against the SAP sandbox. Both passed on 2026-12-11.

## What's in here
```
connector/   apiDefinition.swagger.json + apiProperties.json (import into Power Platform; no key inside)
agent/       agent instructions and test questions
mcp-server/  SAP OData MCP server: read and chart tools + one opt-in write tool, SAP mock, tests, Dockerfile
scripts/     fetch-samples.mjs: checks your sandbox key and prints real IDs for the demo
docs/        architecture, setup, production notes, charts, write demo
```

## Safe by design
- **Read-only unless you switch writes on.** The connector has only GET operations. The MCP server's read client has no code path that can write. The one write tool (`change_po_delivery_date`) only exists with `ALLOW_WRITES=true`.
- **Writes need the user's yes, enforced by the server.** Preview first, then a signed `confirmationId`. SAP's ETag stops overwriting someone else's change. See [docs/write-demo.md](docs/write-demo.md).
- **Only what the catalogue allows.** The agent can only read listed datasets and fields. Unknown fields or operators are rejected with a hint.
- **No OData injection.** The model never writes `$filter`. IDs are checked against a strict pattern, and values are escaped by the server.
- **Small answers.** Fixed `$select` fields, `$top` defaults to 10 (max 50).
- **No secrets in the repo.** Keys live in `.env` (git-ignored) or in the connector connection.

Moving to a real system? Read [docs/production-notes.md](docs/production-notes.md). It covers per-user access, on-prem SAP, data protection, testing and cost.

## SAP's API rules
SAP has rules for AI agents that call its APIs. Read them first.

When we read the API Policy it was at version 4.2026a. It's two pages. Section 2.2.2 says that an AI system which plans or picks its own API calls has to go through a path SAP endorses, and SAP's FAQ (version 1.3, June 2026, question 35) names the MCP Gateway on SAP Integration Suite as one of those paths. In this server the model picks the tool and the filters. So the rule covers it.

Question 56 of that FAQ says a custom MCP server may be used if it follows the policy, which means a sign-in check on every connection, SAP's rate limits and published APIs only, and questions 52 and 55 add that you, the customer, are responsible. SAP won't review a third-party tool for you.

We built and tested this against SAP's public sandbox on 11 December 2026, and that's all we've tested it against. For your own system, ask whoever owns your SAP contract. Get the answer in writing. We can't tell you what your contract allows, and we don't say this server is allowed on it.

The policy itself: [API_Policy_latest.pdf](https://help.sap.com/doc/sap-api-policy/latest/en-US/API_Policy_latest.pdf).

## Data
This demo uses SAP's public **SAP Business Accelerator Hub sandbox**, with "Contoso Manufacturing" as a made-up company. There is no customer data in this repo. The test fixtures are made up and only have the same shape as SAP's answers.

## Try it on Glama
The MCP server has a page on Glama: [forthmark-odata-mcp](https://glama.ai/mcp/servers/HowlinMan24/forthmark-odata-mcp). There you can browse its tools and see its quality score before you install anything.

[![HowlinMan24/forthmark-odata-mcp MCP server](https://glama.ai/mcp/servers/HowlinMan24/forthmark-odata-mcp/badges/score.svg)](https://glama.ai/mcp/servers/HowlinMan24/forthmark-odata-mcp)

## Need this for your SAP system?
We're Forthmark. We build AI agents, integrations, automation and software for companies on SAP or Business Central: [forthmarksystems.com](https://forthmarksystems.com)

Are you an MSP or a Microsoft partner? We build this for your clients under your name: [forthmarksystems.com/partners](https://forthmarksystems.com/partners/)

MIT licence. SAP, S/4HANA, Microsoft, Teams and Copilot Studio are trademarks of their owners. This project is not affiliated with SAP or Microsoft.
