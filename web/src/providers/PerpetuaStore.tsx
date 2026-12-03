"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { parseHbarToWei, PRICE_SCALE, quoteBuy, quoteSell, TINYBAR_TO_WEIBAR, WEI_PER_HBAR } from "@/lib/amm";
import {
  CONTRACT_ADDRESS,
  HCS_TOPIC_ID,
  MIN_SEED_LIQUIDITY_WEI,
  SERVICES_URL,
  fetchOnChainClaim,
  fetchOnChainClaims,
  fetchOnChainClaimsCount,
  fetchOnChainConfig,
  fetchOnChainMarket,
  fetchOnChainPosition,
  isLiveContractConfigured,
} from "@/lib/hedera";
import { buildSeedBundles, synthesizeArticleFromMarket } from "@/lib/seedClaims";
import { useHedera } from "@/providers/HederaProvider";
import {
  AgentDecisionRecord,
  AgentProfileStatus,
  ClaimBundle,
  ClaimView,
  ContractConfigView,
  JuryRulingRecord,
  MarketView,
  Outcome,
  PendingApprovalRecord,
  PositionView,
  Verdict,
} from "@/lib/types";

export type DataSourceMode = "demo" | "live";

export interface RedeemableEpochPosition {
  epoch: number;
  verdict: Verdict | null;
  position: PositionView;
}

function hasRedeemableShares(verdict: Verdict | null, pos: PositionView): boolean {
  if (verdict === "True") return BigInt(pos.yes_shares) > 0n;
  if (verdict === "False") return BigInt(pos.no_shares) > 0n;
  return BigInt(pos.yes_shares) > 0n || BigInt(pos.no_shares) > 0n;
}

const DEFAULT_DEMO_CONFIG: ContractConfigView = {
  owner_id: "0x000000000000000000000000000000000000dEaD",
  resolver_account_id: "0x000000000000000000000000000000000000bEEF",
  collateral_asset: "NativeHbar",
  fee_bps: 100,
  escalation_bond: ((WEI_PER_HBAR * 5n) / 10n).toString(), // 0.5 HBAR
  challenge_window_sec: 15,
  jury_cost_fund: "0",
  next_claim_id: 25,
  hcs_topic_id: HCS_TOPIC_ID || "0.0.5001234",
};

const DEMO_AGENTS: AgentProfileStatus[] = [
  {
    id: "sentinel-news-trader",
    name: "Sentinel News Trader",
    strategy: "Live Evidence Momentum & Fair-Value Arb",
    spent24hHbar: 0.45,
    dailyLimitHbar: 5.0,
    maxTradeHbar: 1.0,
    humanApprovalThresholdHbar: 0.75,
  },
  {
    id: "arbiter-contrarian",
    name: "Arbiter Contrarian",
    strategy: "Adversarial Skeptic & Overreaction Mean-Reversion",
    spent24hHbar: 0.3,
    dailyLimitHbar: 5.0,
    maxTradeHbar: 1.0,
    humanApprovalThresholdHbar: 0.75,
  },
];

interface PerpetuaContextValue {
  mode: DataSourceMode;
  setMode: (mode: DataSourceMode) => void;
  config: ContractConfigView;
  bundles: ClaimBundle[];
  positions: Record<number, PositionView>;
  redeemablePositions: Record<number, RedeemableEpochPosition[]>;
  agentProfiles: AgentProfileStatus[];
  agentDecisions: AgentDecisionRecord[];
  pendingApprovals: PendingApprovalRecord[];
  loading: boolean;
  lastError: string | null;
  getBundle: (claimId: number) => ClaimBundle | undefined;
  refreshAll: () => Promise<void>;
  refreshClaim: (claimId: number) => Promise<void>;
  refreshAgents: () => Promise<void>;
  runAgentCycle: (claimId?: number) => Promise<AgentDecisionRecord[]>;
  resolvePendingApproval: (id: number, decision: "approve" | "reject") => Promise<void>;
  executeBuy: (claimId: number, outcome: Outcome, amountHbar: string) => Promise<void>;
  executeSell: (claimId: number, outcome: Outcome, sharesWei: string) => Promise<void>;
  executeEscalate: (claimId: number, assertedOutcome?: Outcome) => Promise<void>;
  executeChallengeRuling: (claimId: number, assertedOutcome?: Outcome) => Promise<void>;
  executeCreateClaim: (input: {
    text: string;
    evidenceUris: string[];
    category: string;
    epochHours: number;
    seedHbar: string;
  }) => Promise<number>;
  runDemoJuryFlow: (claimId: number, verdict: Verdict) => void;
  fastForwardDemoChallengeWindow: (claimId: number) => void;
  executeSettle: (claimId: number) => Promise<void>;
  executeRedeem: (claimId: number, epoch?: number) => Promise<void>;
}

const PerpetuaContext = createContext<PerpetuaContextValue | null>(null);

