import { AccountType, TransactionType } from "@prisma/client";
import { redirect } from "next/navigation";
import { ExpensesView } from "@/components/expenses/expenses-view";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { toNumber } from "@/lib/engines/classifier";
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

  const [creditCards, expenseTransactions, latestSnapshot] = await Promise.all([
    prisma.account.findMany({
      where: { type: AccountType.CREDIT_CARD },
      orderBy: [{ institution: "asc" }, { name: "asc" }],
    }),
    prisma.transaction.findMany({
      where: {
        type: TransactionType.EXPENSE,
        isInternalTransfer: false,
        category: {
          notIn: [
            "Transferência Interna",
            "Pagamento de Fatura",
            "Same person transfer",
          ],
        },
      },
      include: {
        account: {
          select: {
            name: true,
            institution: true,
            type: true,
            currency: true,
          },
        },
      },
      orderBy: { date: "desc" },
    }),
    prisma.netWorthSnapshot.findFirst({
      orderBy: { date: "desc" },
      select: { usdBrlRate: true },
    }),
  ]);

  const usdBrlRate = latestSnapshot
    ? toNumber(latestSnapshot.usdBrlRate)
    : 5.7;

  return (
    <ExpensesView
      creditCards={creditCards.map((card) => ({
        id: card.id,
        name: card.name,
        institution: card.institution,
        balance: toNumber(card.balance),
        creditLimit: card.creditLimit !== null ? toNumber(card.creditLimit) : null,
        closingDay: card.closingDay,
        dueDay: card.dueDay,
        currency: card.currency,
        lastSyncIso: card.lastSyncAt?.toISOString() ?? null,
      }))}
      expenses={expenseTransactions.map((tx) => {
        const rawAmount = Math.abs(toNumber(tx.amount));
        const amountBrl =
          tx.account.currency.toUpperCase() === "USD"
            ? rawAmount * usdBrlRate
            : rawAmount;

        return {
          id: tx.id,
          accountId: tx.accountId,
          accountName: tx.account.name,
          institution: tx.account.institution,
          accountType: tx.account.type,
          currency: tx.account.currency,
          dateIso: tx.date.toISOString(),
          amountBrl,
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
