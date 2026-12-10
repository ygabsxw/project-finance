import { AccountType, AssetClass, type NetWorthSnapshot } from "@prisma/client";
import { z } from "zod";
import { toNumber, type NumericLike } from "@/lib/engines/classifier";
import { prisma } from "@/lib/prisma";

const DEFAULT_USD_BRL_FALLBACK = 5.7;

const snapshotOptionsSchema = z.object({
  date: z.date().optional(),
  usdBrlRate: z.number().positive().finite().optional(),
});

export interface SnapshotAccountInput {
  type: AccountType;
  balance: NumericLike;
  currency: string;
}

export interface SnapshotAssetInput {
  assetClass: AssetClass;
  quantity: NumericLike;
  currentPrice: NumericLike;
  currency: string;
}

export interface NetWorthBreakdown {
  totalBrl: number;
  totalUsd: number;
  cashBrl: number;
  fixedIncomeBrl: number;
  equitiesBrl: number;
  cryptoBrl: number;
  usdBrlRate: number;
}

/**
 * Normalizes any Date to 00:00:00.000 UTC of that calendar day for idempotent snapshots.
 */
export function normalizeToUtcMidnight(date: Date = new Date()): Date {
  return new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate(),
      0,
      0,
      0,
      0,
    ),
  );
}

function toBrl(amount: number, currency: string, usdBrlRate: number): number {
  if (currency.toUpperCase() === "USD") {
    return amount * usdBrlRate;
  }
  return amount;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Pure calculation of net worth breakdown in BRL and USD from accounts and assets.
 */
export function computeNetWorthBreakdown(
  accounts: SnapshotAccountInput[],
  assets: SnapshotAssetInput[],
  usdBrlRate: number,
): NetWorthBreakdown {
  const safeRate = usdBrlRate > 0 ? usdBrlRate : DEFAULT_USD_BRL_FALLBACK;

  let cashBrl = 0;
  let fixedIncomeBrl = 0;
  let equitiesBrl = 0;
  let cryptoBrl = 0;

  for (const account of accounts) {
    if (account.type === AccountType.CHECKING) {
      const balanceBrl = toBrl(
        Math.max(0, toNumber(account.balance)),
        account.currency,
        safeRate,
      );
      cashBrl += balanceBrl;
    }
  }

  for (const asset of assets) {
    const rawValue = toNumber(asset.quantity) * toNumber(asset.currentPrice);
    const valueBrl = Math.max(0, toBrl(rawValue, asset.currency, safeRate));

    switch (asset.assetClass) {
      case AssetClass.CASH:
        cashBrl += valueBrl;
        break;
      case AssetClass.FIXED_INCOME:
        fixedIncomeBrl += valueBrl;
        break;
      case AssetClass.BR_STOCK:
      case AssetClass.FII:
      case AssetClass.US_STOCK:
        equitiesBrl += valueBrl;
        break;
      case AssetClass.CRYPTO:
        cryptoBrl += valueBrl;
        break;
    }
  }

  const roundedCash = round2(cashBrl);
  const roundedFixed = round2(fixedIncomeBrl);
  const roundedEquities = round2(equitiesBrl);
  const roundedCrypto = round2(cryptoBrl);
  const totalBrl = round2(
    roundedCash + roundedFixed + roundedEquities + roundedCrypto,
  );
  const totalUsd = round2(totalBrl / safeRate);

  return {
    totalBrl,
    totalUsd,
    cashBrl: roundedCash,
    fixedIncomeBrl: roundedFixed,
    equitiesBrl: roundedEquities,
    cryptoBrl: roundedCrypto,
    usdBrlRate: Number(safeRate.toFixed(4)),
  };
}

/**
 * Computes and upserts the NetWorthSnapshot for the normalized UTC day.
 * Safe to invoke repeatedly during manual or scheduled syncs.
 */
export async function upsertDailyNetWorthSnapshot(options?: {
  date?: Date;
  usdBrlRate?: number;
}): Promise<NetWorthSnapshot> {
  const parsed = snapshotOptionsSchema.parse(options ?? {});
  const snapshotDate = normalizeToUtcMidnight(parsed.date ?? new Date());

  const [accounts, assets, latestSnapshot] = await Promise.all([
    prisma.account.findMany({
      select: {
        type: true,
        balance: true,
        currency: true,
      },
    }),
    prisma.asset.findMany({
      select: {
        assetClass: true,
        quantity: true,
        currentPrice: true,
        currency: true,
      },
    }),
    parsed.usdBrlRate
      ? Promise.resolve(null)
      : prisma.netWorthSnapshot.findFirst({
          orderBy: { date: "desc" },
          select: { usdBrlRate: true },
        }),
  ]);

  const effectiveRate =
    parsed.usdBrlRate ??
    (latestSnapshot ? toNumber(latestSnapshot.usdBrlRate) : DEFAULT_USD_BRL_FALLBACK);

  const breakdown = computeNetWorthBreakdown(accounts, assets, effectiveRate);

  return prisma.netWorthSnapshot.upsert({
    where: { date: snapshotDate },
    update: {
      totalBrl: breakdown.totalBrl.toFixed(2),
      totalUsd: breakdown.totalUsd.toFixed(2),
      cashBrl: breakdown.cashBrl.toFixed(2),
      fixedIncomeBrl: breakdown.fixedIncomeBrl.toFixed(2),
      equitiesBrl: breakdown.equitiesBrl.toFixed(2),
      cryptoBrl: breakdown.cryptoBrl.toFixed(2),
      usdBrlRate: breakdown.usdBrlRate.toFixed(4),
    },
    create: {
      date: snapshotDate,
      totalBrl: breakdown.totalBrl.toFixed(2),
      totalUsd: breakdown.totalUsd.toFixed(2),
      cashBrl: breakdown.cashBrl.toFixed(2),
      fixedIncomeBrl: breakdown.fixedIncomeBrl.toFixed(2),
      equitiesBrl: breakdown.equitiesBrl.toFixed(2),
      cryptoBrl: breakdown.cryptoBrl.toFixed(2),
      usdBrlRate: breakdown.usdBrlRate.toFixed(4),
    },
  });
}
