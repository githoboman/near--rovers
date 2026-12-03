"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  Bot,
  CheckCircle2,
  ExternalLink,
  Play,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { formatPct } from "@/lib/amm";
import { hashscanTopicUrl, hashscanTxUrl, NETWORK_LABEL } from "@/lib/hedera";
import { usePerpetua } from "@/providers/PerpetuaStore";

export default function AgentsDeskPage() {
  const {
    bundles,
    config,
    agentProfiles,
    agentDecisions,
    pendingApprovals,
    runAgentCycle,
    resolvePendingApproval,
  } = usePerpetua();
  const [selectedClaimId, setSelectedClaimId] = useState<number>(bundles[0]?.claim.id ?? 1);
  const [running, setRunning] = useState(false);
  const [busyApproval, setBusyApproval] = useState<number | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleRun = async () => {
    setRunning(true);
    setStatusMsg(null);
    try {
      const results = await runAgentCycle(selectedClaimId);
      setStatusMsg(
        `Agent cycle completed: ${results.length} decision(s) evaluated & logged to Hedera HCS.`,
      );
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : "Agent cycle failed");
    } finally {
      setRunning(false);
    }
  };

  const handleApproval = async (id: number, decision: "approve" | "reject") => {
    setBusyApproval(id);
    try {
      await resolvePendingApproval(id, decision);
    } finally {
      setBusyApproval(null);
    }
  };

  const pendingList = pendingApprovals.filter((p) => p.status === "pending");

  return (
    <div style={{ maxWidth: 1120, margin: "0 auto", display: "flex", flexDirection: "column", gap: 24 }}>
      <header
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "flex-end",
          justifyContent: "space-between",
          gap: 16,
        }}
      >
        <div>
          <span className="pill" style={{ marginBottom: 10, display: "inline-flex", gap: 6 }}>
            <Bot size={12} />
            <span>Autonomous DeFi Agent Desk · {NETWORK_LABEL}</span>
          </span>
          <h1
            className="serif"
            style={{ fontSize: "clamp(26px, 3vw, 38px)", fontWeight: 400, letterSpacing: "-0.02em" }}
          >
            Competing AI Agents &amp; HCS Decision Audit Trail
          </h1>
          <p style={{ fontSize: 13.5, color: "var(--muted)", marginTop: 6, maxWidth: 680 }}>
            Gemini-powered agents evaluate live evidence against on-chain Hedera CPMM odds, enforce
            per-trade &amp; daily HBAR spending guardrails, queue large moves for human approval,
            and publish every decision immutably to Hedera Consensus Service (HCS).
          </p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <select
            className="field-input"
            style={{ width: 220, height: 36, fontSize: 12.5 }}
            value={selectedClaimId}
            onChange={(e) => setSelectedClaimId(Number(e.target.value))}
          >
            {bundles.slice(0, 12).map((b) => (
              <option key={b.claim.id} value={b.claim.id}>
                Claim #{b.claim.id} · {formatPct(b.market.yes_price_e6, 0)} YES
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 36 }}
            disabled={running}
            onClick={() => void handleRun()}
          >
            <Play size={13} />
            <span>{running ? "Running Gemini Agents..." : "Run Agent Cycle"}</span>
          </button>
        </div>
      </header>

      {statusMsg && (
        <div
          className="panel"
          style={{
            padding: "10px 14px",
            fontSize: 12.5,
            color: "var(--yes)",
            borderColor: "var(--yes-border)",
          }}
        >
          {statusMsg}
        </div>
      )}

      {/* Agent Profiles & Guardrail Telemetry */}
      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16 }}>
        {agentProfiles.map((agent) => {
          const pctUsed = Math.min(100, (agent.spent24hHbar / Math.max(0.01, agent.dailyLimitHbar)) * 100);
          return (
            <div key={agent.id} className="panel" style={{ padding: "18px 20px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Bot size={16} color="var(--accent)" />
                  <h2 style={{ fontSize: 15, fontWeight: 600 }}>{agent.name}</h2>
                </div>
                <span className="pill pill-yes" style={{ fontSize: 11 }}>
                  Active
                </span>
              </div>
              <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 6 }}>{agent.strategy}</p>

              <div
                style={{
                  marginTop: 14,
                  padding: "10px 12px",
                  borderRadius: 6,
                  background: "var(--surface-muted)",
                  border: "1px solid var(--border)",
                  display: "grid",
                  gridTemplateColumns: "repeat(3, 1fr)",
                  gap: 8,
                  fontSize: 11.5,
                }}
              >
                <div>
                  <div style={{ color: "var(--muted)" }}>Max Trade</div>
                  <div className="tabular" style={{ fontWeight: 600, marginTop: 2 }}>
                    {agent.maxTradeHbar} HBAR
                  </div>
                </div>
                <div>
                  <div style={{ color: "var(--muted)" }}>Approval Gate</div>
                  <div className="tabular" style={{ fontWeight: 600, marginTop: 2 }}>
                    &gt;{agent.humanApprovalThresholdHbar} HBAR
                  </div>
                </div>
                <div>
                  <div style={{ color: "var(--muted)" }}>24h Spend</div>
                  <div className="tabular" style={{ fontWeight: 600, marginTop: 2 }}>
                    {agent.spent24hHbar.toFixed(2)} / {agent.dailyLimitHbar} ℏ
                  </div>
                </div>
              </div>

              <div
                style={{
                  marginTop: 10,
                  height: 5,
                  borderRadius: 99,
                  background: "var(--surface-muted)",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    width: `${pctUsed}%`,
                    height: "100%",
                    background: pctUsed > 80 ? "var(--no)" : "var(--yes)",
                  }}
                />
              </div>
            </div>
          );
        })}
      </section>

      {/* Human Approval Queue for Large Moves */}
      <section className="panel" style={{ padding: "18px 20px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ShieldAlert size={15} color="var(--contested)" />
            <h2 style={{ fontSize: 15, fontWeight: 600 }}>
              Human Approval Queue ({pendingList.length} pending)
            </h2>
          </div>
          {config.hcs_topic_id && (
            <a
              href={hashscanTopicUrl(config.hcs_topic_id)}
              target="_blank"
              rel="noreferrer"
              className="tabular"
              style={{ fontSize: 12, color: "var(--accent)", display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              <span>HCS Topic {config.hcs_topic_id}</span>
              <ExternalLink size={12} />
            </a>
          )}
        </div>

        {pendingList.length === 0 ? (
          <p style={{ fontSize: 12.5, color: "var(--muted)" }}>
            No trades currently waiting for human sign-off. Run an agent cycle to test guardrail gating.
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {pendingList.map((item) => (
              <div
                key={item.id}
                style={{
                  padding: "12px 14px",
                  borderRadius: 6,
                  background: "var(--surface-muted)",
                  border: "1px solid var(--contested-border)",
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                }}
              >
                <div style={{ maxWidth: 680 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>
                    {item.agent_name} proposes{" "}
                    <span style={{ color: item.outcome === "Yes" ? "var(--yes)" : "var(--no)" }}>
                      {item.action} {item.outcome} ({item.amount_hbar} HBAR)
                    </span>{" "}
                    on{" "}
                    <Link href={`/claims/${item.claim_id}`} style={{ textDecoration: "underline" }}>
                      Claim #{item.claim_id}
                    </Link>
                  </div>
                  <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>{item.reasoning}</p>
                  <div className="tabular" style={{ fontSize: 11, color: "var(--muted-light)", marginTop: 4 }}>
                    Market {formatPct(item.market_yes_price_e6, 1)} → Fair{" "}
                    {formatPct(item.estimated_fair_yes_e6, 1)} · Confidence {item.confidence}% · Audit{" "}
                    {item.hcs_audit_ref}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-yes btn-sm"
                    disabled={busyApproval === item.id}
                    onClick={() => void handleApproval(item.id, "approve")}
                  >
                    <CheckCircle2 size={13} />
                    <span>Approve &amp; Execute</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-no btn-sm"
                    disabled={busyApproval === item.id}
                    onClick={() => void handleApproval(item.id, "reject")}
                  >
                    <XCircle size={13} />
                    <span>Reject</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Immutable HCS Decision Audit Log */}
      <section className="panel" style={{ padding: "18px 20px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
          <ShieldCheck size={15} color="var(--yes)" />
          <h2 style={{ fontSize: 15, fontWeight: 600 }}>
            Hedera Consensus Service (HCS) Decision Audit Trail
          </h2>
        </div>

        {agentDecisions.length === 0 ? (
          <p style={{ fontSize: 12.5, color: "var(--muted)" }}>
            No agent decisions logged yet. Click &ldquo;Run Agent Cycle&rdquo; above to watch Sentinel
            and Arbiter analyze live claim evidence and publish decisions to HCS.
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {agentDecisions.map((d, idx) => (
              <div
                key={`${d.id ?? idx}-${d.created_at}`}
                style={{
                  padding: "12px 14px",
                  borderRadius: 6,
                  background: "var(--surface-muted)",
                  border: "1px solid var(--border)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                    <strong>{d.agent_name}</strong>
                    <Link
                      href={`/claims/${d.claim_id}`}
                      className="tabular"
                      style={{ color: "var(--accent)", fontSize: 12 }}
                    >
                      Claim #{d.claim_id}
                    </Link>
                    <span
                      className={`pill ${
                        d.action === "BUY"
                          ? "pill-yes"
                          : d.action === "PENDING_APPROVAL"
                            ? "pill-contested"
                            : ""
                      }`}
                      style={{ fontSize: 10.5 }}
                    >
                      {d.action}
                      {d.outcome ? ` ${d.outcome}` : ""}
                      {Number(d.amount_hbar) > 0 ? ` · ${d.amount_hbar} HBAR` : ""}
                    </span>
                  </div>
                  <div className="tabular" style={{ fontSize: 11.5, color: "var(--muted)" }}>
                    Market {formatPct(d.market_yes_price_e6, 1)} vs Fair{" "}
                    {formatPct(d.estimated_fair_yes_e6, 1)} ({d.edge_bps >= 0 ? "+" : ""}
                    {(d.edge_bps / 100).toFixed(1)}% edge · {d.confidence}% conf)
                  </div>
                </div>

                <p style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.45 }}>{d.reasoning}</p>
                {d.guardrail_note && (
                  <p style={{ fontSize: 11.5, color: "var(--contested)" }}>
                    Guardrail: {d.guardrail_note}
                  </p>
                )}

                <div
                  className="tabular"
                  style={{ display: "flex", flexWrap: "wrap", gap: 12, fontSize: 11, color: "var(--muted-light)" }}
                >
                  {d.hcs_topic_id && (
                    <a
                      href={d.hcs_hashscan_url || hashscanTopicUrl(d.hcs_topic_id)}
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: "var(--accent)", display: "inline-flex", alignItems: "center", gap: 4 }}
                    >
                      <span>
                        HCS {d.hcs_topic_id}
                        {d.hcs_sequence_number ? ` #${d.hcs_sequence_number}` : ""}
                      </span>
                      <ExternalLink size={10} />
                    </a>
                  )}
                  {d.tx_hash && (
                    <a
                      href={hashscanTxUrl(d.tx_hash)}
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: "var(--yes)", display: "inline-flex", alignItems: "center", gap: 4 }}
                    >
                      <span>Tx {d.tx_hash.slice(0, 12)}…</span>
                      <ExternalLink size={10} />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
