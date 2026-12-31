import { AccountOwnership, AccountType, TransactionType } from "@prisma/client";
import { evaluateGoalsOverview, type FinancialGoalInput } from "@/lib/engines/goals";
import { computeNetWorthBreakdown } from "@/lib/engines/snapshot";
import { currentRate, personalLedger } from "@/lib/ledger";
import { toNumber } from "@/lib/money";
import type { AllMarketIndicators } from "@/lib/integrations/macro-onchain";
import { prisma } from "@/lib/prisma";

export async function loadGoalsOverview(indicators: AllMarketIndicators | null, now = new Date()) {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 3, 1));
  const [goals, assets, accounts, history, usdBrlRate] = await Promise.all([
    prisma.financialGoal.findMany({
      include: { assetLinks: { include: { asset: true } } },
      orderBy: [{ targetDate: "asc" }, { id: "asc" }],
    }),
    prisma.asset.findMany({
      where: { closedAt: null },
      include: { goalLinks: { select: { goalId: true, allocationPct: true } } },
      orderBy: [{ assetClass: "asc" }, { symbol: "asc" }],
    }),
    prisma.account.findMany({
      where: { type: { in: [AccountType.CHECKING, AccountType.CREDIT_CARD] }, ownership: AccountOwnership.PERSONAL },
      select: { balance: true, currency: true, type: true, externalId:true, balanceObservedAt:true },
    }),
    personalLedger(start, end),
    currentRate(),
  ]);

  const inBrl = (amount: number, currency: string) =>
    currency === "BRL" || amount === 0 ? amount : currency === "USD" && usdBrlRate ? amount * usdBrlRate : null;
  const position = (asset: { quantity: Parameters<typeof toNumber>[0]; currentPrice: Parameters<typeof toNumber>[0]; closedAt: Date | null }) =>
    asset.closedAt ? 0 : Math.max(0, toNumber(asset.quantity) * toNumber(asset.currentPrice));

  const portfolio = computeNetWorthBreakdown(accounts, assets, usdBrlRate);

  const periods = new Map<string, { income: number; expense: number }>();
  for (const row of history.rows) {
    const period = periods.get(row.period) ?? { income: 0, expense: 0 };
    if (row.type === TransactionType.INCOME) period.income += row.amountBrl;
    else period.expense += row.amountBrl;
    periods.set(row.period, period);
  }
  const complete = history.pending === 0 && periods.size === 3 &&
    [...periods.values()].every((period) => period.income > 0 && period.expense > 0);
  const estimatedMonthlySurplusBrl = complete
    ? Math.max(0, [...periods.values()].reduce((sum, period) => sum + period.income - period.expense, 0) / 3)
    : null;

  const goalInputs: FinancialGoalInput[] = goals.map((goal) => ({
    id: goal.id,
    name: goal.name,
    category: goal.category,
    targetAmount: toNumber(goal.targetAmount),
    downPaymentPct: goal.downPaymentPct === null ? null : toNumber(goal.downPaymentPct),
    manualSavedAmount: toNumber(goal.manualSavedAmount),
    monthlyContributionPlan: goal.monthlyContributionPlan === null ? null : toNumber(goal.monthlyContributionPlan),
    currency: goal.currency === "USD" ? "USD" : "BRL",
    targetDateIso: goal.targetDate.toISOString(),
    adjustForInflation: goal.adjustForInflation,
    notes: goal.notes,
    assetLinks: goal.assetLinks.map(({ asset, ...link }) => ({
      id: link.id,
      assetId: link.assetId,
      symbol: asset.symbol,
      name: asset.name,
      assetClass: asset.assetClass,
      institution: asset.institution,
      currency: asset.currency === "USD" ? "USD" : "BRL",
      totalValueNative: position(asset),
      valuationMissing: !asset.closedAt && toNumber(asset.quantity) > 0 && (!["BRL", "USD"].includes(asset.currency) || toNumber(asset.currentPrice) <= 0),
      allocationPct: toNumber(link.allocationPct),
    })),
  }));

  return {
    overview: evaluateGoalsOverview({
      goals: goalInputs,
      totalPortfolioBrl: Math.max(0, portfolio.totalBrl),
      portfolioValuationMissing: !portfolio.complete,
      estimatedMonthlySurplusBrl,
      usdBrlRate,
      indicators,
      now,
    }),
    availableAssets: assets.map((asset) => ({
      id: asset.id,
      symbol: asset.symbol,
      name: asset.name,
      assetClass: asset.assetClass,
      institution: asset.institution,
      currency: asset.currency === "USD" ? "USD" as const : "BRL" as const,
      totalNative: position(asset),
      totalBrl: toNumber(asset.currentPrice) <= 0 && toNumber(asset.quantity) > 0 ? null : inBrl(position(asset), asset.currency),
      linkedByGoalId: asset.goalLinks.map((link) => ({ goalId: link.goalId, allocationPct: toNumber(link.allocationPct) })),
      totalLinkedPct: asset.goalLinks.reduce((sum, link) => sum + toNumber(link.allocationPct), 0),
    })),
  };
}
