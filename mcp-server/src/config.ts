export interface Config {
  port: number;
  sapBaseUrl: string;
  sapApiKey?: string;
  mcpApiKey?: string;
  allowNoAuth: boolean;
  allowWrites: boolean;
  confirmSecret?: string;
  toolset: "generic" | "fixed" | "both";
  catalogPath?: string;
  rateLimitPerMinute: number;
}

export const SANDBOX_BASE_URL = "https://sandbox.api.sap.com/s4hanacloud/sap/opu/odata/sap";

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cfg: Config = {
    port: Number(env.PORT ?? 3000),
    sapBaseUrl: env.SAP_BASE_URL || SANDBOX_BASE_URL,
    sapApiKey: env.SAP_API_KEY || undefined,
    mcpApiKey: env.MCP_API_KEY || undefined,
    allowNoAuth: env.ALLOW_NO_AUTH === "true",
    allowWrites: env.ALLOW_WRITES === "true",
    confirmSecret: env.WRITE_CONFIRM_SECRET || undefined,
    toolset: env.TOOLSET === "fixed" || env.TOOLSET === "both" ? env.TOOLSET : "generic",
    catalogPath: env.CATALOG_PATH || undefined,
    rateLimitPerMinute: Number(env.RATE_LIMIT_PER_MINUTE ?? 60),
  };
  if (!cfg.mcpApiKey && !cfg.allowNoAuth) {
    throw new Error("Set MCP_API_KEY (callers must send it as x-api-key), or ALLOW_NO_AUTH=true for local testing only.");
  }
  return cfg;
}
