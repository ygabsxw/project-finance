"use server";

import { RecurrenceType, TransactionType } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAuthorizedUser } from "@/lib/auth-guard";
import {
  classifyTransaction,
  reprocessTransactionsWithRules,
} from "@/lib/engines/classifier";
import { upsertDailyNetWorthSnapshot } from "@/lib/engines/snapshot";
import { prisma } from "@/lib/prisma";

const createTransactionSchema = z.object({
  accountId: z.string().min(1, "Selecione uma conta."),
  date: z.string().min(1, "Informe a data."),
  amount: z.coerce.number().positive("O valor deve ser maior que zero."),
  type: z.nativeEnum(TransactionType),
  description: z.string().trim().min(2, "Informe a descrição.").max(180),
  category: z.string().trim().max(80).optional(),
  recurrenceType: z.nativeEnum(RecurrenceType).optional(),
  explanation: z.string().trim().max(300).optional(),
  isInternalTransfer: z.boolean().optional(),
});

const updateInlineSchema = z.object({
  id: z.string().min(1),
  description: z.string().trim().min(1, "Descrição obrigatória.").max(180).optional(),
  category: z.string().trim().min(1, "Categoria obrigatória.").max(80),
  recurrenceType: z.nativeEnum(RecurrenceType),
  explanation: z.string().trim().min(1, "Explicação obrigatória.").max(300),
  isInternalTransfer: z.boolean().optional(),
});

const deleteIdSchema = z.object({
  id: z.string().min(1),
});

const reconcileInvoiceSchema = z.object({
  transactionIds: z
    .array(z.string().min(1))
    .min(1, "Selecione pelo menos uma transação.")
    .max(2),
});

const createRuleFromTxSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome da regra.").max(100),
  institutionFilter: z.string().trim().max(80).nullable().optional(),
  keywordPattern: z.string().trim().max(120).nullable().optional(),
  transactionType: z.nativeEnum(TransactionType).nullable().optional(),
  minAmount: z.number().nonnegative().nullable().optional(),
  maxAmount: z.number().nonnegative().nullable().optional(),
  dayOfMonthStart: z.number().int().min(1).max(31).nullable().optional(),
  dayOfMonthEnd: z.number().int().min(1).max(31).nullable().optional(),
  targetCategory: z.string().trim().min(1, "Informe a categoria.").max(80),
  targetRecurrenceType: z.nativeEnum(RecurrenceType),
  generatedExplanation: z.string().trim().min(3, "Informe a explicação.").max(300),
  isInternalTransfer: z.boolean().default(false),
  priority: z.number().int().min(0).max(1000).default(50),
  applyRetroactively: z.boolean().default(true),
});

function revalidateFinanceRoutes() {
  revalidatePath("/");
  revalidatePath("/gastos");
  revalidatePath("/transacoes");
  revalidatePath("/regras");
}

export async function createManualTransactionAction(input: unknown) {
  await requireAuthorizedUser();
  const data = createTransactionSchema.parse(input);

  const account = await prisma.account.findUnique({
    where: { id: data.accountId },
    select: { id: true, institution: true },
  });

  if (!account) {
    throw new Error("Conta não encontrada.");
  }

  const txDate = new Date(`${data.date}T12:00:00.000Z`);
  if (Number.isNaN(txDate.getTime())) {
    throw new Error("Data inválida.");
  }

  const activeRules = await prisma.classificationRule.findMany({
    where: { isActive: true },
    orderBy: { priority: "desc" },
  });

  const windowStart = new Date(txDate.getTime() - 24 * 60 * 60 * 1000);
  const windowEnd = new Date(txDate.getTime() + 24 * 60 * 60 * 1000);
  const counterparts = await prisma.transaction.findMany({
    where: {
      date: { gte: windowStart, lte: windowEnd },
    },
    select: {
      accountId: true,
      date: true,
      amount: true,
      type: true,
    },
  });

  const autoClassified = classifyTransaction(
    {
      accountId: account.id,
      institution: account.institution,
      date: txDate,
      amount: data.amount,
      type: data.type,
      description: data.description,
      rawDescription: data.description,
      suggestedCategory: data.category,
    },
    activeRules,
    counterparts,
  );

  const finalCategory = data.category?.trim() || autoClassified.category;
  const finalRecurrence =
    data.recurrenceType ?? autoClassified.recurrenceType;
  const finalExplanation =
    data.explanation?.trim() || autoClassified.explanation;
  const finalIsInternal =
    data.isInternalTransfer ?? autoClassified.isInternalTransfer;

  await prisma.transaction.create({
    data: {
      accountId: account.id,
      date: txDate,
      amount: data.amount.toFixed(2),
      type: data.type,
      category: finalCategory,
      description: data.description,
      rawDescription: data.description,
      explanation: finalExplanation,
      isRecurring: finalRecurrence !== RecurrenceType.NONE,
      recurrenceType: finalRecurrence,
      isInternalTransfer: finalIsInternal,
      ruleId: data.explanation?.trim() ? null : autoClassified.ruleId,
    },
  });

  await upsertDailyNetWorthSnapshot();
  revalidateFinanceRoutes();

  return { ok: true };
}

