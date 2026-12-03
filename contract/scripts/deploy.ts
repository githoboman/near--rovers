import hre from "hardhat";

function hbarToTinybars(hbar: string): bigint {
  const [whole, frac = ""] = hbar.trim().split(".");
  return BigInt(whole || "0") * 100_000_000n + BigInt((frac + "00000000").slice(0, 8));
}

async function main() {
  const [deployer] = await hre.viem.getWalletClients();
  const owner = (process.env.HEDERA_OWNER_ADDRESS || deployer.account.address) as `0x${string}`;
  const resolver = (process.env.HEDERA_RESOLVER_ADDRESS || deployer.account.address) as `0x${string}`;
  const feeBps = Number(process.env.CONTRACT_FEE_BPS || "100");
  const escalationBond = hbarToTinybars(process.env.CONTRACT_ESCALATION_BOND_HBAR || "0.5");
  const challengeWindowSec = BigInt(process.env.CONTRACT_CHALLENGE_WINDOW_SEC || "300");
  const hcsTopicId = process.env.HEDERA_HCS_TOPIC_ID || "";

  console.log(`[deploy] Deploying PerpetuaMarket on ${hre.network.name}...`);
  console.log(`[deploy] owner=${owner} resolver=${resolver} hcsTopicId=${hcsTopicId || "(none)"}`);

  const contract = await hre.viem.deployContract("PerpetuaMarket", [
    owner,
    resolver,
    feeBps,
    escalationBond,
    challengeWindowSec,
    hcsTopicId,
  ]);

  console.log(`[deploy] PerpetuaMarket deployed to: ${contract.address}`);
  console.log(
    `[deploy] HashScan: https://hashscan.io/${hre.network.name === "hederaMainnet" ? "mainnet" : "testnet"}/contract/${contract.address}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
