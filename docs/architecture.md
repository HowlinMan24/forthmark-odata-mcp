# Architecture

## Part 1: Copilot Studio + custom connector

```mermaid
flowchart LR
  U[User in Microsoft Teams] --> A[Copilot Studio agent<br/>generative orchestration]
  A -->|tool call| C[Custom connector<br/>SAP S4HANA Demo]
  C -->|HTTPS GET, OData v2<br/>APIKey header| S[(SAP S/4HANA<br/>standard APIs)]
```

## Part 2: Copilot Studio + MCP server

```mermaid
flowchart LR
  U[User in Teams] --> A[Copilot Studio agent]
  O[Other MCP clients<br/>Claude, VS Code] --> M
  A -->|MCP over HTTPS<br/>x-api-key| M[forthmark-odata-mcp<br/>read-only, input checks, logs]
  M -->|HTTPS GET, OData v2| S[(SAP S/4HANA)]
```

Nothing is installed inside SAP. Both versions only use SAP's standard, released OData APIs and only send GET requests.

The MCP version adds:
- input checks so the AI can't inject OData filters;
- small, clean answers, so the AI uses fewer tokens and makes fewer mistakes;
- a log of which tool ran and when, with no business data in it;
- independence from one AI platform: the same server works with Copilot Studio, Claude and VS Code.
