import { redirect } from "next/navigation";
import { CashflowView } from "@/components/cashflow/cashflow-view";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { toNumber } from "@/lib/engines/classifier";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function CashflowPage() {
  try {
    await requireAuthorizedUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      redirect("/login");
    }
    throw error;
  }

  const [transactions, latestSnapshot] = await Promise.all([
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
    <CashflowView
      transactions={transactions.map((tx) => {
        const raw = Math.abs(toNumber(tx.amount));
        const amountBrl =
          tx.account.currency.toUpperCase() === "USD" ? raw * usdBrlRate : raw;

        return {
          id: tx.id,
          accountName: tx.account.name,
          institution: tx.account.institution,
          accountType: tx.account.type,
          dateIso: tx.date.toISOString(),
          amountBrl,
          type: tx.type,
          category: tx.category,
          description: tx.description,
          rawDescription: tx.rawDescription,
          explanation: tx.explanation,
        };
      })}
    />
  );
}
