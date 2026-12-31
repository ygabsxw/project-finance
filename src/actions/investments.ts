"use server";

import { AssetClass } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAuthorizedUser } from "@/lib/auth-guard";
import { assetCostCurrencies } from "@/lib/engines/asset-valuation";
import { upsertDailyNetWorthSnapshot } from "@/lib/engines/snapshot";
import { lookupAssetQuote } from "@/lib/integrations/market-data";
import { prisma } from "@/lib/prisma";

const upsertAssetSchema = z.object({
  id: z.string().min(1).optional(),
  symbol: z.string().trim().min(1, "Informe o ticker/código.").max(32),
  name: z.string().trim().min(2, "Informe o nome do ativo.").max(120),
  assetClass: z.nativeEnum(AssetClass),
  institution: z.string().trim().min(1, "Informe a instituição.").max(80),
  quantity: z.coerce.number().finite().nonnegative("Quantidade inválida.").max(9_999_999_999),
  averagePrice: z.number().nonnegative("Preço médio inválido.").max(9_999_999_999).nullable(),
  costCurrency: z.enum(assetCostCurrencies).nullable(),
  currentPrice: z.coerce.number().finite().nonnegative("Preço atual inválido.").max(9_999_999_999),
  currency: z.string().regex(/^[A-Z]{3}$/),
  isLiquid: z.boolean().default(false),
}).refine((asset) => asset.averagePrice === null || asset.costCurrency !== null, "Informe a moeda do custo.");

const deleteAssetSchema = z.object({
  id: z.string().min(1),
});

const lookupAssetSchema = z.object({
  symbol: z.string().trim().min(1, "Informe o ticker.").max(20),
});

const allocationTargetsSchema = z.array(z.object({
  assetClass: z.nativeEnum(AssetClass),
  targetPercentage: z.number().finite().min(0).max(100).multipleOf(0.01),
})).length(Object.values(AssetClass).length).refine((items) =>
  new Set(items.map((item) => item.assetClass)).size === items.length &&
  items.reduce((sum, item) => sum + Math.round(item.targetPercentage * 100), 0) === 10_000,
"Informe todas as classes uma vez e some exatamente 100%.");

function revalidateInvestmentRoutes() {
  revalidatePath("/");
  revalidatePath("/investimentos");
}

export async function upsertAssetAction(input: unknown) {
  await requireAuthorizedUser();
  const data = upsertAssetSchema.parse(input);

  const currentPrice = data.currentPrice.toFixed(4);
  const existing = data.id ? await prisma.asset.findUniqueOrThrow({
    where: { id: data.id },
    select: { currentPrice: true, priceAt: true, currency: true },
  }) : null;
  if (!["BRL", "USD"].includes(data.currency) && existing?.currency !== data.currency) {
    throw new Error("Selecione BRL ou USD para uma nova posição.");
  }
  const payload = {
    symbol: data.symbol.toUpperCase(),
    name: data.name,
    assetClass: data.assetClass,
    institution: data.institution,
    quantity: data.quantity.toFixed(8),
    costCurrency: data.averagePrice === null ? null : data.costCurrency,
    costKnown: data.averagePrice !== null,
    priceAt: existing?.currency === data.currency && existing.currentPrice.equals(currentPrice)
      ? existing.priceAt : data.currentPrice > 0 ? new Date() : null,
    currentPrice,
    currency: data.currency,
    isLiquid: data.isLiquid,
  };

  if (data.id) {
    await prisma.asset.update({
      where: { id: data.id },
      data: { ...payload, ...(data.averagePrice !== null ? { averagePrice: data.averagePrice.toFixed(4) } : {}) },
    });
  } else {
    await prisma.asset.create({
      data: { ...payload, averagePrice: data.averagePrice?.toFixed(4) ?? "0.0000" },
    });
  }

  let snapshotPending = false;
  try {
    await upsertDailyNetWorthSnapshot();
  } catch {
    snapshotPending = true;
  }
  revalidateInvestmentRoutes();

  return { ok: true, snapshotPending };
}

export async function deleteAssetAction(input: unknown) {
  await requireAuthorizedUser();
  const { id } = deleteAssetSchema.parse(input);

  await prisma.asset.updateMany({
    where: { id, closedAt: null },
    data: { closedAt: new Date() },
  });

  let snapshotPending = false;
  try {
    await upsertDailyNetWorthSnapshot();
  } catch {
    snapshotPending = true;
  }
  revalidateInvestmentRoutes();

  return { ok: true, snapshotPending };
}

export async function updateAllocationTargetsAction(input: unknown) {
  await requireAuthorizedUser();
  const targets = allocationTargetsSchema.parse(input);

  await prisma.$transaction(
    targets.map((target) =>
      prisma.allocationTarget.upsert({
        where: { assetClass: target.assetClass },
        update: { targetPercentage: target.targetPercentage.toFixed(2) },
        create: {
          assetClass: target.assetClass,
          targetPercentage: target.targetPercentage.toFixed(2),
        },
      }),
    ),
  );

  revalidateInvestmentRoutes();
  return { ok: true };
}

export async function lookupAssetAction(input: unknown) {
  await requireAuthorizedUser();
  const { symbol } = lookupAssetSchema.parse(input);
  return lookupAssetQuote(symbol);
}
