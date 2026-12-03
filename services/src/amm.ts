import type { Outcome } from "./types.ts";

export const BPS_DENOM = 10_000n;
export const PRICE_SCALE = 1_000_000n;
export const WEI_PER_HBAR = 100_000_000n; // 1e8 tinybars (Hedera EVM native msg.value unit)
export const MIN_RESERVE = 1_000n;

function divCeil(a: bigint, b: bigint): bigint {
  if (b <= 0n) throw new Error("Division by zero");
  if (a === 0n) return 0n;
  return (a - 1n) / b + 1n;
}

function isqrtFloor(n: bigint): bigint {
  if (n < 0n) throw new Error("Negative sqrt");
  if (n < 2n) return n;
  let x0 = n >> 1n;
  let x1 = (x0 + n / x0) >> 1n;
  while (x1 < x0) {
    x0 = x1;
    x1 = (x0 + n / x0) >> 1n;
  }
  return x0;
}

function isqrtCeil(n: bigint): bigint {
  const fl = isqrtFloor(n);
  return fl * fl === n ? fl : fl + 1n;
}

export function priceE6(
  yesReserve: bigint,
  noReserve: bigint,
): { yes: number; no: number } {
  const total = yesReserve + noReserve;
  if (total === 0n) return { yes: 500_000, no: 500_000 };
  const yes = Number((noReserve * PRICE_SCALE) / total);
  return { yes, no: 1_000_000 - yes };
}

export function quoteBuy(
  yesReserve: bigint,
  noReserve: bigint,
  outcome: Outcome,
  collateralIn: bigint,
  feeBps: number,
): {
  fee: bigint;
  netIn: bigint;
  sharesOut: bigint;
  newYes: bigint;
  newNo: bigint;
} {
  if (collateralIn <= 0n) throw new Error("collateralIn must be positive");
  if (yesReserve < MIN_RESERVE || noReserve < MIN_RESERVE) {
    throw new Error("Reserves below MIN_RESERVE");
  }
  const fee = divCeil(collateralIn * BigInt(feeBps), BPS_DENOM);
  const netIn = collateralIn - fee;
  if (netIn <= 0n) throw new Error("netIn must be positive");
  const k = yesReserve * noReserve;

  if (outcome === "Yes") {
    const newNo = noReserve + netIn;
    const newYes = divCeil(k, newNo);
    if (newYes < MIN_RESERVE) throw new Error("Buy breaches YES reserve floor");
    const swapOut = yesReserve - newYes;
    return { fee, netIn, sharesOut: netIn + swapOut, newYes, newNo };
  }

  const newYes = yesReserve + netIn;
  const newNo = divCeil(k, newYes);
  if (newNo < MIN_RESERVE) throw new Error("Buy breaches NO reserve floor");
  const swapOut = noReserve - newNo;
  return { fee, netIn, sharesOut: netIn + swapOut, newYes, newNo };
}

export function quoteSell(
  yesReserve: bigint,
  noReserve: bigint,
  outcome: Outcome,
  sharesIn: bigint,
  feeBps: number,
): {
  grossCollateralOut: bigint;
  fee: bigint;
  netCollateralOut: bigint;
  newYes: bigint;
  newNo: bigint;
} {
  if (sharesIn <= 0n) throw new Error("sharesIn must be positive");
  if (yesReserve < MIN_RESERVE || noReserve < MIN_RESERVE) {
    throw new Error("Reserves below MIN_RESERVE");
  }
  const rIn = outcome === "Yes" ? yesReserve : noReserve;
  const rOut = outcome === "Yes" ? noReserve : yesReserve;

  const b = rIn + rOut + sharesIn;
  const disc = b * b - 4n * sharesIn * rOut;
  const sqrtDisc = isqrtCeil(disc);
  const gross = (b - sqrtDisc) / 2n;
  if (gross <= 0n) throw new Error("Sell output underflow");

  const newROut = rOut - gross;
  const newRIn = rIn + sharesIn - gross;
  if (newROut < MIN_RESERVE || newRIn < MIN_RESERVE) {
    throw new Error("Sell breaches reserve floor");
  }
  if (newRIn * newROut < rIn * rOut) {
    throw new Error("AMM invariant violated");
  }

  const fee = divCeil(gross * BigInt(feeBps), BPS_DENOM);
  const net = gross - fee;
  if (net <= 0n) throw new Error("Net sell output is zero");

  return {
    grossCollateralOut: gross,
    fee,
    netCollateralOut: net,
    newYes: outcome === "Yes" ? newRIn : newROut,
    newNo: outcome === "Yes" ? newROut : newRIn,
  };
}