export async function updateTransactionInlineAction(input: unknown) {
  await requireAuthorizedUser();
  const data = updateInlineSchema.parse(input);

  await prisma.transaction.update({
    where: { id: data.id },
    data: {
      ...(data.description ? { description: data.description } : {}),
      category: data.category,
      recurrenceType: data.recurrenceType,
      isRecurring: data.recurrenceType !== RecurrenceType.NONE,
      explanation: data.explanation,
      ...(typeof data.isInternalTransfer === "boolean"
        ? { isInternalTransfer: data.isInternalTransfer }
        : {}),
    },
  });

  revalidateFinanceRoutes();
  return { ok: true };
}

export async function deleteTransactionAction(input: unknown) {
  await requireAuthorizedUser();
  const { id } = deleteIdSchema.parse(input);

  await prisma.transaction.delete({
    where: { id },
  });

  revalidateFinanceRoutes();
  return { ok: true };
}

export async function createRuleFromTransactionAction(input: unknown) {
  await requireAuthorizedUser();
  const data = createRuleFromTxSchema.parse(input);

  const rule = await prisma.classificationRule.create({
    data: {
      name: data.name,
      institutionFilter: data.institutionFilter?.trim() || null,
      keywordPattern: data.keywordPattern?.trim() || null,
      transactionType: data.transactionType ?? null,
      minAmount:
        typeof data.minAmount === "number" ? data.minAmount.toFixed(2) : null,
      maxAmount:
        typeof data.maxAmount === "number" ? data.maxAmount.toFixed(2) : null,
      dayOfMonthStart: data.dayOfMonthStart ?? null,
      dayOfMonthEnd: data.dayOfMonthEnd ?? null,
      targetCategory: data.targetCategory,
      targetRecurrenceType: data.targetRecurrenceType,
      generatedExplanation: data.generatedExplanation,
      isInternalTransfer: data.isInternalTransfer,
      priority: data.priority,
      isActive: true,
    },
  });

  let updatedCount = 0;
  if (data.applyRetroactively) {
    const summary = await reprocessTransactionsWithRules({ ruleId: rule.id });
    updatedCount = summary.updated;
  }

  revalidateFinanceRoutes();
  return { ok: true, ruleId: rule.id, updatedCount };
}

/**
 * Marks selected invoice payment debit(s) / credit(s) as internal invoice payment transfers
 * so they do not double-count as real monthly expenses.
 */
export async function reconcileInvoicePaymentAction(input: unknown) {
  await requireAuthorizedUser();
  const data = reconcileInvoiceSchema.parse(input);

  const result = await prisma.transaction.updateMany({
    where: {
      id: { in: data.transactionIds },
    },
    data: {
      isInternalTransfer: true,
      category: "Pagamento de Fatura",
      explanation: "Pagamento de fatura conciliado entre conta e cartão",
    },
  });

  revalidateFinanceRoutes();
  return { ok: true, updatedCount: result.count };
}
