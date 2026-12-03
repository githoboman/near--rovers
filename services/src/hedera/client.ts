import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  parseEther,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { priceE6 } from "../amm.ts";
import type { PerpetuaServiceConfig } from "../config.ts";
import type {
  ClaimStatus,
  ClaimView,
  ContractConfigView,
  MarketStatus,
  MarketView,
  Outcome,
  PriceQuote,
  Verdict,
} from "../types.ts";
import { PERPETUA_MARKET_ABI } from "./abi.ts";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

function mapStatus(raw: number): MarketStatus {
  if (raw === 1) return "Escalated";
  if (raw === 2) return "Ruled";
  if (raw === 3) return "Settled";
  return "Open";
}

function mapVerdict(raw: number): Verdict | null {
  if (raw === 1) return "True";
  if (raw === 2) return "False";
  if (raw === 3) return "Unresolved";
  return null;
}

function mapOutcome(raw: number): Outcome {
  return raw === 1 ? "No" : "Yes";
}

function outcomeToNum(outcome: Outcome): number {
  return outcome === "No" ? 1 : 0;
}

function verdictToNum(verdict: Verdict): number {
  if (verdict === "True") return 1;
  if (verdict === "False") return 2;
  return 3;
}

function normalizePrivateKey(key: string): Hex {
  const trimmed = key.trim();
  return (trimmed.startsWith("0x") ? trimmed : `0x${trimmed}`) as Hex;
}

export class PerpetuaHederaClient {
  private readonly config: PerpetuaServiceConfig;
  private readonly contractAddress: Address | null;
  private readonly publicClient;
  private readonly resolverWallet;
  private readonly agentWallet;

  constructor(config: PerpetuaServiceConfig) {
    this.config = config;
    this.contractAddress = config.contractAddress
      ? (config.contractAddress as Address)
      : null;

    const chain = defineChain({
      id: config.chainId,
      name: config.networkId === "mainnet" ? "Hedera Mainnet" : "Hedera Testnet",
      nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
      rpcUrls: {
        default: { http: [config.hederaRpcUrl] },
      },
    });

    this.publicClient = createPublicClient({
      chain,
      transport: http(config.hederaRpcUrl),
    });

    this.resolverWallet = config.resolverPrivateKey
      ? createWalletClient({
          account: privateKeyToAccount(normalizePrivateKey(config.resolverPrivateKey)),
          chain,
          transport: http(config.hederaRpcUrl),
        })
      : null;

    this.agentWallet = config.agentPrivateKey
      ? createWalletClient({
          account: privateKeyToAccount(normalizePrivateKey(config.agentPrivateKey)),
          chain,
          transport: http(config.hederaRpcUrl),
        })
      : null;
  }

  isConfigured(): boolean {
    return Boolean(this.contractAddress);
  }

  hasResolverSigner(): boolean {
    return this.resolverWallet !== null;
  }

  hasAgentSigner(): boolean {
    return this.agentWallet !== null;
  }

  getAgentAddress(): string | null {
    return this.agentWallet?.account.address ?? null;
  }

  private assertContract(): Address {
    if (!this.contractAddress) {
      throw new Error("HEDERA_CONTRACT_ADDRESS is not configured");
    }
    return this.contractAddress;
  }

