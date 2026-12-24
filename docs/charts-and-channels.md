# Charts from SAP, in every channel

`sap_chart` answers "how much, how many, who is biggest, how did it change" questions with a chart and a few facts.
It is the 5th generic tool of the MCP server, next to `sap_list_datasets`, `sap_describe_dataset`, `sap_lookup` and `sap_query`.

```
Question → agent picks dataset, group, measure → sap_chart → SAP OData (GET only, paged)
        → numbers added up in code → chart + 2-4 facts + coverage line
        → Teams card · MCP image · email · Slack text · CSV for Excel / Power BI
```

## What it does
- **Groups** rows of one catalog dataset by a field (supplier, material group, status...) or by day / week / month / quarter / year.
- **Adds up** a number field (sum, avg, min, max) or counts rows. Can multiply first (price × quantity).
- **Works out the facts in code**: total, largest group and its share, top-3 share, highest and lowest period, change. The model repeats them; it never does the arithmetic.
- **Says how complete it is**: "Based on all 1,915 matching rows" or "Based on the latest 1,000 of 542,276 matching rows. Narrow the filter...". SAP OData V2 cannot group on the server, so the tool reads up to `max_rows` (default 1,000, max 5,000).
- **Never adds different currencies or units.** It keeps the main one and says what it left out.
- **Marks a running period** (today, this month) as "so far" and leaves it out of comparisons, so a half-finished day never looks like a crash.
- **Turns IDs into names** where the catalog says how (supplier ID → "Alpha GmbH (17300001)").
- Same safety as the other tools: catalog allow-list, required filters, no model-written OData, read-only annotation.

## What one call returns
| Part | For |
|---|---|
| `points`, `insights`, `coverage`, `notes`, `filter`, `source` | the agent's answer text |
| `adaptive_card` (v1.5, native `Chart.*` element) | Teams, Microsoft 365 Copilot, Outlook |
| PNG image (MCP image content) | Claude Desktop / claude.ai, VS Code, any MCP client |
| `vega_lite` spec | web pages, email (render to SVG), Power BI with the Deneb visual |
| `csv` | Excel, Power BI import |

Set `POWERBI_REPORT_URL` to add an "Open the full report in Power BI" button to the card.

## Status per channel (honest)
| Channel | Status |
|---|---|
| MCP clients (Claude, VS Code, Cursor) | **Works now.** Add the server URL + `x-api-key`. The chart arrives as an image. |
| Teams / Microsoft 365 Copilot via Copilot Studio | Tool works over MCP. **To do:** a topic that sends `adaptive_card` as a card message (generative answers show text only). Check the chart element on current Teams clients before a client demo. |
| Web page | **Demo works**: `npm run demo:charts` writes `demo-out/charts/index.html`. |
| Email digest (e.g. "Monday numbers") | Preview in the demo. **To do:** a scheduled job (Power Automate or a cron) that calls the tool and mails the result. |
| Slack | Markdown output exists. **To do:** a small Slack app; images need a hosted URL. |
| Excel / Power BI | CSV and Vega-Lite exist. Excel add-in and generated Power BI reports are later steps. |

## Try it
```bash
cd mcp-server
npm run demo:charts      # 6 real questions against the SAP sandbox, writes demo-out/charts/index.html
npm test                 # includes test/analytics.test.ts
```

Demo data only: SAP Business Accelerator Hub sandbox. In the demo, tool arguments are fixed per question; in an agent, the model picks them from the user's words and the catalog.
