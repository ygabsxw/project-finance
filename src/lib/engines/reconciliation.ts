import { cache } from "react";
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
  const identifiedAccount = sameAccount ||
    normalizeText(provisional.account.name) === normalizeText(bank.account.name);
  if (identifiedAccount && a.length >= 3 && a === b) return "HIGH";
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

function newlyObservedBankMatch(entry: ReconciliationEntry, bank: ReconciliationEntry) {
  return entry.reconciliation === "CONFIRMED" && !entry.matchedAt &&
    bank.createdAt > (entry.reviewDismissedAt ?? entry.createdAt) &&
    matchConfidence(entry, bank) === "HIGH";
}

// New strong candidates stay visible in the statement. Do not finalize their
// second effect on a period until the owner confirms or dismisses the pair.
async function queryReopenedIds(db: Pick<Prisma.TransactionClient, "$queryRaw">) {
  const reviewIds = await db.$queryRaw<Array<{ id: string }>>`
    SELECT entry.id
    FROM "Transaction" entry
    INNER JOIN "Account" account ON account.id = entry."accountId"
    WHERE entry.source IN (${Prisma.join(REVIEWABLE_IMPORT_SOURCES)})
      AND entry.reconciliation = 'CONFIRMED' AND entry."matchedAt" IS NULL
      AND length(trim(entry.description)) >= 3
      AND lower(trim(entry.description)) NOT IN ('compra nao especificada','compra não especificada','pix enviado','pix recebido','notificação','notificacao')
      AND EXISTS (
        SELECT 1
        FROM "Transaction" bank
        INNER JOIN "Account" bank_account ON bank_account.id = bank."accountId"
        WHERE bank."externalId" LIKE 'pluggy-tx-%'
          AND bank.reconciliation = 'CONFIRMED' AND bank."matchedAt" IS NULL
          AND bank."createdAt" > COALESCE(entry."reviewDismissedAt", entry."createdAt")
          AND (bank."accountId" = entry."accountId" OR (
            lower(trim(bank_account.institution)) = lower(trim(account.institution))
            AND lower(trim(bank_account.name)) = lower(trim(account.name))
            AND bank_account.type = account.type
          ))
          AND bank.type = entry.type
          AND bank.date BETWEEN entry.date - INTERVAL '3 days' AND entry.date + INTERVAL '3 days'
          AND bank."settledAmount" = COALESCE(entry."settledAmount", entry."originalAmount")
          AND bank."accountCurrency" = CASE WHEN entry."settledAmount" IS NULL
            THEN entry."originalCurrency" ELSE entry."accountCurrency" END
          AND lower(trim(bank.description)) = lower(trim(entry.description))
      )
    ORDER BY entry."updatedAt" DESC, entry.id
  `;
  return new Set(reviewIds.map(row=>row.id));
}

// Reuse the review list during one server render. Transactional reads always bypass it.
const requestReopenedIds = cache(() => queryReopenedIds(prisma));
export function reopenedIds(db?: Pick<Prisma.TransactionClient, "$queryRaw">) {
  return db ? queryReopenedIds(db) : requestReopenedIds();
}

export async function reopenedImportReviews() {
  const ids = await reopenedIds();
  const entries = await prisma.transaction.findMany({
    where: { id: { in: [...ids] } }, take:15,
    include: reconciliationInclude,
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
  });

  return Promise.all(entries.map(async (entry) => ({
    entry,
    matches: (await reviewCandidates(entry, "SHORTCUT")).filter(({ candidate }) => newlyObservedBankMatch(entry, candidate)),
  }))).then((results) => results.filter(({ matches }) => matches.length > 0));
}

export async function confirmShortcutMatch(provisionalId: string, bankId: string) {
  await prisma.$transaction(async (db) => {
    const [provisional, bank] = await Promise.all([
      db.transaction.findUnique({ where: { id: provisionalId }, include: reconciliationInclude }),
      db.transaction.findUnique({ where: { id: bankId }, include: reconciliationInclude }),
    ]);
    if (!provisional || !bank || !REVIEWABLE_IMPORT_SOURCES.includes(provisional.source) ||
        !bank.externalId?.startsWith("pluggy-tx-") ||
        !(provisional.reconciliation === "PENDING"
          ? matchConfidence(provisional, bank) : newlyObservedBankMatch(provisional, bank))) throw new Error("Correspondência indisponível. Atualize a revisão.");

    const manualFields = [...new Set([...bank.manualFields, ...provisional.manualFields])];
    const copy = {
      description: provisional.manualFields.includes("description") ? provisional.description : undefined,
      category: provisional.manualFields.includes("category") ? provisional.category : undefined,
      explanation: provisional.manualFields.includes("explanation") ? provisional.explanation : undefined,
      recurrenceType: provisional.manualFields.includes("recurrenceType") ? provisional.recurrenceType : undefined,
      isRecurring: provisional.manualFields.includes("recurrenceType") ? provisional.isRecurring : undefined,
      isInternalTransfer: provisional.manualFields.includes("isInternalTransfer") ? provisional.isInternalTransfer : undefined,
      fxRate: provisional.manualFields.includes("fxRate") ? provisional.fxRate : undefined,
      fxDate: provisional.manualFields.includes("fxRate") ? provisional.fxDate : undefined,
      fxSource: provisional.manualFields.includes("fxRate") ? provisional.fxSource : undefined,
      settledAmount: provisional.manualFields.includes("settledAmount") ? provisional.settledAmount : undefined,
      accountCurrency: provisional.manualFields.includes("accountCurrency") ? provisional.accountCurrency : undefined,
    };
    for (const [field, value] of Object.entries(copy)) {
      const bankValue = bank[field as keyof typeof copy];
      const fieldLock = field === "fxSource" || field === "fxDate" ? "fxRate" : field;
      const protectedBankField = bank.manualFields.includes(fieldLock) || bank.source === "LEGACY";
      if (value !== undefined && protectedBankField && String(bankValue) !== String(value)) {
        throw new Error("Os lançamentos têm correções manuais conflitantes. Compare os detalhes no extrato.");
      }
    }

    const now = new Date();
    const updatedBank = await db.transaction.updateMany({
      where: { id: bank.id, matchedAt: null, updatedAt: bank.updatedAt, reconciliation: "CONFIRMED" },
      data: { ...copy, manualFields, matchedAt: now },
    });
    const updatedProvisional = await db.transaction.updateMany({
      where: { id: provisional.id, updatedAt: provisional.updatedAt, reconciliation: provisional.reconciliation, matchedAt: null },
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
