import { redirect } from "next/navigation";
import { TransactionsView } from "@/components/transactions/transactions-view";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { toNumber } from "@/lib/engines/classifier";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function TransactionsPage() {
  try {
    await requireAuthorizedUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      redirect("/login");
    }
    throw error;
  }

  const [accounts, transactions] = await Promise.all([
    prisma.account.findMany({
      orderBy: [{ institution: "asc" }, { name: "asc" }],
    }),
    prisma.transaction.findMany({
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
  ]);

  return (
    <TransactionsView
      accounts={accounts.map((acc) => ({
        id: acc.id,
        name: acc.name,
        institution: acc.institution,
        currency: acc.currency,
      }))}
      transactions={transactions.map((tx) => ({
        id: tx.id,
        accountId: tx.accountId,
        accountName: tx.account.name,
        institution: tx.account.institution,
        accountType: tx.account.type,
        currency: tx.account.currency,
        dateIso: tx.date.toISOString(),
        amount: Math.abs(toNumber(tx.amount)),
        type: tx.type,
        category: tx.category,
        description: tx.description,
        rawDescription: tx.rawDescription,
        explanation: tx.explanation,
        isRecurring: tx.isRecurring,
        recurrenceType: tx.recurrenceType,
        isInternalTransfer: tx.isInternalTransfer,
      }))}
    />
  );
}
