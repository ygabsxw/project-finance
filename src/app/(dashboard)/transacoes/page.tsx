import { reopenedIds } from "@/lib/engines/reconciliation";
import { TransactionsView } from "@/components/transactions/transactions-view";
import { requireAuthorizedUser } from "@/lib/auth-guard";
import { prisma } from "@/lib/prisma";
import { PAGE_SIZE, statementQuery, statementRow, statementSchema } from "@/lib/statement";

export const dynamic = "force-dynamic";

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAuthorizedUser();
  const parsed = statementSchema.safeParse(await searchParams);
  if (!parsed.success) return <a href="/transacoes">Filtros inválidos. Limpar filtros</a>;
  const filters = parsed.data;
  const query = await statementQuery(filters);
  const [pending, accounts, total, categories, months] = await Promise.all([
    reopenedIds(),
    prisma.account.findMany({
      select: { id: true, name: true, institution: true, currency: true },
      orderBy: [{ institution: "asc" }, { name: "asc" }],
    }),
    prisma.transaction.count({ where: query.where }),
    prisma.transaction.groupBy({ by: ["category"], orderBy: { category: "asc" } }),
    prisma.$queryRaw<
      { key: string }[]
    >`SELECT DISTINCT to_char(date, 'YYYY-MM') AS key FROM "Transaction" ORDER BY key DESC`,
  ]);
  filters.page = Math.min(filters.page, Math.max(1, Math.ceil(total / PAGE_SIZE)));
  const transactions = await prisma.transaction.findMany({
    ...query,
    skip: (filters.page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
  });
  return (
    <TransactionsView
      accounts={accounts}
      transactions={transactions.map((tx) => statementRow(tx, pending))}
      filters={filters}
      total={total}
      categories={categories.map((c) => c.category)}
      monthOptions={months.map((m) => ({ ...m, label: m.key }))}
    />
  );
}
