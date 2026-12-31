import type { AccountOwnership, AccountType, AssetClass } from "@prisma/client";
import { z } from "zod";
import { rateReference } from "@/lib/ledger";
import { hasKnownBalance, decimal, inBrl, money, toNumber, type NumericLike } from "@/lib/money";
import { prisma } from "@/lib/prisma";

const usableSource = z.object({ state: z.enum(["SUCCESS", "DISABLED"]) });
const snapshotSources = z.object({
  pluggy: usableSource,
  binance: usableSource,
  cryptoQuotes: usableSource,
  market: usableSource,
});
export function allowsDailySnapshot(stages: unknown) {
  return snapshotSources.safeParse(stages).success;
}

const optionsSchema = z.object({
  date: z.date().optional(),
  usdBrlRate: z.number().positive().finite().optional(),
  fxDate: z.date().optional(),
});

export interface SnapshotAccountInput {
  type: AccountType;
  balance: NumericLike;
  currency: string;
  ownership?: AccountOwnership;
  externalId?: string | null;
  balanceObservedAt?: Date | null;
}

export interface SnapshotAssetInput {
  assetClass: AssetClass;
  quantity: NumericLike;
  currentPrice: NumericLike;
  currency: string;
  closedAt?: Date | null;
}

export function normalizeToUtcMidnight(date = new Date()) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

// Only checking balances are cash. Brokerage and wallet totals overlap custody.
// Credit card balances are amounts owed (positive) or credits (negative).
export function computeNetWorthBreakdown(
  accounts: SnapshotAccountInput[],
  assets: SnapshotAssetInput[],
  usdBrlRate: number | null,
) {
  const totals = { cashBrl: 0, fixedIncomeBrl: 0, equitiesBrl: 0, cryptoBrl: 0, liabilitiesBrl: 0 };
  let complete = true;
  let checkingBrl = 0;
  let cardCreditBrl = 0;
  for (const account of accounts) {
    if (account.ownership && account.ownership !== "PERSONAL") continue;
    if (account.type !== "CHECKING" && account.type !== "CREDIT_CARD") continue;
    if (!hasKnownBalance(account)) {
      complete = false;
      continue;
    }
    const value = inBrl(account.balance, account.currency, usdBrlRate);
    if (value === null) {
      complete = false;
      continue;
    }
    if (account.type === "CHECKING") {
      checkingBrl += value;
      totals.cashBrl += Math.max(0, value);
      totals.liabilitiesBrl += Math.max(0, -value);
    } else {
      totals.liabilitiesBrl += Math.max(0, value);
      cardCreditBrl += Math.max(0, -value);
    }
  }

  for (const asset of assets) {
    if (asset.closedAt || toNumber(asset.quantity) === 0) continue;
    const value = inBrl(
      decimal(asset.quantity).times(asset.currentPrice.toString()),
      asset.currency,
      usdBrlRate,
    );
    if (value === null || toNumber(asset.currentPrice) <= 0 || value < 0) {
      complete = false;
      continue;
    }
    const key =
      asset.assetClass === "CASH"
        ? "cashBrl"
        : asset.assetClass === "CRYPTO"
          ? "cryptoBrl"
          : asset.assetClass === "FIXED_INCOME"
            ? "fixedIncomeBrl"
            : "equitiesBrl";
    totals[key] += value;
  }
  for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] = money(totals[key]);
  const grossBrl = money(
    totals.cashBrl + totals.fixedIncomeBrl + totals.equitiesBrl + totals.cryptoBrl + cardCreditBrl,
  );
  const totalBrl = money(grossBrl - totals.liabilitiesBrl);
  const rate = usdBrlRate && usdBrlRate > 0 ? usdBrlRate : null;
  return {
    ...totals,
    checkingBrl: money(checkingBrl),
    grossBrl,
    totalBrl,
    complete,
    totalUsd: rate ? money(totalBrl / rate) : null,
    usdBrlRate: rate,
  };
}

export type NetWorthBreakdown = ReturnType<typeof computeNetWorthBreakdown>;

export async function upsertDailyNetWorthSnapshot(options?: z.input<typeof optionsSchema>) {
  const { date = new Date(), usdBrlRate, fxDate } = optionsSchema.parse(options ?? {});
  const day = normalizeToUtcMidnight(date);
  const ref = usdBrlRate ? { rate: usdBrlRate, date: fxDate ?? date } : await rateReference(date);
  const valid = ref && ref.date <= date && +date - +ref.date < 4 * 86400000 ? ref : null;
  return prisma.$transaction(async (db) => {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(9823401)`;
    // Manual edits must not promote a partial inventory to a full daily snapshot.
    const latest = await db.syncRun.findFirst({ orderBy: { startedAt: "desc" }, select: { stages: true } });
    if (latest && !allowsDailySnapshot(latest.stages))
      throw new Error("Fontes incompletas. Sincronize novamente.");
    const accounts = await db.account.findMany({ where: { ownership: "PERSONAL" } });
    const assets = await db.asset.findMany({ where: { closedAt: null, quantity: { gt: 0 } } });
    const { complete, checkingBrl, ...totals } = computeNetWorthBreakdown(
      accounts,
      assets,
      valid?.rate ?? null,
    );
    if (!complete) throw new Error("Snapshot pendente por falta de saldo, cotação ou câmbio.");
    const positions = assets.map((a) => ({
      id: a.id,
      quantity: a.quantity.toString(),
      price: a.currentPrice.toString(),
      currency: a.currency,
    }));
    const data = {
      ...totals,
      positions: { checkingBrl, assets: positions },
      quality: "NET",
      fxDate: valid?.date ?? null,
    };
    return db.netWorthSnapshot.upsert({ where: { date: day }, create: { date: day, ...data }, update: data });
  });
}
