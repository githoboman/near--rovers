import assert from "node:assert/strict";
import http from "node:http";
import { describe, it } from "node:test";
import { AUTONOMOUS_AGENTS, AutonomousAgentService } from "../src/agents/index.ts";
import { GeminiClient, sha256Hex } from "../src/ai/geminiClient.ts";
import { priceE6, quoteBuy, quoteSell, WEI_PER_HBAR } from "../src/amm.ts";
import type { PerpetuaServiceConfig } from "../src/config.ts";
import { PerpetuaDatabase } from "../src/db/index.ts";
import { PageGeneratorService } from "../src/generator/index.ts";
import type { PerpetuaHederaClient } from "../src/hedera/client.ts";
import { HcsAuditService } from "../src/hedera/hcsAudit.ts";
import {
  isPrivateOrReservedIp,
  isPublicHttpsUrl,
  JuryService,
  tallySupermajority,
} from "../src/jury/index.ts";
import type { ClaimView, MarketView } from "../src/types.ts";

function makeSampleClaimAndMarket(id = 1): { claim: ClaimView; market: MarketView } {
  const claim: ClaimView = {
    id,
    creator: "0x1111111111111111111111111111111111111111",
    text: "SaucerSwap v2 concentrated liquidity contracts on Hedera completed an audit prior to mainnet launch",
    text_hash: sha256Hex("sample"),
    evidence_uris: ["https://docs.saucerswap.finance/protocol/security"],
    category: "audit_status",
    epoch_length: String(7 * 86_400),
    current_epoch: 1,
    status: "Open",
    page_hash: null,
    page_hash_updated_at: null,
    created_at: "1700000000",
  };
  const reserve = WEI_PER_HBAR * 2n;
  const market: MarketView = {
    claim_id: id,
    epoch: 1,
    yes_reserve: reserve.toString(),
    no_reserve: reserve.toString(),
    collateral_vault: reserve.toString(),
    outstanding_yes: "0",
    outstanding_no: "0",
    fee_pool: "0",
    fee_bps: 100,
    opened_at: "1700000000",
    epoch_end: "1700604800",
    status: "Open",
    yes_price_e6: 500_000,
    no_price_e6: 500_000,
    challenger: null,
    challenger_side: null,
    challenger_bond: "0",
    counter_challenger: null,
    counter_side: null,
    counter_bond: "0",
    escalated_at: null,
    snap_yes_price_e6: null,
    verdict: null,
    attestation_hash: null,
    ruled_at: null,
    challenge_deadline: null,
    settled_at: null,
    retained_liquidity: "0",
  };
  return { claim, market };
}

function baseConfig(): PerpetuaServiceConfig {
  return {
    networkId: "testnet",
    chainId: 296,
    hederaRpcUrl: "https://testnet.hashio.io/api",
    contractAddress: "",
    resolverPrivateKey: "",
    agentPrivateKey: "",
    hederaOperatorId: "",
    hederaOperatorKey: "",
    hcsTopicId: "0.0.5001234",
    geminiApiKey: "test-gemini-key",
    geminiBaseUrl: "http://127.0.0.1:0/v1beta",
    juryModel: "gemini-2.5-flash",
    pageModel: "gemini-2.5-flash",
    agentModel: "gemini-2.5-flash",
    jurySupermajorityNumerator: 2,
    jurySupermajorityDenominator: 3,
    dbPath: ":memory:",
    port: 0,
    pollIntervalMs: 5000,
    autoRunJury: true,
    autoGeneratePages: true,
    autoRunAgents: false,
    allowUnverifiedFallback: false,
    corsOrigin: "*",
    adminApiToken: "",
    guardrails: {
      maxTradeHbar: 1.0,
      dailyLimitHbar: 3.0,
      humanApprovalThresholdHbar: 0.4,
      minEdgeBps: 800,
      minConfidence: 65,
    },
  };
}

function makeStubHederaClient(): PerpetuaHederaClient {
  return {
    isConfigured: () => false,
    hasResolverSigner: () => false,
    hasAgentSigner: () => false,
  } as unknown as PerpetuaHederaClient;
}

describe("Hedera AMM integer parity (18-decimal HBAR)", () => {
  it("computes 50% equal reserves and preserves x*y=k invariant on buy/sell", () => {
    const p0 = priceE6(WEI_PER_HBAR, WEI_PER_HBAR);
    assert.equal(p0.yes, 500_000);
    assert.equal(p0.no, 500_000);

    const buy = quoteBuy(WEI_PER_HBAR, WEI_PER_HBAR, "Yes", WEI_PER_HBAR, 100);
    assert.ok(buy.sharesOut > WEI_PER_HBAR);
    assert.ok(buy.newYes * buy.newNo >= WEI_PER_HBAR * WEI_PER_HBAR);

    const sell = quoteSell(buy.newYes, buy.newNo, "Yes", buy.sharesOut / 2n, 100);
    assert.ok(sell.netCollateralOut > 0n);
    assert.ok(sell.netCollateralOut < sell.grossCollateralOut);
  });
});

