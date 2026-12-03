import { loadConfig } from "../config.ts";
import { HcsAuditService } from "../hedera/hcsAudit.ts";

async function main(): Promise<void> {
  const config = loadConfig();
  const hcs = new HcsAuditService(config);
  try {
    const topicId = await hcs.createTopic(
      "Perpetua Hedera — Autonomous DeFi Agent & AI Jury Audit Trail",
    );
    console.log(`[hcs] Created HCS Topic ID: ${topicId}`);
    console.log(
      `[hcs] HashScan: https://hashscan.io/${config.networkId}/topic/${topicId}`,
    );
    console.log(`[hcs] Add HEDERA_HCS_TOPIC_ID=${topicId} to your .env`);
  } finally {
    hcs.close();
  }
}

main().catch((err) => {
  console.error("[hcs] failed:", err);
  process.exit(1);
});
