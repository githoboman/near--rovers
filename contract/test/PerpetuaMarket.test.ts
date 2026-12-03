import assert from "node:assert/strict";
import hre from "hardhat";

const HBAR = 100_000_000n; // 1e8 tinybars (Hedera EVM native msg.value unit)
const hbar = (n: number) => BigInt(Math.round(n * 100_000_000));

describe("PerpetuaMarket (Hedera EVM)", function () {
  this.timeout(120_000);
  async function deployFixture() {
    const [owner, resolver, alice, bob, agent] = await hre.viem.getWalletClients();
    const publicClient = await hre.viem.getPublicClient();
    const contract = await hre.viem.deployContract("PerpetuaMarket", [
      owner.account.address,
      resolver.account.address,
      100, // 1%
      hbar(0.5),
      60n, // 60s challenge window
      "0.0.5001234",
    ]);
    return { contract, owner, resolver, alice, bob, agent, publicClient };
  }

  it("maintains CPMM invariants and prevents round-trip arbitrage", async function () {
    const { contract, alice } = await deployFixture();
    await contract.write.createClaim(
      [
        "Hedera hashgraph reaches aBFT finality under 5 seconds",
        ["https://docs.hedera.com"],
        "audit_status",
        3600n,
      ],
      { value: hbar(2), account: alice.account },
    );

    const [pYes0, pNo0] = await contract.read.getPrice([1n, 1n]);
    assert.equal(pYes0, 500_000);
    assert.equal(pNo0, 500_000);

    await contract.write.buy([1n, 0, 1n], {
      value: hbar(0.5),
      account: alice.account,
    });

    const [pYes1, pNo1] = await contract.read.getPrice([1n, 1n]);
    assert.ok(pYes1 > 500_000);
    assert.equal(pYes1 + pNo1, 1_000_000);

    const pos = await contract.read.getPosition([1n, 1n, alice.account.address]);
    assert.ok(pos.yesShares > hbar(0.5));

    const marketBeforeSell = await contract.read.getMarket([1n, 1n]);
    const kBefore = marketBeforeSell.yesReserve * marketBeforeSell.noReserve;

    await contract.write.sell([1n, 0, pos.yesShares, 1n], {
      account: alice.account,
    });

    const marketAfterSell = await contract.read.getMarket([1n, 1n]);
    const kAfter = marketAfterSell.yesReserve * marketAfterSell.noReserve;
    assert.ok(kAfter >= kBefore);
  });

  it("handles escalation, 2x counter-challenge, settlement, epoch rollover & redemption", async function () {
    const { contract, resolver, alice, bob } = await deployFixture();
    await contract.write.createClaim(
      [
        "SaucerSwap v2 concentrated liquidity contracts were audited prior to launch",
        ["https://docs.saucerswap.finance"],
        "audit_status",
        3600n,
      ],
      { value: hbar(1), account: alice.account },
    );

    await contract.write.buy([1n, 0, 1n], {
      value: hbar(0.5),
      account: alice.account,
    });

    await contract.write.escalate([1n, true, 0], {
      value: hbar(0.5),
      account: bob.account,
    });

    await contract.write.submitRuling([1n, 2, "hcs:0.0.5001234:1:sha256:abc"], {
      account: resolver.account,
    });

    // Counter-challenge with 2x bond (1.0 HBAR) asserting Yes (0) against False (2)
    await contract.write.challengeRuling([1n, true, 0], {
      value: hbar(1.0),
      account: alice.account,
    });

    // Second round ruling: True (1)
    await contract.write.submitRuling([1n, 1, "hcs:0.0.5001234:2:sha256:def"], {
      account: resolver.account,
    });

    // Advance Hardhat EVM clock past 60s challenge window
    await hre.network.provider.send("evm_increaseTime", [65]);
    await hre.network.provider.send("evm_mine");

    await contract.write.settle([1n], { account: bob.account });

    const claim = await contract.read.getClaim([1n]);
    assert.equal(claim.currentEpoch, 2n);
    assert.equal(claim.status, 0); // Open in epoch 2

    // Alice redeems winning YES shares from settled epoch 1
    await contract.write.redeem([1n, 1n], { account: alice.account });
    const posAfter = await contract.read.getPosition([1n, 1n, alice.account.address]);
    assert.equal(posAfter.yesShares, 0n);
  });

  it("enforces on-chain AI agent spending guardrails and pause switch", async function () {
    const { contract, owner, alice, agent } = await deployFixture();
    await contract.write.createClaim(
      ["Hedera Token Service supports native atomic swaps", ["https://docs.hedera.com"], "authorship", 3600n],
      { value: hbar(1), account: alice.account },
    );

    await contract.write.registerAgent(
      [agent.account.address, "Sentinel News Trader", hbar(0.2), hbar(0.3)],
      { account: owner.account },
    );

    // Within per-trade & daily limit -> succeeds
    await contract.write.agentBuy([1n, 0, 1n, "hcs:0.0.5001234:7"], {
      value: hbar(0.2),
      account: agent.account,
    });

    // Exceeds per-trade cap -> reverts
    await assert.rejects(
      contract.write.agentBuy([1n, 0, 1n, "hcs:0.0.5001234:8"], {
        value: hbar(0.25),
        account: agent.account,
      }),
      /Exceeds agent maxTradeWei/,
    );

    // Exceeds daily cap (0.2 + 0.15 > 0.3) -> reverts
    await assert.rejects(
      contract.write.agentBuy([1n, 0, 1n, "hcs:0.0.5001234:9"], {
        value: hbar(0.15),
        account: agent.account,
      }),
      /Exceeds agent dailyLimitWei/,
    );

    // Pause agent -> reverts even on tiny trade
    await contract.write.setAgentPaused([agent.account.address, true], {
      account: owner.account,
    });
    await assert.rejects(
      contract.write.agentBuy([1n, 0, 1n, "hcs:0.0.5001234:10"], {
        value: hbar(0.05),
        account: agent.account,
      }),
      /Agent is paused/,
    );
  });
});
