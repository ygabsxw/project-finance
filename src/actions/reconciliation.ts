"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAuthorizedUser } from "@/lib/auth-guard";
import { confirmOwnTransfer, confirmShortcutMatch, REVIEWABLE_IMPORT_SOURCES } from "@/lib/engines/reconciliation";
import { applyRuleBatch, undoRuleBatch } from "@/lib/engines/rule-batches";
import { prisma } from "@/lib/prisma";

const id = z.string().min(1).max(80);
const decisionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("SHORTCUT_MATCH"), entryId: id, candidateId: id }),
  z.object({ kind: z.literal("TRANSFER_MATCH"), entryId: id, candidateId: id }),
  z.object({ kind: z.literal("SHORTCUT_STANDALONE"), entryId: id, candidateId: z.string() }),
  z.object({ kind: z.literal("IMPORT_HIDE"), entryId: id, candidateId: z.string() }),
  z.object({ kind: z.literal("SHORTCUT_RESTORE"), entryId: id, candidateId: z.string() }),
  z.object({ kind: z.literal("TRANSFER_DISMISS"), entryId: id, candidateId: z.string() }),
  z.object({ kind: z.literal("RULE_UNDO"), entryId: id, candidateId: z.string() }),
  z.object({
    kind: z.literal("RULE_APPLY"),
    entryId: id,
    from: z.string().date(),
    until: z.string().date(),
    fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  }),
]);

function refresh() {
  for (const path of ["/", "/revisao", "/transacoes", "/gastos", "/metas", "/fechamento", "/regras"]) revalidatePath(path);
}

export type ReviewResult = { error?: string; success?: string };

export async function reviewDecisionAction(_previous: ReviewResult, form: FormData): Promise<ReviewResult> {
  await requireAuthorizedUser();
  const parsed = decisionSchema.safeParse(Object.fromEntries(form.entries()));
  if (!parsed.success) return { error: "Confira os dados da revisão." };
  const data = parsed.data;

  try {
    switch (data.kind) {
      case "SHORTCUT_MATCH":
        await confirmShortcutMatch(data.entryId, data.candidateId);
        break;
      case "TRANSFER_MATCH":
        await confirmOwnTransfer(data.entryId, data.candidateId);
        break;
      case "SHORTCUT_STANDALONE": {
        const result = await prisma.transaction.updateMany({
          where: { id: data.entryId, source: { in: REVIEWABLE_IMPORT_SOURCES }, reconciliation: { in: ["PENDING", "CONFIRMED"] }, matchedAt: null },
          data: { reconciliation: "CONFIRMED", reviewDismissedAt: new Date() },
        });
        if (!result.count) return { error: "A pendência mudou. Atualize a página." };
        break;
      }
      case "IMPORT_HIDE": {
        const result = await prisma.transaction.updateMany({
          where: { id: data.entryId, source: { in: REVIEWABLE_IMPORT_SOURCES }, reconciliation: "PENDING", matchedAt: null },
          data: { reconciliation: "HIDDEN", reviewDismissedAt: new Date() },
        });
        if (!result.count) return { error: "A pendência mudou. Atualize a página." };
        break;
      }
      case "SHORTCUT_RESTORE": {
        const current = await prisma.transaction.findUnique({ where: { id: data.entryId }, select: { source: true } });
        if (!current) return { error: "A pendência mudou. Atualize a página." };
        const result = await prisma.transaction.updateMany({
          where: { id: data.entryId, reconciliation: "HIDDEN", matchedAt: null },
          data: {
            reconciliation: REVIEWABLE_IMPORT_SOURCES.includes(current.source) ? "PENDING" : "CONFIRMED",
            reviewDismissedAt: null,
          },
        });
        if (!result.count) return { error: "A pendência mudou. Atualize a página." };
        break;
      }
      case "TRANSFER_DISMISS": {
        await prisma.transaction.updateMany({
          where: { id: data.entryId, reconciliation: "CONFIRMED", matchedAt: null },
          data: { reviewDismissedAt: new Date() },
        });
        break;
      }
      case "RULE_UNDO": {
        const result = await undoRuleBatch(data.entryId);
        refresh();
        return { success: `${result.reverted} alteração(ões) revertida(s). ${result.preserved} lançamento(s) posterior(es) preservado(s).` };
      }
      case "RULE_APPLY": {
        const from = new Date(data.from + "T00:00:00Z");
        const until = new Date(data.until + "T00:00:00Z");
        if (until <= from || until.getTime() - from.getTime() > 366 * 86_400_000) {
          return { error: "Escolha um intervalo válido de até um ano." };
        }
        const result = await applyRuleBatch({ ruleId: data.entryId === "todas" ? undefined : data.entryId, from, until }, data.fingerprint);
        refresh();
        return { success: `${result.count} lançamento(s) atualizado(s).` };
      }
    }

    refresh();
    return { success: "Revisão registrada." };
  } catch (error) {
    // Prisma errors may contain private query values. Keep user guidance limited to explicit messages.
    if (error instanceof Error && [
      "Correspondência indisponível.",
      "Os lançamentos têm correções manuais conflitantes.",
      "A revisão mudou.",
      "Selecione as duas pontas",
      "Os lançamentos mudaram",
      "Reduza o intervalo",
    ].some((prefix) => error.message.startsWith(prefix))) return { error: error.message };
    return { error: "A revisão não pôde ser registrada. Atualize a página e tente novamente." };
  }
}
