import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAuthorizedUser } from "@/lib/auth-guard";
import { closingReport, monthSchema, saveClose, type ClosingDetail } from "@/lib/closing";
import { formatCurrency } from "@/lib/format";
import { monthStart, monthKey } from "@/lib/money";
import { prisma } from "@/lib/prisma";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

async function record(data: FormData) {
  "use server";
  await requireAuthorizedUser();
  const month = monthSchema.parse(data.get("month"));
  const entries = data.getAll("id").map((id) => {
    const read = (key: string) => data.get(key + ":" + id);
    return {
      id,
      opening: read("open") ? Number(read("open")) : null,
      closing: read("close") ? Number(read("close")) : null,
      adjustment: Number(read("adjust")),
      reason: read("reason"),
    };
  });
  try {
    await saveClose({ month, entries });
  } catch {
    redirect("/fechamento?month=" + month + "&error=1");
  }
  revalidatePath("/fechamento");
  redirect("/fechamento?month=" + month + "&saved=1");
}

export default async function Closing({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await requireAuthorizedUser();
  const query = await searchParams;
  const month = monthSchema.catch(monthKey(monthStart(new Date(), -1))).parse(query.month);
  const history = await prisma.monthlyClose.findMany({ where: { month }, orderBy: { version: "desc" } });
  const latest = history[0];
  const saved = latest?.detail as ClosingDetail | undefined;
  const report = await closingReport(prisma, { month, entries: saved?.rows ?? [] });
  const changed = latest && latest.fingerprint !== report.fingerprint;
  const { incomeBrl, expenseBrl, pending, rows } = report.detail;
  return (
    <main className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Fechamento mensal</h1>
        <form className="flex flex-wrap gap-2">
          <Input
            aria-label="Mês"
            name="month"
            type="month"
            defaultValue={month}
            className="w-auto"
            required
          />
          <Button variant="outline">Consultar</Button>
        </form>
      </div>
      <section className="space-y-2 rounded-xl border bg-card p-4 text-sm">
        <h2 className="font-medium text-gold">
          {changed
            ? "Houve correções desde a última versão"
            : report.final
              ? "Saldos conferidos"
              : "Em conferência"}
        </h2>
        <p>
          Competência pessoal · receitas {formatCurrency(incomeBrl)} · despesas {formatCurrency(expenseBrl)} ·{" "}
          {pending} pendências
        </p>
        <a className="text-gold underline" href={`/transacoes?personal=1&month=${month}`}>
          Explicar este total
        </a>
        <p className="text-xs text-muted-foreground">
          O extrato mensal de cada conta usa a data de caixa. Salários e benefícios a partir do dia 25 mudam
          de competência. Informe saldos na moeda da conta e dívidas de cartão positivas. Fechamentos
          definitivos exigem mês encerrado, saldos conferidos e nenhuma pendência.
        </p>
      </section>
      {query.error === "1" && (
        <p role="alert">Não foi possível gravar. Confira os valores e justifique cada ajuste.</p>
      )}
      {query.saved === "1" && (
        <p role="status">
          Versão {latest?.version} registrada · {latest?.final ? "definitiva" : "pendente"}
        </p>
      )}
      <form action={record} className="space-y-4">
        <input type="hidden" name="month" value={month} />
        {rows.map((r) => (
          <section key={r.id} className="space-y-3 rounded-xl border bg-card p-4 text-sm">
            <input type="hidden" name="id" value={r.id} />
            <div className="flex flex-wrap justify-between gap-2">
              <h2 className="font-medium">
                {r.name} · {r.currency}
              </h2>
              <a
                className="text-gold"
                href={`/transacoes?month=${month}&account=${encodeURIComponent(r.id)}`}
              >
                Conferir lançamentos →
              </a>
            </div>
            <p>
              Entradas {r.income.toFixed(2)} · Saídas {r.expense.toFixed(2)} · Transferências e faturas{" "}
              {r.transfers.toFixed(2)}
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              <label>
                Saldo inicial
                <Input name={"open:" + r.id} type="number" step="0.01" defaultValue={r.opening ?? ""} />
              </label>
              <label>
                Ajuste assinado
                <Input name={"adjust:" + r.id} type="number" step="0.01" defaultValue={r.adjustment} />
              </label>
              <label>
                Saldo final observado
                <Input name={"close:" + r.id} type="number" step="0.01" defaultValue={r.closing ?? ""} />
              </label>
            </div>
            <label className="block">
              Motivo do ajuste
              <Input name={"reason:" + r.id} maxLength={200} defaultValue={r.reason} />
            </label>
            <p>
              Final calculado {r.expected?.toFixed(2) ?? "pendente"} · Diferença{" "}
              {r.difference?.toFixed(2) ?? "pendente"} · {r.unresolved} a revisar
            </p>
          </section>
        ))}
        <Button disabled={!rows.length}>Conferir e salvar versão</Button>
      </form>
      <h2 className="font-semibold">Histórico de versões</h2>
      {history.map((v) => (
        <details key={v.id} className="rounded-xl border p-3 text-sm">
          <summary className="cursor-pointer">
            Versão {v.version} · {v.final ? "Definitiva" : "Pendente"} · {v.createdAt.toLocaleString("pt-BR")}
          </summary>
          {(v.detail as ClosingDetail).rows.map((r) => (
            <div key={r.id} className="mt-3">
              <p>
                {r.name} · {r.currency} · {r.opening ?? "?"} → {r.closing ?? "?"} · Diferença{" "}
                {r.difference ?? "?"} · Ajuste {r.adjustment} {r.reason}
              </p>
              {r.movements.map((m) => (
                <p key={m.id} className="text-xs text-muted-foreground">
                  {m.date.slice(0, 10)} · {m.category} · {m.type === "INCOME" ? "+" : "−"}
                  {m.native ?? "?"} {m.internal ? "· transferência" : ""} {m.confirmed ? "" : "· pendente"}
                </p>
              ))}
            </div>
          ))}
        </details>
      ))}
    </main>
  );
}
