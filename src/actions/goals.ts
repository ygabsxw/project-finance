"use server";

import { GoalCategory } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { persistGoalContribution, persistGoalWithLinks } from "@/lib/goal-writes";
import { requireAuthorizedUser } from "@/lib/auth-guard";
import { prisma } from "@/lib/prisma";

const assetLinkSchema = z.object({
  assetId: z.string().min(1),
  allocationPct: z.number().finite().min(0.01).max(100).multipleOf(0.01),
});

const upsertGoalSchema = z.object({
  id: z.string().min(1).optional(),
  name: z
    .string()
    .trim()
    .min(2, "Informe um nome com pelo menos 2 caracteres.")
    .max(100),
  category: z.nativeEnum(GoalCategory),
  targetAmount: z.coerce
    .number()
    .positive("O valor alvo deve ser maior que zero.")
    .max(1_000_000_000),
  downPaymentPct: z.coerce.number().min(1).max(100).nullable().optional(),
  manualSavedAmount: z.coerce.number().min(0).max(1_000_000_000).multipleOf(0.01).default(0),
  priorManualSavedAmount: z.number().nonnegative().multipleOf(0.01).optional(),
  monthlyContributionPlan: z.coerce
    .number()
    .min(0)
    .max(100_000_000)
    .nullable()
    .optional(),
  currency: z.enum(["BRL", "USD"]).default("BRL"),
  targetDate: z.string().min(4, "Informe uma data alvo válida."),
  adjustForInflation: z.boolean().default(false),
  notes: z.string().trim().max(240).nullable().optional(),
  assetLinks: z.array(assetLinkSchema).max(20).refine(
    (links) => new Set(links.map((link) => link.assetId)).size === links.length,
    "Vincule cada ativo apenas uma vez.",
  ).default([]),
});

const addContributionSchema = z.object({
  id: z.string().min(1),
  requestId: z.string().uuid(),
  amount: z.coerce
    .number()
    .positive("Informe um valor positivo para o aporte.")
    .max(100_000_000)
    .multipleOf(0.01),
});

const deleteGoalSchema = z.object({
  id: z.string().min(1),
});

function parseTargetDate(raw: string): Date {
  const trimmed = raw.trim();
  // Support "YYYY-MM" (month input) or ISO date strings
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(trimmed)) {
    const first = new Date(`${trimmed}-01T00:00:00.000Z`);
    first.setUTCMonth(first.getUTCMonth() + 1);
    return new Date(first.getTime() - 1);
  }
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
      ? `${trimmed}T12:00:00.000Z`
      : trimmed;

  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) {
    throw new Error("Data alvo inválida.");
  }
  return date;
}

function revalidateGoalRoutes() {
  revalidatePath("/");
  revalidatePath("/metas");
  revalidatePath("/investimentos");
}

export async function upsertFinancialGoalAction(input: unknown) {
  await requireAuthorizedUser();
  const data = upsertGoalSchema.parse(input);
  const parsedDate = parseTargetDate(data.targetDate);

  const downPaymentPctValue =
    data.downPaymentPct && data.downPaymentPct > 0 && data.downPaymentPct < 100
      ? data.downPaymentPct.toFixed(2)
      : null;

  const monthlyPlanValue =
    data.monthlyContributionPlan !== null &&
    data.monthlyContributionPlan !== undefined &&
    data.monthlyContributionPlan > 0
      ? data.monthlyContributionPlan.toFixed(2)
      : null;

  const payload = {
    name: data.name,
    category: data.category,
    targetAmount: data.targetAmount.toFixed(2),
    downPaymentPct: downPaymentPctValue,
    manualSavedAmount: data.manualSavedAmount.toFixed(2),
    monthlyContributionPlan: monthlyPlanValue,
    currency: data.currency,
    targetDate: parsedDate,
    adjustForInflation: data.adjustForInflation,
    notes: data.notes ? data.notes : null,
  };

  await persistGoalWithLinks(prisma, {
    id: data.id, priorManualSavedAmount: data.priorManualSavedAmount,
    assetLinks: data.assetLinks, payload,
  });

  revalidateGoalRoutes();
  return { ok: true };
}

export async function addGoalContributionAction(input: unknown) {
  await requireAuthorizedUser();
  const { id, amount, requestId } = addContributionSchema.parse(input);
  await persistGoalContribution(prisma, id, amount, requestId);

  revalidateGoalRoutes();
  return { ok: true };
}

export async function deleteFinancialGoalAction(input: unknown) {
  await requireAuthorizedUser();
  const { id } = deleteGoalSchema.parse(input);

  await prisma.financialGoal.delete({
    where: { id },
  });

  revalidateGoalRoutes();
  return { ok: true };
}
