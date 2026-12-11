import { AssetClass } from "@prisma/client";
import { redirect } from "next/navigation";
import { CryptoAnalysisView } from "@/components/crypto/crypto-analysis-view";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { toNumber } from "@/lib/engines/classifier";
import { computeCryptoInverseVolatilityAndBands } from "@/lib/engines/quant";
import {
  fetchAssetHistory,
  fetchMarketOverview,
} from "@/lib/integrations/crypto-analysis";
import { getAllMarketIndicators } from "@/lib/integrations/macro-onchain";
import { fetchUsdBrlRate } from "@/lib/integrations/market-data";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function CryptoAnalysisPage() {
  try {
    await requireAuthorizedUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      redirect("/login");
    }
    throw error;
  }

  const [overview, initialHistory, indicators, cryptoAssets, usdBrlRate] =
    await Promise.all([
      fetchMarketOverview(),
      fetchAssetHistory("BTC", "1D"),
      getAllMarketIndicators().catch(() => null),
      prisma.asset.findMany({ where: { assetClass: AssetClass.CRYPTO } }),
      fetchUsdBrlRate().catch(() => 5.7),
    ]);

  const positions = cryptoAssets
    .map((asset) => {
      const nativeValue = Math.max(
        0,
        toNumber(asset.quantity) * toNumber(asset.currentPrice),
      );
      const valueUsd =
        asset.currency.toUpperCase() === "USD"
          ? nativeValue
          : usdBrlRate > 0
            ? nativeValue / usdBrlRate
            : 0;
      return {
        symbol: asset.symbol,
        valueUsd,
        annualizedVolatility: null,
      };
    })
    .filter((pos) => pos.valueUsd > 0);

  const cryptoQuant = computeCryptoInverseVolatilityAndBands({
    positions,
    indicators,
  });

  return (
    <CryptoAnalysisView
      initialCards={overview.cards}
      initialHistory={initialHistory}
      indicators={indicators}
      cryptoQuant={cryptoQuant}
    />
  );
}
