# From demo to production

This demo uses SAP's public sandbox and one shared API key. A real setup is different in these ways.

## 1. Each user sees only what SAP allows them
- Users sign in with their own Microsoft (Entra ID) account.
- The call to SAP runs **as that user**, through OAuth with SAP principal propagation, or through SAP BTP / the on-premises data gateway.
  SAP roles then decide what each person can see. There is no shared "super user".
- The demo uses the maker's connection only because the sandbox has no users.

## 2. SAP is never exposed to the internet
- **S/4HANA Cloud:** use the communication arrangements and OAuth that SAP provides.
- **On-premises S/4HANA or ECC:** reach SAP through the on-premises data gateway, or SAP BTP Cloud Connector.
  Or run the MCP server inside the company network.
- **Older ECC systems** without the OData APIs: put an RFC/BAPI adapter behind the same tools. The tools the AI sees stay the same.

## 3. Read-only first
- Start with read-only questions. Each one is reviewed with the business owner.
- Then add write actions one at a time, each signed off by the business owner. Each one needs a preview and the user's yes (enforced by the server, not only by the prompt), SAP's ETag check, per-user SAP rights, and a log. Pattern and demo: [write-demo.md](write-demo.md).

## 4. Data protection
- Data stays in the company's Microsoft tenant and SAP.
- Choose the Copilot Studio environment region (EU for EU companies).
- Only the fields the questions need are read (`$select`), never whole records.
- Logs record which tool was called, by whom and when, never the business data.

## 5. Quality and testing
- A fixed set of test questions with expected answers is run before every change goes live.
- Tool descriptions are treated like code: reviewed and versioned.
- Use a test SAP client first, then production.

## 6. Cost (Microsoft side)
- Copilot Studio is billed by messages or credits. Each answer that calls a tool uses more than a plain answer.
- Custom connectors need a Power Platform premium licence for the users or a pay-as-you-go plan.
- Estimate it from the number of users times questions per day before the pilot.

## Typical pilot
3-4 weeks, 2-3 agreed questions, one department, read-only, with a test plan and a go/no-go meeting at the end.
