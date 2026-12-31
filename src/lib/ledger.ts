import { cache } from "react";
import type { Prisma } from "@prisma/client";
import { bookedBrl, competence, internalCategories, monthKey, monthStart, toNumber } from "./money";
import { reopenedIds } from "./engines/reconciliation";
import { isRecentFxObservation, USD_BRL_CACHE_KEY, usdBrlObservationSchema } from "./integrations/ptax";
import { prisma } from "./prisma";

export async function rateReference(at = new Date()) {
  const [snap, cached] = await Promise.all([prisma.netWorthSnapshot.findFirst({
    where: { date: { lte: at }, fxDate: { lte: at }, usdBrlRate: { gt: 0 } },
    orderBy: [{ fxDate: "desc" }, { date: "desc" }],
    select: { fxDate: true, usdBrlRate: true },
  }), prisma.marketIndicatorCache.findUnique({
    where: { key: USD_BRL_CACHE_KEY },
    select: { payloadJson: true },
  })]);
  const parsed = usdBrlObservationSchema.safeParse(cached?.payloadJson);
  if (parsed.success) {
    const date = new Date(parsed.data.observedAt);
    if (isRecentFxObservation(date, at) && (!snap?.fxDate || date >= snap.fxDate)) {
      return { rate: parsed.data.rate, date, source: parsed.data.source };
    }
  }
  return snap?.usdBrlRate && snap.fxDate ? { rate: toNumber(snap.usdBrlRate), date: snap.fxDate } : null;
}

export const currentRate = cache(async function currentRate() {
  const ref = await rateReference();
  return ref && Date.now() - ref.date.getTime() < 4 * 86400000 ? ref.rate : null;
});

export const flowWhere = {
  isInternalTransfer: false,
  category: { notIn: internalCategories },
  reconciliation: { in: ["CONFIRMED", "PENDING"] },
} satisfies Prisma.TransactionWhereInput;

export async function ledger(from: Date, until: Date, personal = true) {
  const transactions = await prisma.transaction.findMany({
    where: {
      ...flowWhere,
      ...(personal ? { account: { ownership: "PERSONAL" } } : {}),
      date: { gte: monthStart(from, -1), lt: until },
    },
    select: {
      id: true, date: true, type: true, category: true, description: true, rawDescription: true,
      explanation: true, isRecurring: true, recurrenceType: true, isInternalTransfer: true,
      amount: true, settledAmount: true, accountCurrency: true, originalCurrency: true,
      fxRate: true, fxSource: true, fxDate: true, source: true, externalId: true, reconciliation: true,
      accountId: true,
      account: { select: { name: true, institution: true, type: true, ownership: true, currency: true } },
    },
    orderBy: [{ date: "desc" }, { id: "asc" }],
  });
  const possibleDuplicates = transactions.some((tx) => ["SHORTCUT", "OFX", "CSV"].includes(tx.source))
    ? await reopenedIds()
    : new Set<string>();
  let pending = 0;
  const rows = transactions.flatMap((tx) => {
    const effectiveDate = competence(tx.date, tx.type, tx.category, tx.account.ownership);
    if (effectiveDate < from || effectiveDate >= until) return [];
    const amountBrl = bookedBrl(tx);
    if (amountBrl === null || tx.reconciliation !== "CONFIRMED" || possibleDuplicates.has(tx.id)) {
      pending++;
      return [];
    }
    return [{ ...tx, amountBrl, effectiveDate, period: monthKey(effectiveDate) }];
  });
  return { rows, pending };
}

export const personalLedger = (from: Date, until: Date) => ledger(from, until);
