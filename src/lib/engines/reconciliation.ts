import { AccountOwnership, AccountType, Prisma, TransactionType } from "@prisma/client";
import { normalizeText } from "@/lib/engines/classifier";
import { prisma } from "@/lib/prisma";

const DAY = 24 * 60 * 60 * 1000;
const CANDIDATE_WINDOW = 3 * DAY;
export const REVIEWABLE_IMPORT_SOURCES = ["SHORTCUT", "CSV", "OFX"];

export const reconciliationInclude = {
  account: { select: { name: true, institution: true, type: true, ownership: true, currency: true } },
} satisfies Prisma.TransactionInclude;

type ReconciliationEntry = Prisma.TransactionGetPayload<{ include: typeof reconciliationInclude }>;

function amountAndCurrency(entry: ReconciliationEntry) {
  if (entry.settledAmount !== null) {
    return { amount: entry.settledAmount, currency: entry.accountCurrency ?? entry.account.currency };
  }
  if (entry.originalAmount !== null) {
    return { amount: entry.originalAmount, currency: entry.originalCurrency };
  }
  return { amount: entry.amount, currency: entry.source === "LEGACY" ? null : entry.account.currency };
}

function sameAmountAndCurrency(first: ReconciliationEntry, second: ReconciliationEntry): boolean {
  const a = amountAndCurrency(first);
  const b = amountAndCurrency(second);
  return a.currency !== null && a.currency === b.currency && a.currency !== "XXX" && a.amount.abs().eq(b.amount.abs());
}

function merchantKey(description: string) {
  const normalized = normalizeText(description).replace(/[^a-z0-9]+/g, " ").trim();
  if (/^(compra nao especificada|pix enviado|pix recebido|notificacao)$/.test(normalized)) return "";
  return normalized;
}

export function matchConfidence(provisional: ReconciliationEntry, bank: ReconciliationEntry): "HIGH" | "LOW" | null {
  if (provisional.id === bank.id || provisional.type !== bank.type ||
      bank.reconciliation !== "CONFIRMED" || bank.matchedAt ||
      !sameAmountAndCurrency(provisional, bank) ||
      Math.abs(provisional.date.getTime() - bank.date.getTime()) > CANDIDATE_WINDOW) return null;
  const sameAccount = provisional.accountId === bank.accountId;
  if (!sameAccount && (
    normalizeText(provisional.account.institution) !== normalizeText(bank.account.institution) ||
    provisional.account.type !== bank.account.type
  )) return null;

  const a = merchantKey(provisional.description);
  const b = merchantKey(bank.description);
  if (sameAccount && a.length >= 3 && a === b) return "HIGH";
  return "LOW";
}

export function canConfirmOwnTransfer(first: ReconciliationEntry, second: ReconciliationEntry) {
  return first.accountId !== second.accountId && first.type !== second.type &&
    first.account.ownership === AccountOwnership.PERSONAL &&
    second.account.ownership === AccountOwnership.PERSONAL &&
    first.account.type === AccountType.CHECKING && second.account.type === AccountType.CHECKING &&
    first.reconciliation === "CONFIRMED" && second.reconciliation === "CONFIRMED" &&
    !first.matchedAt && !second.matchedAt &&
    Math.abs(first.date.getTime() - second.date.getTime()) <= DAY &&
    sameAmountAndCurrency(first, second);
}

export async function reviewCandidates(entry: ReconciliationEntry, kind: "SHORTCUT" | "TRANSFER") {
  const { amount, currency } = amountAndCurrency(entry);
  if (currency === null) return [];
  const window = kind === "SHORTCUT" ? CANDIDATE_WINDOW : DAY;
  const candidates = await prisma.transaction.findMany({
    where: {
      id: { not: entry.id },
      reconciliation: "CONFIRMED",
      matchedAt: null,
      date: { gte: new Date(entry.date.getTime() - window), lte: new Date(entry.date.getTime() + window) },
      type: kind === "SHORTCUT" ? entry.type : entry.type === TransactionType.EXPENSE ? TransactionType.INCOME : TransactionType.EXPENSE,
      account: kind === "SHORTCUT"
        ? { institution: { equals: entry.account.institution, mode: "insensitive" }, type: entry.account.type }
        : { ownership: AccountOwnership.PERSONAL, type: AccountType.CHECKING },
      OR: [
        { settledAmount: amount.abs(), accountCurrency: currency },
        { settledAmount: null, originalAmount: amount.abs(), originalCurrency: currency },
        { settledAmount: null, originalAmount: null, amount: { in: [amount.abs(), amount.abs().neg()] }, account: { currency } },
      ],
      ...(kind === "SHORTCUT" ? {
        externalId: { startsWith: "pluggy-tx-" },
      } : {
        accountId: { not: entry.accountId }, isInternalTransfer: false,
      }),
    },
    include: reconciliationInclude,
    take: 25,
    orderBy: [{ date: "desc" }, { id: "asc" }],
  });

  return candidates.flatMap((candidate) => {
    const confidence = kind === "SHORTCUT"
      ? matchConfidence(entry, candidate)
      : canConfirmOwnTransfer(entry, candidate) ? "LOW" : null;
    return confidence ? [{ candidate, confidence }] : [];
  }).sort((a, b) => Number(b.confidence === "HIGH") - Number(a.confidence === "HIGH"));
}

