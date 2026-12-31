import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ReviewButton } from "@/components/reconciliation/review-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { planRuleChanges } from "@/lib/engines/classifier";
import {
  reconciliationInclude,
  REVIEWABLE_IMPORT_SOURCES,
  reopenedImportReviews,
  reviewCandidates,
} from "@/lib/engines/reconciliation";
import { rulePreviewFingerprint } from "@/lib/engines/rule-batches";
import { formatDateBr, RECURRENCE_LABELS } from "@/lib/format";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

type Entry = Prisma.TransactionGetPayload<{ include: typeof reconciliationInclude }>;

const day = z.string().date();
const id = z.string().min(1).max(80);
const PAGE_SIZE = 15;
const dayMs = 86_400_000;
const detailLabels: Record<string, string> = {
  SHORTCUT: "Atalhos",
  CSV: "CSV",
  OFX: "OFX",
  PLUGGY: "Open Finance",
  MANUAL: "Manual",
  LEGACY: "Histórico",
};

function EntryDetail({ entry }: { entry: Entry }) {
  const displayedAmount = entry.settledAmount ?? entry.originalAmount ?? entry.amount;
  const currency = entry.settledAmount
    ? (entry.accountCurrency ?? entry.account.currency)
    : entry.originalCurrency;
  return (
    <div className="min-w-0 space-y-1">
      <p className="break-words text-sm font-medium">{entry.description}</p>
      <p className="break-words text-xs text-muted-foreground">
        {formatDateBr(entry.date)} · {entry.account.institution} · {entry.account.name}
      </p>
      <p className="break-words text-sm tabular-nums">
        {entry.type === "EXPENSE" ? "−" : "+"}
        {displayedAmount.abs().toFixed(2).replace(".", ",")} {currency ?? "· moeda não informada"}
      </p>
    </div>
  );
}

async function RuleReview({ ruleId, from, until }: { ruleId: string; from: string; until: string }) {
  const options = {
    from: new Date(from + "T00:00:00Z"),
    until: new Date(until + "T00:00:00Z"),
    ruleId: ruleId === "todas" ? undefined : ruleId,
  };
  const inRange =
    options.until > options.from && options.until.getTime() - options.from.getTime() <= 366 * dayMs;
  const plan = inRange ? await planRuleChanges(prisma, options).catch(() => null) : null;
  return (
    <section aria-labelledby="rule-preview" className="space-y-4 rounded-xl border bg-card p-4">
      <div>
        <h2 id="rule-preview" className="text-base font-semibold">
          Prévia das regras
        </h2>
        <p className="text-sm text-muted-foreground">
          Confira as mudanças propostas. As escolhas manuais e lançamentos antigos sem registro de autoria são
          preservados.
        </p>
      </div>
      <form method="get" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="regra" value={ruleId} />
        <label className="min-w-0 space-y-1 text-sm">
          <span>Desde</span>
          <Input name="de" type="date" defaultValue={from} required />
        </label>
        <label className="min-w-0 space-y-1 text-sm">
          <span>Até (exclusivo)</span>
          <Input name="ate" type="date" defaultValue={until} required />
        </label>
        <Button type="submit" variant="outline">
          Gerar prévia
        </Button>
      </form>
      {!inRange ? (
        <p role="alert" className="text-sm text-destructive">
          Escolha um intervalo válido de até um ano.
        </p>
      ) : !plan ? (
        <p role="alert" className="text-sm text-destructive">
          A prévia está indisponível. Tente um intervalo com até 2.000 lançamentos.
        </p>
      ) : plan.changes.length ? (
        <>
          <p className="text-sm text-muted-foreground">
            {plan.changes.length} de {plan.processed} lançamento(s) serão alterados.
          </p>
          <ul className="max-h-[50dvh] space-y-2 overflow-y-auto pr-2">
            {plan.changes.map(({ id, before, after, description }) => (
              <li className="break-words rounded-lg bg-muted/50 p-3 text-sm" key={id}>
                <p className="font-medium">{description}</p>
                {before.category !== after.category && (
                  <p>
                    Categoria de {before.category} para {after.category}
                  </p>
                )}
                {before.recurrenceType !== after.recurrenceType && (
                  <p>
                    Recorrência de {RECURRENCE_LABELS[before.recurrenceType]} para{" "}
                    {RECURRENCE_LABELS[after.recurrenceType]}
                  </p>
                )}
                {before.isInternalTransfer !== after.isInternalTransfer && (
                  <p>
                    {after.isInternalTransfer
                      ? "Sai do fluxo por ser marcado como movimentação interna."
                      : "Volta ao fluxo de receitas e despesas."}
                  </p>
                )}
                {before.explanation !== after.explanation && <p>Explicação proposta · {after.explanation}</p>}
              </li>
            ))}
          </ul>
          <ReviewButton
            fields={{
              kind: "RULE_APPLY",
              entryId: ruleId,
              from,
              until,
              fingerprint: rulePreviewFingerprint(plan.changes),
            }}
            label="Aplicar alterações da prévia"
          />
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Nenhuma alteração proposta no intervalo.</p>
      )}
    </section>
  );
}

