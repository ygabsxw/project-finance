"use server";
import { reopenedIds } from "@/lib/engines/reconciliation";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { requireAuthorizedUser } from "@/lib/auth-guard";
import { prisma } from "@/lib/prisma";
import { statementQuery, statementRow, statementSchema } from "@/lib/statement";

export async function exportStatement(input: unknown) {
  await requireAuthorizedUser();
  const query = await statementQuery(statementSchema.parse(input));
  const [rows, pending] = await Promise.all([prisma.transaction.findMany(query), reopenedIds()]);
  return rows.map((tx) => statementRow(tx, pending));
}

export async function completeSettlement(input: unknown) {
  await requireAuthorizedUser();
  const data = z
    .object({
      id: z.string().max(150),
      version: z.string().datetime(),
      settled: z.coerce.number().positive().max(999999999999).multipleOf(0.01),
      fxRate: z.coerce.number().positive().max(100000).optional(),
      fxDate: z.string().date().optional(),
    })
    .safeParse(input);
  if (!data.success) return false;
  const { id, version, settled, fxRate, fxDate } = data.data;
  const row = await prisma.transaction.findUnique({ where: { id }, include: { account: true } });
  if (
    !row ||
    (row.account.currency !== "BRL" && row.account.currency !== "USD") ||
    row.matchedAt ||
    row.reconciliation !== "CONFIRMED"
  )
    return false;
  if (row.account.currency === "USD" && (!fxRate || !fxDate || Date.parse(fxDate) > Date.now())) return false;
  const changed = await prisma.transaction.updateMany({
    where: { id, updatedAt: new Date(version), matchedAt: null },
    data: {
      settledAmount: settled,
      accountCurrency: row.account.currency,
      manualFields: [...new Set([...row.manualFields, "settledAmount", "accountCurrency", "fxRate"])],
      ...(row.account.currency === "USD" ? { fxRate, fxDate: new Date(fxDate!), fxSource: "MANUAL" } : {}),
    },
  });
  if (changed.count) revalidatePath("/", "layout");
  return changed.count === 1;
}
