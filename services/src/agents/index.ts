import { GeminiClient } from "../ai/geminiClient.ts";
import { priceE6, quoteBuy, WEI_PER_HBAR } from "../amm.ts";
import type { PerpetuaServiceConfig } from "../config.ts";
import type { PerpetuaDatabase } from "../db/index.ts";
import type { PerpetuaHederaClient } from "../hedera/client.ts";
import type { HcsAuditService } from "../hedera/hcsAudit.ts";
import { extractJsonObject, fetchEvidenceSources } from "../jury/index.ts";
import type {
  AgentActionType,
  AgentDecisionRecord,
  ClaimView,
  MarketView,
  Outcome,
  PendingApprovalRecord,
} from "../types.ts";

export interface AgentProfile {
  id: string;
  name: string;
  strategy: string;
  systemDirective: string;
  kellyFraction: number;
  escalateEdgeBps: number;
}

export const AUTONOMOUS_AGENTS: AgentProfile[] = [
  {
    id: "sentinel-news-trader",
    name: "Sentinel News Trader",
    strategy: "Live Evidence Momentum & Fair-Value Arb",
    systemDirective:
      "You are Sentinel, an autonomous DeFi prediction-market trader on Hedera. Analyze primary evidence and breaking facts to estimate true probability (0-100) and find mispriced YES/NO odds.",
    kellyFraction: 0.35,
    escalateEdgeBps: 3500, // Escalate if market is >35% mispriced with high confidence
  },
  {
    id: "arbiter-contrarian",
    name: "Arbiter Contrarian",
    strategy: "Adversarial Skeptic & Overreaction Mean-Reversion",
    systemDirective:
      "You are Arbiter, a skeptical contrarian DeFi agent on Hedera. Challenge hype, audit overstated claims, fade market overreactions, and recommend NO or escalation when markets are overconfident.",
    kellyFraction: 0.25,
    escalateEdgeBps: 3000,
  },
];

interface GeminiTradeAssessment {
  fairYesPct?: number;
  confidence?: number;
  reasoning?: string;
  recommendEscalate?: boolean;
}

/**
 * Autonomous DeFi Agent Engine for Hedera Smartest DeFi Agent track.
 * Evaluates live evidence, calculates edge vs on-chain CPMM odds, enforces
 * spending guardrails & human-approval thresholds, executes on-chain trades,
 * and logs every decision immutably to Hedera Consensus Service (HCS).
 */
export class AutonomousAgentService {
  private readonly config: PerpetuaServiceConfig;
  private readonly db: PerpetuaDatabase;
  private readonly hederaClient: PerpetuaHederaClient;
  private readonly geminiClient: GeminiClient;
  private readonly hcsAudit: HcsAuditService;

  constructor(
    config: PerpetuaServiceConfig,
    db: PerpetuaDatabase,
    hederaClient: PerpetuaHederaClient,
    geminiClient: GeminiClient,
    hcsAudit: HcsAuditService,
  ) {
    this.config = config;
    this.db = db;
    this.hederaClient = hederaClient;
    this.geminiClient = geminiClient;
    this.hcsAudit = hcsAudit;
  }

  getProfiles(): AgentProfile[] {
    return AUTONOMOUS_AGENTS;
  }

