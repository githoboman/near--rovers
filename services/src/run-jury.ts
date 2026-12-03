import { GeminiClient } from "./ai/geminiClient.ts";
import { loadConfig } from "./config.ts";
import { PerpetuaDatabase } from "./db/index.ts";
import { PerpetuaHederaClient } from "./hedera/client.ts";
import { HcsAuditService } from "./hedera/hcsAudit.ts";
import { PerpetuaIndexer } from "./indexer/index.ts";
import { JuryService } from "./jury/index.ts";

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
  const jury = new JuryService(config, db, hederaClient, geminiClient, hcsAudit);

  try {
    const sync = await indexer.syncOnce("cli-jury");
    for (const { claim, market } of sync.escalatedMarkets) {
      const ruling = await jury.resolveEscalatedClaim(claim, market);
      console.log(
        `[jury] claim=#${claim.id} epoch=${market.epoch} verdict=${ruling.verdict} hcs=${ruling.hcs_topic_id ?? "local"}:${ruling.hcs_sequence_number ?? "-"} tx=${ruling.submitted_tx_hash ?? "-"}`,
      );
    }
  } finally {
    hcsAudit.close();
    db.close();
  }
}

main().catch((err) => {
  console.error("[jury] failed:", err);
  process.exit(1);
});