export function PerpetuaProvider({ children }: { children: React.ReactNode }) {
  const { accountId, writeContract } = useHedera();
  const [mode, setMode] = useState<DataSourceMode>(
    isLiveContractConfigured() ? "live" : "demo",
  );
  const [config, setConfig] = useState<ContractConfigView>(DEFAULT_DEMO_CONFIG);
  const [bundles, setBundles] = useState<ClaimBundle[]>(() => buildSeedBundles());
  const [positions, setPositions] = useState<Record<number, PositionView>>({});
  const [redeemablePositions, setRedeemablePositions] = useState<
    Record<number, RedeemableEpochPosition[]>
  >({});
  const [agentProfiles, setAgentProfiles] = useState<AgentProfileStatus[]>(DEMO_AGENTS);
  const [agentDecisions, setAgentDecisions] = useState<AgentDecisionRecord[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<PendingApprovalRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [lastError, setLastError] = useState<string | null>(null);

  const refreshAgents = useCallback(async () => {
    try {
      const [statusRes, decRes, appRes] = await Promise.all([
        fetch(`${SERVICES_URL}/api/agents/status`, { signal: AbortSignal.timeout(2500) }).catch(
          () => null,
        ),
        fetch(`${SERVICES_URL}/api/agents/decisions?limit=40`, {
          signal: AbortSignal.timeout(2500),
        }).catch(() => null),
        fetch(`${SERVICES_URL}/api/agents/approvals`, {
          signal: AbortSignal.timeout(2500),
        }).catch(() => null),
      ]);
      if (statusRes?.ok) {
        const d = (await statusRes.json()) as { agents?: AgentProfileStatus[] };
        if (d.agents?.length) setAgentProfiles(d.agents);
      }
      if (decRes?.ok) {
        const d = (await decRes.json()) as { decisions?: AgentDecisionRecord[] };
        if (d.decisions) setAgentDecisions(d.decisions);
      }
      if (appRes?.ok) {
        const d = (await appRes.json()) as { approvals?: PendingApprovalRecord[] };
        if (d.approvals) setPendingApprovals(d.approvals);
      }
    } catch {
      // Keep demo/local agent state when backend is offline
    }
  }, []);

  const loadFromServicesOrChain = useCallback(async () => {
    if (mode !== "live") {
      setConfig(DEFAULT_DEMO_CONFIG);
      return;
    }
    setLoading(true);
    setLastError(null);
    try {
      const svcRes = await fetch(`${SERVICES_URL}/api/claims`, {
        signal: AbortSignal.timeout(2500),
      }).catch(() => null);
      if (svcRes && svcRes.ok) {
        const payload = (await svcRes.json()) as {
          bundles?: ClaimBundle[];
          config?: ContractConfigView;
        };
        if (payload.config) setConfig(payload.config);
        if (payload.bundles && payload.bundles.length > 0) {
          setBundles(payload.bundles);
          return;
        }
      }

      if (!isLiveContractConfigured()) {
        setLastError(
          "NEXT_PUBLIC_CONTRACT_ADDRESS not configured; switch to Demo Ledger or set web/.env.local.",
        );
        return;
      }

      const [liveConfig, totalCount] = await Promise.all([
        fetchOnChainConfig(),
        fetchOnChainClaimsCount(),
      ]);
      setConfig(liveConfig);

      const pageSize = 50;
      const claims: ClaimView[] = [];
      for (let offset = 0; offset < totalCount; offset += pageSize) {
        const page = await fetchOnChainClaims(offset, pageSize);
        claims.push(...page);
        if (page.length < pageSize) break;
      }

      if (claims.length === 0) {
        setBundles([]);
        return;
      }

      const loaded = await Promise.all(
        claims.map(async (claim: ClaimView) => {
          const market = await fetchOnChainMarket(claim.id, claim.current_epoch);
          if (!market) return null;
          const article = synthesizeArticleFromMarket(claim, market, null);
          const bundle: ClaimBundle = {
            claim,
            market,
            history: [
              {
                timestampMs: Number(market.opened_at) * 1000,
                yesPriceE6: 500_000,
                eventLabel: `Epoch ${market.epoch} opened`,
              },
              {
                timestampMs: Date.now(),
                yesPriceE6: market.yes_price_e6,
              },
            ],
            article,
            ruling: market.verdict
              ? {
                  claimId: claim.id,
                  epoch: market.epoch,
                  finalVerdict: market.verdict,
                  attestationHash: market.attestation_hash ?? "",
                  modelVotes: [],
                  createdAtMs: Number(market.ruled_at ?? "0") * 1000,
                }
              : null,
          };
          return bundle;
        }),
      );
      setBundles(loaded.filter((b): b is ClaimBundle => b !== null));
    } catch (e) {
      setLastError(
        e instanceof Error
          ? `Live Hedera fetch failed (${e.message}). Switch to Demo Ledger or verify ${CONTRACT_ADDRESS}.`
          : "Live Hedera fetch failed",
      );
    } finally {
      setLoading(false);
    }
  }, [mode]);

  useEffect(() => {
    void loadFromServicesOrChain();
    void refreshAgents();
  }, [loadFromServicesOrChain, refreshAgents]);

  const refreshClaim = useCallback(
    async (claimId: number) => {
      if (mode !== "live") return;
      try {
        let activeEpoch: number | undefined;
        const svcRes = await fetch(`${SERVICES_URL}/api/claims/${claimId}`, {
          signal: AbortSignal.timeout(2500),
        }).catch(() => null);
        if (svcRes && svcRes.ok) {
          const payload = (await svcRes.json()) as { bundle?: ClaimBundle };
          if (payload.bundle) {
            activeEpoch = payload.bundle.claim.current_epoch;
            setBundles((prev) =>
              prev.map((b) => (b.claim.id === claimId ? payload.bundle! : b)),
            );
          }
        } else if (isLiveContractConfigured()) {
          const freshClaim = await fetchOnChainClaim(claimId);
          if (freshClaim) {
            activeEpoch = freshClaim.current_epoch;
            const freshMarket = await fetchOnChainMarket(claimId, freshClaim.current_epoch);
            if (freshMarket) {
              setBundles((prev) =>
                prev.map((b) =>
                  b.claim.id === claimId
                    ? {
                        ...b,
                        claim: freshClaim,
                        market: freshMarket,
                        article: synthesizeArticleFromMarket(freshClaim, freshMarket, b.ruling),
                      }
                    : b,
                ),
              );
            }
          }
        }

        if (isLiveContractConfigured() && accountId) {
          if (activeEpoch === undefined) {
            const freshClaim = await fetchOnChainClaim(claimId).catch(() => null);
            activeEpoch = freshClaim?.current_epoch;
          }
          const epNow = activeEpoch ?? 1;
          const pos = await fetchOnChainPosition(claimId, accountId, epNow);
          setPositions((prev) => ({ ...prev, [claimId]: pos }));

          const scanEpochs: number[] = [];
          for (let ep = epNow; ep >= Math.max(1, epNow - 5); ep -= 1) {
            scanEpochs.push(ep);
          }
          const checks = await Promise.all(
            scanEpochs.map(async (ep) => {
              const [m, p] = await Promise.all([
                fetchOnChainMarket(claimId, ep).catch(() => null),
                ep === epNow
                  ? Promise.resolve(pos)
                  : fetchOnChainPosition(claimId, accountId, ep).catch(() => null),
              ]);
              if (!m || !p || m.status !== "Settled" || !hasRedeemableShares(m.verdict, p)) {
                return null;
              }
              return { epoch: ep, verdict: m.verdict, position: p } as RedeemableEpochPosition;
            }),
          );
          setRedeemablePositions((prev) => ({
            ...prev,
            [claimId]: checks.filter((r): r is RedeemableEpochPosition => r !== null),
          }));
        }
      } catch {
        // Ignore transient RPC error
      }
    },
    [mode, accountId],
  );

  const getBundle = useCallback(
    (claimId: number) => bundles.find((b) => b.claim.id === claimId),
    [bundles],
  );

  const executeBuy = useCallback(
    async (claimId: number, outcome: Outcome, amountHbar: string) => {
      setLastError(null);
      const target = bundles.find((b) => b.claim.id === claimId);
      if (!target) throw new Error("Claim not found");

      const depositWei = parseHbarToWei(amountHbar);
      if (depositWei <= 0n) throw new Error("Enter a valid positive HBAR amount");

      const q = quoteBuy(
        BigInt(target.market.yes_reserve),
        BigInt(target.market.no_reserve),
        depositWei,
        outcome,
        target.market.fee_bps,
      );
      if (!q) throw new Error("Trade exceeds reserve floor or invalid quote");

      if (mode === "live" && isLiveContractConfigured()) {
        const minShares = (q.sharesOut * 98n) / 100n;
        await writeContract({
          functionName: "buy",
          args: [BigInt(claimId), outcome === "No" ? 1 : 0, minShares > 0n ? minShares : 1n],
          value: depositWei * TINYBAR_TO_WEIBAR,
        });
        await loadFromServicesOrChain();
        await refreshClaim(claimId);
        return;
      }

      setBundles((prev) =>
        prev.map((b) => {
          if (b.claim.id !== claimId) return b;
          const nextMarket: MarketView = {
            ...b.market,
            yes_reserve: q.newYesReserve.toString(),
            no_reserve: q.newNoReserve.toString(),
            collateral_vault: (BigInt(b.market.collateral_vault) + q.netCollateral).toString(),
            outstanding_yes:
              outcome === "Yes"
                ? (BigInt(b.market.outstanding_yes) + q.sharesOut).toString()
                : b.market.outstanding_yes,
            outstanding_no:
              outcome === "No"
                ? (BigInt(b.market.outstanding_no) + q.sharesOut).toString()
                : b.market.outstanding_no,
            fee_pool: (BigInt(b.market.fee_pool) + q.fee).toString(),
            yes_price_e6: q.postYesPriceE6,
            no_price_e6: q.postNoPriceE6,
          };
          const nextArticle = synthesizeArticleFromMarket(b.claim, nextMarket, b.ruling);
          const nextClaim: ClaimView = {
            ...b.claim,
            page_hash: nextArticle.pageHash,
            page_hash_updated_at: Math.floor(Date.now() / 1000).toString(),
          };
          return {
            ...b,
            claim: nextClaim,
            market: nextMarket,
            article: nextArticle,
            history: [
              ...b.history,
              {
                timestampMs: Date.now(),
                yesPriceE6: q.postYesPriceE6,
                trader: accountId || "0xDemoTrader",
                eventLabel: `Bought ${outcome} (${amountHbar} HBAR)`,
              },
            ],
          };
        }),
      );

      setPositions((prev) => {
        const cur = prev[claimId] ?? {
          claim_id: claimId,
          epoch: target.market.epoch,
          account_id: accountId || "0xDemoTrader",
          yes_shares: "0",
          no_shares: "0",
        };
        return {
          ...prev,
          [claimId]: {
            ...cur,
            yes_shares:
              outcome === "Yes"
                ? (BigInt(cur.yes_shares) + q.sharesOut).toString()
                : cur.yes_shares,
            no_shares:
              outcome === "No"
                ? (BigInt(cur.no_shares) + q.sharesOut).toString()
                : cur.no_shares,
          },
        };
      });
    },
    [bundles, mode, writeContract, loadFromServicesOrChain, refreshClaim, accountId],
  );

  const executeSell = useCallback(
    async (claimId: number, outcome: Outcome, sharesWei: string) => {
      setLastError(null);
      const target = bundles.find((b) => b.claim.id === claimId);
      if (!target) throw new Error("Claim not found");
      const shares = BigInt(sharesWei);
      if (shares <= 0n) throw new Error("Shares must be positive");

      const q = quoteSell(
        BigInt(target.market.yes_reserve),
        BigInt(target.market.no_reserve),
        shares,
        outcome,
        target.market.fee_bps,
      );
      if (!q) throw new Error("Sell quote exceeds pool limits");

      if (mode === "live" && isLiveContractConfigured()) {
        const minOut = (q.netCollateral * 98n) / 100n;
        await writeContract({
          functionName: "sell",
          args: [BigInt(claimId), outcome === "No" ? 1 : 0, shares, minOut],
        });
        await loadFromServicesOrChain();
        await refreshClaim(claimId);
        return;
      }

      const pos = positions[claimId];
      if (!pos) throw new Error("No demo shares held to sell");
      const avail = outcome === "Yes" ? BigInt(pos.yes_shares) : BigInt(pos.no_shares);
      if (avail < shares) throw new Error("Insufficient demo shares");

      setBundles((prev) =>
        prev.map((b) => {
          if (b.claim.id !== claimId) return b;
          const nextMarket: MarketView = {
            ...b.market,
            yes_reserve: q.newYesReserve.toString(),
            no_reserve: q.newNoReserve.toString(),
            collateral_vault: (BigInt(b.market.collateral_vault) - q.grossCollateral).toString(),
            outstanding_yes:
              outcome === "Yes"
                ? (BigInt(b.market.outstanding_yes) - shares).toString()
                : b.market.outstanding_yes,
            outstanding_no:
              outcome === "No"
                ? (BigInt(b.market.outstanding_no) - shares).toString()
                : b.market.outstanding_no,
            fee_pool: (BigInt(b.market.fee_pool) + q.fee).toString(),
            yes_price_e6: q.postYesPriceE6,
            no_price_e6: q.postNoPriceE6,
          };
          const nextArticle = synthesizeArticleFromMarket(b.claim, nextMarket, b.ruling);
          return {
            ...b,
            claim: { ...b.claim, page_hash: nextArticle.pageHash },
            market: nextMarket,
            article: nextArticle,
            history: [
              ...b.history,
              {
                timestampMs: Date.now(),
                yesPriceE6: q.postYesPriceE6,
                trader: accountId || "0xDemoTrader",
                eventLabel: `Sold ${outcome}`,
              },
            ],
          };
        }),
      );

      setPositions((prev) => {
        const cur = prev[claimId]!;
        return {
          ...prev,
          [claimId]: {
            ...cur,
            yes_shares:
              outcome === "Yes" ? (BigInt(cur.yes_shares) - shares).toString() : cur.yes_shares,
            no_shares:
              outcome === "No" ? (BigInt(cur.no_shares) - shares).toString() : cur.no_shares,
          },
        };
      });
    },
    [bundles, mode, writeContract, loadFromServicesOrChain, refreshClaim, positions, accountId],
  );

  const executeEscalate = useCallback(
    async (claimId: number, assertedOutcome?: Outcome) => {
      setLastError(null);
      const bond = BigInt(config.escalation_bond);
      if (mode === "live" && isLiveContractConfigured()) {
        await writeContract({
          functionName: "escalate",
          args: [
            BigInt(claimId),
            assertedOutcome !== undefined,
            assertedOutcome === "No" ? 1 : 0,
          ],
          value: bond * TINYBAR_TO_WEIBAR,
        });
        await loadFromServicesOrChain();
        await refreshClaim(claimId);
        return;
      }

      setBundles((prev) =>
        prev.map((b) => {
          if (b.claim.id !== claimId) return b;
          const side: Outcome =
            assertedOutcome ?? (b.market.yes_price_e6 >= 500_000 ? "No" : "Yes");
          const nextMarket: MarketView = {
            ...b.market,
            status: "Escalated",
            challenger: accountId || "0xChallenger",
            challenger_side: side,
            challenger_bond: config.escalation_bond,
            escalated_at: Math.floor(Date.now() / 1000).toString(),
            snap_yes_price_e6: b.market.yes_price_e6,
          };
          const nextClaim: ClaimView = { ...b.claim, status: "Escalated" };
          return {
            ...b,
            claim: nextClaim,
            market: nextMarket,
            article: synthesizeArticleFromMarket(nextClaim, nextMarket, b.ruling),
            history: [
              ...b.history,
              {
                timestampMs: Date.now(),
                yesPriceE6: b.market.yes_price_e6,
                eventLabel: `Escalated (asserted ${side})`,
              },
            ],
          };
        }),
      );
    },
    [config.escalation_bond, mode, writeContract, loadFromServicesOrChain, refreshClaim, accountId],
  );

  const executeChallengeRuling = useCallback(
    async (claimId: number, assertedOutcome?: Outcome) => {
      setLastError(null);
      const minCounterBond = BigInt(config.escalation_bond) * 2n;
      if (mode === "live" && isLiveContractConfigured()) {
        await writeContract({
          functionName: "challengeRuling",
          args: [
            BigInt(claimId),
            assertedOutcome !== undefined,
            assertedOutcome === "No" ? 1 : 0,
          ],
          value: minCounterBond * TINYBAR_TO_WEIBAR,
        });
        await loadFromServicesOrChain();
        await refreshClaim(claimId);
        return;
      }

      setBundles((prev) =>
        prev.map((b) => {
          if (b.claim.id !== claimId || b.market.status !== "Ruled") return b;
          const side = assertedOutcome ?? (b.market.verdict === "True" ? "No" : "Yes");
          const nextMarket: MarketView = {
            ...b.market,
            status: "Escalated",
            counter_challenger: accountId || "0xCounterChallenger",
            counter_side: side,
            counter_bond: minCounterBond.toString(),
            verdict: null,
            attestation_hash: null,
            ruled_at: null,
            challenge_deadline: null,
          };
          const nextClaim: ClaimView = { ...b.claim, status: "Escalated" };
          return {
            ...b,
            claim: nextClaim,
            market: nextMarket,
            article: synthesizeArticleFromMarket(nextClaim, nextMarket, null),
            history: [
              ...b.history,
              {
                timestampMs: Date.now(),
                yesPriceE6: b.market.yes_price_e6,
                eventLabel: `Counter-challenged (${side})`,
              },
            ],
          };
        }),
      );
    },
    [config.escalation_bond, mode, writeContract, loadFromServicesOrChain, refreshClaim, accountId],
  );

  const runDemoJuryFlow = useCallback(
    (claimId: number, verdict: Verdict) => {
      setBundles((prev) =>
        prev.map((b) => {
          if (b.claim.id !== claimId) return b;
          const personas = [
            "Evidence Auditor (gemini-2.5-flash)",
            "Adversarial Skeptic (gemini-2.5-flash)",
            "Synthesis Arbiter (gemini-2.5-flash)",
          ];
          const ruling: JuryRulingRecord = {
            claimId,
            epoch: b.market.epoch,
            finalVerdict: verdict,
            attestationHash: `hcs:${config.hcs_topic_id || "0.0.5001234"}:${claimId * 10 + b.market.epoch}`,
            hcsTopicId: config.hcs_topic_id || "0.0.5001234",
            hcsSequenceNumber: String(claimId * 10 + b.market.epoch),
            createdAtMs: Date.now(),
            modelVotes: personas.map((model, idx) => ({
              model,
              verdict,
              confidence: verdict === "Unresolved" ? 51 : 90 - idx * 3,
              rationale:
                verdict === "True"
                  ? "Gemini juror corroborated cited Hedera/protocol documentation."
                  : verdict === "False"
                    ? "Gemini juror found primary evidence contradicts the claim."
                    : "Sources conflict; supermajority returned Unresolved.",
            })),
          };
          const deadlineSec = Math.floor(Date.now() / 1000) + config.challenge_window_sec;
          const nextMarket: MarketView = {
            ...b.market,
            status: "Ruled",
            verdict,
            attestation_hash: ruling.attestationHash,
            ruled_at: Math.floor(Date.now() / 1000).toString(),
            challenge_deadline: deadlineSec.toString(),
          };
          const nextClaim: ClaimView = { ...b.claim, status: "Ruled" };
          return {
            ...b,
            claim: nextClaim,
            market: nextMarket,
            ruling,
            article: synthesizeArticleFromMarket(nextClaim, nextMarket, ruling),
            history: [
              ...b.history,
              {
                timestampMs: Date.now(),
                yesPriceE6: b.market.yes_price_e6,
                eventLabel: `Gemini Jury ruled ${verdict} (HCS)`,
              },
            ],
          };
        }),
      );
    },
    [config.challenge_window_sec, config.hcs_topic_id],
  );

  const fastForwardDemoChallengeWindow = useCallback((claimId: number) => {
    setBundles((prev) =>
      prev.map((b) => {
        if (b.claim.id !== claimId || b.market.status !== "Ruled") return b;
        return {
          ...b,
          market: {
            ...b.market,
            challenge_deadline: (Math.floor(Date.now() / 1000) - 5).toString(),
          },
        };
      }),
    );
  }, []);

  const executeSettle = useCallback(
    async (claimId: number) => {
      if (mode === "live" && isLiveContractConfigured()) {
        await writeContract({
          functionName: "settle",
          args: [BigInt(claimId)],
        });
        await loadFromServicesOrChain();
        await refreshClaim(claimId);
        return;
      }

      const targetBundle = bundles.find((b) => b.claim.id === claimId);
      const curPos = positions[claimId];
      if (targetBundle && curPos && hasRedeemableShares(targetBundle.market.verdict, curPos)) {
        setRedeemablePositions((prev) => ({
          ...prev,
          [claimId]: [
            {
              epoch: targetBundle.market.epoch,
              verdict: targetBundle.market.verdict,
              position: curPos,
            },
            ...(prev[claimId] ?? []).filter((r) => r.epoch !== targetBundle.market.epoch),
          ],
        }));
        setPositions((prev) => {
          const next = { ...prev };
          delete next[claimId];
          return next;
        });
      }

      setBundles((prev) =>
        prev.map((b) => {
          if (b.claim.id !== claimId) return b;
          const m = b.market;
          const vault = BigInt(m.collateral_vault);
          const outYes = BigInt(m.outstanding_yes);
          const outNo = BigInt(m.outstanding_no);
          const feePool = BigInt(m.fee_pool);

          let liability = 0n;
          if (m.verdict === "True") liability = outYes;
          else if (m.verdict === "False") liability = outNo;
          else {
            const pYes = BigInt(m.snap_yes_price_e6 ?? m.yes_price_e6);
            const pNo = PRICE_SCALE - pYes;
            liability = (outYes * pYes) / PRICE_SCALE + (outNo * pNo) / PRICE_SCALE;
          }

          const challengerWon =
            (m.verdict === "True" && m.challenger_side === "Yes") ||
            (m.verdict === "False" && m.challenger_side === "No");
          const reward = challengerWon ? (feePool * 5000n) / 10000n : 0n;
          const retainedVault = vault > liability ? vault - liability : 0n;
          const nextSeed = retainedVault + (feePool - reward);
          const seedReserve = (nextSeed > 0n ? nextSeed : WEI_PER_HBAR).toString();

          const nextEpoch = m.epoch + 1;
          const nextMarket: MarketView = {
            ...m,
            epoch: nextEpoch,
            yes_reserve: seedReserve,
            no_reserve: seedReserve,
            collateral_vault: seedReserve,
            outstanding_yes: "0",
            outstanding_no: "0",
            fee_pool: "0",
            yes_price_e6: 500_000,
            no_price_e6: 500_000,
            status: "Open",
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
            retained_liquidity: seedReserve,
          };
          const nextClaim: ClaimView = {
            ...b.claim,
            current_epoch: nextEpoch,
            status: "Open",
          };
          return {
            ...b,
            claim: nextClaim,
            market: nextMarket,
            ruling: b.ruling,
            article: synthesizeArticleFromMarket(nextClaim, nextMarket, b.ruling),
            history: [
              ...b.history,
              {
                timestampMs: Date.now(),
                yesPriceE6: 500_000,
                eventLabel: `Settled -> Epoch ${nextEpoch} opened`,
              },
            ],
          };
        }),
      );
    },
    [mode, bundles, positions, writeContract, loadFromServicesOrChain, refreshClaim],
  );

  const executeRedeem = useCallback(
    async (claimId: number, epoch?: number) => {
      if (mode === "live" && isLiveContractConfigured()) {
        await writeContract({
          functionName: "redeem",
          args: [BigInt(claimId), BigInt(epoch ?? 0)],
        });
        await refreshClaim(claimId);
        return;
      }
      setRedeemablePositions((prev) => ({
        ...prev,
        [claimId]:
          epoch !== undefined
            ? (prev[claimId] ?? []).filter((r) => r.epoch !== epoch)
            : [],
      }));
      setPositions((prev) => {
        const cur = prev[claimId];
        if (!cur || epoch === undefined || cur.epoch === epoch) {
          const next = { ...prev };
          delete next[claimId];
          return next;
        }
        return prev;
      });
    },
    [mode, writeContract, refreshClaim],
  );

  const executeCreateClaim = useCallback(
    async (input: {
      text: string;
      evidenceUris: string[];
      category: string;
      epochHours: number;
      seedHbar: string;
    }) => {
      const trimmedText = input.text.trim();
      if (!trimmedText || trimmedText.length > 1024) {
        throw new Error("Claim text must be between 1 and 1024 characters.");
      }
      if (input.evidenceUris.length > 10) {
        throw new Error("At most 10 evidence URIs are allowed.");
      }
      const seedWei = parseHbarToWei(input.seedHbar);
      if (seedWei < MIN_SEED_LIQUIDITY_WEI) {
        throw new Error("Attach at least 0.01 HBAR to seed the initial AMM reserves.");
      }
      const epochLengthSec = Math.max(1, input.epochHours) * 3600;

      if (mode === "live" && isLiveContractConfigured()) {
        await writeContract({
          functionName: "createClaim",
          args: [trimmedText, input.evidenceUris, input.category, BigInt(epochLengthSec)],
          value: seedWei * TINYBAR_TO_WEIBAR,
        });
        await loadFromServicesOrChain();
        return await fetchOnChainClaimsCount().catch(() => bundles.length + 1);
      }

      const nextId = bundles.reduce((m, b) => Math.max(m, b.claim.id), 0) + 1;
      const nowSec = Math.floor(Date.now() / 1000);
      const claim: ClaimView = {
        id: nextId,
        creator: accountId || "0xDemoCreator",
        text: trimmedText,
        text_hash: `demo_${nextId}`,
        evidence_uris: input.evidenceUris,
        category: input.category,
        epoch_length: String(epochLengthSec),
        current_epoch: 1,
        status: "Open",
        page_hash: null,
        page_hash_updated_at: null,
        created_at: String(nowSec),
      };
      const market: MarketView = {
        claim_id: nextId,
        epoch: 1,
        yes_reserve: seedWei.toString(),
        no_reserve: seedWei.toString(),
        collateral_vault: seedWei.toString(),
        outstanding_yes: "0",
        outstanding_no: "0",
        fee_pool: "0",
        fee_bps: config.fee_bps,
        opened_at: String(nowSec),
        epoch_end: String(nowSec + epochLengthSec),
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
      const article = synthesizeArticleFromMarket(claim, market, null);
      claim.page_hash = article.pageHash;
      const newBundle: ClaimBundle = {
        claim,
        market,
        history: [{ timestampMs: Date.now(), yesPriceE6: 500_000, eventLabel: "Epoch 1 seeded" }],
        article,
        ruling: null,
      };
      setBundles((prev) => [newBundle, ...prev]);
      return nextId;
    },
    [mode, writeContract, loadFromServicesOrChain, bundles, accountId, config.fee_bps],
  );

  const runAgentCycle = useCallback(
    async (claimId?: number): Promise<AgentDecisionRecord[]> => {
      // Try live Hedera services backend first
      try {
        const res = await fetch(`${SERVICES_URL}/api/agents/run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(claimId ? { claimId } : { maxClaims: 3 }),
          signal: AbortSignal.timeout(15000),
        });
        if (res.ok) {
          const data = (await res.json()) as { decisions: AgentDecisionRecord[] };
          await refreshAgents();
          await loadFromServicesOrChain();
          return data.decisions;
        }
      } catch {
        // Fall through to interactive demo agent simulation
      }

      const target =
        (claimId ? bundles.find((b) => b.claim.id === claimId) : bundles[0]) ?? bundles[0];
      if (!target) return [];

      const now = Date.now();
      const mYes = target.market.yes_price_e6;
      const sentinelFair = Math.min(920_000, mYes + 160_000);
      const arbiterFair = Math.max(120_000, mYes - 140_000);

      const simDecisions: AgentDecisionRecord[] = [
        {
          id: now,
          agent_id: "sentinel-news-trader",
          agent_name: "Sentinel News Trader",
          strategy: "Live Evidence Momentum & Fair-Value Arb",
          claim_id: target.claim.id,
          epoch: target.market.epoch,
          market_yes_price_e6: mYes,
          estimated_fair_yes_e6: sentinelFair,
          edge_bps: Math.round((sentinelFair - mYes) / 100),
          confidence: 86,
          action: "BUY",
          outcome: "Yes",
          amount_hbar: "0.350",
          reasoning:
            "Gemini verified cited documentation; market odds underprice YES by +16%. Executing Kelly-capped 0.35 HBAR buy within guardrails.",
          evidence_summary: target.claim.evidence_uris[0] || "Primary claim documentation",
          guardrail_note: null,
          tx_hash: null,
          hcs_topic_id: config.hcs_topic_id || "0.0.5001234",
          hcs_sequence_number: String(Math.floor(now / 1000) % 10000),
          hcs_hashscan_url: `https://hashscan.io/testnet/topic/${config.hcs_topic_id || "0.0.5001234"}`,
          created_at: now,
        },
        {
          id: now + 1,
          agent_id: "arbiter-contrarian",
          agent_name: "Arbiter Contrarian",
          strategy: "Adversarial Skeptic & Overreaction Mean-Reversion",
          claim_id: target.claim.id,
          epoch: target.market.epoch,
          market_yes_price_e6: mYes,
          estimated_fair_yes_e6: arbiterFair,
          edge_bps: Math.round((arbiterFair - mYes) / 100),
          confidence: 78,
          action: "PENDING_APPROVAL",
          outcome: "No",
          amount_hbar: "0.850",
          reasoning:
            "Detected potential overreaction on YES momentum; recommending 0.85 HBAR contrarian NO hedge. Queued for human approval (>0.75 HBAR threshold).",
          evidence_summary: target.claim.evidence_uris[0] || "Primary claim documentation",
          guardrail_note: "Trade size 0.85 HBAR exceeds 0.75 HBAR auto-execute threshold.",
          tx_hash: null,
          hcs_topic_id: config.hcs_topic_id || "0.0.5001234",
          hcs_sequence_number: String((Math.floor(now / 1000) % 10000) + 1),
          hcs_hashscan_url: `https://hashscan.io/testnet/topic/${config.hcs_topic_id || "0.0.5001234"}`,
          created_at: now + 1,
        },
      ];

      await executeBuy(target.claim.id, "Yes", "0.35");
      setAgentDecisions((prev) => [...simDecisions, ...prev]);
      setPendingApprovals((prev) => [
        {
          id: now + 1,
          agent_id: "arbiter-contrarian",
          agent_name: "Arbiter Contrarian",
          claim_id: target.claim.id,
          epoch: target.market.epoch,
          action: "BUY",
          outcome: "No",
          amount_hbar: "0.850",
          estimated_fair_yes_e6: arbiterFair,
          market_yes_price_e6: mYes,
          confidence: 78,
          reasoning: simDecisions[1].reasoning,
          hcs_audit_ref: `hcs:${config.hcs_topic_id || "0.0.5001234"}:${simDecisions[1].hcs_sequence_number}`,
          status: "pending",
          tx_hash: null,
          created_at: now + 1,
          resolved_at: null,
        },
        ...prev,
      ]);
      return simDecisions;
    },
    [bundles, config.hcs_topic_id, executeBuy, loadFromServicesOrChain, refreshAgents],
  );

  const resolvePendingApproval = useCallback(
    async (id: number, decision: "approve" | "reject") => {
      try {
        const res = await fetch(`${SERVICES_URL}/api/agents/approvals/${id}/${decision}`, {
          method: "POST",
          signal: AbortSignal.timeout(10000),
        });
        if (res.ok) {
          await refreshAgents();
          await loadFromServicesOrChain();
          return;
        }
      } catch {
        // Fallback to demo state update
      }

      const item = pendingApprovals.find((a) => a.id === id);
      if (item && decision === "approve") {
        await executeBuy(item.claim_id, item.outcome, item.amount_hbar);
      }
      setPendingApprovals((prev) =>
        prev.map((a) =>
          a.id === id
            ? { ...a, status: decision === "approve" ? "executed" : "rejected", resolved_at: Date.now() }
            : a,
        ),
      );
    },
    [executeBuy, loadFromServicesOrChain, pendingApprovals, refreshAgents],
  );

  return (
    <PerpetuaContext.Provider
      value={{
        mode,
        setMode,
        config,
        bundles,
        positions,
        redeemablePositions,
        agentProfiles,
        agentDecisions,
        pendingApprovals,
        loading,
        lastError,
        getBundle,
        refreshAll: loadFromServicesOrChain,
        refreshClaim,
        refreshAgents,
        runAgentCycle,
        resolvePendingApproval,
        executeBuy,
        executeSell,
        executeEscalate,
        executeChallengeRuling,
        executeCreateClaim,
        runDemoJuryFlow,
        fastForwardDemoChallengeWindow,
        executeSettle,
        executeRedeem,
      }}
    >
      {children}
    </PerpetuaContext.Provider>
  );
}

export function usePerpetua() {
  const ctx = useContext(PerpetuaContext);
  if (!ctx) throw new Error("usePerpetua must be used inside PerpetuaProvider");
  return ctx;
}
