import { reopenedIds } from "@/lib/engines/reconciliation";
import { requireAuthorizedUser } from "@/lib/auth-guard";
import { prisma } from "@/lib/prisma";
import { currentRate } from "@/lib/ledger";
import { attribution, calendar } from "@/lib/planning";
import { bookedBrl, money } from "@/lib/money";
import { formatCurrency, formatDateBr } from "@/lib/format";
import { CashScenario } from "@/components/dashboard/cash-scenario";

export default async function Planning() {
  await requireAuthorizedUser();
  const now = new Date();
  const [accounts, txs, goals, rate, snaps, pending] = await Promise.all([
    prisma.account.findMany({ where: { ownership: "PERSONAL" } }),
    prisma.transaction.findMany({
      where: {
        date: { gte: new Date(+now - 62 * 86400000), lt: new Date(+now + 31 * 86400000) },
        account: { ownership: "PERSONAL" },
      },
    }),
    prisma.financialGoal.findMany({ where: { monthlyContributionPlan: { gt: 0 } } }),
    currentRate(),
    prisma.netWorthSnapshot.findMany({ where: { quality: "NET" }, orderBy: { date: "desc" }, take: 31 }),
    reopenedIds(),
  ]);
  const before = snaps.at(-1),
    after = snaps[0];
  const flows = { deposits: 0, withdrawals: 0 };
  if (before && after) {
    const movements = await prisma.transaction.findMany({
      where: {
        date: { gte: new Date(+before.date + 86400000), lt: new Date(+after.date + 86400000) },
        reconciliation: "CONFIRMED",
        isInternalTransfer: false,
        account: { ownership: "PERSONAL", type: "CHECKING" },
        category: { in: ["Aporte externo", "Retirada externa"] },
      },
      include: { account: true },
    });
    for (const tx of movements) {
      if (pending.has(tx.id)) continue;
      const amount = bookedBrl(tx);
      if (amount === null) continue;
      if (tx.category === "Aporte externo" && tx.type === "INCOME")
        flows.deposits = money(flows.deposits + amount);
      if (tx.category === "Retirada externa" && tx.type === "EXPENSE")
        flows.withdrawals = money(flows.withdrawals + amount);
    }
  }
  const result = before && after && snaps.length > 1 ? attribution(before, after, flows) : null;
  return (
    <main className="mx-auto max-w-4xl space-y-5">
      <h1 className="text-2xl font-semibold">Caixa nos próximos 30 dias</h1>
      <CashScenario
        {...calendar(now, accounts, txs, goals, rate, pending)}
        today={now.toISOString().slice(0, 10)}
      />
      <section className="space-y-3 rounded-xl border bg-card p-4">
        <h2 className="font-semibold">O que mudou no patrimônio</h2>
        {result && before && after ? (
          <>
            <p className="text-sm">
              {formatDateBr(before.date)} a {formatDateBr(after.date)} · {result.covered} posições comparáveis
            </p>
            {Object.entries({
              "Variação líquida": result.change,
              "Aportes externos": result.deposits,
              "Retiradas externas": -result.withdrawals,
              Preço: result.price,
              Câmbio: result.fx,
              "Sem origem identificada": result.residual,
            }).map(([key, value]) => (
              <div className="flex flex-wrap justify-between gap-2 text-sm" key={key}>
                <span>{key}</span>
                <span>{formatCurrency(value)}</span>
              </div>
            ))}
            <p className="text-xs text-muted-foreground">
              Somente as categorias “Aporte externo” e “Retirada externa” identificam fluxos de capital. Nas
              posições de quantidade constante, preço usa o câmbio inicial e câmbio usa o preço final. Outras
              mudanças permanecem sem atribuição. A variação não mede rentabilidade.
            </p>
          </>
        ) : (
          <p className="text-sm">São necessários dois registros de patrimônio líquido comparáveis.</p>
        )}
      </section>
      <a href="/metas" className="text-gold">
        Comparar prioridades das metas →
      </a>
    </main>
  );
}