export async function confirmShortcutMatch(provisionalId: string, bankId: string) {
  await prisma.$transaction(async (db) => {
    const [provisional, bank] = await Promise.all([
      db.transaction.findUnique({ where: { id: provisionalId }, include: reconciliationInclude }),
      db.transaction.findUnique({ where: { id: bankId }, include: reconciliationInclude }),
    ]);
    if (!provisional || !bank || !REVIEWABLE_IMPORT_SOURCES.includes(provisional.source) ||
        provisional.reconciliation !== "PENDING" || !bank.externalId?.startsWith("pluggy-tx-") ||
        !matchConfidence(provisional, bank)) throw new Error("Correspondência indisponível. Atualize a revisão.");

    const manualFields = [...new Set([...bank.manualFields, ...provisional.manualFields])];
    const copy = {
      description: provisional.manualFields.includes("description") ? provisional.description : undefined,
      category: provisional.manualFields.includes("category") ? provisional.category : undefined,
      explanation: provisional.manualFields.includes("explanation") ? provisional.explanation : undefined,
      recurrenceType: provisional.manualFields.includes("recurrenceType") ? provisional.recurrenceType : undefined,
      isRecurring: provisional.manualFields.includes("recurrenceType") ? provisional.isRecurring : undefined,
      isInternalTransfer: provisional.manualFields.includes("isInternalTransfer") ? provisional.isInternalTransfer : undefined,
    };
    for (const [field, value] of Object.entries(copy)) {
      if (value !== undefined && bank.manualFields.includes(field) && bank[field as keyof typeof copy] !== value) {
        throw new Error("Os lançamentos têm correções manuais conflitantes. Compare os detalhes no extrato.");
      }
    }

    const now = new Date();
    const updatedBank = await db.transaction.updateMany({
      where: { id: bank.id, matchedAt: null, updatedAt: bank.updatedAt, reconciliation: "CONFIRMED" },
      data: { ...copy, manualFields, matchedAt: now },
    });
    const updatedProvisional = await db.transaction.updateMany({
      where: { id: provisional.id, updatedAt: provisional.updatedAt, reconciliation: "PENDING" },
      data: { reconciliation: "MATCHED", matchedAt: now, matchedId: bank.id },
    });
    if (!updatedBank.count || !updatedProvisional.count) throw new Error("A revisão mudou. Atualize a página.");
  });
}

export async function confirmOwnTransfer(expenseId: string, incomeId: string) {
  await prisma.$transaction(async (db) => {
    const entries = await db.transaction.findMany({
      where: { id: { in: [expenseId, incomeId] } },
      include: reconciliationInclude,
      orderBy: { id: "asc" },
    });
    const [first, second] = entries;
    if (!first || !second || !canConfirmOwnTransfer(first, second)) {
      throw new Error("Selecione as duas pontas verificáveis da transferência entre contas próprias.");
    }
    for (const [index, entry] of entries.entries()) {
      const update = await db.transaction.updateMany({
        where: { id: entry.id, matchedAt: null, updatedAt: entry.updatedAt },
        data: {
          isInternalTransfer: true,
          category: "Transferência Interna",
          explanation: "Transferência entre contas próprias confirmada pelo titular",
          manualFields: [...new Set([...entry.manualFields, "isInternalTransfer", "explanation", "category"])],
          matchedAt: new Date(),
          ...(index === 0 ? { matchedId: second.id } : {}),
        },
      });
      if (!update.count) throw new Error("A revisão mudou. Atualize a página.");
    }
  });
}
