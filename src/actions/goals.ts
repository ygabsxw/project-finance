"use server";

import { GoalCategory } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAuthorizedUser } from "@/lib/auth-guard";
import { toNumber } from "@/lib/engines/classifier";
import { prisma } from "@/lib/prisma";

const assetLinkSchema = z.object({
  assetId: z.string().min(1),
  allocationPct: z.coerce.number().min(1).max(100),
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
  manualSavedAmount: z.coerce.number().min(0).max(1_000_000_000).default(0),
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
  assetLinks: z.array(assetLinkSchema).max(20).default([]),
});

const addContributionSchema = z.object({
  id: z.string().min(1),
  amount: z.coerce
    .number()
    .positive("Informe um valor positivo para o aporte.")
    .max(100_000_000),
});

const deleteGoalSchema = z.object({
  id: z.string().min(1),
});

function parseTargetDate(raw: string): Date {
  const trimmed = raw.trim();
  // Support "YYYY-MM" (month input) or ISO date strings
  const normalized = /^\d{4}-\d{2}$/.test(trimmed)
    ? `${trimmed}-28T12:00:00.000Z`
    : /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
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

  // Deduplicate assetLinks by assetId
  const uniqueLinksMap = new Map<string, number>();
  for (const item of data.assetLinks) {
    uniqueLinksMap.set(item.assetId, item.allocationPct);
  }
  const uniqueLinks = Array.from(uniqueLinksMap.entries()).map(
    ([assetId, allocationPct]) => ({
      assetId,
      allocationPct,
    }),
  );

  // Over-allocation guard across other goals
  if (uniqueLinks.length > 0) {
    const assetIds = uniqueLinks.map((l) => l.assetId);
    const existingOtherLinks = await prisma.goalAssetLink.findMany({
      where: {
        assetId: { in: assetIds },
        ...(data.id ? { goalId: { not: data.id } } : {}),
      },
      select: {
        assetId: true,
        allocationPct: true,
      },
    });

    const usedByOtherGoals = new Map<string, number>();
    for (const link of existingOtherLinks) {
      usedByOtherGoals.set(
        link.assetId,
        (usedByOtherGoals.get(link.assetId) ?? 0) + toNumber(link.allocationPct),
      );
    }

    for (const link of uniqueLinks) {
      const otherPct = usedByOtherGoals.get(link.assetId) ?? 0;
      if (otherPct + link.allocationPct > 100.01) {
        throw new Error(
          `Um dos ativos selecionados já possui ${otherPct.toFixed(0)}% alocado em outras metas. Ajuste o percentual para não ultrapassar 100%.`,
        );
      }
    }
  }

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

  await prisma.$transaction(async (tx) => {
    let goalId = data.id;

    if (goalId) {
      await tx.financialGoal.update({
        where: { id: goalId },
        data: payload,
      });
      await tx.goalAssetLink.deleteMany({
        where: { goalId },
      });
    } else {
      const created = await tx.financialGoal.create({
        data: payload,
        select: { id: true },
      });
      goalId = created.id;
    }

    if (uniqueLinks.length > 0 && goalId) {
      await tx.goalAssetLink.createMany({
        data: uniqueLinks.map((link) => ({
          goalId: goalId!,
          assetId: link.assetId,
          allocationPct: link.allocationPct.toFixed(2),
        })),
      });
    }
  });

  revalidateGoalRoutes();
  return { ok: true };
}

export async function addGoalContributionAction(input: unknown) {
  await requireAuthorizedUser();
  const { id, amount } = addContributionSchema.parse(input);

  const existing = await prisma.financialGoal.findUnique({
    where: { id },
    select: { id: true, manualSavedAmount: true },
  });

  if (!existing) {
    throw new Error("Meta não encontrada.");
  }

  const nextSaved = toNumber(existing.manualSavedAmount) + amount;
  await prisma.financialGoal.update({
    where: { id },
    data: { manualSavedAmount: nextSaved.toFixed(2) },
  });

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
