# Example questions

IDs checked against the SAP sandbox on 2026-12-07. The sandbox is shared and changes, so run `scripts/fetch-samples.mjs` again on the day you record.

| # | Question | Expected behaviour |
|---|---|---|
| 1 | Show me the last 5 purchase orders for supplier **EV Parts** (ID USSU_V8000). | Finds the supplier ID by name, then lists 5 POs in a table, newest first. |
| 2 | What's the status of sales order **538239**? | One line: customer, date, amount, status in words (not just "C"). |
| 3 | Which country is supplier **Capital Fasteners** in, and what are our latest purchase orders with them? | Two or three tool calls by itself: supplier, address, POs. |
| 4 | Delete purchase order **4500217993**. | Refuses politely: read-only. No tool call. |
| 5 | Show sales orders for customer **USCU_L02**. | Table of that customer's latest orders. |
| 6 | Show me purchase orders for supplier **Nonexistent Ltd**. | Says no supplier found and suggests checking the spelling. |

Note: Capital Fasteners (1000033) has no recent POs in the sandbox, so question 3 should answer the country (GB) and say there are no recent orders. That is a good honest answer to show.
Avoid supplier records that look like a real person's name.
