import type { AutonomousAgentService } from "./agents/index.ts";
import type { PerpetuaServiceConfig } from "./config.ts";
import type { PerpetuaDatabase } from "./db/index.ts";
import type { PageGeneratorService } from "./generator/index.ts";
import type { PerpetuaIndexer, SyncSummary } from "./indexer/index.ts";
import type { JuryService } from "./jury/index.ts";

export interface CycleResult {
  sync: SyncSummary;
  rulingsProcessed: number;
  pagesGenerated: number;
  agentDecisions: number;
}

export class PerpetuaOrchestrator {
  private readonly config: PerpetuaServiceConfig;
  private readonly db: PerpetuaDatabase;
  private readonly indexer: PerpetuaIndexer;
  private readonly jury: JuryService;
  private readonly generator: PageGeneratorService;
  private readonly agents?: AutonomousAgentService;

  constructor(opts: {
    config: PerpetuaServiceConfig;
    db: PerpetuaDatabase;
    indexer: PerpetuaIndexer;
    jury: JuryService;
    generator: PageGeneratorService;
    agents?: AutonomousAgentService;
  }) {
    this.config = opts.config;
    this.db = opts.db;
    this.indexer = opts.indexer;
    this.jury = opts.jury;
    this.generator = opts.generator;
    this.agents = opts.agents;
  }

  async runCycle(trigger = "poll"): Promise<CycleResult> {
    const sync = await this.indexer.syncOnce(trigger);
    let rulingsProcessed = 0;
    let pagesGenerated = 0;
    let agentDecisions = 0;

    if (this.config.autoRunJury) {
      for (const { claim, market } of sync.escalatedMarkets) {
        const round = market.counter_challenger ? 2 : 1;
        const existing = this.db.getJuryRuling(claim.id, market.epoch, round);
        if (!existing || !existing.submitted_tx_hash) {
          await this.jury.resolveEscalatedClaim(claim, market);
          rulingsProcessed += 1;
        }
      }
    }

    if (this.config.autoGeneratePages) {
      const processedIds = new Set<number>();
      for (const { claim, market } of sync.settledOrChangedClaims) {
        processedIds.add(claim.id);
        await this.generator.generateAndPublishPage(claim, market);
        pagesGenerated += 1;
      }
      for (const stored of this.db.listClaims()) {
        if (processedIds.has(stored.id)) continue;
        if (this.db.getLatestGeneratedPage(stored.id)) continue;
        const market = this.db.getMarket(stored.id, stored.current_epoch);
        if (!market) continue;
        await this.generator.generateAndPublishPage(stored, market);
        pagesGenerated += 1;
      }
    }

    if (this.config.autoRunAgents && this.agents) {
      const decisions = await this.agents.runAgentCycle({ maxClaims: 2 });
      agentDecisions = decisions.length;
    }

    return { sync, rulingsProcessed, pagesGenerated, agentDecisions };
  }
}
