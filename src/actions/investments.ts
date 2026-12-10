"use server";

import { AssetClass } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAuthorizedUser } from "@/lib/auth-guard";
import { upsertDailyNetWorthSnapshot } from "@/lib/engines/snapshot";
import { lookupAssetQuote } from "@/lib/integrations/market-data";
import { prisma } from "@/lib/prisma";

const upsertAssetSchema = z.object({
  id: z.string().min(1).optional(),
  symbol: z.string().trim().min(1, "Informe o ticker/código.").max(32),
  name: z.string().trim().min(2, "Informe o nome do ativo.").max(120),
  assetClass: z.nativeEnum(AssetClass),
  institution: z.string().trim().min(1, "Informe a instituição.").max(80),
  quantity: z.coerce.number().nonnegative("Quantidade inválida."),
  averagePrice: z.coerce.number().nonnegative("Preço médio inválido."),
  currentPrice: z.coerce.number().nonnegative("Preço atual inválido."),
  currency: z.enum(["BRL", "USD"]),
  isLiquid: z.boolean().default(false),
});

const deleteAssetSchema = z.object({
  id: z.string().min(1),
});

const lookupAssetSchema = z.object({
  symbol: z.string().trim().min(1, "Informe o ticker.").max(20),
});

const allocationTargetsSchema = z
  .array(
    z.object({
      assetClass: z.nativeEnum(AssetClass),
      targetPercentage: z.coerce.number().min(0).max(100),
    }),
  )
  .min(1)
  .refine(
    (items) => {
      const total = items.reduce((sum, item) => sum + item.targetPercentage, 0);
      return Math.abs(total - 100) <= 0.01;
    },
    {
      message: "A soma das metas de alocação deve fechar exatamente 100%.",
    },
  );

function revalidateInvestmentRoutes() {
  revalidatePath("/");
  revalidatePath("/investimentos");
}

export async function upsertAssetAction(input: unknown) {
  await requireAuthorizedUser();
  const data = upsertAssetSchema.parse(input);

  const payload = {
    symbol: data.symbol.toUpperCase(),
    name: data.name,
    assetClass: data.assetClass,
    institution: data.institution,
    quantity: data.quantity.toFixed(8),
    averagePrice: data.averagePrice.toFixed(4),
    currentPrice: data.currentPrice.toFixed(4),
    currency: data.currency,
    isLiquid: data.isLiquid,
  };

  if (data.id) {
    await prisma.asset.update({
      where: { id: data.id },
      data: payload,
    });
  } else {
    await prisma.asset.create({
      data: payload,
    });
  }

  await upsertDailyNetWorthSnapshot();
  revalidateInvestmentRoutes();

  return { ok: true };
}

export async function deleteAssetAction(input: unknown) {
  await requireAuthorizedUser();
  const { id } = deleteAssetSchema.parse(input);

  await prisma.asset.delete({
    where: { id },
  });

  await upsertDailyNetWorthSnapshot();
  revalidateInvestmentRoutes();

  return { ok: true };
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
