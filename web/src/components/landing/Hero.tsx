"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, Bot, ShieldCheck, Zap } from "lucide-react";
import { formatHbar, formatPct } from "@/lib/amm";
import { OrbitalNetwork } from "@/components/landing/OrbitalNetwork";
import { ProbabilityBar } from "@/components/ProbabilityBar";
import { usePerpetua } from "@/providers/PerpetuaStore";

const LEGEND = [
  ["01", "Evidence"],
  ["02", "Hedera AMM"],
  ["03", "Gemini Agents & Jury"],
  ["04", "HCS Settlement"],
] as const;

export function Hero() {
  const { bundles, agentProfiles, config } = usePerpetua();
  const topClaim = bundles[0];

  return (
    <section className="hero" aria-labelledby="hero-title">
      <OrbitalNetwork className="hero-canvas" />
      <div className="hero-grid-overlay" aria-hidden="true" />
      <div className="hero-vignette" aria-hidden="true" />

      <div className="hero-inner">
        <div className="hero-split">
          <div className="hero-copy">
            <div
              className="pill tabular"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                padding: "5px 12px",
                background: "rgba(37, 99, 235, 0.14)",
                border: "1px solid rgba(96, 165, 250, 0.4)",
                color: "#93c5fd",
                fontSize: 11,
                letterSpacing: "0.08em",
                textTransform: "uppercase",
              }}
            >
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: "50%",
                  background: "#60a5fa",
                  boxShadow: "0 0 10px #3b82f6",
                }}
              />
              <span>Hedera EVM · HCS Audit Trail · Gemini AI</span>
            </div>

            <h1 id="hero-title" className="hero-title">
              Truth, priced in real&nbsp;time<span className="dot">.</span>
            </h1>

            <p className="hero-lede" style={{ color: "var(--silver)" }}>
              An autonomous prediction-market encyclopedia on Hedera. Competing Gemini DeFi agents
              trade live factual claims under on-chain spending guardrails, anchoring every decision
              and jury ruling to Hedera Consensus Service.
            </p>

            <div className="hero-actions">
              <Link href="/encyclopedia" className="btn btn-primary btn-lg">
                <span>Launch Claim Registry</span>
                <ArrowRight size={16} className="arrow" aria-hidden="true" />
              </Link>
              <Link href="/agents" className="btn btn-ghost btn-lg">
                <Bot size={15} aria-hidden="true" />
                <span>AI Agent Desk</span>
              </Link>
            </div>
          </div>

          {/* Live Telemetry Card — Blue / Black / Silver / White */}
          <div className="hero-live-card">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                paddingBottom: 14,
                borderBottom: "1px solid rgba(203, 213, 225, 0.14)",
                marginBottom: 16,
              }}
            >
              <span className="eyebrow" style={{ color: "var(--silver)" }}>
                Live Protocol Telemetry
              </span>
              <span
                className="tabular"
                style={{
                  fontSize: 11,
                  color: "#60a5fa",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                }}
              >
                <ShieldCheck size={12} />
                <span>HCS {config.hcs_topic_id || "0.0.5001234"}</span>
              </span>
            </div>

            {topClaim ? (
              <div>
                <div
                  className="tabular"
                  style={{
                    fontSize: 11,
                    color: "var(--muted)",
                    textTransform: "uppercase",
                    letterSpacing: "0.08em",
                    marginBottom: 8,
                  }}
                >
                  Active Market · Claim #{topClaim.claim.id} · Epoch #{topClaim.market.epoch}
                </div>
                <Link
                  href={`/claims/${topClaim.claim.id}`}
                  style={{
                    display: "block",
                    fontSize: 16.5,
                    fontWeight: 600,
                    lineHeight: 1.35,
                    color: "#ffffff",
                    marginBottom: 16,
                  }}
                >
                  {topClaim.claim.text}
                </Link>

                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "baseline",
                    marginBottom: 8,
                  }}
                >
                  <span
                    className="tabular"
                    style={{ fontSize: 28, fontWeight: 700, color: "#60a5fa", letterSpacing: "-0.02em" }}
                  >
                    {formatPct(topClaim.market.yes_price_e6, 1)}{" "}
                    <span style={{ fontSize: 12, fontWeight: 500, color: "var(--silver)" }}>YES</span>
                  </span>
                  <span className="tabular" style={{ fontSize: 12, color: "var(--silver)" }}>
                    {formatHbar(topClaim.market.collateral_vault, 2)} ℏ pooled
                  </span>
                </div>

                <ProbabilityBar yesPriceE6={topClaim.market.yes_price_e6} size="lg" />

                <div
                  style={{
                    marginTop: 18,
                    paddingTop: 14,
                    borderTop: "1px solid rgba(203, 213, 225, 0.12)",
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: 10,
                  }}
                >
                  <div
                    style={{
                      padding: "10px 12px",
                      background: "rgba(37, 99, 235, 0.08)",
                      border: "1px solid rgba(59, 130, 246, 0.24)",
                      borderRadius: 4,
                    }}
                  >
                    <div className="eyebrow" style={{ fontSize: 10, color: "#93c5fd" }}>
                      Active Agents
                    </div>
                    <div className="tabular" style={{ fontSize: 15, fontWeight: 600, color: "#fff", marginTop: 4 }}>
                      {agentProfiles.length} Autonomous
                    </div>
                  </div>
                  <div
                    style={{
                      padding: "10px 12px",
                      background: "rgba(203, 213, 225, 0.05)",
                      border: "1px solid rgba(203, 213, 225, 0.18)",
                      borderRadius: 4,
                    }}
                  >
                    <div className="eyebrow" style={{ fontSize: 10, color: "var(--silver)" }}>
                      Tracked Claims
                    </div>
                    <div className="tabular" style={{ fontSize: 15, fontWeight: 600, color: "#fff", marginTop: 4 }}>
                      {bundles.length} Markets
                    </div>
                  </div>
                </div>

                <div style={{ marginTop: 14, display: "flex", gap: 8 }}>
                  <Link
                    href={`/claims/${topClaim.claim.id}`}
                    className="btn btn-primary btn-sm"
                    style={{ flex: 1, justifyContent: "center" }}
                  >
                    <Zap size={12} />
                    <span>Trade Claim #{topClaim.claim.id}</span>
                  </Link>
                  <Link
                    href="/agents"
                    className="btn btn-sm"
                    style={{ flex: 1, justifyContent: "center" }}
                  >
                    <span>Inspect Agents</span>
                  </Link>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <ol className="hero-legend" aria-label="Verification pipeline">
        {LEGEND.map(([idx, label]) => (
          <li key={idx}>
            <span>{idx}</span>
            <span>{label}</span>
          </li>
        ))}
      </ol>

      <a href="#overview" className="scroll-cue" aria-label="Scroll to protocol overview">
        <span className="scroll-line" aria-hidden="true" />
        <span>Scroll</span>
      </a>
    </section>
  );
}
