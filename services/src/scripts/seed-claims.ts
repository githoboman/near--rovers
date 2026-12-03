import { loadConfig } from "../config.ts";
import { PerpetuaHederaClient } from "../hedera/client.ts";

export interface SeedClaimSpec {
  id: number;
  text: string;
  category: "audit_status" | "authorship" | "tvl";
  evidence_uris: string[];
}

export const SEED_CLAIMS: SeedClaimSpec[] = [
  {
    id: 1,
    text: "Hedera Hashgraph consensus (Project Hiero) achieves asynchronous Byzantine Fault Tolerance (aBFT) with finality under 5 seconds",
    category: "audit_status",
    evidence_uris: ["https://docs.hedera.com/hedera/core-concepts/hashgraph-consensus-algorithms"],
  },
  {
    id: 2,
    text: "SaucerSwap v2 concentrated liquidity contracts on Hedera completed an independent security audit prior to mainnet launch",
    category: "audit_status",
    evidence_uris: ["https://docs.saucerswap.finance/protocol/security"],
  },
  {
    id: 3,
    text: "Bonzo Finance lending protocol on Hedera is built on Aave v2 architecture with HBAR and HTS collateral support",
    category: "authorship",
    evidence_uris: ["https://docs.bonzo.finance"],
  },
  {
    id: 4,
    text: "Hedera Consensus Service (HCS) orders verifiable topic messages at fixed USD-denominated fees",
    category: "audit_status",
    evidence_uris: ["https://docs.hedera.com/hedera/sdks-and-apis/sdks/consensus-service"],
  },
  {
    id: 5,
    text: "Stader Labs HBARX liquid staking protocol surpassed 400M HBAR staked on Hedera mainnet",
    category: "tvl",
    evidence_uris: ["https://defillama.com/protocol/stader"],
  },
  {
    id: 6,
    text: "Uniswap v3 core contracts passed independent audits by Trail of Bits and ABDK prior to May 2021 mainnet launch",
    category: "audit_status",
    evidence_uris: ["https://github.com/Uniswap/v3-core/tree/main/audits"],
  },
  {
    id: 7,
    text: "Aave v3 cross-chain Portal bridge accounted for more than 10% of Aave protocol TVL in 2025",
    category: "tvl",
    evidence_uris: ["https://defillama.com/protocol/aave-v3"],
  },
  {
    id: 8,
    text: "Hedera Token Service (HTS) enforces custom royalties and compliance keys natively without custom ERC-20 bytecode",
    category: "authorship",
    evidence_uris: ["https://docs.hedera.com/hedera/sdks-and-apis/sdks/token-service"],
  },
];

async function main(): Promise<void> {
  const config = loadConfig();
  if (!config.contractAddress) {
    throw new Error("HEDERA_CONTRACT_ADDRESS must be set in .env before seeding");
  }
  const client = new PerpetuaHederaClient(config);
  if (!client.hasResolverSigner()) {
    throw new Error("HEDERA_RESOLVER_PRIVATE_KEY (or HEDERA_PRIVATE_KEY) must be set");
  }

  const epochLengthSec = Number(process.env.SEED_EPOCH_LENGTH_SEC || 7 * 86_400);
  const depositHbar = process.env.SEED_DEPOSIT_HBAR || "0.5";
  const existingCount = await client.getClaimsCount();
  console.log(`[seed] existing Hedera claims: ${existingCount}`);

  for (const spec of SEED_CLAIMS) {
    if (spec.id <= existingCount) {
      console.log(`[seed] skipping claim #${spec.id}`);
      continue;
    }
    const txHash = await client.createClaim({
      text: spec.text,
      evidence_uris: spec.evidence_uris,
      category: spec.category,
      epoch_length_sec: epochLengthSec,
      depositHbar,
    });
    console.log(`[seed] created claim #${spec.id} tx=${txHash}`);
  }
}

if (
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith("seed-claims.ts")
) {
  main().catch((err) => {
    console.error("[seed] failed:", err);
    process.exit(1);
  });
}
