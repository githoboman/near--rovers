import { createPublicClient, defineChain, http, type Address, type Hex } from "viem";
import { priceE6 } from "./amm";
import type {
  ClaimStatus,
  ClaimView,
  ContractConfigView,
  MarketStatus,
  MarketView,
  Outcome,
  PositionView,
  Verdict,
} from "./types";

export const HEDERA_NETWORK: "testnet" | "mainnet" =
  process.env.NEXT_PUBLIC_HEDERA_NETWORK === "mainnet" ? "mainnet" : "testnet";

export const NETWORK_LABEL =
  HEDERA_NETWORK === "mainnet" ? "Hedera Mainnet" : "Hedera Testnet";

export const HEDERA_CHAIN_ID = HEDERA_NETWORK === "mainnet" ? 295 : 296;

export const HEDERA_RPC_URL =
  process.env.NEXT_PUBLIC_HEDERA_RPC_URL ||
  (HEDERA_NETWORK === "mainnet"
    ? "https://mainnet.hashio.io/api"
    : "https://testnet.hashio.io/api");

export const CONTRACT_ADDRESS = (process.env.NEXT_PUBLIC_CONTRACT_ADDRESS || "") as
  | Address
  | "";

export const HCS_TOPIC_ID = process.env.NEXT_PUBLIC_HEDERA_HCS_TOPIC_ID || "";

export const SERVICES_URL =
  process.env.NEXT_PUBLIC_SERVICES_URL || "http://localhost:3001";

export const MIN_SEED_LIQUIDITY_WEI = 10_000_000_000_000_000n; // 0.01 HBAR

export const HASHSCAN_BASE = `https://hashscan.io/${HEDERA_NETWORK}`;

export function hashscanTxUrl(txHash: string): string {
  return `${HASHSCAN_BASE}/transaction/${txHash}`;
}

export function hashscanTopicUrl(topicId: string): string {
  return `${HASHSCAN_BASE}/topic/${topicId}`;
}

export function hashscanContractUrl(address: string): string {
  return `${HASHSCAN_BASE}/contract/${address}`;
}

export const HEDERA_CHAIN = defineChain({
  id: HEDERA_CHAIN_ID,
  name: NETWORK_LABEL,
  nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
  rpcUrls: {
    default: { http: [HEDERA_RPC_URL] },
  },
  blockExplorers: {
    default: { name: "HashScan", url: HASHSCAN_BASE },
  },
});

export function isLiveContractConfigured(): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(CONTRACT_ADDRESS);
}

