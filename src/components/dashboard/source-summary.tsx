import Link from "next/link";
import { z } from "zod";
import { formatDateBr } from "@/lib/format";
import type { SyncRun } from "@prisma/client";

const status = {
  SUCCESS: "Concluída",
  PARTIAL: "Parcial",
  FAILED: "Falhou",
  DISABLED: "Desabilitada",
  STALE: "Atrasada",
  RUNNING: "Em andamento",
};
const stages = z.record(
  z.object({
    state: z.enum(["SUCCESS", "PARTIAL", "FAILED", "DISABLED", "STALE"]),
    durationMs: z.number(),
    pages: z.number().optional(),
    missingPrices: z.number().optional(),
    pendingRechecked: z.number().optional(),
    pendingConfirmed: z.number().optional(),
    pendingLookupFailed: z.boolean().optional(),
  }),
);
const labels: Record<string, string> = {
  pluggy: "Open Finance",
  binance: "Binance",
  market: "Mercado",
  cryptoQuotes: "Cripto",
  snapshot: "Patrimônio",
  reports: "Relatórios",
  ai: "IA",
};

export function SourceSummary({
  run,
  pending,
  stale,
  reference,
}: {
  run: SyncRun | null;
  pending: number;
  stale: boolean;
  reference: { rate: number; date: Date; source?: string } | null;
}) {
  const parsed = stages.safeParse(run?.stages);
  const delayed = run && Date.now() - +run.startedAt > 12 * 3600000;
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 text-sm">
      <details className="min-w-0">
        <summary className="cursor-pointer font-medium">
          Status da sincronização
        </summary>
        <div className="mt-2 space-y-1 text-xs text-muted-foreground">
          {run && (
            <p>
              {delayed ? "Atrasada" : (status[run.state as keyof typeof status] ?? "Verificar")} ·{" "}
              Última tentativa em {run.startedAt.toLocaleString("pt-BR")}
            </p>
          )}
          {parsed.success &&
            Object.entries(parsed.data).map(([name, stage]) => (
              <p key={name}>
                {labels[name] ?? name} · {status[stage.state]} · {stage.durationMs} ms{" "}
                {stage.pages != null && `· ${stage.pages} pág.`}{" "}
                {stage.missingPrices ? `· ${stage.missingPrices} sem preço` : ""}
              </p>
            ))}
          {parsed.success && parsed.data.pluggy?.pendingRechecked !== undefined && (
            <p>
              Pluggy · {parsed.data.pluggy.pendingRechecked} provisórios reconsultados ·{" "}
              {parsed.data.pluggy.pendingConfirmed ?? 0} confirmados
            </p>
          )}
          {parsed.success && parsed.data.pluggy?.pendingLookupFailed && (
            <p>Alguns lançamentos provisórios não foram retornados pelo Pluggy.</p>
          )}
          <p>
            {reference
              ? `USD/BRL ${reference.rate.toFixed(4)} em ${formatDateBr(reference.date)}${reference.source === "BCB_PTAX_SELL" ? " · PTAX venda" : ""}`
              : "Câmbio indisponível ou desatualizado"}
          </p>
          <p>
            Saldos declarados não são atualizados por lançamentos manuais. Confira as diferenças no
            fechamento.
          </p>
        </div>
      </details>
      <div className="flex flex-wrap gap-4 text-sm text-gold">
        <Link href="/revisao">
          {pending ? `${pending} ${pending === 1 ? "pendência" : "pendências"} no fluxo` : "Revisão"}
        </Link>
        <Link href="/fechamento">Fechar mês</Link>
        <Link href="/planejamento">Próximos 30 dias</Link>
      </div>
      {pending > 0 && (
        <p className="w-full text-xs">
          Fluxo parcial nos últimos seis meses. Valores sem liquidação, câmbio ou confirmação ficam fora dos
          totais.
        </p>
      )}
      {stale && (
        <p className="w-full text-xs">
          Diagnóstico desatualizado. Atualize a análise após as últimas alterações.
        </p>
      )}
    </section>
  );
}
