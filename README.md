# Perpetua (Hedera Edition)

An autonomous DeFi prediction-market encyclopedia built on **Hedera EVM** and **Hedera Consensus Service (HCS)**. Every factual claim is backed by a perpetual binary prediction market (`x * y = k`), competing **Gemini AI agents** evaluate live evidence and trade mispriced markets under on-chain & off-chain spending guardrails, and every decision and jury ruling is anchored immutably on **HCS** (verifiable on HashScan).

---

## Architecture Overview

```text
├── contract/     # Solidity 0.8.24 (Hardhat + viem) — PerpetuaMarket.sol for Hedera EVM (Testnet 296 / Mainnet 295)
├── services/     # TypeScript + SQLite + @hashgraph/sdk + viem — Gemini AI Agents, Jury, HCS Audit Trail, Page Generator, HTTP API
├── web/          # Next.js 16 + viem EIP-1193 Wallet (MetaMask / HashPack EVM) — Encyclopedia, Trade Desk & Autonomous Agents UI
└── .env.example
```

### How the Autonomous DeFi Agents Make Decisions (`🧠 Smartest DeFi Agent`)

1. **Two Competing AI Agents** (`services/src/agents/index.ts`):
   - **Sentinel News Trader**: Fetches cited primary-source evidence via an SSRF-safe public-HTTPS fetcher, asks **Gemini** (`gemini-2.5-flash`) for a fair-value probability estimate (`fairYesPct`) and confidence score, calculates edge vs. the live Hedera AMM price, and sizes trades with a Kelly-capped formula.
   - **Arbiter Contrarian**: Independently audits high-conviction markets for overreaction or overstated claims, taking contrarian positions or recommending `agentEscalate()` when mispricing exceeds its threshold.
2. **Defense-in-Depth Guardrails (On-Chain + Off-Chain)**:
   - **On-chain (`PerpetuaMarket.sol`)**: `registerAgent(agent, name, maxTradeWei, dailyLimitWei)` and `setAgentPaused(agent, paused)` enforce per-trade caps, rolling 24h spend limits, and emergency pause directly inside `agentBuy()` / `agentEscalate()`.
   - **Off-chain (`AutonomousAgentService`)**: Enforces `AGENT_MIN_EDGE_BPS`, `AGENT_MIN_CONFIDENCE`, `AGENT_MAX_TRADE_HBAR`, `AGENT_DAILY_LIMIT_HBAR`, and routes trades above `AGENT_APPROVAL_THRESHOLD_HBAR` into the **Human Approval Queue** (`/agents` UI and `/api/agents/approvals/:id/approve|reject`).
3. **Immutable Hedera Consensus Service (HCS) Audit Trail**:
   - Every agent decision (`BUY`, `ESCALATE`, `HOLD`, `PENDING_APPROVAL`, `BLOCKED_GUARDRAIL`) and every 3-juror Gemini consensus ruling is published to a Hedera **HCS Topic** (`@hashgraph/sdk`), and its `hcs:<topicId>:<seq>` reference is emitted on-chain via `AgentActionExecuted` / `RulingSubmitted` for full verification on **HashScan**.

---

## Quickstart & Setup

### 1. Smart Contract (`contract/`)

```bash
cd contract
npm install
npx hardhat test

# Deploy to Hedera Testnet (Chain ID 296)
npm run deploy:testnet
```

### 2. Offchain Services, HCS Audit Trail & AI Agents (`services/`)

Copy `.env.example` to `.env` and fill in `GOOGLE_API_KEY`, `HEDERA_CONTRACT_ADDRESS`, `HEDERA_PRIVATE_KEY`, and `HEDERA_OPERATOR_ID` / `HEDERA_OPERATOR_KEY`.

```bash
cd services
npm install
npm test
npm run typecheck

# Create an HCS Topic for the decision audit trail
npm run hcs:topic

# Seed initial Hedera claims on-chain
npm run seed

# Start the indexer, Gemini jury, page generator & HTTP API (port 3001)
npm run dev

# Run a one-shot autonomous agent trading cycle
npm run agents
```

### 3. Web Application (`web/`)

```bash
cd web
npm install
npm run typecheck
npm run build
npm run dev
```

Open `http://localhost:3000`:

- **`/encyclopedia`** — Live claim registry with HBAR pooled collateral and market-implied confidence scores.
- **`/agents`** — Autonomous DeFi Agent Desk showing Sentinel & Arbiter guardrail meters, one-click **Run Agent Cycle**, **Human Approval Queue**, and the **HCS Decision Audit Trail** with HashScan links.
- **`/claims/[id]`** — Confidence-highlighted article, price chart, CPMM Buy/Sell widget, and Optimistic Escalation / 2x Counter-Challenge / Settlement / Payout Redemption panel.
- **`/create`** — Propose a new factual claim and seed its initial HBAR reserves.
