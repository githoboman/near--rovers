import fs from "node:fs";
import path from "node:path";

export interface AgentGuardrailConfig {
  maxTradeHbar: number;
  dailyLimitHbar: number;
  humanApprovalThresholdHbar: number;
  minEdgeBps: number;
  minConfidence: number;
}

export interface PerpetuaServiceConfig {
  networkId: "testnet" | "mainnet";
  chainId: number;
  hederaRpcUrl: string;
  contractAddress: string;
  resolverPrivateKey: string;
  agentPrivateKey: string;
  hederaOperatorId: string;
  hederaOperatorKey: string;
  hcsTopicId: string;
  geminiApiKey: string;
  geminiBaseUrl: string;
  juryModel: string;
  pageModel: string;
  agentModel: string;
  jurySupermajorityNumerator: number;
  jurySupermajorityDenominator: number;
  dbPath: string;
  port: number;
  pollIntervalMs: number;
  autoRunJury: boolean;
  autoGeneratePages: boolean;
  autoRunAgents: boolean;
  allowUnverifiedFallback: boolean;
  corsOrigin: string;
  adminApiToken: string;
  guardrails: AgentGuardrailConfig;
}

function loadEnvIfPresent(): void {
  const candidates = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "../.env"),
  ];
  for (const envPath of candidates) {
    if (!fs.existsSync(envPath)) continue;
    try {
      if (typeof process.loadEnvFile === "function") {
        process.loadEnvFile(envPath);
      }
    } catch {
      // Ignore malformed optional .env lines
    }
  }
}

export function loadConfig(): PerpetuaServiceConfig {
  loadEnvIfPresent();

  const rawNet = (process.env.HEDERA_NETWORK || "testnet").toLowerCase();
  const networkId: "testnet" | "mainnet" = rawNet === "mainnet" ? "mainnet" : "testnet";
  const chainId = networkId === "mainnet" ? 295 : 296;
  const defaultRpc =
    networkId === "mainnet"
      ? "https://mainnet.hashio.io/api"
      : "https://testnet.hashio.io/api";

  const port = Number(process.env.SERVICES_PORT || process.env.PORT || 3001);
  const pollIntervalMs = Number(process.env.POLL_INTERVAL_MS || 5000);
  const num = Number(process.env.JURY_SUPERMAJORITY_NUMERATOR || 2);
  const den = Number(process.env.JURY_SUPERMAJORITY_DENOMINATOR || 3);

  const resolverKey =
    process.env.HEDERA_RESOLVER_PRIVATE_KEY ||
    process.env.HEDERA_PRIVATE_KEY ||
    process.env.HEDERA_DEPLOYER_PRIVATE_KEY ||
    "";
  const agentKey = process.env.HEDERA_AGENT_PRIVATE_KEY || resolverKey;

  return {
    networkId,
    chainId,
    hederaRpcUrl: process.env.HEDERA_RPC_URL || defaultRpc,
    contractAddress:
      process.env.HEDERA_CONTRACT_ADDRESS ||
      process.env.NEXT_PUBLIC_CONTRACT_ADDRESS ||
      "",
    resolverPrivateKey: resolverKey,
    agentPrivateKey: agentKey,
    hederaOperatorId: process.env.HEDERA_OPERATOR_ID || "",
    hederaOperatorKey: process.env.HEDERA_OPERATOR_KEY || "",
    hcsTopicId:
      process.env.HEDERA_HCS_TOPIC_ID ||
      process.env.NEXT_PUBLIC_HEDERA_HCS_TOPIC_ID ||
      "",
    geminiApiKey:
      process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY || "",
    geminiBaseUrl: (
      process.env.GEMINI_API_BASE_URL ||
      "https://generativelanguage.googleapis.com/v1beta"
    ).replace(/\/+$/, ""),
    juryModel: process.env.GEMINI_JURY_MODEL || "gemini-2.5-flash",
    pageModel: process.env.GEMINI_PAGE_MODEL || "gemini-2.5-flash",
    agentModel: process.env.GEMINI_AGENT_MODEL || "gemini-2.5-flash",
    jurySupermajorityNumerator: Number.isFinite(num) && num > 0 ? num : 2,
    jurySupermajorityDenominator: Number.isFinite(den) && den > 0 ? den : 3,
    dbPath:
      process.env.PERPETUA_DB_PATH ||
      process.env.DB_PATH ||
      "./data/perpetua-hedera.db",
    port: Number.isFinite(port) && port > 0 ? port : 3001,
    pollIntervalMs:
      Number.isFinite(pollIntervalMs) && pollIntervalMs >= 1000
        ? pollIntervalMs
        : 5000,
    autoRunJury: process.env.AUTO_RUN_JURY !== "false",
    autoGeneratePages: process.env.AUTO_GENERATE_PAGES !== "false",
    autoRunAgents: process.env.AUTO_RUN_AGENTS === "true",
    allowUnverifiedFallback: process.env.ALLOW_UNVERIFIED_FALLBACK === "true",
    corsOrigin: process.env.CORS_ORIGIN || "*",
    adminApiToken: process.env.ADMIN_API_TOKEN || "",
    guardrails: {
      maxTradeHbar: Number(process.env.AGENT_MAX_TRADE_HBAR || 1.0),
      dailyLimitHbar: Number(process.env.AGENT_DAILY_LIMIT_HBAR || 5.0),
      humanApprovalThresholdHbar: Number(
        process.env.AGENT_APPROVAL_THRESHOLD_HBAR || 0.75,
      ),
      minEdgeBps: Number(process.env.AGENT_MIN_EDGE_BPS || 800), // 8% edge
      minConfidence: Number(process.env.AGENT_MIN_CONFIDENCE || 65),
    },
  };
}
