"use server";

import { AccountOwnership, AccountType, RecurrenceType, TransactionType } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAuthorizedUser } from "@/lib/auth-guard";
import {
  classifyTransaction,
} from "@/lib/engines/classifier";
import { prisma } from "@/lib/prisma";

const createTransactionSchema = z.object({
  accountId: z.string().min(1, "Selecione uma conta."),
  date: z.string().date("Informe uma data válida."),
  fxRate: z.number().finite().positive().max(100_000).optional(),
  amount: z.coerce.number().finite().positive("O valor deve ser maior que zero.").max(10_000_000),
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
  applyRetroactively: z.boolean().default(false),
});

function revalidateFinanceRoutes() {
  revalidatePath("/");
  revalidatePath("/gastos");
  revalidatePath("/transacoes");
  revalidatePath("/regras");
  revalidatePath("/revisao");
  revalidatePath("/metas");
  revalidatePath("/fechamento");
}

export async function createManualTransactionAction(input: unknown) {
  await requireAuthorizedUser();
  const data = createTransactionSchema.parse(input);

  const account = await prisma.account.findUnique({
    where: { id: data.accountId },
    select: { id: true, institution: true, currency: true },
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
      originalAmount: data.amount.toFixed(2),
      settledAmount: data.amount.toFixed(2),
      originalCurrency: account.currency,
      accountCurrency: account.currency,
      ...(account.currency !== "BRL" && data.fxRate
        ? { fxRate: data.fxRate, fxSource: "MANUAL", fxDate: txDate }
        : {}),
      source: "MANUAL",
      manualFields: [
        "description",
        ...(data.category?.trim() ? ["category"] : []),
        ...(data.explanation?.trim() ? ["explanation"] : []),
        ...(data.recurrenceType !== undefined ? ["recurrenceType"] : []),
        ...(data.isInternalTransfer !== undefined ? ["isInternalTransfer"] : []),
      ],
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

  revalidateFinanceRoutes();

  return { ok: true };
}

export async function updateTransactionInlineAction(input: unknown) {
  await requireAuthorizedUser();
  const data = updateInlineSchema.parse(input);

  const current = await prisma.transaction.findUniqueOrThrow({ where: { id: data.id } });
  if (current.matchedAt && data.isInternalTransfer !== undefined && current.isInternalTransfer !== data.isInternalTransfer) {
    throw new Error("Revise a conciliação antes de alterar uma transferência confirmada.");
  }

  const fields = new Set(current.manualFields);
  if (data.description && data.description !== current.description) fields.add("description");
  if (data.category !== current.category) fields.add("category");
  if (data.explanation !== current.explanation) fields.add("explanation");
  if (data.recurrenceType !== current.recurrenceType) fields.add("recurrenceType");
  if (typeof data.isInternalTransfer === "boolean" && data.isInternalTransfer !== current.isInternalTransfer) {
    fields.add("isInternalTransfer");
  }
  const updated = await prisma.transaction.updateMany({
    where: { id: data.id, updatedAt: current.updatedAt },
    data: {
      ...(data.description ? { description: data.description } : {}),
      category: data.category,
      recurrenceType: data.recurrenceType,
      isRecurring: data.recurrenceType !== RecurrenceType.NONE,
      explanation: data.explanation,
      manualFields: [...fields],
      ...(typeof data.isInternalTransfer === "boolean"
        ? { isInternalTransfer: data.isInternalTransfer }
        : {}),
    },
  });
  if (!updated.count) throw new Error("O lançamento mudou. Atualize o extrato e tente novamente.");

  revalidateFinanceRoutes();
  return { ok: true };
}

export async function deleteTransactionAction(input: unknown) {
  await requireAuthorizedUser();
  const { id } = deleteIdSchema.parse(input);

  await prisma.$transaction(async (db) => {
    const current = await db.transaction.findUniqueOrThrow({ where: { id } });
    if (current.matchedAt) throw new Error("Esta movimentação tem um vínculo ativo na conciliação.");
    const where = { id, updatedAt: current.updatedAt, matchedAt: null };
    // Only records explicitly created as manual can be destroyed. A legacy origin can be ambiguous.
    const result = current.source === "MANUAL"
      ? await db.transaction.deleteMany({ where })
      : await db.transaction.updateMany({
          where,
          data: { reconciliation: "HIDDEN", reviewDismissedAt: new Date() },
        });
    if (!result.count) throw new Error("O lançamento mudou. Atualize o extrato e tente novamente.");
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

  revalidateFinanceRoutes();
  return { ok: true, ruleId: rule.id, updatedCount: 0, preview: data.applyRetroactively };
}

/**
 * Marks selected invoice payment debit(s) / credit(s) as internal invoice payment transfers
 * so they do not double-count as real monthly expenses.
 */
export async function reconcileInvoicePaymentAction(input: unknown) {
  await requireAuthorizedUser();
  const data = reconcileInvoiceSchema.parse(input);

  const updatedCount = await prisma.$transaction(async (db) => {
    const entries = await db.transaction.findMany({
      where: { id: { in: data.transactionIds }, reconciliation: "CONFIRMED", matchedAt: null },
      include: { account: { select: { type: true, ownership: true, currency: true } } },
      orderBy: { id: "asc" },
    });
    if (entries.length !== data.transactionIds.length || entries.some((entry) => entry.account.ownership !== AccountOwnership.PERSONAL)) {
      throw new Error("Selecione lançamentos de contas próprias que ainda estejam disponíveis para conciliação.");
    }
    const [first, second] = entries;
    if (second && (
      first.accountId === second.accountId ||
      first.type === second.type ||
      ![first, second].some((entry) => entry.account.type === AccountType.CREDIT_CARD && entry.type === TransactionType.INCOME) ||
      ![first, second].some((entry) => entry.account.type === AccountType.CHECKING && entry.type === TransactionType.EXPENSE) ||
      (first.accountCurrency ?? first.account.currency) !== (second.accountCurrency ?? second.account.currency) ||
      !(first.settledAmount ?? first.amount).abs().eq((second.settledAmount ?? second.amount).abs()) ||
      Math.abs(first.date.getTime() - second.date.getTime()) > 7 * 24 * 60 * 60 * 1000
    )) {
      throw new Error("As duas pontas devem ter o mesmo valor e moeda, em saídas de conta e entradas no cartão.");
    }

    for (const [index, entry] of entries.entries()) {
      const update = await db.transaction.updateMany({
        where: { id: entry.id, updatedAt: entry.updatedAt, matchedAt: null },
        data: {
          isInternalTransfer: true,
          category: "Pagamento de Fatura",
          explanation: "Pagamento de fatura confirmado pelo titular",
          manualFields: [...new Set([...entry.manualFields, "category", "isInternalTransfer", "explanation"])],
          ...(second ? { matchedAt: new Date(), ...(index === 0 ? { matchedId: second.id } : {}) } : {}),
        },
      });
      if (!update.count) throw new Error("A conciliação mudou. Atualize o extrato e tente novamente.");
    }
    return entries.length;
  });

  revalidateFinanceRoutes();
  return { ok: true, updatedCount };
}
