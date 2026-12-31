"use client";

import { useState } from "react";
import { z } from "zod";
import { formatCurrency, formatDateBr } from "@/lib/format";
import { project, type CashEvent } from "@/lib/planning";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export function CashScenario({
  cash,
  cashKnown,
  events,
  gaps,
  today,
}: {
  cash: number;
  cashKnown: boolean;
  events: CashEvent[];
  gaps: string[];
  today: string;
}) {
  const [extras, setExtras] = useState<CashEvent[]>([]);
  const [plans, setPlans] = useState(true);
  const [estimates, setEstimates] = useState(true);
  const last = new Date(Date.parse(today) + 29 * 86400000).toISOString().slice(0, 10);
  const result = project(cash, [
    ...events.filter((e) => (plans || e.kind !== "Meta") && (estimates || e.kind !== "Estimado")),
    ...extras,
  ]);
  return (
    <section className="space-y-4">
      {gaps.length > 0 && (
        <p role="status" className="text-sm text-gold">
          Cenário parcial · {Array.from(new Set(gaps)).join(", ")}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          ["Caixa declarado", cash],
          ["Menor saldo" + (result.lowDate ? " em " + formatDateBr(result.lowDate) : ""), result.minimum],
          ["Saldo projetado", result.balance],
        ].map(([title, value]) => (
          <div key={title} className="rounded-xl border bg-card p-4">
            <p className="text-sm text-muted-foreground">{title}</p>
            <strong className="text-xl tabular-nums">
              {cashKnown ? formatCurrency(Number(value)) : "Indisponível"}
            </strong>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-4 text-sm">
        <label>
          <input type="checkbox" checked={estimates} onChange={(e) => setEstimates(e.target.checked)} />{" "}
          Faturas e recorrências estimadas
        </label>
        <label>
          <input type="checkbox" checked={plans} onChange={(e) => setPlans(e.target.checked)} /> Aportes
          planejados
        </label>
      </div>
      <form
        className="flex flex-wrap items-end gap-3 text-sm"
        action={(data) => {
          const fields = z
            .object({ day: z.string().date(), amount: z.coerce.number().finite().min(-1e10).max(1e10) })
            .safeParse(Object.fromEntries(data));
          if (fields.success && fields.data.day >= today && fields.data.day <= last)
            setExtras([
              ...extras,
              {
                date: fields.data.day,
                amount: fields.data.amount,
                name: "Ajuste de cenário",
                kind: "Simulação",
              },
            ]);
        }}
      >
        <label>
          Data
          <Input name="day" type="date" min={today} max={last} defaultValue={today} required />
        </label>
        <label>
          Valor em R$ (− gasto, + receita)
          <Input name="amount" type="number" step="0.01" required />
        </label>
        <Button>Simular</Button>
        <Button type="button" variant="outline" onClick={() => setExtras([])}>
          Limpar
        </Button>
      </form>
      <ol className="divide-y rounded-xl border bg-card px-4">
        {result.rows.map((e, i) => (
          <li key={i} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
            <div>
              {formatDateBr(e.date)} · {e.name}
              <p className="text-xs text-muted-foreground">{e.kind}</p>
            </div>
            <div className="text-right tabular-nums">
              {formatCurrency(e.amount)}
              <p className="text-xs text-muted-foreground">
                {cashKnown && "Saldo " + formatCurrency(e.balance)}
              </p>
            </div>
          </li>
        ))}
        {!result.rows.length && (
          <li className="py-4 text-sm">Sem compromissos identificados nesta janela.</li>
        )}
      </ol>
      <p className="text-xs text-muted-foreground">
        A simulação não altera o extrato. Inclui contas próprias, faturas com vencimento, recorrências mensais
        pelo último lançamento e metas no dia do prazo. Dentro do dia, saídas vêm primeiro. O saldo do cartão
        é declarado e pode incluir compras ainda não fechadas.
      </p>
    </section>
  );
}
