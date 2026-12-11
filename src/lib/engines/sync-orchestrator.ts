import {
  generateMonthlyCfoInsight,
  runSilentLeakAudit,
  SILENT_LEAKS_CACHE_KEY,
} from "@/lib/ai/insights";
import {
  classifyUnknownTransactionsWithAi,
  reprocessTransactionsWithRules,
  type AiBatchClassifyResult,
} from "@/lib/engines/classifier";
import { upsertDailyNetWorthSnapshot } from "@/lib/engines/snapshot";
import { syncBinanceAndCryptoPrices } from "@/lib/integrations/crypto";
import { getAllMarketIndicators } from "@/lib/integrations/macro-onchain";
import { refreshMarketQuotes } from "@/lib/integrations/market-data";
import { syncPluggy } from "@/lib/integrations/pluggy";
import { prisma } from "@/lib/prisma";

export interface FullSyncSummary {
  ok: boolean;
  syncedAt: string;
  pluggy: {
    skipped: boolean;
    itemsSynced: number;
    accountsUpserted: number;
    transactionsUpserted: number;
    assetsUpserted: number;
  };
  crypto: {
    binanceSkipped: boolean;
    assetsSynced: number;
    pricesUpdated: number;
  };
  market: {
    usdBrlRate: number;
    updatedAssets: number;
  };
  rules: {
    processed: number;
    updated: number;
  };
  aiClassification: AiBatchClassifyResult;
  indicatorsAvailable: boolean;
  warnings: string[];
}

/**
 * Orchestrates full consolidation across Open Finance (Pluggy), Crypto (Binance/CoinGecko),
 * Market Data (Brapi/Yahoo/AwesomeAPI), Classification Rules, and Daily NetWorthSnapshot.
 * Isolates connector failures so one unavailable provider does not abort the others.
 */
export async function runFullSync(): Promise<FullSyncSummary> {
  const warnings: string[] = [];

  let pluggyResult = {
    skipped: true,
    itemsSynced: 0,
    accountsUpserted: 0,
    transactionsUpserted: 0,
    assetsUpserted: 0,
  };

  try {
    pluggyResult = await syncPluggy();
  } catch {
    warnings.push("Falha ao sincronizar conector Meu Pluggy.");
  }

  let cryptoResult = {
    binanceSkipped: true,
    assetsSynced: 0,
    pricesUpdated: 0,
  };

  try {
    cryptoResult = await syncBinanceAndCryptoPrices();
  } catch {
    warnings.push("Falha ao sincronizar Binance / cotações cripto.");
  }

  let marketResult = {
    usdBrlRate: 5.7,
    updatedAssets: 0,
  };

  try {
    const refreshed = await refreshMarketQuotes();
    marketResult = {
      usdBrlRate: refreshed.usdBrlRate,
      updatedAssets: refreshed.updatedAssets,
    };
  } catch {
    warnings.push("Falha ao atualizar cotações de mercado e câmbio.");
  }

  const rulesSummary = await reprocessTransactionsWithRules();
  const syncedAt = new Date();

  let aiClassification: AiBatchClassifyResult = {
    skipped: true,
    reason: "Não executado.",
    candidates: 0,
    updated: 0,
  };

  try {
    aiClassification = await classifyUnknownTransactionsWithAi({ limit: 15 });
  } catch {
    warnings.push("Falha ao executar classificador inteligente em lote.");
  }

  let indicatorsAvailable = false;
  try {
    const indicators = await getAllMarketIndicators();
    indicatorsAvailable =
      indicators.macro.available ||
      indicators.mayer.available ||
      indicators.fearAndGreed.available;
  } catch {
    warnings.push("Falha ao atualizar indicadores macro e on-chain.");
  }

  // Monthly CFO diagnosis on the 1st day of the month (cached in MonthlyInsight)
  if (syncedAt.getUTCDate() === 1) {
    try {
      await generateMonthlyCfoInsight();
    } catch {
      warnings.push("Falha ao gerar diagnóstico mensal do CFO.");
    }
  }

  // Weekly silent leak audit (every Monday or when cache is expired/missing)
  try {
    const cachedAudit = await prisma.marketIndicatorCache.findUnique({
      where: { key: SILENT_LEAKS_CACHE_KEY },
      select: { expiresAt: true },
    });
    const auditExpired =
      !cachedAudit || cachedAudit.expiresAt.getTime() <= syncedAt.getTime();
    if (syncedAt.getUTCDay() === 1 || auditExpired) {
      await runSilentLeakAudit();
    }
  } catch {
    warnings.push("Falha ao executar auditoria semanal de vazamentos.");
  }

  await prisma.account.updateMany({
    data: { lastSyncAt: syncedAt },
  });

  await upsertDailyNetWorthSnapshot({
    date: syncedAt,
    usdBrlRate: marketResult.usdBrlRate,
  });

  return {
    ok: true,
    syncedAt: syncedAt.toISOString(),
    pluggy: pluggyResult,
    crypto: cryptoResult,
    market: marketResult,
    rules: rulesSummary,
    aiClassification,
    indicatorsAvailable,
    warnings,
  };
}
