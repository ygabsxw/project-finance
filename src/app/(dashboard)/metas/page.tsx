import { AccountOwnership, AccountType, TransactionType } from "@prisma/client";
import { redirect } from "next/navigation";
import { GoalsView, type AvailableGoalAsset } from "@/components/goals/goals-view";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { toNumber } from "@/lib/engines/classifier";
import {
  evaluateGoalsOverview,
  type FinancialGoalInput,
} from "@/lib/engines/goals";
import { getAllMarketIndicators } from "@/lib/integrations/macro-onchain";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const INTERNAL_CATEGORIES = new Set([
  "Transferência Interna",
  "Pagamento de Fatura",
  "Same person transfer",
]);

export default async function MetasPage() {
  try {
    await requireAuthorizedUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      redirect("/login");
    }
    throw error;
  }

  const now = new Date();
  const ninetyDaysAgo = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);

  const [
    rawGoals,
    rawAssets,
    accounts,
    recentTransactions,
    latestSnapshot,
    indicators,
  ] = await Promise.all([
    prisma.financialGoal.findMany({
      include: {
        assetLinks: {
          include: {
            asset: true,
          },
        },
      },
      orderBy: { targetDate: "asc" },
    }),
    prisma.asset.findMany({
      include: {
        goalLinks: {
          select: {
            goalId: true,
            allocationPct: true,
          },
        },
      },
      orderBy: [{ assetClass: "asc" }, { symbol: "asc" }],
    }),
    prisma.account.findMany({
      select: {
        id: true,
        type: true,
        ownership: true,
        balance: true,
        currency: true,
      },
    }),
    prisma.transaction.findMany({
      where: {
        date: { gte: ninetyDaysAgo },
        isInternalTransfer: false,
      },
      select: {
        amount: true,
        type: true,
        category: true,
        account: {
          select: {
            ownership: true,
          },
        },
      },
    }),
    prisma.netWorthSnapshot.findFirst({
      orderBy: { date: "desc" },
      select: { usdBrlRate: true },
    }),
    getAllMarketIndicators().catch(() => null),
  ]);

  const usdBrlRate = latestSnapshot
    ? toNumber(latestSnapshot.usdBrlRate)
    : 5.7;

  const checkingBrl = accounts
    .filter((acc) => acc.type === AccountType.CHECKING)
    .reduce((sum, acc) => {
      const bal = Math.max(0, toNumber(acc.balance));
      return (
        sum + (acc.currency.toUpperCase() === "USD" ? bal * usdBrlRate : bal)
      );
    }, 0);

  const investedBrl = rawAssets.reduce((sum, asset) => {
    const val = Math.max(
      0,
      toNumber(asset.quantity) * toNumber(asset.currentPrice),
    );
    return (
      sum + (asset.currency.toUpperCase() === "USD" ? val * usdBrlRate : val)
    );
  }, 0);

  const totalPortfolioBrl = checkingBrl + investedBrl;

  // Estimate personal monthly surplus over the last 90 days (3 months)
  let personalIncome90d = 0;
  let personalExpense90d = 0;
  for (const tx of recentTransactions) {
    if (tx.account.ownership !== AccountOwnership.PERSONAL) continue;
    if (INTERNAL_CATEGORIES.has(tx.category)) continue;
    const val = Math.abs(toNumber(tx.amount));
    if (tx.type === TransactionType.INCOME) {
      personalIncome90d += val;
    } else {
      personalExpense90d += val;
    }
  }
  const estimatedMonthlySurplusBrl = Math.max(
    0,
    (personalIncome90d - personalExpense90d) / 3,
  );

  const goalInputs: FinancialGoalInput[] = rawGoals.map((goal) => ({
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
  }));

  const overview = evaluateGoalsOverview({
    goals: goalInputs,
    totalPortfolioBrl,
    estimatedMonthlySurplusBrl,
    usdBrlRate,
    indicators,
    now,
  });

  const availableAssets: AvailableGoalAsset[] = rawAssets.map((asset) => {
    const currencyNormalized =
      asset.currency.toUpperCase() === "USD" ? "USD" : "BRL";
    const totalNative = Math.max(
      0,
      toNumber(asset.quantity) * toNumber(asset.currentPrice),
    );
    const totalBrl =
      currencyNormalized === "USD" ? totalNative * usdBrlRate : totalNative;

    const totalLinkedPct = asset.goalLinks.reduce(
      (sum, item) => sum + toNumber(item.allocationPct),
      0,
    );

    return {
      id: asset.id,
      symbol: asset.symbol,
      name: asset.name,
      assetClass: asset.assetClass,
      institution: asset.institution,
      currency: currencyNormalized,
      totalNative,
      totalBrl,
      linkedByGoalId: asset.goalLinks.map((l) => ({
        goalId: l.goalId,
        allocationPct: toNumber(l.allocationPct),
      })),
      totalLinkedPct,
    };
  });

  return (
    <GoalsView overview={overview} availableAssets={availableAssets} />
  );
}
