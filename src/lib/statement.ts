import { reopenedIds } from "./engines/reconciliation";
import { RecurrenceType, type Prisma } from "@prisma/client";
import { z } from "zod";
import {
  bookedBrl,
  competence,
  monthKey,
  internalCategories,
  monthStart,
  settlement,
  toNumber,
} from "./money";
import { personalLedger } from "./ledger";

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const filter = z.string().max(120).optional();
export const statementSchema = z.object({
  q: z.string().max(160).optional(),
  account: filter,
  category: filter,
  type: z.enum(["INCOME", "EXPENSE"]).optional(),
  recurrence: z.nativeEnum(RecurrenceType).optional(),
  personal: z.literal("1").optional(),
  internal: z.literal("0").optional(),
  months: z.coerce.number().int().min(1).max(12).optional(),
  containsCategory: filter,
  containsText: filter,
  month: month.optional(),
  days: z.enum(["30", "90"]).optional(),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  sort: z.enum(["dateIso", "amount", "accountName", "category", "description"]).default("dateIso"),
  direction: z.enum(["asc", "desc"]).default("desc"),
});
export type StatementFilters = z.infer<typeof statementSchema>;
export const PAGE_SIZE = 15;

export async function statementQuery(filters: StatementFilters) {
  const { account, category, type, recurrence, q, sort, direction, month, personal, days } = filters;
  const start = month ? new Date(month + "-01T00:00Z") : null;
  const where: Prisma.TransactionWhereInput = {
    accountId: account,
    category,
    type,
    recurrenceType: recurrence,
    reconciliation: { in: ["CONFIRMED", "PENDING"] },
    ...(filters.internal === "0" || personal
      ? { isInternalTransfer: false, NOT: { category: { in: internalCategories } } }
      : {}),
    ...(personal ? { account: { ownership: "PERSONAL" }, reconciliation: "CONFIRMED" } : {}),
  };
  if (start && personal) {
    const { rows } = await personalLedger(start, monthStart(start, filters.months ?? 1));
    const matches = (s: string, needle: string) =>
      s.toLocaleLowerCase("pt-BR").includes(needle.toLocaleLowerCase("pt-BR"));
    where.id = {
      in: rows
        .filter(
          (r) =>
            (!filters.containsCategory || matches(r.category, filters.containsCategory)) &&
            (!filters.containsText ||
              matches(r.description, filters.containsText) ||
              matches(r.category, filters.containsText)),
        )
        .map((r) => r.id),
    };
  } else if (start) where.date = { gte: start, lt: monthStart(start, 1) };
  else if (days) where.date = { gte: new Date(Date.now() - Number(days) * 86400000), lte: new Date() };
  if (personal && !start) where.id = { notIn: [...(await reopenedIds())] };
  if (q) {
    const contains = { contains: q.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const };
    where.OR = [
      { description: contains },
      { rawDescription: contains },
      { category: contains },
      { explanation: contains },
      { account: { institution: contains } },
    ];
  }
  const order: Prisma.TransactionOrderByWithRelationInput =
    sort === "accountName"
      ? { account: { name: direction } }
      : { [sort === "dateIso" ? "date" : sort]: direction };
  return { where, orderBy: [order, { id: "asc" as const }], include: { account: true } };
}

export function statementRow(
  tx: Prisma.TransactionGetPayload<{ include: { account: true } }>,
  reopened?: ReadonlySet<string>,
) {
  return {
    id: tx.id,
    accountId: tx.accountId,
    accountName: tx.account.name,
    institution: tx.account.institution,
    accountType: tx.account.type,
    currency: tx.accountCurrency ?? tx.account.currency,
    dateIso: tx.date.toISOString(),
    period: monthKey(competence(tx.date, tx.type, tx.category, tx.account.ownership)),
    version: tx.updatedAt.toISOString(),
    settled: settlement(tx),
    canComplete: tx.reconciliation === "CONFIRMED" && !tx.matchedAt,
    amount: settlement(tx) ?? Math.abs(toNumber(tx.amount)),
    amountBrl: bookedBrl(tx),
    original:
      tx.originalAmount && tx.originalCurrency
        ? tx.originalAmount.toFixed(2) + " " + tx.originalCurrency
        : null,
    rate:
      tx.fxRate && tx.fxDate && tx.fxSource
        ? tx.fxRate.toString() + " · " + tx.fxDate.toISOString().slice(0, 10) + " · " + tx.fxSource
        : null,
    source: tx.source,
    pending: !!reopened?.has(tx.id) || tx.reconciliation !== "CONFIRMED" || bookedBrl(tx) === null,
    type: tx.type,
    category: tx.category,
    description: tx.description,
    rawDescription: tx.rawDescription,
    explanation: tx.explanation,
    isRecurring: tx.isRecurring,
    recurrenceType: tx.recurrenceType,
    isInternalTransfer: tx.isInternalTransfer,
  };
}
