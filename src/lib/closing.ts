import { createHash } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { bookedBrl, competence, internalCategories, money, monthKey, monthStart, settlement } from "./money";
import { reopenedIds } from "./engines/reconciliation";
import { prisma } from "./prisma";

export const monthSchema = z.string().regex(/^(19|20)\d\d-(0[1-9]|1[0-2])$/);
const amount = z
  .number()
  .finite()
  .min(-999999999999)
  .max(999999999999)
  .refine((n) => money(n) === n);
const entry = z
  .object({
    id: z.string().min(1).max(150),
    opening: amount.nullable(),
    closing: amount.nullable(),
    adjustment: amount,
    reason: z.string().trim().max(200),
  })
  .refine((row) => !row.adjustment || row.reason.length >= 3, "Explique o ajuste.");
export const closeSchema = z.object({ month: monthSchema, entries: z.array(entry).max(500) });
type CloseInput = z.infer<typeof closeSchema>;
type Client = Pick<Prisma.TransactionClient, "$queryRaw" | "account" | "transaction" | "monthlyClose">;
const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export async function closingReport(db: Client, { month, entries }: CloseInput) {
  const from = new Date(month + "-01T00:00:00Z");
  const until = monthStart(from, 1);
  const possibleDuplicates = await reopenedIds(db);
  const accounts = await db.account.findMany({
    orderBy: { id: "asc" },
    include: {
      transactions: {
        where: {
          date: { gte: monthStart(from, -1), lt: until },
          reconciliation: { in: ["PENDING", "CONFIRMED"] },
        },
        orderBy: { id: "asc" },
      },
    },
  });
  let incomeBrl = 0,
    expenseBrl = 0,
    pending = 0;
  const evidence: string[] = [];
  const allRows = accounts.map((account) => {
    const item = entries.find((e) => e.id === account.id);
    const input = {
      id: account.id,
      opening: item?.opening ?? null,
      closing: item?.closing ?? null,
      adjustment: item?.adjustment ?? 0,
      reason: item?.reason ?? "",
    };
    let income = 0,
      expense = 0,
      transfers = 0,
      unresolved = 0;
    const movements = [];
    for (const event of account.transactions) {
      const tx = { ...event, account };
      const native = settlement(tx);
      const value = bookedBrl(tx);
      const internal = tx.isInternalTransfer || internalCategories.includes(tx.category);
      const period = monthKey(competence(tx.date, tx.type, tx.category, account.ownership));
      const confirmed = tx.reconciliation === "CONFIRMED" && !possibleDuplicates.has(tx.id);
      if (tx.date < from && period !== month) continue;
      evidence.push(fingerprint(event));
      if (period === month && !internal && account.ownership === "PERSONAL") {
        if (!confirmed || value === null) pending++;
        else if (tx.type === "INCOME") incomeBrl = money(incomeBrl + value);
        else expenseBrl = money(expenseBrl + value);
      }
      if (tx.date < from) continue;
      movements.push({
        id: tx.id,
        date: tx.date.toISOString(),
        type: tx.type,
        category: tx.category,
        native,
        period,
        internal,
        confirmed,
        value,
      });
      if (!confirmed || native === null || (tx.accountCurrency && tx.accountCurrency !== account.currency)) {
        unresolved++;
        continue;
      }
      if (internal) transfers = money(transfers + (tx.type === "INCOME" ? native : -native));
      else if (tx.type === "INCOME") income = money(income + native);
      else expense = money(expense + native);
    }
    const factor = account.type === "CREDIT_CARD" ? -1 : 1;
    const expected =
      input.opening === null
        ? null
        : money(input.opening + factor * (income - expense + transfers) + input.adjustment);
    const difference = input.closing === null || expected === null ? null : money(input.closing - expected);
    return {
      ...input,
      name: account.name,
      currency: account.currency,
      ownership: account.ownership,
      type: account.type,
      income,
      expense,
      transfers,
      unresolved,
      expected,
      difference,
      movements,
    };
  });
  const rows = allRows.filter(
    (row) => row.type === "CHECKING" || row.type === "CREDIT_CARD" || row.movements.length > 0,
  );
  const detail = { month, rows, incomeBrl, expenseBrl, pending, evidence: fingerprint(evidence) };
  const final =
    until <= new Date() &&
    rows.length > 0 &&
    pending === 0 &&
    rows.every((row) => row.unresolved === 0 && row.difference === 0);
  return { detail, final, fingerprint: fingerprint(detail) };
}

export async function saveClose(input: unknown) {
  const parsed = closeSchema.parse(input);
  return prisma.$transaction(async (db) => {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(9823402)`;
    const report = await closingReport(db, parsed);
    const previous = await db.monthlyClose.findFirst({
      where: { month: parsed.month },
      orderBy: { version: "desc" },
    });
    if (previous?.fingerprint === report.fingerprint && previous.final === report.final) return previous;
    return db.monthlyClose.create({
      data: { month: parsed.month, version: (previous?.version ?? 0) + 1, ...report },
    });
  });
}

export type ClosingDetail = Awaited<ReturnType<typeof closingReport>>["detail"];
