import { TransactionType } from "@prisma/client";
import { redirect } from "next/navigation";
import { RulesAndBudgetsView } from "@/components/rules/rules-budgets-view";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { toNumber, money } from "@/lib/money";
import { personalLedger } from "@/lib/ledger";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function RulesAndBudgetsPage() {
  try {
    await requireAuthorizedUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      redirect("/login");
    }
    throw error;
  }

  const now = new Date();
  const monthStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0),
  );
  const nextMonthStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0),
  );

  const [rules, budgets, currentMonthExpenses, accounts] = await Promise.all([
    prisma.classificationRule.findMany({
      orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
    }),
    prisma.budgetLimit.findMany({
      orderBy: { category: "asc" },
    }),
    personalLedger(monthStart,nextMonthStart),
    prisma.account.findMany({
      orderBy: [{ institution: "asc" }, { name: "asc" }],
    }),
  ]);

  const spentByCategory = new Map<string, number>();
  for (const tx of currentMonthExpenses.rows) {
    if(tx.type !== TransactionType.EXPENSE) continue;
    const prev = spentByCategory.get(tx.category) ?? 0;
    spentByCategory.set(tx.category, money(prev + tx.amountBrl));
  }

  return (
    <>
    {currentMonthExpenses.pending > 0 && <p role="status">Orçamentos parciais. {currentMonthExpenses.pending} lançamentos precisam de conferência.</p>}
    <RulesAndBudgetsView
      rules={rules.map((r) => ({
        id: r.id,
        name: r.name,
        institutionFilter: r.institutionFilter,
        keywordPattern: r.keywordPattern,
        transactionType: r.transactionType,
        minAmount: r.minAmount !== null ? toNumber(r.minAmount) : null,
        maxAmount: r.maxAmount !== null ? toNumber(r.maxAmount) : null,
        dayOfMonthStart: r.dayOfMonthStart,
        dayOfMonthEnd: r.dayOfMonthEnd,
        targetCategory: r.targetCategory,
        targetRecurrenceType: r.targetRecurrenceType,
        generatedExplanation: r.generatedExplanation,
        isInternalTransfer: r.isInternalTransfer,
        priority: r.priority,
        isActive: r.isActive,
      }))}
      budgets={budgets.map((b) => ({
        id: b.id,
        category: b.category,
        monthlyLimit: toNumber(b.monthlyLimit),
        currentSpentBrl: spentByCategory.get(b.category) ?? 0,
      }))}
      accounts={accounts.map((acc) => ({
        id: acc.id,
        name: acc.name,
        institution: acc.institution,
        type: acc.type,
        currency: acc.currency,
        ownership: acc.ownership,
        monthlyAllowance:
          acc.monthlyAllowance !== null ? toNumber(acc.monthlyAllowance) : null,
      }))}
    /></>
  );
}
