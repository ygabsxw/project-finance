import { Prisma } from "@prisma/client";

import { inBrl } from "@/lib/money";

export function valueAsset(asset: {
  quantity: number;
  currentPrice: number;
  currency: string;
  averagePrice: number;
  costCurrency: string | null;
  costKnown: boolean;
}, usdBrlRate: number | null) {
  const totalNative = new Prisma.Decimal(asset.quantity).times(asset.currentPrice).toNumber();
  const totalBrl = asset.quantity === 0 ? 0 : asset.currentPrice > 0 ? inBrl(totalNative, asset.currency, usdBrlRate) : null;
  const cost = asset.costKnown && asset.costCurrency && asset.averagePrice > 0
    ? new Prisma.Decimal(asset.quantity).times(asset.averagePrice) : null;
  const currency = asset.costCurrency === "BRL" || asset.costCurrency === "USD" ? asset.costCurrency : null;
  const comparableValue = asset.currentPrice <= 0 ? null
    : currency === asset.currency ? totalNative
    : currency === "BRL" ? totalBrl : null;
  const profit = cost && cost.isPositive() && comparableValue !== null && currency
    ? new Prisma.Decimal(comparableValue).minus(cost) : null;
  return {
    totalNative, totalBrl,
    performance: profit && cost && currency ? {
      currency,
      profit: profit.toDecimalPlaces(2).toNumber(),
      returnPct: profit.dividedBy(cost).times(100).toNumber(),
    } : null,
  };
}
