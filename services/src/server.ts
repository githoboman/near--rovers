import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AutonomousAgentService } from "./agents/index.ts";
import type { PerpetuaServiceConfig } from "./config.ts";
import type { PerpetuaDatabase } from "./db/index.ts";
import type { PerpetuaOrchestrator } from "./orchestrator.ts";
import type { ClaimView, ContractConfigView } from "./types.ts";

function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
  corsOrigin: string,
): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": corsOrigin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  });
  res.end(body);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function buildFrontendBundle(db: PerpetuaDatabase, claim: ClaimView) {
  const market = db.getMarket(claim.id, claim.current_epoch);
  if (!market) return null;

  const history = db.getPriceHistory(claim.id, claim.current_epoch).map((p) => ({
    timestampMs: p.timestamp_ms,
    yesPriceE6: p.yes_price_e6,
    eventLabel: p.trigger_event,
  }));

  const page = db.getLatestGeneratedPage(claim.id);
  const yesPct = (market.yes_price_e6 / 10_000).toFixed(1);
  const band: "high" | "contested" | "low" =
    market.yes_price_e6 >= 650_000
      ? "high"
      : market.yes_price_e6 <= 350_000
        ? "low"
        : "contested";

  const article = page
    ? {
        claimId: page.claim_id,
        epoch: page.epoch,
        title: claim.text,
        summary: page.summary,
        sentences: page.sentences,
        markdown: page.markdown,
        model: page.model,
        promptHash: page.prompt_hash,
        snapshotPriceE6: page.yes_price_e6,
        generatedAtMs: page.created_at,
        pageHash: page.page_hash,
      }
    : {
        claimId: claim.id,
        epoch: market.epoch,
        title: claim.text,
        summary: `On-chain Hedera market implies ${yesPct}% YES confidence (${market.status}).`,
        sentences: [
          {
            text: `Epoch ${market.epoch} market pricing (${yesPct}% YES) is synced from Hedera EVM and awaiting Gemini article synthesis.`,
            confidenceE6: market.yes_price_e6,
            band,
          },
        ],
        markdown: `Epoch ${market.epoch} market pricing (${yesPct}% YES) is synced from Hedera EVM.`,
        model: "pending-generation",
        promptHash: "",
        snapshotPriceE6: market.yes_price_e6,
        generatedAtMs: Date.now(),
        pageHash: claim.page_hash ?? "pending",
      };

  const jury = db.getJuryRuling(claim.id, claim.current_epoch);
  const ruling = jury
    ? {
        claimId: jury.claim_id,
        epoch: jury.epoch,
        finalVerdict: jury.verdict,
        attestationHash: jury.attestation_hash,
        hcsTopicId: jury.hcs_topic_id ?? undefined,
        hcsSequenceNumber: jury.hcs_sequence_number ?? undefined,
        modelVotes: jury.votes.map((v) => ({
          model: `${v.persona} (${v.model})`,
          verdict: v.vote === "Abstain" ? ("Unresolved" as const) : v.vote,
          confidence: v.confidence,
          rationale: v.reasoning,
        })),
        createdAtMs: jury.created_at,
      }
    : null;

  return { claim, market, history, article, ruling };
}