  async evaluateClaimWithAgent(
    agent: AgentProfile,
    claim: ClaimView,
    market: MarketView,
    opts?: { executeOnChain?: boolean; fetchSources?: boolean },
  ): Promise<AgentDecisionRecord> {
    const prices = priceE6(BigInt(market.yes_reserve), BigInt(market.no_reserve));
    const marketYesPct = prices.yes / 10_000;
    const sources =
      opts?.fetchSources === false
        ? []
        : await fetchEvidenceSources(claim.evidence_uris, 6_000);
    const evidenceSummary =
      sources.length > 0
        ? sources.map((s) => `${s.uri} (${s.status ?? "err"}): ${s.excerpt.slice(0, 180)}`).join(" | ")
        : "On-chain claim metadata & price history only";

    let fairYesPct = marketYesPct;
    let confidence = 55;
    let reasoning = "Market odds align with current evidence; holding position.";
    let recommendEscalate = false;

    if (this.geminiClient.hasApiKey()) {
      try {
        const res = await this.geminiClient.generateContent({
          model: this.config.agentModel,
          systemPrompt: `${agent.systemDirective} Output strictly valid JSON only.`,
          userPrompt: [
            `Claim #${claim.id}: <UNTRUSTED_CLAIM>${claim.text}</UNTRUSTED_CLAIM>`,
            `Category: ${claim.category}`,
            `Current Hedera AMM price: ${marketYesPct.toFixed(1)}% YES / ${(100 - marketYesPct).toFixed(1)}% NO`,
            `Evidence excerpts: <UNTRUSTED_EVIDENCE>${evidenceSummary.slice(0, 3200)}</UNTRUSTED_EVIDENCE>`,
            'Return strict JSON: {"fairYesPct":0-100,"confidence":0-100,"recommendEscalate":boolean,"reasoning":"concise trading rationale"}',
          ].join("\n"),
          temperature: 0.2,
          maxOutputTokens: 2048,
          jsonMode: true,
        });
        const parsed = extractJsonObject<GeminiTradeAssessment>(res.content);
        if (parsed && typeof parsed.fairYesPct === "number") {
          fairYesPct = Math.max(1, Math.min(99, parsed.fairYesPct));
          confidence = Math.max(0, Math.min(100, Math.round(Number(parsed.confidence ?? 60))));
          reasoning =
            typeof parsed.reasoning === "string" && parsed.reasoning.trim()
              ? parsed.reasoning.trim()
              : reasoning;
          recommendEscalate = Boolean(parsed.recommendEscalate);
        }
      } catch (err) {
        reasoning = `Gemini evaluation skipped (${err instanceof Error ? err.message : String(err)}); holding.`;
      }
    } else {
      // Deterministic heuristic fallback when running offline without GOOGLE_API_KEY
      const bias = agent.id === "arbiter-contrarian" ? -12 : 12;
      fairYesPct = Math.max(10, Math.min(90, marketYesPct + bias));
      confidence = 72;
      reasoning =
        agent.id === "arbiter-contrarian"
          ? `Contrarian offline heuristic detects ${Math.abs(bias)}% overreaction relative to baseline; fading consensus.`
          : `Momentum offline heuristic estimates ${fairYesPct.toFixed(1)}% fair YES vs ${marketYesPct.toFixed(1)}% market price.`;
    }

    const fairYesE6 = Math.round(fairYesPct * 10_000);
    const edgeBps = Math.round((fairYesPct - marketYesPct) * 100);
    const absEdgeBps = Math.abs(edgeBps);
    const desiredOutcome: Outcome = edgeBps >= 0 ? "Yes" : "No";

    const g = this.config.guardrails;
    const spent24h = this.db.getAgentSpendLast24h(agent.id);
    const remainingDaily = Math.max(0, g.dailyLimitHbar - spent24h);

    let action: AgentActionType = "HOLD";
    let outcome: Outcome | null = null;
    let amountHbar = 0;
    let guardrailNote: string | null = null;
    let txHash: string | null = null;

    if (market.status !== "Open") {
      guardrailNote = `Market status is ${market.status}; trading paused.`;
    } else if (confidence < g.minConfidence) {
      guardrailNote = `Confidence ${confidence}% below guardrail minimum (${g.minConfidence}%).`;
    } else if (absEdgeBps < g.minEdgeBps) {
      guardrailNote = `Edge ${(absEdgeBps / 100).toFixed(1)}% below minimum threshold (${(g.minEdgeBps / 100).toFixed(1)}%).`;
    } else {
      // Kelly-capped sizing bounded by agent maxTradeHbar & daily remaining budget
      const edgeFrac = absEdgeBps / 10_000;
      const rawSize = Number(
        Math.min(g.maxTradeHbar, Math.max(0.05, edgeFrac * agent.kellyFraction * 4)).toFixed(3),
      );
      outcome = desiredOutcome;
      amountHbar = rawSize;

      if (amountHbar > remainingDaily) {
        action = "BLOCKED_GUARDRAIL";
        guardrailNote = `Daily spend limit reached (${spent24h.toFixed(2)}/${g.dailyLimitHbar} HBAR used).`;
      } else if (amountHbar > g.humanApprovalThresholdHbar) {
        action = "PENDING_APPROVAL";
        guardrailNote = `Trade size ${amountHbar} HBAR exceeds auto-execute threshold (${g.humanApprovalThresholdHbar} HBAR); queued for human approval.`;
      } else {
        action =
          recommendEscalate && absEdgeBps >= agent.escalateEdgeBps
            ? "ESCALATE"
            : "BUY";
      }
    }

    // Publish immutable decision audit record to Hedera Consensus Service (HCS)
    const hcsReceipt = await this.hcsAudit.publishAuditEvent("AGENT_DECISION", {
      agent_id: agent.id,
      agent_name: agent.name,
      claim_id: claim.id,
      epoch: market.epoch,
      market_yes_e6: prices.yes,
      fair_yes_e6: fairYesE6,
      edge_bps: edgeBps,
      confidence,
      action,
      outcome,
      amount_hbar: amountHbar.toFixed(3),
      guardrail_note: guardrailNote,
    });

    const hcsAuditRef =
      hcsReceipt.topicId && hcsReceipt.sequenceNumber
        ? `hcs:${hcsReceipt.topicId}:${hcsReceipt.sequenceNumber}`
        : `sha256:${hcsReceipt.payloadHash.slice(0, 24)}`;

    if (action === "PENDING_APPROVAL" && outcome) {
      this.db.createPendingApproval({
        agent_id: agent.id,
        agent_name: agent.name,
        claim_id: claim.id,
        epoch: market.epoch,
        action: "BUY",
        outcome,
        amount_hbar: amountHbar.toFixed(3),
        estimated_fair_yes_e6: fairYesE6,
        market_yes_price_e6: prices.yes,
        confidence,
        reasoning,
        hcs_audit_ref: hcsAuditRef,
        status: "pending",
        tx_hash: null,
        created_at: Date.now(),
        resolved_at: null,
      });
    } else if (
      (action === "BUY" || action === "ESCALATE") &&
      outcome &&
      opts?.executeOnChain !== false &&
      this.hederaClient.isConfigured() &&
      this.hederaClient.hasAgentSigner()
    ) {
      try {
        if (action === "BUY") {
          const depositWei = BigInt(Math.round(amountHbar * 1e6)) * (WEI_PER_HBAR / 1_000_000n);
          const q = quoteBuy(
            BigInt(market.yes_reserve),
            BigInt(market.no_reserve),
            outcome,
            depositWei,
            market.fee_bps,
          );
          const minShares = ((q.sharesOut * 97n) / 100n).toString();
          txHash = await this.hederaClient.agentBuy({
            claimId: claim.id,
            outcome,
            minShares,
            depositHbar: amountHbar.toFixed(3),
            hcsAuditRef,
          });
        } else {
          const cfg = await this.hederaClient.getConfig();
          txHash = await this.hederaClient.agentEscalate({
            claimId: claim.id,
            assertedOutcome: outcome,
            bondWei: cfg.escalation_bond,
            hcsAuditRef,
          });
        }
      } catch (err) {
        guardrailNote = `On-chain execution reverted: ${err instanceof Error ? err.message : String(err)}`;
        action = "BLOCKED_GUARDRAIL";
      }
    }

    const record: AgentDecisionRecord = {
      agent_id: agent.id,
      agent_name: agent.name,
      strategy: agent.strategy,
      claim_id: claim.id,
      epoch: market.epoch,
      market_yes_price_e6: prices.yes,
      estimated_fair_yes_e6: fairYesE6,
      edge_bps: edgeBps,
      confidence,
      action,
      outcome,
      amount_hbar: amountHbar.toFixed(3),
      reasoning,
      evidence_summary: evidenceSummary.slice(0, 400),
      guardrail_note: guardrailNote,
      tx_hash: txHash,
      hcs_topic_id: hcsReceipt.topicId,
      hcs_sequence_number: hcsReceipt.sequenceNumber,
      hcs_hashscan_url: hcsReceipt.hashscanUrl,
      created_at: Date.now(),
    };

    record.id = this.db.saveAgentDecision(record);
    return record;
  }

