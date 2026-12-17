import { AccountType, AssetClass, TransactionType } from "@prisma/client";
import { redirect } from "next/navigation";
import type { CfoInsightCardData } from "@/components/dashboard/cfo-insights-section";
import { DashboardView } from "@/components/dashboard/dashboard-view";
import {
  SILENT_LEAKS_CACHE_KEY,
  type MonthlyCfoMetrics,
  type SilentLeakAuditResult,
} from "@/lib/ai/insights";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { generateRecommendations } from "@/lib/engines/advisor";
import { toNumber } from "@/lib/engines/classifier";
import { evaluateGoalsOverview } from "@/lib/engines/goals";
import { ASSET_CLASS_LABELS } from "@/lib/format";
import { getAllMarketIndicators } from "@/lib/integrations/macro-onchain";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

function convertValueToBrl(
  amount: number,
  currency: string,
  usdBrlRate: number,
): number {
  return currency.toUpperCase() === "USD" ? amount * usdBrlRate : amount;
}

export default async function DashboardHomePage() {
  try {
    await requireAuthorizedUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      redirect("/login");
    }
    throw error;
  }

  const [
    accounts,
    assets,
    allocationTargets,
    budgetLimits,
    transactions,
    snapshots,
    latestMonthlyInsight,
    cachedLeakAudit,
    indicators,
    rawGoals,
  ] = await Promise.all([
    prisma.account.findMany(),
    prisma.asset.findMany(),
    prisma.allocationTarget.findMany(),
    prisma.budgetLimit.findMany(),
    prisma.transaction.findMany({ orderBy: { date: "asc" } }),
    prisma.netWorthSnapshot.findMany({ orderBy: { date: "asc" }, take: 90 }),
    prisma.monthlyInsight.findFirst({ orderBy: { monthKey: "desc" } }),
    prisma.marketIndicatorCache.findUnique({
      where: { key: SILENT_LEAKS_CACHE_KEY },
    }),
    getAllMarketIndicators().catch(() => null),
    prisma.financialGoal
      .findMany({
        include: {
          assetLinks: {
            include: { asset: true },
          },
        },
        orderBy: { targetDate: "asc" },
      })
      .catch(() => []),
  ]);

  const usdBrlRate =
    snapshots.length > 0
      ? toNumber(snapshots[snapshots.length - 1].usdBrlRate)
      : 5.7;

  const advisorOutput = generateRecommendations({
    accounts,
    assets,
    allocationTargets,
    budgetLimits,
    transactions,
    usdBrlRate,
    indicators,
  });

  const checkingBalanceBrl = advisorOutput.checkingTotalBrl;

  const investedTotalBrl = assets.reduce((sum, asset) => {
    const val = toNumber(asset.quantity) * toNumber(asset.currentPrice);
    return sum + Math.max(0, convertValueToBrl(val, asset.currency, usdBrlRate));
  }, 0);

  const totalNetWorthBrl = checkingBalanceBrl + investedTotalBrl;

  // Current UTC month income & expenses (excluding internal transfers)
  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth();

  let monthlyIncomeBrl = 0;
  let monthlyExpenseBrl = 0;

  const cashflowByMonth = new Map<
    string,
    { label: string; incomeBrl: number; expenseBrl: number }
  >();

  const INTERNAL_CATEGORIES = new Set([
    "Transferência Interna",
    "Pagamento de Fatura",
    "Same person transfer",
  ]);

  for (const tx of transactions) {
    if (tx.isInternalTransfer || INTERNAL_CATEGORIES.has(tx.category)) {
      continue;
    }

    const absAmount = Math.abs(toNumber(tx.amount));
    const txYear = tx.date.getUTCFullYear();
    const txMonth = tx.date.getUTCMonth();

    if (txYear === currentYear && txMonth === currentMonth) {
      if (tx.type === TransactionType.INCOME) {
        monthlyIncomeBrl += absAmount;
      } else {
        monthlyExpenseBrl += absAmount;
      }
    }

    const monthKey = `${txYear}-${String(txMonth + 1).padStart(2, "0")}`;
    const existing = cashflowByMonth.get(monthKey) ?? {
      label: tx.date.toLocaleDateString("pt-BR", {
        timeZone: "UTC",
        month: "short",
        year: "2-digit",
      }),
      incomeBrl: 0,
      expenseBrl: 0,
    };

    if (tx.type === TransactionType.INCOME) {
      existing.incomeBrl += absAmount;
    } else {
      existing.expenseBrl += absAmount;
    }
    cashflowByMonth.set(monthKey, existing);
  }

  const savingsRatePct =
    monthlyIncomeBrl > 0
      ? ((monthlyIncomeBrl - monthlyExpenseBrl) / monthlyIncomeBrl) * 100
      : 0;

  const allocationByClass = advisorOutput.allocationBreakdown.map((item) => ({
    name: ASSET_CLASS_LABELS[item.assetClass],
    valueBrl: item.currentValueBrl,
  }));

  const institutionTotals = new Map<string, number>();
  const currencyTotals = new Map<string, number>();

  for (const acc of accounts) {
    if (acc.type !== AccountType.CHECKING) {
      continue;
    }
    const bal = Math.max(0, toNumber(acc.balance));
    const valBrl = convertValueToBrl(bal, acc.currency, usdBrlRate);
    institutionTotals.set(
      acc.institution,
      (institutionTotals.get(acc.institution) ?? 0) + valBrl,
    );
    const currKey = acc.currency.toUpperCase() === "USD" ? "USD" : "BRL";
    currencyTotals.set(currKey, (currencyTotals.get(currKey) ?? 0) + valBrl);
  }

  for (const asset of assets) {
    if (asset.assetClass === AssetClass.CASH) {
      // Avoid double counting if CASH is represented as an asset separately
    }
    const raw = toNumber(asset.quantity) * toNumber(asset.currentPrice);
    const valBrl = Math.max(0, convertValueToBrl(raw, asset.currency, usdBrlRate));
    institutionTotals.set(
      asset.institution,
      (institutionTotals.get(asset.institution) ?? 0) + valBrl,
    );
    const currKey = asset.currency.toUpperCase() === "USD" ? "USD" : "BRL";
    currencyTotals.set(currKey, (currencyTotals.get(currKey) ?? 0) + valBrl);
  }

  const allocationByInstitution = Array.from(institutionTotals.entries()).map(
    ([name, valueBrl]) => ({ name, valueBrl }),
  );

  const allocationByCurrency = Array.from(currencyTotals.entries()).map(
    ([name, valueBrl]) => ({ name, valueBrl }),
  );

  const monthlyCashflow = Array.from(cashflowByMonth.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-6)
    .map(([, val]) => ({
      monthLabel: val.label,
      incomeBrl: val.incomeBrl,
      expenseBrl: val.expenseBrl,
    }));

  const serializedAccounts = accounts.map((acc) => ({
    id: acc.id,
    name: acc.name,
    institution: acc.institution,
    type: acc.type,
    balance: toNumber(acc.balance),
    currency: acc.currency.toUpperCase() === "USD" ? ("USD" as const) : ("BRL" as const),
    sourceLabel: acc.externalId?.startsWith("pluggy-acc-")
      ? ("Open Finance" as const)
      : acc.externalId?.startsWith("binance-")
        ? ("Binance" as const)
        : ("Manual" as const),
  }));

  const serializedCfoInsight: CfoInsightCardData | null = latestMonthlyInsight
    ? {
        id: latestMonthlyInsight.id,
        monthKey: latestMonthlyInsight.monthKey,
        wentWell: latestMonthlyInsight.wentWell,
        watchOut: latestMonthlyInsight.watchOut,
        actionPlan: latestMonthlyInsight.actionPlan,
        modelUsed: latestMonthlyInsight.modelUsed,
        updatedAtIso: latestMonthlyInsight.updatedAt.toISOString(),
        summary:
          (latestMonthlyInsight.summaryJson as unknown as MonthlyCfoMetrics) ??
          null,
      }
    : null;

  const serializedLeakAudit: SilentLeakAuditResult | null = cachedLeakAudit
    ? (cachedLeakAudit.payloadJson as unknown as SilentLeakAuditResult)
    : null;

  const goalsOverview = evaluateGoalsOverview({
    goals: rawGoals.map((goal) => ({
      id: goal.id,
      name: goal.name,
      category: goal.category,
      targetAmount: toNumber(goal.targetAmount),
      downPaymentPct:
        goal.downPaymentPct !== null ? toNumber(goal.downPaymentPct) : null,
      manualSavedAmount: toNumber(goal.manualSavedAmount),
      monthlyContributionPlan:
        goal.monthlyContributionPlan !== null
          ? toNumber(goal.monthlyContributionPlan)
          : null,
      currency: goal.currency.toUpperCase() === "USD" ? "USD" : "BRL",
      targetDateIso: goal.targetDate.toISOString(),
      adjustForInflation: goal.adjustForInflation,
      notes: goal.notes,
      assetLinks: goal.assetLinks.map((link) => ({
        id: link.id,
        assetId: link.assetId,
        symbol: link.asset.symbol,
        name: link.asset.name,
        assetClass: link.asset.assetClass,
        institution: link.asset.institution,
        currency: link.asset.currency.toUpperCase() === "USD" ? "USD" : "BRL",
        totalValueNative: Math.max(
          0,
          toNumber(link.asset.quantity) * toNumber(link.asset.currentPrice),
        ),
        allocationPct: toNumber(link.allocationPct),
      })),
    })),
    totalPortfolioBrl: totalNetWorthBrl,
    estimatedMonthlySurplusBrl: Math.max(0, monthlyIncomeBrl - monthlyExpenseBrl),
    usdBrlRate,
    indicators,
    now,
  });

  const goalsPreview = {
    totalCount: goalsOverview.goals.length,
    totalSavedBrl: goalsOverview.totalSavedBrl,
    totalTargetBrl: goalsOverview.totalTargetBrl,
    overallProgressPct: goalsOverview.overallProgressPct,
    items: goalsOverview.goals.slice(0, 3).map((g) => ({
      id: g.id,
      name: g.name,
      monthsRemaining: g.monthsRemaining,
      progressPct: g.progressPct,
      currentSavedBrl: g.currentSavedBrl,
      effectiveTargetBrl: g.effectiveTargetBrl,
      requiredMonthlyBrl: g.requiredMonthlyBrl,
      status: g.status,
    })),
  };

  return (
    <DashboardView
      kpis={{
        totalNetWorthBrl,
        checkingBalanceBrl,
        investedTotalBrl,
        monthlyIncomeBrl,
        monthlyExpenseBrl,
        savingsRatePct,
      }}
      accounts={serializedAccounts}
      emergencyFund={advisorOutput.emergencyFund}
      allocationByClass={allocationByClass}
      allocationByInstitution={allocationByInstitution}
      allocationByCurrency={allocationByCurrency}
      snapshots={snapshots.map((snap) => ({
        dateIso: snap.date.toISOString(),
        totalBrl: toNumber(snap.totalBrl),
        totalUsd: toNumber(snap.totalUsd),
      }))}
      monthlyCashflow={monthlyCashflow}
      recommendations={advisorOutput.recommendations}
      cfoInsight={serializedCfoInsight}
      silentLeakAudit={serializedLeakAudit}
      indicators={indicators}
      goalsPreview={goalsPreview}
    />
  );
}