  async getConfig(): Promise<ContractConfigView> {
    const raw = await this.publicClient.readContract({
      address: this.assertContract(),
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
      hcs_topic_id: raw.hcsTopicId || this.config.hcsTopicId,
    };
  }

  async getClaimsCount(): Promise<number> {
    const count = await this.publicClient.readContract({
      address: this.assertContract(),
      abi: PERPETUA_MARKET_ABI,
      functionName: "getClaimsCount",
    });
    return Number(count);
  }

  private mapClaim(raw: {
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

  async getClaims(fromIndex: number, limit: number): Promise<ClaimView[]> {
    const rawList = await this.publicClient.readContract({
      address: this.assertContract(),
      abi: PERPETUA_MARKET_ABI,
      functionName: "getClaims",
      args: [BigInt(fromIndex), BigInt(limit)],
    });
    return rawList.map((c) => this.mapClaim(c));
  }

  async getClaim(claimId: number): Promise<ClaimView | null> {
    const raw = await this.publicClient.readContract({
      address: this.assertContract(),
      abi: PERPETUA_MARKET_ABI,
      functionName: "getClaim",
      args: [BigInt(claimId)],
    });
    if (raw.id === 0n) return null;
    return this.mapClaim(raw);
  }

  async getMarket(claimId: number, epoch = 0): Promise<MarketView | null> {
    const raw = await this.publicClient.readContract({
      address: this.assertContract(),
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
      challenger: raw.challenger !== ZERO_ADDRESS ? raw.challenger : null,
      challenger_side:
        raw.challenger !== ZERO_ADDRESS ? mapOutcome(raw.challengerSide) : null,
      challenger_bond: raw.challengerBond.toString(),
      counter_challenger:
        raw.counterChallenger !== ZERO_ADDRESS ? raw.counterChallenger : null,
      counter_side:
        raw.counterChallenger !== ZERO_ADDRESS
          ? mapOutcome(raw.counterSide)
          : null,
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

  async getPrice(claimId: number, epoch = 0): Promise<PriceQuote> {
    const [yesP, noP] = await this.publicClient.readContract({
      address: this.assertContract(),
      abi: PERPETUA_MARKET_ABI,
      functionName: "getPrice",
      args: [BigInt(claimId), BigInt(epoch)],
    });
    return { yes_price_e6: Number(yesP), no_price_e6: Number(noP) };
  }

  async createClaim(params: {
    text: string;
    evidence_uris: string[];
    category: string;
    epoch_length_sec: number;
    depositHbar?: string;
  }): Promise<string> {
    if (!this.resolverWallet) throw new Error("Resolver signer not configured");
    const hash = await this.resolverWallet.writeContract({
      address: this.assertContract(),
      abi: PERPETUA_MARKET_ABI,
      functionName: "createClaim",
      args: [
        params.text,
        params.evidence_uris,
        params.category,
        BigInt(params.epoch_length_sec),
      ],
      value: parseEther(params.depositHbar ?? "0.5"),
    });
    await this.publicClient.waitForTransactionReceipt({ hash });
    return hash;
  }

  async agentBuy(params: {
    claimId: number;
    outcome: Outcome;
    minShares?: string;
    depositHbar: string;
    hcsAuditRef: string;
  }): Promise<string> {
    if (!this.agentWallet) throw new Error("Agent signer not configured");
    const hash = await this.agentWallet.writeContract({
      address: this.assertContract(),
      abi: PERPETUA_MARKET_ABI,
      functionName: "agentBuy",
      args: [
        BigInt(params.claimId),
        outcomeToNum(params.outcome),
        BigInt(params.minShares ?? "1"),
        params.hcsAuditRef,
      ],
      value: parseEther(params.depositHbar),
    });
    await this.publicClient.waitForTransactionReceipt({ hash });
    return hash;
  }

  async agentEscalate(params: {
    claimId: number;
    assertedOutcome: Outcome;
    bondWei: string;
    hcsAuditRef: string;
  }): Promise<string> {
    if (!this.agentWallet) throw new Error("Agent signer not configured");
    const hash = await this.agentWallet.writeContract({
      address: this.assertContract(),
      abi: PERPETUA_MARKET_ABI,
      functionName: "agentEscalate",
      args: [
        BigInt(params.claimId),
        true,
        outcomeToNum(params.assertedOutcome),
        params.hcsAuditRef,
      ],
      value: BigInt(params.bondWei) * 10_000_000_000n, // tinybars -> JSON-RPC weibars
    });
    await this.publicClient.waitForTransactionReceipt({ hash });
    return hash;
  }

  async submitRuling(params: {
    claimId: number;
    verdict: Verdict;
    attestationHash: string;
  }): Promise<string> {
    if (!this.resolverWallet) throw new Error("Resolver signer not configured");
    const hash = await this.resolverWallet.writeContract({
      address: this.assertContract(),
      abi: PERPETUA_MARKET_ABI,
      functionName: "submitRuling",
      args: [
        BigInt(params.claimId),
        verdictToNum(params.verdict),
        params.attestationHash,
      ],
    });
    await this.publicClient.waitForTransactionReceipt({ hash });
    return hash;
  }

  async setPageHash(claimId: number, pageHash: string): Promise<string> {
    if (!this.resolverWallet) throw new Error("Resolver signer not configured");
    const hash = await this.resolverWallet.writeContract({
      address: this.assertContract(),
      abi: PERPETUA_MARKET_ABI,
      functionName: "setPageHash",
      args: [BigInt(claimId), pageHash],
    });
    await this.publicClient.waitForTransactionReceipt({ hash });
    return hash;
  }
}
