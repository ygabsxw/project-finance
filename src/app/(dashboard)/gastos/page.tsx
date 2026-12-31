import { AccountType } from "@prisma/client";
import { redirect } from "next/navigation";
import { ExpensesView } from "@/components/expenses/expenses-view";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { hasKnownBalance, inBrl, monthStart, toNumber } from "@/lib/money";
import { ledger, currentRate } from "@/lib/ledger";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function ExpensesPage() {
  try {
    await requireAuthorizedUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      redirect("/login");
    }
    throw error;
  }

  const now = new Date();
  const [allAccounts, flow, usdBrlRate, budgets] = await Promise.all([
    prisma.account.findMany({ orderBy: [{ institution: "asc" }, { name: "asc" }] }),
    ledger(monthStart(now, -5), monthStart(now, 2), false),
    currentRate(),
    prisma.budgetLimit.findMany(),
  ]);

  const creditCards = allAccounts
    .filter((acc) => acc.type === AccountType.CREDIT_CARD)
    .map((card) => ({
      id: card.id,
      name: card.name,
      institution: card.institution,
      balance: hasKnownBalance(card) ? inBrl(card.balance, card.currency, usdBrlRate) : null,
      limitBrl: card.creditLimit && inBrl(card.creditLimit, card.currency, usdBrlRate),
      creditLimit: card.creditLimit !== null ? toNumber(card.creditLimit) : null,
      closingDay: card.closingDay,
      dueDay: card.dueDay,
      currency: card.currency,
      ownership: card.ownership,
      lastSyncIso: card.lastSyncAt?.toISOString() ?? null,
    }));

  const accountProfiles = allAccounts.map((acc) => {
    const rawAllowance = acc.monthlyAllowance !== null ? toNumber(acc.monthlyAllowance) : null;
    const allowanceBrl = rawAllowance !== null ? inBrl(rawAllowance, acc.currency, usdBrlRate) : null;

    return {
      id: acc.id,
      name: acc.name,
      institution: acc.institution,
      type: acc.type,
      ownership: acc.ownership,
      monthlyAllowanceBrl: allowanceBrl,
      currency: acc.currency,
    };
  });

  return (
    <ExpensesView
      pending={flow.pending}
      budgets={budgets.map((b) => ({ category: b.category, limit: toNumber(b.monthlyLimit) }))}
      accounts={accountProfiles}
      creditCards={creditCards}
      transactions={flow.rows.map((tx) => {
        const { amountBrl, period } = tx;
        return {
          id: tx.id,
          accountId: tx.accountId,
          accountName: tx.account.name,
          institution: tx.account.institution,
          accountType: tx.account.type,
          accountOwnership: tx.account.ownership,
          currency: tx.account.currency,
          dateIso: tx.date.toISOString(),
          amountBrl,
          period,
          type: tx.type,
          category: tx.category,
          description: tx.description,
          rawDescription: tx.rawDescription,
          explanation: tx.explanation,
          recurrenceType: tx.recurrenceType,
        };
      })}
    />
  );
}