describe("SQLite DB persistence & SSRF evidence guard", () => {
  it("deduplicates unchanged prices and blocks private/non-HTTPS evidence URLs", () => {
    const db = new PerpetuaDatabase(":memory:");
    const { claim, market } = makeSampleClaimAndMarket(1);
    db.upsertClaim(claim);
    db.upsertMarket(market);

    assert.equal(
      db.recordPricePointIfChanged({
        claim_id: 1,
        epoch: 1,
        timestamp_ms: 1000,
        yes_price_e6: 500_000,
        no_price_e6: 500_000,
        yes_reserve: market.yes_reserve,
        no_reserve: market.no_reserve,
        fee_pool: "0",
        trigger_event: "init",
      }),
      true,
    );
    assert.equal(
      db.recordPricePointIfChanged({
        claim_id: 1,
        epoch: 1,
        timestamp_ms: 2000,
        yes_price_e6: 500_000,
        no_price_e6: 500_000,
        yes_reserve: market.yes_reserve,
        no_reserve: market.no_reserve,
        fee_pool: "0",
        trigger_event: "poll",
      }),
      false,
    );
    db.close();

    assert.equal(isPublicHttpsUrl("https://docs.hedera.com"), true);
    assert.equal(isPublicHttpsUrl("http://docs.hedera.com"), false);
    assert.equal(isPublicHttpsUrl("https://127.0.0.1/admin"), false);
    assert.equal(isPrivateOrReservedIp("169.254.169.254"), true);
    assert.equal(isPrivateOrReservedIp("1.1.1.1"), false);
  });
});

describe("Gemini AI Client + Jury + Page Generator + Autonomous DeFi Agent Guardrails", () => {
  it("runs Gemini jury, page generator, and autonomous agent with HCS audit & human-approval guardrail", async () => {
    const server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      const bodyStr = Buffer.concat(chunks).toString("utf8");

      let textPayload: unknown;
      if (bodyStr.includes("encyclopedia entry")) {
        textPayload = {
          summary: "Hedera market consensus favors this claim.",
          markdown: "Hedera market consensus favors this claim based on audit documentation.",
          sentences: [
            {
              text: "Hedera market consensus favors this claim based on audit documentation.",
              confidenceE6: 760_000,
              citation: "https://docs.saucerswap.finance/protocol/security",
            },
          ],
        };
      } else if (bodyStr.includes("fairYesPct")) {
        textPayload = {
          fairYesPct: 84,
          confidence: 88,
          recommendEscalate: false,
          reasoning: "Primary SaucerSwap security docs confirm audit completion; 50% market price is undervalued.",
        };
      } else {
        textPayload = {
          vote: "TRUE",
          confidence: 90,
          reasoning: "Primary documentation corroborates the claim.",
        };
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify(textPayload) }],
              },
            },
          ],
        }),
      );
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");

    const config: PerpetuaServiceConfig = {
      ...baseConfig(),
      geminiBaseUrl: `http://127.0.0.1:${addr.port}/v1beta`,
    };
    const db = new PerpetuaDatabase(":memory:");
    const hederaClient = makeStubHederaClient();
    const geminiClient = new GeminiClient({
      apiKey: config.geminiApiKey,
      baseUrl: config.geminiBaseUrl,
    });
    const hcsAudit = new HcsAuditService(config);
    const jury = new JuryService(config, db, hederaClient, geminiClient, hcsAudit);
    const generator = new PageGeneratorService(config, db, hederaClient, geminiClient);
    const agents = new AutonomousAgentService(config, db, hederaClient, geminiClient, hcsAudit);

    try {
      const { claim, market } = makeSampleClaimAndMarket(1);
      db.upsertClaim(claim);
      db.upsertMarket(market);

      // 1. Autonomous Agent evaluates claim -> edge = 34%, Kelly size > 0.4 HBAR threshold -> PENDING_APPROVAL
      const decision = await agents.evaluateClaimWithAgent(AUTONOMOUS_AGENTS[0], claim, market, {
        executeOnChain: false,
        fetchSources: false,
      });
      assert.equal(decision.action, "PENDING_APPROVAL");
      assert.equal(decision.outcome, "Yes");
      assert.equal(decision.hcs_topic_id, "0.0.5001234");
      assert.equal(db.listPendingApprovals("pending").length, 1);

      // Approve the queued move
      const pendingId = db.listPendingApprovals("pending")[0].id!;
      const approved = await agents.approvePending(pendingId);
      assert.equal(approved.status, "approved");

      // 2. Gemini 3-juror supermajority ruling
      const escalatedMarket: MarketView = { ...market, status: "Escalated" };
      const ruling = await jury.resolveEscalatedClaim(claim, escalatedMarket, {
        submitOnChain: false,
        fetchEvidenceSources: false,
      });
      assert.equal(ruling.verdict, "True");
      assert.equal(ruling.supermajority_count, 3);
      assert.equal(ruling.votes.length, 3);

      // 3. Gemini page generator
      const page = await generator.generateAndPublishPage(claim, market, {
        submitOnChain: false,
      });
      assert.equal(page.mode, "gemini-ai");
      assert.equal(page.model, "gemini-2.5-flash");

      // 4. Supermajority tally split -> Unresolved
      const split = tallySupermajority(
        [{ vote: "True" }, { vote: "False" }, { vote: "Unresolved" }],
        3,
        2,
        3,
      );
      assert.equal(split.verdict, "Unresolved");
    } finally {
      hcsAudit.close();
      db.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
