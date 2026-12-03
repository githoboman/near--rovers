import { AutonomousAgentService } from "./agents/index.ts";
import { GeminiClient } from "./ai/geminiClient.ts";
import { loadConfig } from "./config.ts";
import { PerpetuaDatabase } from "./db/index.ts";
import { PageGeneratorService } from "./generator/index.ts";
import { PerpetuaHederaClient } from "./hedera/client.ts";
import { HcsAuditService } from "./hedera/hcsAudit.ts";
import { PerpetuaIndexer } from "./indexer/index.ts";
import { JuryService } from "./jury/index.ts";
import { PerpetuaOrchestrator } from "./orchestrator.ts";
import { createPerpetuaServer } from "./server.ts";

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
  const generator = new PageGeneratorService(config, db, hederaClient, geminiClient);
  const agents = new AutonomousAgentService(
    config,
    db,
    hederaClient,
    geminiClient,
    hcsAudit,
  );
  const orchestrator = new PerpetuaOrchestrator({
    config,
    db,
    indexer,
    jury,
    generator,
    agents,
  });

  const server = createPerpetuaServer({ config, db, orchestrator, agents });
  server.listen(config.port, () => {
    console.log(
      `[perpetua-hedera] API listening on http://localhost:${config.port} (network=${config.networkId}, contract=${config.contractAddress || "unset"}, hcs=${config.hcsTopicId || "local"})`,
    );
  });

  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await orchestrator.runCycle("poll");
    } catch (err) {
      console.error("[perpetua-hedera] poll cycle error:", err);
    } finally {
      running = false;
    }
  };

  void tick();
  const timer = setInterval(() => void tick(), config.pollIntervalMs);

  process.on("SIGINT", () => {
    clearInterval(timer);
    server.close();
    hcsAudit.close();
    db.close();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error("[perpetua-hedera] fatal:", err);
  process.exit(1);
});
