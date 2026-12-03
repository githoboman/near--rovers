import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-viem";
import fs from "node:fs";
import path from "node:path";

const envPath = path.resolve(__dirname, "../.env");
if (fs.existsSync(envPath) && typeof process.loadEnvFile === "function") {
  try {
    process.loadEnvFile(envPath);
  } catch {
    // Ignore optional .env parse warnings
  }
}

const rawKey =
  process.env.HEDERA_DEPLOYER_PRIVATE_KEY ||
  process.env.HEDERA_PRIVATE_KEY ||
  "";
const accounts = rawKey
  ? [rawKey.startsWith("0x") ? rawKey : `0x${rawKey}`]
  : [];

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
      viaIR: true,
    },
  },
  networks: {
    hardhat: {
      chainId: 31337,
    },
    hederaTestnet: {
      url: process.env.HEDERA_RPC_URL || "https://testnet.hashio.io/api",
      chainId: 296,
      accounts,
    },
    hederaMainnet: {
      url: process.env.HEDERA_MAINNET_RPC_URL || "https://mainnet.hashio.io/api",
      chainId: 295,
      accounts,
    },
  },
};

export default config;
