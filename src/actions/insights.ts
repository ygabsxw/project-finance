"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  fetchCryptoNewsRadar,
  fetchCryptoOpportunityRadar,
  fetchOpportunityRadar,
  fetchPortfolioNewsRadar,
  generateMonthlyCfoInsight,
  runSilentLeakAudit,
  suggestAllocationTargetsWithAi,
} from "@/lib/ai/insights";
import { requireAuthorizedUser } from "@/lib/auth-guard";
import { classifyUnknownTransactionsWithAi } from "@/lib/engines/classifier";
import { getAllMarketIndicators } from "@/lib/integrations/macro-onchain";

const monthlyInsightInputSchema = z
  .object({
    monthKey: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "monthKey deve estar no formato YYYY-MM.")
      .optional(),
    forceRefresh: z.boolean().optional(),
  })
  .optional();

const classifyBatchInputSchema = z
  .object({
    limit: z.number().int().min(1).max(30).optional(),
  })
  .optional();

const newsRadarInputSchema = z
  .object({
    forceRefresh: z.boolean().optional(),
  })
  .optional();

const allocationSuggestInputSchema = z.object({
  riskProfile: z.enum(["CONSERVADOR", "MODERADO", "ARROJADO"]),
  goalNote: z.string().trim().max(240).optional(),
});

export async function generateMonthlyInsightAction(input?: unknown) {
  await requireAuthorizedUser();
  const parsed = monthlyInsightInputSchema.parse(input);
  const result = await generateMonthlyCfoInsight({
    monthKey: parsed?.monthKey,
    forceRefresh: parsed?.forceRefresh ?? true,
  });

  revalidatePath("/");
  revalidatePath("/gastos");
  return result;
}

export async function runSilentLeakAuditAction() {
  await requireAuthorizedUser();
  const result = await runSilentLeakAudit();

  revalidatePath("/");
  revalidatePath("/gastos");
  return result;
}

export async function classifyUnknownTransactionsAction(input?: unknown) {
  await requireAuthorizedUser();
  const parsed = classifyBatchInputSchema.parse(input);
  const result = await classifyUnknownTransactionsWithAi({
    limit: parsed?.limit ?? 15,
  });

  revalidatePath("/");
  revalidatePath("/transacoes");
  revalidatePath("/gastos");
  return result;
}

export async function refreshMarketIndicatorsAction() {
  await requireAuthorizedUser();
  const result = await getAllMarketIndicators({ forceRefresh: true });

  revalidatePath("/");
  revalidatePath("/investimentos");
  revalidatePath("/analise-cripto");
  return result;
}

export async function refreshPortfolioNewsRadarAction(input?: unknown) {
  await requireAuthorizedUser();
  const parsed = newsRadarInputSchema.parse(input);
  const result = await fetchPortfolioNewsRadar({
    forceRefresh: parsed?.forceRefresh ?? true,
  });

  revalidatePath("/investimentos");
  return result;
}

export async function suggestAllocationTargetsAction(input: unknown) {
  await requireAuthorizedUser();
  const parsed = allocationSuggestInputSchema.parse(input);
  return suggestAllocationTargetsWithAi({
    riskProfile: parsed.riskProfile,
    goalNote: parsed.goalNote,
  });
}

export async function refreshOpportunityRadarAction(input?: unknown) {
  await requireAuthorizedUser();
  const parsed = newsRadarInputSchema.parse(input);
  const result = await fetchOpportunityRadar({
    forceRefresh: parsed?.forceRefresh ?? true,
  });

  revalidatePath("/investimentos");
  return result;
}

export async function refreshCryptoNewsRadarAction(input?: unknown) {
  await requireAuthorizedUser();
  const parsed = newsRadarInputSchema.parse(input);
  const result = await fetchCryptoNewsRadar({
    forceRefresh: parsed?.forceRefresh ?? true,
  });

  revalidatePath("/investimentos");
  return result;
}

export async function refreshCryptoOpportunityRadarAction(input?: unknown) {
  await requireAuthorizedUser();
  const parsed = newsRadarInputSchema.parse(input);
  const result = await fetchCryptoOpportunityRadar({
    forceRefresh: parsed?.forceRefresh ?? true,
  });

  revalidatePath("/investimentos");
  return result;
}
