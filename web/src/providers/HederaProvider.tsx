"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { createWalletClient, custom, type Address } from "viem";
import {
  CONTRACT_ADDRESS,
  fetchAccountBalanceWei,
  HEDERA_CHAIN,
  HEDERA_CHAIN_ID,
  HEDERA_RPC_URL,
  hederaPublicClient,
  isLiveContractConfigured,
  NETWORK_LABEL,
  PERPETUA_MARKET_ABI,
} from "@/lib/hedera";

interface EthereumProvider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
}

declare global {
  interface Window {
    ethereum?: EthereumProvider;
  }
}

export interface ContractWriteSpec {
  functionName:
    | "createClaim"
    | "buy"
    | "sell"
    | "escalate"
    | "challengeRuling"
    | "settle"
    | "redeem";
  args: readonly unknown[];
  value?: bigint;
}

interface HederaContextValue {
  accountId: string;
  balanceWei: string | null;
  connected: boolean;
  connecting: boolean;
  error: string | null;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  refreshBalance: () => Promise<void>;
  writeContract: (spec: ContractWriteSpec) => Promise<string>;
}

const HederaContext = createContext<HederaContextValue | null>(null);

async function ensureHederaChain(eth: EthereumProvider): Promise<void> {
  const chainIdHex = `0x${HEDERA_CHAIN_ID.toString(16)}`;
  try {
    await eth.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: chainIdHex }],
    });
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code === 4902) {
      await eth.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: chainIdHex,
            chainName: NETWORK_LABEL,
            nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
            rpcUrls: [HEDERA_RPC_URL],
            blockExplorerUrls: [HEDERA_CHAIN.blockExplorers?.default.url],
          },
        ],
      });
    } else {
      throw err;
    }
  }
}

export function HederaProvider({ children }: { children: React.ReactNode }) {
  const [accountId, setAccountId] = useState<string>("");
  const [balanceWei, setBalanceWei] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const loadBalance = useCallback(async (addr: string) => {
    if (!addr) {
      setBalanceWei(null);
      return;
    }
    try {
      const bal = await fetchAccountBalanceWei(addr);
      setBalanceWei(bal);
    } catch {
      // Keep UI usable if RPC rate-limits
    }
  }, []);

  useEffect(() => {
    const eth = typeof window !== "undefined" ? window.ethereum : undefined;
    if (!eth) return;

    void (async () => {
      try {
        const accounts = (await eth.request({ method: "eth_accounts" })) as string[];
        if (accounts?.[0]) {
          setAccountId(accounts[0]);
          void loadBalance(accounts[0]);
        }
      } catch {
        // Ignore silent reconnect error
      }
    })();

    const onAccountsChanged = (accounts: unknown) => {
      const list = Array.isArray(accounts) ? (accounts as string[]) : [];
      const next = list[0] ?? "";
      setAccountId(next);
      void loadBalance(next);
    };
    eth.on?.("accountsChanged", onAccountsChanged);
    return () => {
      eth.removeListener?.("accountsChanged", onAccountsChanged);
    };
  }, [loadBalance]);

  const signIn = useCallback(async () => {
    const eth = typeof window !== "undefined" ? window.ethereum : undefined;
    if (!eth) {
      setError("Install MetaMask or HashPack (EVM) to connect on Hedera.");
      return;
    }
    setConnecting(true);
    setError(null);
    try {
      const accounts = (await eth.request({
        method: "eth_requestAccounts",
      })) as string[];
      await ensureHederaChain(eth);
      const acct = accounts[0] ?? "";
      setAccountId(acct);
      await loadBalance(acct);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Wallet connection failed");
    } finally {
      setConnecting(false);
    }
  }, [loadBalance]);

  const signOut = useCallback(async () => {
    setAccountId("");
    setBalanceWei(null);
    setError(null);
  }, []);

  const refreshBalance = useCallback(async () => {
    if (accountId) await loadBalance(accountId);
  }, [accountId, loadBalance]);

  const writeContract = useCallback(
    async (spec: ContractWriteSpec): Promise<string> => {
      if (!isLiveContractConfigured()) {
        throw new Error("NEXT_PUBLIC_CONTRACT_ADDRESS is not configured");
      }
      const eth = typeof window !== "undefined" ? window.ethereum : undefined;
      if (!eth || !accountId) {
        throw new Error("Connect a Hedera EVM wallet (MetaMask or HashPack) first");
      }
      await ensureHederaChain(eth);
      const walletClient = createWalletClient({
        account: accountId as Address,
        chain: HEDERA_CHAIN,
        transport: custom(eth),
      });
      const hash = await walletClient.writeContract({
        address: CONTRACT_ADDRESS as Address,
        abi: PERPETUA_MARKET_ABI,
        functionName: spec.functionName,
        args: spec.args,
        ...(spec.value !== undefined ? { value: spec.value } : {}),
      } as Parameters<typeof walletClient.writeContract>[0]);
      await hederaPublicClient.waitForTransactionReceipt({ hash });
      await loadBalance(accountId);
      return hash;
    },
    [accountId, loadBalance],
  );

  return (
    <HederaContext.Provider
      value={{
        accountId,
        balanceWei,
        connected: accountId.length > 0,
        connecting,
        error,
        signIn,
        signOut,
        refreshBalance,
        writeContract,
      }}
    >
      {children}
    </HederaContext.Provider>
  );
}

export function useHedera() {
  const ctx = useContext(HederaContext);
  if (!ctx) throw new Error("useHedera must be used inside HederaProvider");
  return ctx;
}
