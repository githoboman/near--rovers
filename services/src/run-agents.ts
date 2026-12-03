import { AutonomousAgentService } from "./agents/index.ts";
import { GeminiClient } from "./ai/geminiClient.ts";
import { loadConfig } from "./config.ts";
import { PerpetuaDatabase } from "./db/index.ts";
import { PerpetuaHederaClient } from "./hedera/client.ts";
import { HcsAuditService } from "./hedera/hcsAudit.ts";
import { PerpetuaIndexer } from "./indexer/index.ts";

async function main(): Promise<void> {
  const config = loadConfig();
  const db = new PerpetuaDatabase(config.dbPath);
  const hederaClient = new PerpetuaHederaClient(config);
  const geminiClient = new GeminiClient({
    apiKey: config.geminiApiKey,
    baseUrl: config.geminiBaseUrl,
  });
  const hcsAudit = new HcsAuditService(config);
  const indexer = new PerpetuaIndexer(config, db, hederaClient);
  const agents = new AutonomousAgentService(
    config,
    db,
    hederaClient,
    geminiClient,
    hcsAudit,
  );

  try {
    await indexer.syncOnce("agent-cli");
    const decisions = await agents.runAgentCycle({ maxClaims: 5 });
    for (const d of decisions) {
      console.log(
        `[${d.agent_name}] claim=#${d.claim_id} action=${d.action} outcome=${d.outcome ?? "-"} size=${d.amount_hbar} HBAR edge=${(d.edge_bps / 100).toFixed(1)}% hcs=${d.hcs_topic_id ?? "local"}:${d.hcs_sequence_number ?? "-"} tx=${d.tx_hash ?? "-"}`,
      );
    }
  } finally {
    hcsAudit.close();
    db.close();
  }
}

main().catch((err) => {
  console.error("[run-agents] failed:", err);
  process.exit(1);
});
