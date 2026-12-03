import { loadConfig } from "./config.ts";
import { PerpetuaDatabase } from "./db/index.ts";
import { PerpetuaHederaClient } from "./hedera/client.ts";
import { PerpetuaIndexer } from "./indexer/index.ts";

async function main(): Promise<void> {
  const config = loadConfig();
  const db = new PerpetuaDatabase(config.dbPath);
  const hederaClient = new PerpetuaHederaClient(config);
  const indexer = new PerpetuaIndexer(config, db, hederaClient);
  try {
    const summary = await indexer.syncOnce("cli-indexer");
    console.log("[indexer] sync summary:", summary);
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error("[indexer] failed:", err);
  process.exit(1);
});