export function createPerpetuaServer(opts: {
  config: PerpetuaServiceConfig;
  db: PerpetuaDatabase;
  orchestrator?: PerpetuaOrchestrator;
  agents?: AutonomousAgentService;
}): http.Server {
  const { config, db, orchestrator, agents } = opts;
  let lastManualSyncMs = 0;
  const SYNC_COOLDOWN_MS = 3000;

  const isAuthorized = (req: IncomingMessage): boolean => {
    if (!config.adminApiToken) return true;
    return (req.headers.authorization || "") === `Bearer ${config.adminApiToken}`;
  };

  return http.createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": config.corsOrigin,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      });
      res.end();
      return;
    }

    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname;

    try {
      if (req.method === "GET" && pathname === "/health") {
        sendJson(
          res,
          200,
          {
            ok: true,
            networkId: config.networkId,
            chainId: config.chainId,
            contractAddress: config.contractAddress || null,
            hcsTopicId: config.hcsTopicId || null,
            resolverConfigured: Boolean(config.resolverPrivateKey),
            agentConfigured: Boolean(config.agentPrivateKey),
            geminiConfigured: Boolean(config.geminiApiKey),
            agentModel: config.agentModel,
            juryModel: config.juryModel,
            pageModel: config.pageModel,
            guardrails: config.guardrails,
            lastSyncMs: Number(db.getKv("last_sync_ms") || 0),
          },
          config.corsOrigin,
        );
        return;
      }

      if (req.method === "GET" && pathname === "/api/claims") {
        const configJson = db.getKv("contract_config");
        const contractConfig = configJson
          ? (JSON.parse(configJson) as ContractConfigView)
          : undefined;
        const bundles = db
          .listClaims()
          .map((claim) => buildFrontendBundle(db, claim))
          .filter((b): b is NonNullable<typeof b> => b !== null);
        sendJson(
          res,
          200,
          { bundles, config: contractConfig, total: bundles.length },
          config.corsOrigin,
        );
        return;
      }

      const claimMatch = pathname.match(/^\/api\/claims\/(\d+)$/);
      if (req.method === "GET" && claimMatch) {
        const claimId = Number(claimMatch[1]);
        const claim = db.getClaim(claimId);
        if (!claim) {
          sendJson(res, 404, { error: `Claim ${claimId} not found` }, config.corsOrigin);
          return;
        }
        const bundle = buildFrontendBundle(db, claim);
        const juryRuling = db.getJuryRuling(claimId, claim.current_epoch);
        const generatedPage = db.getLatestGeneratedPage(claimId);
        sendJson(
          res,
          200,
          { bundle, juryRuling, generatedPage },
          config.corsOrigin,
        );
        return;
      }

      const syncMatch = pathname.match(/^\/api\/claims\/(\d+)\/sync$/);
      if (req.method === "POST" && syncMatch) {
        if (!isAuthorized(req)) {
          sendJson(res, 401, { error: "Unauthorized" }, config.corsOrigin);
          return;
        }
        const now = Date.now();
        if (now - lastManualSyncMs < SYNC_COOLDOWN_MS) {
          sendJson(res, 429, { error: "Sync cooldown active" }, config.corsOrigin);
          return;
        }
        lastManualSyncMs = now;
        await readJsonBody(req).catch(() => ({}));
        if (!orchestrator) {
          sendJson(res, 503, { error: "Orchestrator unavailable" }, config.corsOrigin);
          return;
        }
        const cycle = await orchestrator.runCycle("manual-sync");
        sendJson(res, 200, cycle, config.corsOrigin);
        return;
      }

      // ---- Autonomous DeFi Agents Endpoints ----

      if (req.method === "GET" && pathname === "/api/agents/status") {
        const profiles = agents ? agents.getProfiles() : [];
        const agentsWithSpend = profiles.map((p) => ({
          ...p,
          spent24hHbar: Number(db.getAgentSpendLast24h(p.id).toFixed(4)),
          dailyLimitHbar: config.guardrails.dailyLimitHbar,
          maxTradeHbar: config.guardrails.maxTradeHbar,
          humanApprovalThresholdHbar: config.guardrails.humanApprovalThresholdHbar,
        }));
        sendJson(
          res,
          200,
          {
            networkId: config.networkId,
            hcsTopicId: config.hcsTopicId || null,
            guardrails: config.guardrails,
            agents: agentsWithSpend,
          },
          config.corsOrigin,
        );
        return;
      }

      if (req.method === "GET" && pathname === "/api/agents/decisions") {
        const limit = Number(url.searchParams.get("limit") || 40);
        const decisions = db.listAgentDecisions(
          Number.isFinite(limit) && limit > 0 ? Math.min(limit, 100) : 40,
        );
        sendJson(res, 200, { decisions }, config.corsOrigin);
        return;
      }

      if (req.method === "POST" && pathname === "/api/agents/run") {
        if (!isAuthorized(req)) {
          sendJson(res, 401, { error: "Unauthorized" }, config.corsOrigin);
          return;
        }
        if (!agents) {
          sendJson(res, 503, { error: "Agent engine unavailable" }, config.corsOrigin);
          return;
        }
        const body: Record<string, unknown> = await readJsonBody(req).catch(
          () => ({} as Record<string, unknown>),
        );
        const claimId =
          typeof body.claimId === "number" ? body.claimId : undefined;
        const maxClaims =
          typeof body.maxClaims === "number" ? body.maxClaims : 3;
        const decisions = await agents.runAgentCycle({ claimId, maxClaims });
        sendJson(res, 200, { decisions, count: decisions.length }, config.corsOrigin);
        return;
      }

      if (req.method === "GET" && pathname === "/api/agents/approvals") {
        const approvals = db.listPendingApprovals();
        sendJson(res, 200, { approvals }, config.corsOrigin);
        return;
      }

      const approveMatch = pathname.match(/^\/api\/agents\/approvals\/(\d+)\/(approve|reject)$/);
      if (req.method === "POST" && approveMatch) {
        if (!isAuthorized(req)) {
          sendJson(res, 401, { error: "Unauthorized" }, config.corsOrigin);
          return;
        }
        if (!agents) {
          sendJson(res, 503, { error: "Agent engine unavailable" }, config.corsOrigin);
          return;
        }
        const id = Number(approveMatch[1]);
        const action = approveMatch[2];
        const updated =
          action === "approve"
            ? await agents.approvePending(id)
            : await agents.rejectPending(id);
        sendJson(res, 200, { approval: updated }, config.corsOrigin);
        return;
      }

      sendJson(res, 404, { error: "Not found" }, config.corsOrigin);
    } catch (err) {
      sendJson(
        res,
        500,
        { error: err instanceof Error ? err.message : String(err) },
        config.corsOrigin,
      );
    }
  });
}
