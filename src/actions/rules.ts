"use server";

import { RecurrenceType, TransactionType } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAuthorizedUser } from "@/lib/auth-guard";
import { reprocessTransactionsWithRules } from "@/lib/engines/classifier";
import { prisma } from "@/lib/prisma";

const classificationRuleSchema = z.object({
  id: z.string().min(1).optional(),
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
  isActive: z.boolean().default(true),
  applyRetroactively: z.boolean().default(false),
});

const toggleRuleSchema = z.object({
  id: z.string().min(1),
  isActive: z.boolean(),
});

const deleteSchema = z.object({
  id: z.string().min(1),
});

const budgetLimitSchema = z.object({
  category: z.string().trim().min(1, "Informe a categoria.").max(80),
  monthlyLimit: z.coerce.number().positive("O teto deve ser maior que zero."),
});

function revalidateRuleRoutes() {
  revalidatePath("/");
  revalidatePath("/transacoes");
  revalidatePath("/regras");
}

export async function upsertClassificationRuleAction(input: unknown) {
  await requireAuthorizedUser();
  const data = classificationRuleSchema.parse(input);

  const payload = {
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
    isActive: data.isActive,
  };

  const rule = data.id
    ? await prisma.classificationRule.update({
        where: { id: data.id },
        data: payload,
      })
    : await prisma.classificationRule.create({
        data: payload,
      });

  let updatedCount = 0;
  if (data.applyRetroactively && rule.isActive) {
    const summary = await reprocessTransactionsWithRules({ ruleId: rule.id });
    updatedCount = summary.updated;
  }

  revalidateRuleRoutes();
  return { ok: true, ruleId: rule.id, updatedCount };
}

export async function toggleClassificationRuleAction(input: unknown) {
  await requireAuthorizedUser();
  const { id, isActive } = toggleRuleSchema.parse(input);

  await prisma.classificationRule.update({
    where: { id },
    data: { isActive },
  });

  revalidateRuleRoutes();
  return { ok: true };
}

export async function deleteClassificationRuleAction(input: unknown) {
  await requireAuthorizedUser();
  const { id } = deleteSchema.parse(input);

  await prisma.classificationRule.delete({
    where: { id },
  });

  revalidateRuleRoutes();
  return { ok: true };
}

export async function reprocessAllRulesAction() {
  await requireAuthorizedUser();
  const summary = await reprocessTransactionsWithRules();
  revalidateRuleRoutes();
  return { ok: true, ...summary };
}

export async function upsertBudgetLimitAction(input: unknown) {
  await requireAuthorizedUser();
  const data = budgetLimitSchema.parse(input);

  await prisma.budgetLimit.upsert({
    where: { category: data.category },
    update: { monthlyLimit: data.monthlyLimit.toFixed(2) },
    create: {
      category: data.category,
      monthlyLimit: data.monthlyLimit.toFixed(2),
    },
  });

  revalidateRuleRoutes();
  return { ok: true };
}

export async function deleteBudgetLimitAction(input: unknown) {
  await requireAuthorizedUser();
  const { id } = deleteSchema.parse(input);

  await prisma.budgetLimit.delete({
    where: { id },
  });

  revalidateRuleRoutes();
  return { ok: true };
}
