import { Prisma } from "@prisma/client";

import { inBrl } from "@/lib/money";

export const assetCostCurrencies = ["BRL", "USD", "USDT"] as const;
export type AssetCostCurrency = (typeof assetCostCurrencies)[number];

export function isAssetCostCurrency(currency: string | null): currency is AssetCostCurrency {
  return assetCostCurrencies.some((supported) => supported === currency);
}

export function valueAsset(asset: {
  quantity: number;
  currentPrice: number;
  currency: string;
  averagePrice: number;
  costCurrency: string | null;
  costKnown: boolean;
}, usdBrlRate: number | null, usdtUsdPrice: number | null = null) {
  const totalNative = new Prisma.Decimal(asset.quantity).times(asset.currentPrice).toNumber();
  const totalBrl = asset.quantity === 0 ? 0 : asset.currentPrice > 0 ? inBrl(totalNative, asset.currency, usdBrlRate) : null;
  const cost = asset.costKnown && asset.costCurrency && asset.averagePrice > 0
    ? new Prisma.Decimal(asset.quantity).times(asset.averagePrice) : null;
  const currency = isAssetCostCurrency(asset.costCurrency) ? asset.costCurrency : null;
  const comparableValue = asset.currentPrice <= 0 ? null
    : currency === asset.currency ? totalNative
    : currency === "BRL" ? totalBrl
    : currency === "USDT" && asset.currency === "USD" && usdtUsdPrice && usdtUsdPrice > 0
      ? new Prisma.Decimal(totalNative).div(usdtUsdPrice).toNumber() : null;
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
