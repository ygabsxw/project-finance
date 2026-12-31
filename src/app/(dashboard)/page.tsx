import { AccountType, TransactionType } from "@prisma/client";
import { redirect } from "next/navigation";
import type { CfoInsightCardData } from "@/components/dashboard/cfo-insights-section";
import { DashboardView } from "@/components/dashboard/dashboard-view";
import {
  SILENT_LEAKS_CACHE_KEY, cfoInsightIsCurrent, silentLeakAuditIsCurrent,
  type MonthlyCfoMetrics,
  type SilentLeakAuditResult,
} from "@/lib/ai/insights";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { generateRecommendations } from "@/lib/engines/advisor";
import { inBrl, money, monthKey, monthStart, toNumber } from "@/lib/money";
import { personalLedger, currentRate, rateReference } from "@/lib/ledger";
import { computeNetWorthBreakdown } from "@/lib/engines/snapshot";
import { SourceSummary } from "@/components/dashboard/source-summary";
import { loadGoalsOverview } from "@/lib/goals-query";
import { ASSET_CLASS_LABELS } from "@/lib/format";
import { getMacroMarketIndicators } from "@/lib/integrations/macro-onchain";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function DashboardHomePage() {
  try {
    await requireAuthorizedUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      redirect("/login");
    }
    throw error;
  }

  const now = new Date();
  const [accounts, assets, allocationTargets, budgetLimits, flow, snapshots,
    latestMonthlyInsight, cachedLeakAudit, indicators, rate, reference] = await Promise.all([
    prisma.account.findMany(),
    prisma.asset.findMany({where:{closedAt:null, quantity:{gt:0}}, include:{goalLinks:true}}),
    prisma.allocationTarget.findMany(),
    prisma.budgetLimit.findMany(),
    personalLedger(monthStart(now,-5), monthStart(now,1)),
    prisma.netWorthSnapshot.findMany({where:{quality:"NET",date:{lte:now}}, orderBy:{date:"desc"}, take:90}),
    prisma.monthlyInsight.findFirst({orderBy:{monthKey:"desc"}}),
    prisma.marketIndicatorCache.findUnique({where:{key:SILENT_LEAKS_CACHE_KEY}}),
    getMacroMarketIndicators().catch(()=>null),
    currentRate(), rateReference(),
  ]);
  const [cfoValid, leakValid, { overview: goalsOverview }] = await Promise.all([
    latestMonthlyInsight && cfoInsightIsCurrent(latestMonthlyInsight.monthKey,latestMonthlyInsight.summaryJson),
    cachedLeakAudit && silentLeakAuditIsCurrent(cachedLeakAudit.payloadJson),
    loadGoalsOverview(indicators,now),
  ]);
  const worth = computeNetWorthBreakdown(accounts,assets,rate);
  const portfolio = computeNetWorthBreakdown([],assets,rate);
  const transactions = flow.rows.map(tx=>({...tx, date:tx.effectiveDate, amount:tx.amountBrl}));
  const advisorOutput = generateRecommendations({
    accounts:accounts.filter(a=>a.ownership==="PERSONAL"), assets, allocationTargets, budgetLimits,
    transactions, usdBrlRate:rate ?? Number.NaN, indicators, obligationsBrl:worth.liabilitiesBrl,
    incomplete: !worth.complete || flow.pending>0,
    committedBrl: assets.reduce((sum,a)=> sum + (a.isLiquid ? (inBrl(a.quantity.mul(a.currentPrice),a.currency,rate) ?? 0)
      * a.goalLinks.reduce((pct,l)=>pct+toNumber(l.allocationPct),0)/100 : 0),0),
  });
  const checkingBalanceBrl = worth.checkingBrl;
  const investedTotalBrl = portfolio.grossBrl;
  const totalNetWorthBrl = worth.totalBrl;
  const cashflowByMonth = new Map<string,{label:string;incomeBrl:number;expenseBrl:number}>();
  for(const tx of transactions){
    const row = cashflowByMonth.get(tx.period) ?? {
      label: tx.date.toLocaleDateString("pt-BR",{timeZone:"UTC",month:"short",year:"2-digit"}),
      incomeBrl:0,expenseBrl:0,
    };
    const key = tx.type === TransactionType.INCOME ? "incomeBrl" : "expenseBrl";
    row[key] = money(row[key]+tx.amountBrl);
    cashflowByMonth.set(tx.period,row);
  }
  const month = monthKey(now);
  const monthlyIncomeBrl = cashflowByMonth.get(month)?.incomeBrl ?? 0;
  const monthlyExpenseBrl = cashflowByMonth.get(month)?.expenseBrl ?? 0;
  const savingsRatePct = monthlyIncomeBrl && !flow.pending ? 100*(monthlyIncomeBrl-monthlyExpenseBrl)/monthlyIncomeBrl : null;

  const allocationByClass = advisorOutput.allocationBreakdown.map((item) => ({
    name: ASSET_CLASS_LABELS[item.assetClass],
    valueBrl: item.currentValueBrl,
  }));

  const institutionTotals = new Map<string, number>();
  const currencyTotals = new Map<string, number>();

  for (const acc of accounts) {
    if (acc.ownership !== "PERSONAL" || acc.type !== AccountType.CHECKING) {
      continue;
    }
    const bal = Math.max(0, toNumber(acc.balance));
    const valBrl = inBrl(bal, acc.currency, rate);
    if (valBrl === null) continue;
    institutionTotals.set(
      acc.institution,
      (institutionTotals.get(acc.institution) ?? 0) + valBrl,
    );
    const currKey = acc.currency.toUpperCase() === "USD" ? "USD" : "BRL";
    currencyTotals.set(currKey, (currencyTotals.get(currKey) ?? 0) + valBrl);
  }

  for (const asset of assets) {
    const valBrl = inBrl(asset.quantity.mul(asset.currentPrice), asset.currency,rate);
    if (valBrl === null) continue;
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

  const serializedAccounts = accounts.filter(a=>["USD","BRL"].includes(a.currency)).map((acc) => ({
    id: acc.id,
    name: acc.name,
    institution: acc.institution,
    type: acc.type,
    balance: toNumber(acc.balance),
    observedAt: acc.balanceObservedAt?.toISOString() ?? null,
    currency: acc.currency.toUpperCase() === "USD" ? ("USD" as const) : ("BRL" as const),
    sourceLabel: acc.externalId?.startsWith("pluggy-acc-")
      ? ("Open Finance" as const)
      : acc.externalId?.startsWith("binance-")
        ? ("Binance" as const)
        : ("Manual" as const),
  }));

  const serializedCfoInsight: CfoInsightCardData | null = latestMonthlyInsight && cfoValid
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

  const serializedLeakAudit: SilentLeakAuditResult | null = cachedLeakAudit && leakValid
    ? (cachedLeakAudit.payloadJson as unknown as SilentLeakAuditResult)
    : null;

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
    <div className="space-y-5">
    <SourceSummary pending={flow.pending} stale={Boolean(latestMonthlyInsight && !cfoValid || cachedLeakAudit && !leakValid)} reference={rate ? reference : null} />
    <DashboardView
      kpis={{
        month, complete:worth.complete, grossBrl:worth.grossBrl, liabilitiesBrl:worth.liabilitiesBrl,
        totalNetWorthBrl,
        checkingBalanceBrl,
        investedTotalBrl,
        monthlyIncomeBrl,
        monthlyExpenseBrl,
        savingsRatePct,
      }}
      accounts={serializedAccounts}
      emergencyFund={advisorOutput.emergencyFund}
      allocationByClass={worth.complete ? allocationByClass : []}
      allocationByInstitution={worth.complete ? allocationByInstitution : []}
      allocationByCurrency={worth.complete ? allocationByCurrency : []}
      snapshots={snapshots.reverse().map((snap) => ({
        dateIso: snap.date.toISOString(),
        totalBrl: toNumber(snap.totalBrl),
        totalUsd: snap.totalUsd === null ? null : toNumber(snap.totalUsd),
      }))}
      monthlyCashflow={monthlyCashflow}
      recommendations={advisorOutput.recommendations}
      cfoInsight={serializedCfoInsight}
      silentLeakAudit={serializedLeakAudit}
      indicators={indicators}
      goalsPreview={goalsOverview.ratesMissing ? null : goalsPreview}
    />
    </div>
  );
}