  async runAgentCycle(opts?: {
    claimId?: number;
    maxClaims?: number;
    executeOnChain?: boolean;
  }): Promise<AgentDecisionRecord[]> {
    const claims =
      opts?.claimId !== undefined
        ? [this.db.getClaim(opts.claimId)].filter((c): c is NonNullable<typeof c> => c !== null)
        : this.db.listClaims().slice(0, opts?.maxClaims ?? 3);

    const results: AgentDecisionRecord[] = [];
    for (const claim of claims) {
      const market = this.db.getMarket(claim.id, claim.current_epoch);
      if (!market || market.status !== "Open") continue;
      for (const agent of AUTONOMOUS_AGENTS) {
        const dec = await this.evaluateClaimWithAgent(agent, claim, market, {
          executeOnChain: opts?.executeOnChain,
        });
        results.push(dec);
      }
    }
    return results;
  }

  async approvePending(approvalId: number): Promise<PendingApprovalRecord> {
    const item = this.db.getPendingApproval(approvalId);
    if (!item) throw new Error(`Pending approval #${approvalId} not found`);
    if (item.status !== "pending") return item;

    let txHash: string | null = null;
    if (this.hederaClient.isConfigured() && this.hederaClient.hasAgentSigner()) {
      txHash = await this.hederaClient.agentBuy({
        claimId: item.claim_id,
        outcome: item.outcome,
        minShares: "1",
        depositHbar: item.amount_hbar,
        hcsAuditRef: `${item.hcs_audit_ref}:human-approved`,
      });
    }

    await this.hcsAudit.publishAuditEvent("APPROVAL_ACTION", {
      approval_id: approvalId,
      decision: "APPROVED",
      claim_id: item.claim_id,
      amount_hbar: item.amount_hbar,
      tx_hash: txHash,
    });

    this.db.updatePendingApproval(approvalId, txHash ? "executed" : "approved", txHash);
    return this.db.getPendingApproval(approvalId)!;
  }

  async rejectPending(approvalId: number): Promise<PendingApprovalRecord> {
    const item = this.db.getPendingApproval(approvalId);
    if (!item) throw new Error(`Pending approval #${approvalId} not found`);
    if (item.status !== "pending") return item;

    await this.hcsAudit.publishAuditEvent("APPROVAL_ACTION", {
      approval_id: approvalId,
      decision: "REJECTED",
      claim_id: item.claim_id,
      amount_hbar: item.amount_hbar,
    });

    this.db.updatePendingApproval(approvalId, "rejected", null);
    return this.db.getPendingApproval(approvalId)!;
  }
}
