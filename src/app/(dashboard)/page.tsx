import { reopenedIds } from "@/lib/engines/reconciliation";
import { AccountType, TransactionType } from "@prisma/client";
import { redirect } from "next/navigation";
import type { CfoInsightCardData } from "@/components/dashboard/cfo-insights-section";
import { DashboardView } from "@/components/dashboard/dashboard-view";
import {
  SILENT_LEAKS_CACHE_KEY,
  cfoInsightIsCurrent,
  silentLeakAuditIsCurrent,
  type MonthlyCfoMetrics,
  type SilentLeakAuditResult,
} from "@/lib/ai/insights";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { generateRecommendations } from "@/lib/engines/advisor";
import { hasKnownBalance, inBrl, money, monthKey, monthStart, toNumber } from "@/lib/money";
import { personalLedger, currentRate, rateReference } from "@/lib/ledger";
import { computeNetWorthBreakdown } from "@/lib/engines/snapshot";
import { SourceSummary } from "@/components/dashboard/source-summary";
import { loadGoalsOverview } from "@/lib/goals-query";
import { ASSET_CLASS_LABELS, formatCurrency, formatDateBr } from "@/lib/format";
import { getMacroMarketIndicators } from "@/lib/integrations/macro-onchain";
import { calendar, project } from "@/lib/planning";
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
  const [
    accounts,
    assets,
    allocationTargets,
    budgetLimits,
    flow,
    snapshots,
    grossHistory,
    latestMonthlyInsight,
    cachedLeakAudit,
    indicators,
    rate,
    reference,
    plans,
    scheduled,
    lastRun,
    pendingIds,
  ] = await Promise.all([
    prisma.account.findMany(),
    prisma.asset.findMany({ where: { closedAt: null, quantity: { gt: 0 } }, include: { goalLinks: true } }),
    prisma.allocationTarget.findMany(),
    prisma.budgetLimit.findMany(),
    personalLedger(monthStart(now, -5), monthStart(now, 1)),
    prisma.netWorthSnapshot.findMany({
      where: { quality: "NET", date: { lte: now } },
      orderBy: { date: "desc" },
      select: {date:true,totalBrl:true,totalUsd:true},
      take: 90,
    }),
    prisma.netWorthSnapshot.findMany({
      where: { quality: "LEGACY", date: { lte: now } },
      orderBy: { date: "asc" },
      select: { date: true, totalBrl: true, totalUsd: true },
    }),
    prisma.monthlyInsight.findFirst({ orderBy: { monthKey: "desc" } }),
    prisma.marketIndicatorCache.findUnique({ where: { key: SILENT_LEAKS_CACHE_KEY } }),
    getMacroMarketIndicators().catch(() => null),
    currentRate(),
    rateReference(),
    prisma.financialGoal.findMany({ where: { monthlyContributionPlan: { gt: 0 } } }),
    prisma.transaction.findMany({
      where: {
        date: { gte: new Date(+now - 62 * 86400000), lt: new Date(+now + 31 * 86400000) },
        account: { ownership: "PERSONAL", type: "CHECKING" },
        OR: [{ isRecurring: true }, { date: { gte: now } }],
      },
    }),
    prisma.syncRun.findFirst({ orderBy: { startedAt: "desc" } }),
    reopenedIds(),
  ]);
  const [cfoValid, leakValid, { overview: goalsOverview }] = await Promise.all([
    latestMonthlyInsight &&
      cfoInsightIsCurrent(latestMonthlyInsight.monthKey, latestMonthlyInsight.summaryJson),
    cachedLeakAudit && silentLeakAuditIsCurrent(cachedLeakAudit.payloadJson),
    loadGoalsOverview(indicators, now),
  ]);
  const worth = computeNetWorthBreakdown(accounts, assets, rate);
  const forecast = calendar(now, accounts, scheduled, plans, rate, pendingIds);
  const scenario = project(forecast.cash, forecast.events);
  const stalePrices = assets.filter((a) => !a.priceAt || +now - +a.priceAt > 7 * 86400000).length;
  const degraded = Boolean(
    lastRun && (lastRun.state !== "SUCCESS" || +now - +lastRun.startedAt > 12 * 3600000),
  );
  const portfolio = computeNetWorthBreakdown([], assets, rate);
  const transactions = flow.rows.map((tx) => ({ ...tx, date: tx.effectiveDate, amount: tx.amountBrl }));
  const advisorOutput = generateRecommendations({
    accounts: accounts.filter((a) => a.ownership === "PERSONAL"),
    assets,
    allocationTargets,
    budgetLimits,
    transactions,
    usdBrlRate: rate,
    indicators,
    obligationsBrl: worth.liabilitiesBrl,
    incomplete: !worth.complete || flow.pending > 0 || stalePrices > 0 || degraded,
    committedBrl: assets.reduce(
      (sum, a) =>
        sum +
        (a.isLiquid
          ? ((inBrl(a.quantity.mul(a.currentPrice), a.currency, rate) ?? 0) *
              a.goalLinks.reduce((pct, l) => pct + toNumber(l.allocationPct), 0)) /
            100
          : 0),
      0,
    ),
  });
  const checking = accounts.filter((account) => account.type === "CHECKING");
  const checkingBalanceBrl = computeNetWorthBreakdown(checking, [], rate).complete ? worth.checkingBrl : null;
  const investedTotalBrl = portfolio.complete ? portfolio.grossBrl : null;
  const accountsComplete = computeNetWorthBreakdown(accounts, [], rate).complete;
  const unpriced = portfolio.complete ? [] : assets
    .filter((asset) => !computeNetWorthBreakdown([], [asset], rate).complete)
    .map((asset) => asset.symbol);
  const totalNetWorthBrl = worth.totalBrl;
  const cashflowByMonth = new Map<string, { label: string; incomeBrl: number; expenseBrl: number }>();
  for (const tx of transactions) {
    const row = cashflowByMonth.get(tx.period) ?? {
      label: tx.date.toLocaleDateString("pt-BR", { timeZone: "UTC", month: "short", year: "2-digit" }),
      incomeBrl: 0,
      expenseBrl: 0,
    };
    const key = tx.type === TransactionType.INCOME ? "incomeBrl" : "expenseBrl";
    row[key] = money(row[key] + tx.amountBrl);
    cashflowByMonth.set(tx.period, row);
  }
  const month = monthKey(now);
  const monthlyIncomeBrl = cashflowByMonth.get(month)?.incomeBrl ?? 0;
  const monthlyExpenseBrl = cashflowByMonth.get(month)?.expenseBrl ?? 0;
  const budgetUsage = new Map<string, number>();
  for (const row of flow.rows)
    if (row.period === month && row.type === "EXPENSE")
      budgetUsage.set(row.category, money((budgetUsage.get(row.category) ?? 0) + row.amountBrl));
  const limits = budgetLimits
    .filter((b) => b.monthlyLimit.gt(0))
    .map((b) => ({
      category: b.category,
      spent: budgetUsage.get(b.category) ?? 0,
      limit: toNumber(b.monthlyLimit),
    }))
    .sort((a, b) => b.spent / b.limit - a.spent / a.limit);
  const savingsRatePct =
    monthlyIncomeBrl && !flow.pending
      ? (100 * (monthlyIncomeBrl - monthlyExpenseBrl)) / monthlyIncomeBrl
      : null;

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
    institutionTotals.set(acc.institution, (institutionTotals.get(acc.institution) ?? 0) + valBrl);
    const currKey = acc.currency.toUpperCase() === "USD" ? "USD" : "BRL";
    currencyTotals.set(currKey, (currencyTotals.get(currKey) ?? 0) + valBrl);
  }

  for (const asset of assets) {
    const valBrl = inBrl(asset.quantity.mul(asset.currentPrice), asset.currency, rate);
    if (valBrl === null) continue;
    institutionTotals.set(asset.institution, (institutionTotals.get(asset.institution) ?? 0) + valBrl);
    const currKey = asset.currency.toUpperCase() === "USD" ? "USD" : "BRL";
    currencyTotals.set(currKey, (currencyTotals.get(currKey) ?? 0) + valBrl);
  }

  const allocationByInstitution = Array.from(institutionTotals.entries()).map(([name, valueBrl]) => ({
    name,
    valueBrl,
  }));

  const allocationByCurrency = Array.from(currencyTotals.entries()).map(([name, valueBrl]) => ({
    name,
    valueBrl,
  }));

  const monthlyCashflow = Array.from(cashflowByMonth.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-6)
    .map(([, val]) => ({
      monthLabel: val.label,
      incomeBrl: val.incomeBrl,
      expenseBrl: val.expenseBrl,
    }));

  const serializedAccounts = accounts
    .filter((a) => ["USD", "BRL"].includes(a.currency))
    .map((acc) => ({
      id: acc.id,
      name: acc.name,
      institution: acc.institution,
      type: acc.type,
      balance: hasKnownBalance(acc) ? toNumber(acc.balance) : null,
      observedAt: acc.balanceObservedAt?.toISOString() ?? null,
      currency: acc.currency.toUpperCase() === "USD" ? ("USD" as const) : ("BRL" as const),
      sourceLabel: acc.externalId?.startsWith("pluggy-acc-")
        ? ("Open Finance" as const)
        : acc.externalId?.startsWith("binance-")
          ? ("Binance" as const)
          : acc.externalId
            ? ("Atalhos" as const)
            : ("Manual" as const),
    }));

  const serializedCfoInsight: CfoInsightCardData | null =
    latestMonthlyInsight && cfoValid
      ? {
          id: latestMonthlyInsight.id,
          monthKey: latestMonthlyInsight.monthKey,
          wentWell: latestMonthlyInsight.wentWell,
          watchOut: latestMonthlyInsight.watchOut,
          actionPlan: latestMonthlyInsight.actionPlan,
          modelUsed: latestMonthlyInsight.modelUsed,
          updatedAtIso: latestMonthlyInsight.updatedAt.toISOString(),
          summary: (latestMonthlyInsight.summaryJson as unknown as MonthlyCfoMetrics) ?? null,
        }
      : null;

  const serializedLeakAudit: SilentLeakAuditResult | null =
    cachedLeakAudit && leakValid ? (cachedLeakAudit.payloadJson as unknown as SilentLeakAuditResult) : null;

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
      <DashboardView
        kpis={{
          month,
          complete: worth.complete,
          showSubtotal: accountsComplete && unpriced.length > 0 && unpriced.length < assets.length,
          unpriced,
          grossBrl: worth.grossBrl,
          liabilitiesBrl: worth.liabilitiesBrl,
          totalNetWorthBrl,
          checkingBalanceBrl,
          investedTotalBrl,
          monthlyIncomeBrl: cashflowByMonth.has(month) ? monthlyIncomeBrl : null,
          monthlyExpenseBrl: cashflowByMonth.has(month) ? monthlyExpenseBrl : null,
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
        grossHistory={grossHistory.map((snap) => ({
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
      >
        <section className="space-y-3 rounded-xl border border-gold/25 bg-card p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs text-muted-foreground">Caixa pessoal declarado · BRL</p>
              <p className="text-2xl font-semibold tabular-nums">
                {!forecast.cashKnown
                  ? "Não informado"
                  : forecast.gaps.length
                    ? "Saldo parcial"
                    : formatCurrency(forecast.cash)}
              </p>
            </div>
            <a href="/planejamento" className="text-sm text-gold">
              {scenario.rows.length && !forecast.gaps.length
                ? "Menor saldo projetado " + formatCurrency(scenario.minimum)
                : "Conferir próximos 30 dias"}{" "}
              →
            </a>
          </div>
          {scenario.rows[0] && (
            <p className="text-sm">
              Próximo compromisso · {formatDateBr(scenario.rows[0].date)} · {scenario.rows[0].name} ·{" "}
              {formatCurrency(scenario.rows[0].amount)} ({scenario.rows[0].kind})
            </p>
          )}
          {limits.length > 0 && (
            <a className="block text-sm" href="/gastos">
              Maior uso do orçamento · {limits[0].category} · {formatCurrency(limits[0].spent)} de{" "}
              {formatCurrency(limits[0].limit)} →
            </a>
          )}
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer text-gold">Explicar saldos e patrimônio</summary>
            <p className="my-2">
              Caixa soma os saldos das contas correntes próprias. O patrimônio líquido inclui custódia e
              desconta dívidas, inclusive cartão. Carteiras de corretoras não são somadas à custódia. Benefícios
              e terceiros ficam fora.
            </p>
            {accounts.map((a) => (
              <p key={a.id}>
                {a.name} ·{" "}
                {hasKnownBalance(a) ? a.balance.toFixed(2) + " " + a.currency : "saldo não informado"} ·{" "}
                {a.ownership !== "PERSONAL"
                  ? "fora do cálculo"
                  : a.type === "CHECKING"
                    ? "caixa"
                    : a.type === "CREDIT_CARD"
                      ? "fatura"
                      : "saldo agregado excluído"}
              </p>
            ))}
            {assets.map((a) => (
              <p key={a.id}>
                {a.symbol} · {a.quantity.toString()} ×{" "}
                {a.currentPrice.gt(0) ? a.currentPrice.toString() + " " + a.currency : "preço indisponível"} ·{" "}
                {a.priceAt ? formatDateBr(a.priceAt) : "sem data de cotação"}
              </p>
            ))}
          </details>
          {stalePrices > 0 && (
            <p className="text-xs">
              Preços sem data ou com mais de sete dias em {stalePrices} posição(ões). A avaliação usa os últimos
              valores declarados.
            </p>
          )}
          {goalsOverview.ratesMissing && (
            <a className="block text-sm text-gold" href="/metas">
              Metas com avaliação parcial →
            </a>
          )}
        </section>
      </DashboardView>
      <SourceSummary
        run={lastRun}
        pending={flow.pending}
        stale={Boolean((latestMonthlyInsight && !cfoValid) || (cachedLeakAudit && !leakValid))}
        reference={rate ? reference : null}
      />
    </div>
  );
}
