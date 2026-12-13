import { AccountType } from "@prisma/client";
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

  const [allAccounts, flowTransactions, latestSnapshot] = await Promise.all([
    prisma.account.findMany({
      orderBy: [{ institution: "asc" }, { name: "asc" }],
    }),
    prisma.transaction.findMany({
      where: {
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
            ownership: true,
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

  const creditCards = allAccounts
    .filter((acc) => acc.type === AccountType.CREDIT_CARD)
    .map((card) => ({
      id: card.id,
      name: card.name,
      institution: card.institution,
      balance: toNumber(card.balance),
      creditLimit:
        card.creditLimit !== null ? toNumber(card.creditLimit) : null,
      closingDay: card.closingDay,
      dueDay: card.dueDay,
      currency: card.currency,
      ownership: card.ownership,
      lastSyncIso: card.lastSyncAt?.toISOString() ?? null,
    }));

  const accountProfiles = allAccounts.map((acc) => {
    const rawAllowance =
      acc.monthlyAllowance !== null ? toNumber(acc.monthlyAllowance) : null;
    const allowanceBrl =
      rawAllowance !== null
        ? acc.currency.toUpperCase() === "USD"
          ? rawAllowance * usdBrlRate
          : rawAllowance
        : null;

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
      accounts={accountProfiles}
      creditCards={creditCards}
      transactions={flowTransactions.map((tx) => {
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
          accountOwnership: tx.account.ownership,
          currency: tx.account.currency,
          dateIso: tx.date.toISOString(),
          amountBrl,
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