export const PERPETUA_MARKET_ABI = [
  {
    type: "function",
    name: "getConfig",
    stateMutability: "view",
    inputs: [],
    outputs: [
      {
        type: "tuple",
        components: [
          { name: "owner", type: "address" },
          { name: "resolver", type: "address" },
          { name: "feeBps", type: "uint16" },
          { name: "escalationBond", type: "uint256" },
          { name: "challengeWindowSec", type: "uint64" },
          { name: "juryCostFund", type: "uint256" },
          { name: "nextClaimId", type: "uint256" },
          { name: "hcsTopicId", type: "string" },
        ],
      },
    ],
  },
  {
    type: "function",
    name: "getClaimsCount",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "getClaim",
    stateMutability: "view",
    inputs: [{ name: "claimId", type: "uint256" }],
    outputs: [
      {
        type: "tuple",
        components: [
          { name: "id", type: "uint256" },
          { name: "creator", type: "address" },
          { name: "text", type: "string" },
          { name: "textHash", type: "bytes32" },
          { name: "evidenceUris", type: "string[]" },
          { name: "category", type: "string" },
          { name: "epochLength", type: "uint64" },
          { name: "currentEpoch", type: "uint64" },
          { name: "status", type: "uint8" },
          { name: "pageHash", type: "string" },
          { name: "pageHashUpdatedAt", type: "uint64" },
          { name: "createdAt", type: "uint64" },
        ],
      },
    ],
  },
  {
    type: "function",
    name: "getClaims",
    stateMutability: "view",
    inputs: [
      { name: "fromIndex", type: "uint256" },
      { name: "limit", type: "uint256" },
    ],
    outputs: [
      {
        type: "tuple[]",
        components: [
          { name: "id", type: "uint256" },
          { name: "creator", type: "address" },
          { name: "text", type: "string" },
          { name: "textHash", type: "bytes32" },
          { name: "evidenceUris", type: "string[]" },
          { name: "category", type: "string" },
          { name: "epochLength", type: "uint64" },
          { name: "currentEpoch", type: "uint64" },
          { name: "status", type: "uint8" },
          { name: "pageHash", type: "string" },
          { name: "pageHashUpdatedAt", type: "uint64" },
          { name: "createdAt", type: "uint64" },
        ],
      },
    ],
  },
  {
    type: "function",
    name: "getMarket",
    stateMutability: "view",
    inputs: [
      { name: "claimId", type: "uint256" },
      { name: "epoch", type: "uint64" },
    ],
    outputs: [
      {
        type: "tuple",
        components: [
          { name: "claimId", type: "uint256" },
          { name: "epoch", type: "uint64" },
          { name: "yesReserve", type: "uint256" },
          { name: "noReserve", type: "uint256" },
          { name: "collateralVault", type: "uint256" },
          { name: "outstandingYes", type: "uint256" },
          { name: "outstandingNo", type: "uint256" },
          { name: "feePool", type: "uint256" },
          { name: "feeBps", type: "uint16" },
          { name: "openedAt", type: "uint64" },
          { name: "epochEnd", type: "uint64" },
          { name: "status", type: "uint8" },
          { name: "challenger", type: "address" },
          { name: "challengerSide", type: "uint8" },
          { name: "challengerBond", type: "uint256" },
          { name: "counterChallenger", type: "address" },
          { name: "counterSide", type: "uint8" },
          { name: "counterBond", type: "uint256" },
          { name: "escalatedAt", type: "uint64" },
          { name: "snapYesPriceE6", type: "uint32" },
          { name: "verdict", type: "uint8" },
          { name: "attestationHash", type: "string" },
          { name: "ruledAt", type: "uint64" },
          { name: "challengeDeadline", type: "uint64" },
          { name: "settledAt", type: "uint64" },
          { name: "retainedLiquidity", type: "uint256" },
        ],
      },
    ],
  },
  {
    type: "function",
    name: "getPosition",
    stateMutability: "view",
    inputs: [
      { name: "claimId", type: "uint256" },
      { name: "epoch", type: "uint64" },
      { name: "account", type: "address" },
    ],
    outputs: [
      {
        type: "tuple",
        components: [
          { name: "yesShares", type: "uint256" },
          { name: "noShares", type: "uint256" },
        ],
      },
    ],
  },
  {
    type: "function",
    name: "createClaim",
    stateMutability: "payable",
    inputs: [
      { name: "text", type: "string" },
      { name: "evidenceUris", type: "string[]" },
      { name: "category", type: "string" },
      { name: "epochLength", type: "uint64" },
    ],
    outputs: [{ name: "claimId", type: "uint256" }],
  },
  {
    type: "function",
    name: "buy",
    stateMutability: "payable",
    inputs: [
      { name: "claimId", type: "uint256" },
      { name: "outcome", type: "uint8" },
      { name: "minShares", type: "uint256" },
    ],
    outputs: [{ name: "sharesOut", type: "uint256" }],
  },
  {
    type: "function",
    name: "sell",
    stateMutability: "nonpayable",
    inputs: [
      { name: "claimId", type: "uint256" },
      { name: "outcome", type: "uint8" },
      { name: "shares", type: "uint256" },
      { name: "minCollateralOut", type: "uint256" },
    ],
    outputs: [{ name: "netOut", type: "uint256" }],
  },
  {
    type: "function",
    name: "escalate",
    stateMutability: "payable",
    inputs: [
      { name: "claimId", type: "uint256" },
      { name: "hasAssertedOutcome", type: "bool" },
      { name: "assertedOutcome", type: "uint8" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "challengeRuling",
    stateMutability: "payable",
    inputs: [
      { name: "claimId", type: "uint256" },
      { name: "hasAssertedOutcome", type: "bool" },
      { name: "assertedOutcome", type: "uint8" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "settle",
    stateMutability: "nonpayable",
    inputs: [{ name: "claimId", type: "uint256" }],
    outputs: [],
  },
  {
    type: "function",
    name: "redeem",
    stateMutability: "nonpayable",
    inputs: [
      { name: "claimId", type: "uint256" },
      { name: "epoch", type: "uint64" },
    ],
    outputs: [{ name: "payout", type: "uint256" }],
  },
] as const;

export const hederaPublicClient = createPublicClient({
  chain: HEDERA_CHAIN,
  transport: http(HEDERA_RPC_URL),
});

const ZERO_ADDR = "0x0000000000000000000000000000000000000000";

function mapStatus(s: number): MarketStatus {
  if (s === 1) return "Escalated";
  if (s === 2) return "Ruled";
  if (s === 3) return "Settled";
  return "Open";
}

function mapVerdict(v: number): Verdict | null {
  if (v === 1) return "True";
  if (v === 2) return "False";
  if (v === 3) return "Unresolved";
  return null;
}

function mapOutcome(o: number): Outcome {
  return o === 1 ? "No" : "Yes";
}

export async function fetchOnChainConfig(): Promise<ContractConfigView> {
  if (!isLiveContractConfigured()) throw new Error("Contract address not configured");
  const raw = await hederaPublicClient.readContract({
    address: CONTRACT_ADDRESS as Address,
    abi: PERPETUA_MARKET_ABI,
    functionName: "getConfig",
  });
  return {
    owner_id: raw.owner,
    resolver_account_id: raw.resolver,
    collateral_asset: "NativeHbar",
    fee_bps: Number(raw.feeBps),
    escalation_bond: raw.escalationBond.toString(),
    challenge_window_sec: Number(raw.challengeWindowSec),
    jury_cost_fund: raw.juryCostFund.toString(),
    next_claim_id: Number(raw.nextClaimId),
    hcs_topic_id: raw.hcsTopicId || HCS_TOPIC_ID,
  };
}

export async function fetchOnChainClaimsCount(): Promise<number> {
  if (!isLiveContractConfigured()) return 0;
  const c = await hederaPublicClient.readContract({
    address: CONTRACT_ADDRESS as Address,
    abi: PERPETUA_MARKET_ABI,
    functionName: "getClaimsCount",
  });
  return Number(c);
}

function toClaimView(raw: {
  id: bigint;
  creator: Address;
  text: string;
  textHash: Hex;
  evidenceUris: readonly string[];
  category: string;
  epochLength: bigint;
  currentEpoch: bigint;
  status: number;
  pageHash: string;
  pageHashUpdatedAt: bigint;
  createdAt: bigint;
}): ClaimView {
  return {
    id: Number(raw.id),
    creator: raw.creator,
    text: raw.text,
    text_hash: raw.textHash,
    evidence_uris: [...raw.evidenceUris],
    category: raw.category,
    epoch_length: raw.epochLength.toString(),
    current_epoch: Number(raw.currentEpoch),
    status: mapStatus(raw.status) as ClaimStatus,
    page_hash: raw.pageHash || null,
    page_hash_updated_at:
      raw.pageHashUpdatedAt > 0n ? raw.pageHashUpdatedAt.toString() : null,
    created_at: raw.createdAt.toString(),
  };
}

export async function fetchOnChainClaim(claimId: number): Promise<ClaimView | null> {
  if (!isLiveContractConfigured()) return null;
  const raw = await hederaPublicClient.readContract({
    address: CONTRACT_ADDRESS as Address,
    abi: PERPETUA_MARKET_ABI,
    functionName: "getClaim",
    args: [BigInt(claimId)],
  });
  return raw.id === 0n ? null : toClaimView(raw);
}

export async function fetchOnChainClaims(fromIndex = 0, limit = 50): Promise<ClaimView[]> {
  if (!isLiveContractConfigured()) return [];
  const list = await hederaPublicClient.readContract({
    address: CONTRACT_ADDRESS as Address,
    abi: PERPETUA_MARKET_ABI,
    functionName: "getClaims",
    args: [BigInt(fromIndex), BigInt(limit)],
  });
  return list.map(toClaimView);
}

export async function fetchOnChainMarket(
  claimId: number,
  epoch = 0,
): Promise<MarketView | null> {
  if (!isLiveContractConfigured()) return null;
  const raw = await hederaPublicClient.readContract({
    address: CONTRACT_ADDRESS as Address,
    abi: PERPETUA_MARKET_ABI,
    functionName: "getMarket",
    args: [BigInt(claimId), BigInt(epoch)],
  });
  if (raw.claimId === 0n) return null;
  const prices = priceE6(raw.yesReserve, raw.noReserve);
  return {
    claim_id: Number(raw.claimId),
    epoch: Number(raw.epoch),
    yes_reserve: raw.yesReserve.toString(),
    no_reserve: raw.noReserve.toString(),
    collateral_vault: raw.collateralVault.toString(),
    outstanding_yes: raw.outstandingYes.toString(),
    outstanding_no: raw.outstandingNo.toString(),
    fee_pool: raw.feePool.toString(),
    fee_bps: Number(raw.feeBps),
    opened_at: raw.openedAt.toString(),
    epoch_end: raw.epochEnd.toString(),
    status: mapStatus(raw.status),
    yes_price_e6: prices.yes,
    no_price_e6: prices.no,
    challenger: raw.challenger !== ZERO_ADDR ? raw.challenger : null,
    challenger_side: raw.challenger !== ZERO_ADDR ? mapOutcome(raw.challengerSide) : null,
    challenger_bond: raw.challengerBond.toString(),
    counter_challenger: raw.counterChallenger !== ZERO_ADDR ? raw.counterChallenger : null,
    counter_side:
      raw.counterChallenger !== ZERO_ADDR ? mapOutcome(raw.counterSide) : null,
    counter_bond: raw.counterBond.toString(),
    escalated_at: raw.escalatedAt > 0n ? raw.escalatedAt.toString() : null,
    snap_yes_price_e6: raw.escalatedAt > 0n ? Number(raw.snapYesPriceE6) : null,
    verdict: mapVerdict(raw.verdict),
    attestation_hash: raw.attestationHash || null,
    ruled_at: raw.ruledAt > 0n ? raw.ruledAt.toString() : null,
    challenge_deadline:
      raw.challengeDeadline > 0n ? raw.challengeDeadline.toString() : null,
    settled_at: raw.settledAt > 0n ? raw.settledAt.toString() : null,
    retained_liquidity: raw.retainedLiquidity.toString(),
  };
}

export async function fetchOnChainPosition(
  claimId: number,
  accountId: string,
  epoch = 0,
): Promise<PositionView> {
  if (!isLiveContractConfigured()) {
    return { claim_id: claimId, epoch, account_id: accountId, yes_shares: "0", no_shares: "0" };
  }
  const raw = await hederaPublicClient.readContract({
    address: CONTRACT_ADDRESS as Address,
    abi: PERPETUA_MARKET_ABI,
    functionName: "getPosition",
    args: [BigInt(claimId), BigInt(epoch), accountId as Address],
  });
  return {
    claim_id: claimId,
    epoch,
    account_id: accountId,
    yes_shares: raw.yesShares.toString(),
    no_shares: raw.noShares.toString(),
  };
}

export async function fetchAccountBalanceWei(address: string): Promise<string> {
  const bal = await hederaPublicClient.getBalance({ address: address as Address });
  return bal.toString();
}