export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  try {
    await requireAuthorizedUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) redirect("/login");
    throw error;
  }

  const params = await searchParams;
  const rule = id.safeParse(params.regra);
  const transfer = id.safeParse(params.transferencia);
  const validatedFrom = day.safeParse(params.de);
  const validatedUntil = day.safeParse(params.ate);
  const now = Date.now();
  const from = validatedFrom.success
    ? validatedFrom.data
    : new Date(now - 90 * dayMs).toISOString().slice(0, 10);
  const until = validatedUntil.success
    ? validatedUntil.data
    : new Date(now + dayMs).toISOString().slice(0, 10);
  const page = z.coerce.number().int().min(1).max(10_000).catch(1).parse(params.pagina);

  const [provisional, pendingBank, transferHints, history, hidden, reopened] = await Promise.all([
    prisma.transaction.findMany({
      where: { source: { in: REVIEWABLE_IMPORT_SOURCES }, reconciliation: "PENDING" },
      include: reconciliationInclude,
      orderBy: [{ date: "desc" }, { id: "asc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE + 1,
    }),
    prisma.transaction.count({ where: { source: "PLUGGY", reconciliation: "PENDING" } }),
    prisma.transaction.findMany({
      where: {
        reconciliation: "CONFIRMED",
        matchedAt: null,
        isInternalTransfer: false,
        account: { ownership: "PERSONAL", type: "CHECKING" },
        ...(transfer.success
          ? { id: transfer.data }
          : {
              reviewDismissedAt: null,
              date: { gte: new Date(now - 90 * dayMs) },
              type: "EXPENSE",
              OR: [
                "mesma titularidade",
                "conta própria",
                "conta propria",
                "entre contas",
                "same person transfer",
              ].map((hint) => ({ rawDescription: { contains: hint, mode: "insensitive" } })),
            }),
      },
      include: reconciliationInclude,
      orderBy: [{ date: "desc" }, { id: "asc" }],
      take: 10,
    }),
    prisma.ruleApplication.findMany({ orderBy: { createdAt: "desc" }, take: 15 }),
    prisma.transaction.findMany({
      where: { reconciliation: { in: ["MATCHED", "HIDDEN"] } },
      include: reconciliationInclude,
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: 15,
    }),
    reopenedImportReviews(),
  ]);

  const [proposals, transfers] = await Promise.all([
    Promise.all(
      provisional
        .slice(0, PAGE_SIZE)
        .map(async (entry) => ({ entry, matches: await reviewCandidates(entry, "SHORTCUT") })),
    ),
    Promise.all(
      transferHints.map(async (entry) => ({ entry, matches: await reviewCandidates(entry, "TRANSFER") })),
    ),
  ]);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Conciliação</h1>
        <p className="text-sm text-muted-foreground">
          Confira lançamentos provisórios, movimentações entre contas e alterações em lote.
        </p>
        <Link
          href="/transacoes"
          className="inline-block text-sm font-medium text-primary underline underline-offset-4"
        >
          Abrir extrato
        </Link>
      </header>

      {rule.success && <RuleReview ruleId={rule.data} from={from} until={until} />}

      <section className="space-y-3" aria-labelledby="incoming">
        <h2 className="text-base font-semibold" id="incoming">
          Lançamentos provisórios
        </h2>
        <p className="text-sm text-muted-foreground">
          Os lançamentos aguardando sua confirmação ficam fora dos totais.
        </p>
        {pendingBank > 0 && (
          <p className="text-sm text-muted-foreground">
            {pendingBank} lançamento(s) pendente(s) no Open Finance aguardam confirmação bancária.
          </p>
        )}
        {proposals.length === 0 && (
          <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
            Nenhuma entrada manual para revisar nesta página.
          </p>
        )}
        {proposals.map(({ entry, matches }) => (
          <article key={entry.id} className="space-y-4 rounded-xl border bg-card p-4">
            <p className="text-xs font-medium uppercase text-muted-foreground">
              {detailLabels[entry.source]}
            </p>
            <EntryDetail entry={entry} />
            {matches.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-medium">Possíveis correspondências no banco</p>
                {matches.map(({ candidate, confidence }) => (
                  <div
                    className="grid items-start gap-2 rounded-lg bg-muted/50 p-3 sm:grid-cols-[1fr_auto]"
                    key={candidate.id}
                  >
                    <EntryDetail entry={candidate} />
                    <div className="space-y-1">
                      <p className="text-xs text-muted-foreground">
                        {confidence === "HIGH"
                          ? "Mesma conta e estabelecimento"
                          : "Confira conta, descrição e data"}
                      </p>
                      <ReviewButton
                        fields={{ kind: "SHORTCUT_MATCH", entryId: entry.id, candidateId: candidate.id }}
                        label="Confirmar como o mesmo lançamento"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <ReviewButton
                fields={{ kind: "SHORTCUT_STANDALONE", entryId: entry.id }}
                label="Confirmar lançamento separado"
                secondary
              />
              <ReviewButton
                fields={{ kind: "IMPORT_HIDE", entryId: entry.id }}
                label="Ocultar da revisão"
                secondary
              />
            </div>
          </article>
        ))}
        <nav className="flex flex-wrap gap-4 text-sm" aria-label="Paginação de pendências">
          {page > 1 && (
            <Link className="underline underline-offset-4" href={`/revisao?pagina=${page - 1}`}>
              Anterior
            </Link>
          )}
          {provisional.length > PAGE_SIZE && (
            <Link className="underline underline-offset-4" href={`/revisao?pagina=${page + 1}`}>
              Próxima página
            </Link>
          )}
        </nav>
      </section>

      {reopened.length > 0 && (
        <section aria-labelledby="possibly-repeated" className="space-y-3">
          <h2 id="possibly-repeated" className="text-base font-semibold">
            Possíveis duplicidades após a confirmação
          </h2>
          <p className="text-sm text-muted-foreground">
            O banco informou estes registros depois da revisão anterior. Ambos permanecem no extrato. Até sua
            decisão, apenas o registro bancário entra nos totais do fluxo.
          </p>
          {reopened.map(({ entry, matches }) => (
            <article key={entry.id} className="space-y-3 rounded-xl border bg-card p-4">
              <EntryDetail entry={entry} />
              {matches.map(({ candidate }) => (
                <div
                  key={candidate.id}
                  className="flex flex-wrap justify-between gap-3 rounded-lg bg-muted/50 p-3"
                >
                  <EntryDetail entry={candidate} />
                  <ReviewButton
                    fields={{ kind: "SHORTCUT_MATCH", entryId: entry.id, candidateId: candidate.id }}
                    label="Confirmar como o mesmo lançamento"
                  />
                </div>
              ))}
              <ReviewButton
                fields={{ kind: "SHORTCUT_STANDALONE", entryId: entry.id }}
                label="Manter lançamentos separados"
                secondary
              />
            </article>
          ))}
        </section>
      )}

      <section aria-labelledby="transfers" className="space-y-3">
        <h2 id="transfers" className="text-base font-semibold">
          Transferências entre contas próprias
        </h2>
        <p className="text-sm text-muted-foreground">
          A confirmação vincula as duas pontas e as exclui de receitas e despesas.
        </p>
        {transfers.length === 0 && (
          <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
            Nenhuma transferência para revisar. Você também pode iniciar a revisão pelo extrato.
          </p>
        )}
        {transfers.map(({ entry, matches }) => (
          <article key={entry.id} className="space-y-3 rounded-xl border bg-card p-4">
            <EntryDetail entry={entry} />
            {matches.length === 0 && (
              <p className="text-sm text-muted-foreground">Nenhuma outra ponta compatível foi encontrada.</p>
            )}
            {matches.map(({ candidate }) => (
              <div
                className="flex flex-wrap justify-between gap-3 rounded-lg bg-muted/50 p-3"
                key={candidate.id}
              >
                <EntryDetail entry={candidate} />
                <ReviewButton
                  fields={{ kind: "TRANSFER_MATCH", entryId: entry.id, candidateId: candidate.id }}
                  label="Confirmar transferência"
                />
              </div>
            ))}
            {!transfer.success && (
              <ReviewButton
                fields={{ kind: "TRANSFER_DISMISS", entryId: entry.id }}
                label="Dispensar esta sugestão"
                secondary
              />
            )}
          </article>
        ))}
      </section>

      <section aria-labelledby="record-history" className="space-y-3">
        <h2 id="record-history" className="text-base font-semibold">
          Registros vinculados ou ocultos
        </h2>
        {hidden.length === 0 && (
          <p className="text-sm text-muted-foreground">Nenhum registro vinculado ou oculto.</p>
        )}
        {hidden.map((entry) => (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3"
            key={entry.id}
          >
            <EntryDetail entry={entry} />
            {entry.reconciliation === "HIDDEN" ? (
              <ReviewButton
                fields={{ kind: "SHORTCUT_RESTORE", entryId: entry.id }}
                label="Restaurar para revisão"
                secondary
              />
            ) : (
              <p className="text-xs text-muted-foreground">
                Vinculado em {entry.matchedAt ? formatDateBr(entry.matchedAt) : "data não registrada"}
              </p>
            )}
          </div>
        ))}
      </section>

      <section aria-labelledby="rule-history" className="space-y-3">
        <div className="flex flex-wrap justify-between gap-3">
          <h2 id="rule-history" className="text-base font-semibold">
            Lotes de regras
          </h2>
          <Link
            href="/revisao?regra=todas"
            className="text-sm font-medium text-primary underline underline-offset-4"
          >
            Revisar todas as regras
          </Link>
        </div>
        {history.length === 0 && <p className="text-sm text-muted-foreground">Nenhum lote aplicado.</p>}
        {history.map((entry) => (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3 text-sm"
            key={entry.id}
          >
            <div>
              <p>Lote de {formatDateBr(entry.createdAt)}</p>
              <p className="text-xs text-muted-foreground">
                {Array.isArray(entry.changes) ? entry.changes.length : 0} lançamento(s)
              </p>
            </div>
            {entry.revertedAt ? (
              <p className="text-xs text-muted-foreground">Revertido em {formatDateBr(entry.revertedAt)}</p>
            ) : (
              <ReviewButton
                fields={{ kind: "RULE_UNDO", entryId: entry.id }}
                label="Desfazer lote"
                secondary
              />
            )}
          </div>
        ))}
      </section>
    </div>
  );
}
