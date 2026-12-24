# Setup: Copilot Studio (Part 1, connector)

Before you start, you need:
- a Microsoft 365 work account;
- a Copilot Studio trial;
- an SAP Business Accelerator Hub account (api.sap.com) with its API key.

## 1. Check the sandbox (10 min)
```bash
cp mcp-server/.env.example mcp-server/.env   # put your SAP_API_KEY in it
node --env-file=mcp-server/.env scripts/fetch-samples.mjs
```
It prints real supplier IDs, purchase orders and sales orders. Put the best ones in `agent/example-questions.md`.

## 2. Import the connector (15 min)
1. Go to make.powerautomate.com and open **Custom connectors**.
2. Choose **New custom connector**, then **Import an OpenAPI file**.
3. Name it `SAP S4HANA Demo` and pick `connector/apiDefinition.swagger.json`.
4. Check the **Security** tab: API Key, parameter name `APIKey`, in the header.
5. Click **Create connector**.
6. Go to **Test**, create a **New connection** and paste your SAP API key. Test each operation:
   - GetSuppliers with `$filter` = `substringof('Domestic',SupplierName)`
   - GetPurchaseOrders with no filter
   - GetSalesOrders with no filter

## 3. Build the agent (30 min)
1. In Copilot Studio, choose **Create**, then **New agent**. Skip the chat setup and configure it directly.
2. Copy the name, description and instructions from `agent/instructions.md`.
3. Make sure **generative orchestration** is on.
4. Open **Tools**, then **Add a tool**, then **Connector**. Find "SAP S4HANA Demo" and add all 4 operations. Use your own (maker's) connection.
5. Test with `agent/example-questions.md`. If the agent picks the wrong tool, improve the tool description, not the instructions.

## 4. Publish to Teams (15 min)
1. Click **Publish**.
2. Go to **Channels**, then **Teams and Microsoft 365 Copilot**, and turn it on. Click **Open in Teams** and add the app.
3. Ask the same questions in Teams.

## Part 2: use the MCP server instead
See `mcp-server/README.md`. In Copilot Studio: **Tools**, then **Add a tool**, then **Model Context Protocol**.
Give it the public `https://.../mcp` URL and API key authentication. The header is `x-api-key`.

## If something breaks
| Problem | Fix |
|---|---|
| 401 / 403 from SAP | The key is wrong, or the header isn't exactly `APIKey`. |
| 404 | Wrong path. Compare with "Try out" on the API's page on api.sap.com. |
| The agent doesn't call a tool | Improve the tool description, and check generative orchestration is on. |
| Answers are slow or long | Lower `$top`. The `$select` defaults already keep rows small. |
