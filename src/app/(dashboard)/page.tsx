import { AccountType, AssetClass, TransactionType } from "@prisma/client";
import { redirect } from "next/navigation";
import { DashboardView } from "@/components/dashboard/dashboard-view";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { generateRecommendations } from "@/lib/engines/advisor";
import { toNumber } from "@/lib/engines/classifier";
import { ASSET_CLASS_LABELS } from "@/lib/format";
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

  const [accounts, assets, allocationTargets, budgetLimits, transactions, snapshots] =
    await Promise.all([
      prisma.account.findMany(),
      prisma.asset.findMany(),
      prisma.allocationTarget.findMany(),
      prisma.budgetLimit.findMany(),
      prisma.transaction.findMany({ orderBy: { date: "asc" } }),
      prisma.netWorthSnapshot.findMany({ orderBy: { date: "asc" }, take: 90 }),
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

  const accountCurrencyById = new Map(
    accounts.map((acc) => [acc.id, acc.currency]),
  );

  const expenseTransactions = transactions
    .filter(
      (tx) =>
        tx.type === TransactionType.EXPENSE &&
        !tx.isInternalTransfer &&
        !INTERNAL_CATEGORIES.has(tx.category),
    )
    .map((tx) => {
      const accCurrency = accountCurrencyById.get(tx.accountId) ?? "BRL";
      return {
        dateIso: tx.date.toISOString(),
        amountBrl: convertValueToBrl(
          Math.abs(toNumber(tx.amount)),
          accCurrency,
          usdBrlRate,
        ),
        category: tx.category,
        description: tx.description,
      };
    });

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
      expenseTransactions={expenseTransactions}
      recommendations={advisorOutput.recommendations}
    />
  );
}
