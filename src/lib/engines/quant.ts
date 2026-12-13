import { AssetClass } from "@prisma/client";
import YahooFinance from "yahoo-finance2";
import { z } from "zod";
import { toNumber } from "@/lib/engines/classifier";
import {
  getAllMarketIndicators,
  type AllMarketIndicators,
} from "@/lib/integrations/macro-onchain";
import { fetchUsdBrlRate } from "@/lib/integrations/market-data";
import { prisma } from "@/lib/prisma";

const yahooFinance = new YahooFinance({
  suppressNotices: ["yahooSurvey"],
});

const STABLECOIN_SYMBOLS = new Set([
  "USDC",
  "USDT",
  "FDUSD",
  "DAI",
  "BUSD",
  "USDE",
  "PYUSD",
]);

const DEFAULT_RISK_FREE_RATE_ANNUAL = 0.105;
const DEFAULT_CRYPTO_VOLATILITY = 0.85;
const MAX_FUNDAMENTAL_ASSETS = 15;

export interface FundamentalMetricsInput {
  symbol: string;
  assetClass: AssetClass;
  evToEbitda: number | null;
  roicOrRoe: number | null;
  dividendYield: number | null;
  netDebtToEbitda: number | null;
  trailingPE: number | null;
  profitMargins: number | null;
}

export type FundamentalTier =
  | "STRONG"
  | "NEUTRAL"
  | "WEAK"
  | "INSUFFICIENT_DATA";

export interface FundamentalScoreResult {
  symbol: string;
  assetClass: AssetClass;
  scoringModel?: "FUNDAMENTAL" | "ETF_QUANT";
  valueBrl?: number;
  weightPct?: number;
  magicFormulaScore: number | null;
  qualityDividendScore: number | null;
  totalScore: number | null;
  tier: FundamentalTier;
  availableMetricsCount: number;
  missingMetrics: string[];
  highlights: string[];
  metrics: {
    evToEbitda: number | null;
    roicOrRoe: number | null;
    dividendYield: number | null;
    netDebtToEbitda: number | null;
    trailingPE: number | null;
    profitMargins: number | null;
  };
}

export interface CryptoPositionQuantInput {
  symbol: string;
  valueUsd: number;
  annualizedVolatility: number | null;
}

export interface CryptoQuantInput {
  positions: CryptoPositionQuantInput[];
  stablecoinTargetPct?: number;
  bandThresholdPct?: number;
  indicators?: AllMarketIndicators | null;
}

export type CryptoRebalanceAction =
  | "REDUCE_TO_USDC"
  | "ACCUMULATE_FROM_USDC"
  | "HOLD";

export interface CryptoBandAllocationItem {
  symbol: string;
  isStablecoin: boolean;
  currentValueUsd: number;
  currentPct: number;
  targetPct: number;
  deltaPct: number;
  annualizedVolatilityPct: number | null;
  bandAction: CryptoRebalanceAction;
}

export type CryptoCycleSignal =
  | "STRONG_ACCUMULATE"
  | "ACCUMULATE"
  | "NEUTRAL"
  | "TAKE_PROFIT";

export interface CryptoQuantResult {
  totalCryptoUsd: number;
  currentStablecoinPct: number;
  targetStablecoinPct: number;
  stablecoinDeltaPct: number;
  bandThresholdPct: number;
  allocations: CryptoBandAllocationItem[];
  cycleSignal: CryptoCycleSignal;
  cycleScore: number;
  cycleSummary: string;
}

export interface AssetRiskMetric {
  symbol: string;
  name: string;
  assetClass: AssetClass;
  valueBrl: number;
  weightPct: number;
  annualizedVolatilityPct: number | null;
  annualizedReturnPct: number | null;
  sharpeRatio: number | null;
}

export interface CryptoScoreInput {
  symbol: string;
  name: string;
  closes: number[];
  marketCapUsd: number | null;
  fiftyTwoWeekHigh: number | null;
  riskFreeRateAnnual?: number;
}

export interface CryptoScoreResult {
  symbol: string;
  name: string;
  valueBrl?: number;
  valueUsd?: number;
  weightPct?: number;
  totalScore: number | null;
  tier: FundamentalTier;
  mayerMultiple: number | null;
  annualizedVolatilityPct: number | null;
  sharpeRatio: number | null;
  drawdownFromHighPct: number | null;
  marketCapUsd: number | null;
  highlights: string[];
}

export interface PortfolioQuantAnalysis {
  generatedAt: string;
  usdBrlRate: number;
  riskFreeRateAnnualPct: number;
  portfolioVolatilityPct: number | null;
  portfolioSharpeRatio: number | null;
  weightedFundamentalScore: number | null;
  weightedCryptoScore: number | null;
  concentrationAlerts: string[];
  assetRiskMetrics: AssetRiskMetric[];
  fundamentalScores: FundamentalScoreResult[];
  cryptoScores: CryptoScoreResult[];
  cryptoQuant: CryptoQuantResult;
  indicators: AllMarketIndicators | null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function computeDailyReturns(closes: number[]): number[] {
  const returns: number[] = [];
  for (let i = 1; i < closes.length; i += 1) {
    const prev = closes[i - 1];
    const curr = closes[i];
    if (
      typeof prev === "number" &&
      typeof curr === "number" &&
      Number.isFinite(prev) &&
      Number.isFinite(curr) &&
      prev > 0 &&
      curr > 0
    ) {
      returns.push((curr - prev) / prev);
    }
  }
  return returns;
}

function computeMeanAndStdDev(values: number[]): {
  mean: number;
  stdDev: number;
} | null {
  if (values.length < 2) {
    return null;
  }

  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const variance =
    values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (values.length - 1);

  return {
    mean,
    stdDev: Math.sqrt(Math.max(0, variance)),
  };
}

/**
 * Computes annualized return from daily closes as a decimal (e.g., 0.14 = 14%).
 */
export function computeAnnualizedReturn(
  closes: number[],
  tradingDaysPerYear = 252,
): number | null {
  const returns = computeDailyReturns(closes);
  if (returns.length < 5) {
    return null;
  }
  const stats = computeMeanAndStdDev(returns);
  if (!stats) {
    return null;
  }
  return stats.mean * tradingDaysPerYear;
}

/**
 * Computes sample annualized volatility from closing prices as a decimal (e.g., 0.25 = 25%).
 */
export function computeAnnualizedVolatility(
  closes: number[],
  tradingDaysPerYear = 252,
): number | null {
  const returns = computeDailyReturns(closes);
  if (returns.length < 5) {
    return null;
  }
  const stats = computeMeanAndStdDev(returns);
  if (!stats) {
    return null;
  }
  return stats.stdDev * Math.sqrt(tradingDaysPerYear);
}

/**
 * Computes the annualized Sharpe Ratio from daily closing prices and an annual risk-free rate.
 */
export function computeSharpeRatio(
  closes: number[],
  riskFreeRateAnnual = DEFAULT_RISK_FREE_RATE_ANNUAL,
  tradingDaysPerYear = 252,
): number | null {
  const returns = computeDailyReturns(closes);
  if (returns.length < 5) {
    return null;
  }
  const stats = computeMeanAndStdDev(returns);
  if (!stats) {
    return null;
  }
  const annualizedVol = stats.stdDev * Math.sqrt(tradingDaysPerYear);
  if (annualizedVol <= 0) {
    return null;
  }
  const annualizedReturn = stats.mean * tradingDaysPerYear;
  return (annualizedReturn - riskFreeRateAnnual) / annualizedVol;
}

/**
 * Scores a stock or FII combining Magic Formula (EV/EBITDA + ROIC/ROE) and Quality/Dividends.
 * Tolerates partial null fields returned by free-tier financial APIs.
 */
export function computeFundamentalScore(
  input: FundamentalMetricsInput,
): FundamentalScoreResult {
  const missingMetrics: string[] = [];
  const highlights: string[] = [];

  if (input.evToEbitda === null) missingMetrics.push("EV/EBITDA");
  if (input.roicOrRoe === null) missingMetrics.push("ROE/ROIC");
  if (input.dividendYield === null) missingMetrics.push("Dividend Yield");
  if (input.netDebtToEbitda === null) missingMetrics.push("Dív. Líq./EBITDA");
  if (input.trailingPE === null) missingMetrics.push("P/L");
  if (input.profitMargins === null) missingMetrics.push("Margem Líquida");

  const availableMetricsCount = 6 - missingMetrics.length;

  // Magic Formula component (0-100)
  const magicParts: number[] = [];
  if (input.evToEbitda !== null && Number.isFinite(input.evToEbitda)) {
    if (input.evToEbitda <= 0) {
      magicParts.push(20);
    } else {
      // 4x -> 100 pts, 10x -> 65 pts, 20x -> 10 pts
      const evScore = clamp(120 - input.evToEbitda * 5.5, 5, 100);
      magicParts.push(evScore);
      if (input.evToEbitda <= 8) {
        highlights.push(`EV/EBITDA atrativo (${input.evToEbitda.toFixed(1)}x)`);
      } else if (input.evToEbitda >= 18) {
        highlights.push(`EV/EBITDA esticado (${input.evToEbitda.toFixed(1)}x)`);
      }
    }
  }

  if (input.roicOrRoe !== null && Number.isFinite(input.roicOrRoe)) {
    const roePct = input.roicOrRoe * 100;
    const roeScore = clamp(roePct * 4, 0, 100);
    magicParts.push(roeScore);
    if (roePct >= 15) {
      highlights.push(`Rentabilidade sólida (ROE/ROIC ${roePct.toFixed(1)}%)`);
    } else if (roePct < 5) {
      highlights.push(`Rentabilidade baixa (${roePct.toFixed(1)}%)`);
    }
  }

  const magicFormulaScore =
    magicParts.length > 0
      ? Number(
          (
            magicParts.reduce((sum, score) => sum + score, 0) /
            magicParts.length
          ).toFixed(1),
        )
      : null;

  // Quality & Dividends component (0-100)
  const qualityParts: number[] = [];
  if (input.dividendYield !== null && Number.isFinite(input.dividendYield)) {
    const dyPct = input.dividendYield * 100;
    const dyScore = clamp(dyPct * 10, 0, 100);
    qualityParts.push(dyScore);
    if (dyPct >= 6) {
      highlights.push(`Dividend Yield forte (${dyPct.toFixed(1)}%)`);
    }
  }

  if (
    input.netDebtToEbitda !== null &&
    Number.isFinite(input.netDebtToEbitda)
  ) {
    // <= 0 (net cash) -> 100, 1.5 -> 75, 2.5 -> 55, >= 4.5 -> 10
    const debtScore = clamp(100 - Math.max(0, input.netDebtToEbitda) * 18, 5, 100);
    qualityParts.push(debtScore);
    if (input.netDebtToEbitda <= 2.0) {
      highlights.push(
        `Alavancagem controlada (Dív. Líq./EBITDA ${input.netDebtToEbitda.toFixed(1)}x)`,
      );
    } else if (input.netDebtToEbitda > 3.0) {
      highlights.push(
        `Alavancagem elevada (Dív. Líq./EBITDA ${input.netDebtToEbitda.toFixed(1)}x)`,
      );
    }
  }

  if (input.profitMargins !== null && Number.isFinite(input.profitMargins)) {
    const marginPct = input.profitMargins * 100;
    qualityParts.push(clamp(marginPct * 4, 0, 100));
  }

  if (input.trailingPE !== null && Number.isFinite(input.trailingPE)) {
    if (input.trailingPE <= 0) {
      qualityParts.push(15);
    } else {
      qualityParts.push(clamp(115 - input.trailingPE * 4, 5, 100));
    }
  }

  const qualityDividendScore =
    qualityParts.length > 0
      ? Number(
          (
            qualityParts.reduce((sum, score) => sum + score, 0) /
            qualityParts.length
          ).toFixed(1),
        )
      : null;

  const combinedParts = [magicFormulaScore, qualityDividendScore].filter(
    (v): v is number => v !== null,
  );

  const totalScore =
    combinedParts.length > 0
      ? Number(
          (
            combinedParts.reduce((sum, score) => sum + score, 0) /
            combinedParts.length
          ).toFixed(1),
        )
      : null;

  let tier: FundamentalTier = "INSUFFICIENT_DATA";
  if (totalScore !== null) {
    if (totalScore >= 70) {
      tier = "STRONG";
    } else if (totalScore >= 45) {
      tier = "NEUTRAL";
    } else {
      tier = "WEAK";
    }
  }

  return {
    symbol: input.symbol,
    assetClass: input.assetClass,
    scoringModel: "FUNDAMENTAL",
    magicFormulaScore,
    qualityDividendScore,
    totalScore,
    tier,
    availableMetricsCount,
    missingMetrics,
    highlights: highlights.slice(0, 3),
    metrics: {
      evToEbitda: input.evToEbitda,
      roicOrRoe: input.roicOrRoe,
      dividendYield: input.dividendYield,
      netDebtToEbitda: input.netDebtToEbitda,
      trailingPE: input.trailingPE,
      profitMargins: input.profitMargins,
    },
  };
}

export interface EtfQuantInput {
  symbol: string;
  assetClass: AssetClass;
  expenseRatio: number | null;
  dividendYield: number | null;
  totalAssets: number | null;
  dailyFinancialVolume: number | null;
  closes: number[];
  riskFreeRateAnnual: number;
}

/**
 * Scores an ETF strictly from real public fund/market metrics (never fabricating
 * corporate multiples or filling missing fields with assumed defaults).
 */
export function computeEtfQuantScore(
  input: EtfQuantInput,
): FundamentalScoreResult {
  const parts: number[] = [];
  const highlights: string[] = [];

  if (
    input.expenseRatio !== null &&
    Number.isFinite(input.expenseRatio) &&
    input.expenseRatio >= 0
  ) {
    const expPct = input.expenseRatio * 100;
    let expScore = 30;
    if (expPct <= 0.1) expScore = 95;
    else if (expPct <= 0.25) expScore = 82;
    else if (expPct <= 0.5) expScore = 68;
    else if (expPct <= 0.85) expScore = 50;
    parts.push(expScore);
    highlights.push(`Taxa adm. ${expPct.toFixed(2)}% a.a.`);
  }

  if (input.closes.length >= 60) {
    const sharpe = computeSharpeRatio(
      input.closes,
      input.riskFreeRateAnnual,
      252,
    );
    if (sharpe !== null && Number.isFinite(sharpe)) {
      parts.push(clamp(50 + sharpe * 35, 10, 98));
      highlights.push(`Sharpe 12m ${sharpe.toFixed(2)}`);
    }

    const vol = computeAnnualizedVolatility(input.closes, 252);
    if (vol !== null && Number.isFinite(vol)) {
      const volPct = vol * 100;
      let volScore = 40;
      if (volPct <= 16) volScore = 88;
      else if (volPct <= 24) volScore = 74;
      else if (volPct <= 32) volScore = 58;
      parts.push(volScore);
      highlights.push(`Vol. 12m ${volPct.toFixed(1)}%`);
    }
  }

  if (
    input.totalAssets !== null &&
    Number.isFinite(input.totalAssets) &&
    input.totalAssets > 0
  ) {
    let sizeScore = 45;
    if (input.assetClass === AssetClass.US_STOCK) {
      if (input.totalAssets >= 10_000_000_000) sizeScore = 95;
      else if (input.totalAssets >= 1_000_000_000) sizeScore = 82;
      else if (input.totalAssets >= 200_000_000) sizeScore = 68;
    } else {
      if (input.totalAssets >= 500_000_000) sizeScore = 90;
      else if (input.totalAssets >= 100_000_000) sizeScore = 78;
      else if (input.totalAssets >= 25_000_000) sizeScore = 65;
    }
    parts.push(sizeScore);
  } else if (
    input.dailyFinancialVolume !== null &&
    Number.isFinite(input.dailyFinancialVolume) &&
    input.dailyFinancialVolume > 0
  ) {
    let liqScore = 45;
    if (input.dailyFinancialVolume >= 5_000_000) liqScore = 90;
    else if (input.dailyFinancialVolume >= 1_000_000) liqScore = 78;
    else if (input.dailyFinancialVolume >= 200_000) liqScore = 65;
    parts.push(liqScore);
  }

  // Non-punitive DY bonus: accumulation ETFs reinvest dividends and are not penalized
  if (
    input.dividendYield !== null &&
    Number.isFinite(input.dividendYield) &&
    input.dividendYield >= 0.015
  ) {
    const dyPct = input.dividendYield * 100;
    parts.push(clamp(55 + dyPct * 5, 55, 95));
    if (dyPct >= 3) {
      highlights.push(`DY ${dyPct.toFixed(1)}%`);
    }
  }

  const hasEnoughEvidence = parts.length >= 2;
  const totalScore = hasEnoughEvidence
    ? Number(
        (parts.reduce((sum, score) => sum + score, 0) / parts.length).toFixed(
          1,
        ),
      )
    : null;

  let tier: FundamentalTier = "INSUFFICIENT_DATA";
  if (totalScore !== null) {
    if (totalScore >= 70) tier = "STRONG";
    else if (totalScore >= 45) tier = "NEUTRAL";
    else tier = "WEAK";
  }

  return {
    symbol: input.symbol,
    assetClass: input.assetClass,
    scoringModel: "ETF_QUANT",
    magicFormulaScore: null,
    qualityDividendScore: null,
    totalScore,
    tier,
    availableMetricsCount: parts.length,
    missingMetrics: [],
    highlights: hasEnoughEvidence
      ? highlights.slice(0, 3)
      : ["Dados públicos insuficientes para avaliar ETF"],
    metrics: {
      evToEbitda: null,
      roicOrRoe: null,
      dividendYield: input.dividendYield,
      netDebtToEbitda: null,
      trailingPE: null,
      profitMargins: null,
    },
  };
}

/**
 * Computes inverse-volatility crypto weights, +/-5% rebalance bands around an
 * optional stablecoin reserve target (default 20% USDC), and cycle positioning
 * crossing Mayer Multiple, MVRV, and Fear & Greed Index.
 */
export function computeCryptoInverseVolatilityAndBands(
  input: CryptoQuantInput,
): CryptoQuantResult {
  const targetStablecoinPct = clamp(input.stablecoinTargetPct ?? 20, 0, 80);
  const bandThresholdPct = clamp(input.bandThresholdPct ?? 5, 1, 25);

  const mergedBySymbol = new Map<
    string,
    { valueUsd: number; annualizedVolatility: number | null }
  >();

  for (const pos of input.positions) {
    const symbol = pos.symbol.trim().toUpperCase();
    const valueUsd = Math.max(0, pos.valueUsd);
    if (!symbol || valueUsd <= 0) {
      continue;
    }
    const existing = mergedBySymbol.get(symbol);
    mergedBySymbol.set(symbol, {
      valueUsd: (existing?.valueUsd ?? 0) + valueUsd,
      annualizedVolatility:
        pos.annualizedVolatility ?? existing?.annualizedVolatility ?? null,
    });
  }

  const totalCryptoUsd = Array.from(mergedBySymbol.values()).reduce(
    (sum, item) => sum + item.valueUsd,
    0,
  );

  let currentStablecoinUsd = 0;
  const volatileEntries: Array<{
    symbol: string;
    valueUsd: number;
    vol: number;
    volProvided: number | null;
  }> = [];

  for (const [symbol, item] of mergedBySymbol.entries()) {
    if (STABLECOIN_SYMBOLS.has(symbol)) {
      currentStablecoinUsd += item.valueUsd;
    } else {
      const effectiveVol =
        item.annualizedVolatility !== null && item.annualizedVolatility > 0
          ? item.annualizedVolatility
          : DEFAULT_CRYPTO_VOLATILITY;
      volatileEntries.push({
        symbol,
        valueUsd: item.valueUsd,
        vol: effectiveVol,
        volProvided: item.annualizedVolatility,
      });
    }
  }

  const currentStablecoinPct =
    totalCryptoUsd > 0 ? (currentStablecoinUsd / totalCryptoUsd) * 100 : 0;
  const stablecoinDeltaPct = currentStablecoinPct - targetStablecoinPct;

  const volatileTargetPoolPct =
    volatileEntries.length > 0 ? 100 - targetStablecoinPct : 0;

  const invVolSum = volatileEntries.reduce((sum, entry) => sum + 1 / entry.vol, 0);

  const allocations: CryptoBandAllocationItem[] = [];

  for (const [symbol, item] of mergedBySymbol.entries()) {
    if (!STABLECOIN_SYMBOLS.has(symbol)) {
      continue;
    }
    const currentPct =
      totalCryptoUsd > 0 ? (item.valueUsd / totalCryptoUsd) * 100 : 0;
    const targetPct =
      currentStablecoinUsd > 0
        ? targetStablecoinPct * (item.valueUsd / currentStablecoinUsd)
        : targetStablecoinPct;
    const deltaPct = currentPct - targetPct;
    const bandAction: CryptoRebalanceAction =
      deltaPct > bandThresholdPct
        ? "ACCUMULATE_FROM_USDC"
        : deltaPct < -bandThresholdPct
          ? "REDUCE_TO_USDC"
          : "HOLD";

    allocations.push({
      symbol,
      isStablecoin: true,
      currentValueUsd: Number(item.valueUsd.toFixed(2)),
      currentPct: Number(currentPct.toFixed(1)),
      targetPct: Number(targetPct.toFixed(1)),
      deltaPct: Number(deltaPct.toFixed(1)),
      annualizedVolatilityPct: 0,
      bandAction,
    });
  }

  // Ensure USDC target appears even if current USDC balance is 0 when user has crypto
  if (
    totalCryptoUsd > 0 &&
    currentStablecoinUsd === 0 &&
    targetStablecoinPct > 0
  ) {
    allocations.push({
      symbol: "USDC",
      isStablecoin: true,
      currentValueUsd: 0,
      currentPct: 0,
      targetPct: Number(targetStablecoinPct.toFixed(1)),
      deltaPct: Number((-targetStablecoinPct).toFixed(1)),
      annualizedVolatilityPct: 0,
      bandAction:
        targetStablecoinPct > bandThresholdPct ? "REDUCE_TO_USDC" : "HOLD",
    });
  }

  for (const entry of volatileEntries) {
    const currentPct =
      totalCryptoUsd > 0 ? (entry.valueUsd / totalCryptoUsd) * 100 : 0;
    const weight = invVolSum > 0 ? (1 / entry.vol) / invVolSum : 0;
    const targetPct = volatileTargetPoolPct * weight;
    const deltaPct = currentPct - targetPct;
    const bandAction: CryptoRebalanceAction =
      deltaPct > bandThresholdPct
        ? "REDUCE_TO_USDC"
        : deltaPct < -bandThresholdPct
          ? "ACCUMULATE_FROM_USDC"
          : "HOLD";

    allocations.push({
      symbol: entry.symbol,
      isStablecoin: false,
      currentValueUsd: Number(entry.valueUsd.toFixed(2)),
      currentPct: Number(currentPct.toFixed(1)),
      targetPct: Number(targetPct.toFixed(1)),
      deltaPct: Number(deltaPct.toFixed(1)),
      annualizedVolatilityPct:
        entry.volProvided !== null
          ? Number((entry.volProvided * 100).toFixed(1))
          : null,
      bandAction,
    });
  }

  allocations.sort((a, b) => b.currentValueUsd - a.currentValueUsd);

  // Cycle signal combining Mayer Multiple + MVRV + Fear & Greed
  let cycleScore = 0;
  const reasons: string[] = [];
  const mayer = input.indicators?.mayer;
  const fg = input.indicators?.fearAndGreed;
  const onChain = input.indicators?.onChain;

  if (mayer?.available && mayer.mayerMultiple !== null) {
    if (mayer.mayerMultiple < 0.8) {
      cycleScore += 2;
      reasons.push(`Mayer Multiple em desconto (${mayer.mayerMultiple.toFixed(2)} < 0,8)`);
    } else if (mayer.mayerMultiple <= 1.5) {
      cycleScore += 1;
      reasons.push(`Mayer Multiple saudável (${mayer.mayerMultiple.toFixed(2)})`);
    } else if (mayer.mayerMultiple > 2.4) {
      cycleScore -= 2;
      reasons.push(`Mayer Multiple em euforia (${mayer.mayerMultiple.toFixed(2)} > 2,4)`);
    } else {
      cycleScore -= 1;
      reasons.push(`Mayer Multiple esticado (${mayer.mayerMultiple.toFixed(2)})`);
    }
  }

  if (onChain?.available && onChain.mvrv !== null) {
    if (onChain.mvrv <= 1.0) {
      cycleScore += 2;
      reasons.push(`MVRV on-chain em zona de valor (${onChain.mvrv.toFixed(2)} <= 1,0)`);
    } else if (onChain.mvrv >= 3.0) {
      cycleScore -= 2;
      reasons.push(`MVRV esticado (${onChain.mvrv.toFixed(2)} >= 3,0)`);
    }
  }

  if (fg?.available && fg.value !== null) {
    if (fg.value <= 25) {
      cycleScore += 1;
      reasons.push(`Fear & Greed em Medo Extremo (${fg.value}/100)`);
    } else if (fg.value >= 75) {
      cycleScore -= 1;
      reasons.push(`Fear & Greed em Ganância Extrema (${fg.value}/100)`);
    } else {
      reasons.push(`Fear & Greed em ${fg.value}/100 (${fg.classification ?? "Neutro"})`);
    }
  }

  let cycleSignal: CryptoCycleSignal = "NEUTRAL";
  if (cycleScore >= 3) {
    cycleSignal = "STRONG_ACCUMULATE";
  } else if (cycleScore >= 1) {
    cycleSignal = "ACCUMULATE";
  } else if (cycleScore <= -2) {
    cycleSignal = "TAKE_PROFIT";
  }

  const cycleSummary =
    reasons.length > 0
      ? reasons.join(" • ")
      : "Indicadores de ciclo indisponíveis no momento; mantendo alocação por bandas de volatilidade.";

  return {
    totalCryptoUsd: Number(totalCryptoUsd.toFixed(2)),
    currentStablecoinPct: Number(currentStablecoinPct.toFixed(1)),
    targetStablecoinPct: Number(targetStablecoinPct.toFixed(1)),
    stablecoinDeltaPct: Number(stablecoinDeltaPct.toFixed(1)),
    bandThresholdPct,
    allocations,
    cycleSignal,
    cycleScore,
    cycleSummary,
  };
}

function resolveYahooSymbolForAsset(
  symbol: string,
  assetClass: AssetClass,
): string | null {
  const clean = symbol.trim().toUpperCase();
  if (!clean) {
    return null;
  }

  if (assetClass === AssetClass.FIXED_INCOME || assetClass === AssetClass.CASH) {
    return null;
  }

  if (assetClass === AssetClass.CRYPTO) {
    if (STABLECOIN_SYMBOLS.has(clean)) {
      return null;
    }
    return clean.endsWith("-USD") ? clean : `${clean}-USD`;
  }

  if (assetClass === AssetClass.BR_STOCK || assetClass === AssetClass.FII) {
    return clean.endsWith(".SA") ? clean : `${clean}.SA`;
  }

  return clean;
}

async function fetchYahooDailyCloses(
  yahooSymbol: string,
  daysBack = 140,
): Promise<number[]> {
  try {
    const period1 = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000);
    const chart = await yahooFinance.chart(yahooSymbol, {
      period1,
      interval: "1d",
    });

    const closes = (chart.quotes ?? [])
      .map((quote) => quote.adjclose ?? quote.close ?? null)
      .filter((price): price is number => typeof price === "number" && price > 0);

    return closes;
  } catch {
    return [];
  }
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Quantitative scoring for cryptocurrencies combining long-term trend (Mayer Multiple),
 * 365-day Sharpe & volatility, market-cap liquidity, and drawdown from 52w high.
 */
export function computeCryptoScore(input: CryptoScoreInput): CryptoScoreResult {
  const highlights: string[] = [];
  const parts: number[] = [];

  const closes = input.closes;
  const currentPrice = closes.length > 0 ? closes[closes.length - 1] : null;
  const vol = computeAnnualizedVolatility(closes, 365);
  const sharpe = computeSharpeRatio(
    closes,
    input.riskFreeRateAnnual ?? DEFAULT_RISK_FREE_RATE_ANNUAL,
    365,
  );

  let mayerMultiple: number | null = null;
  if (closes.length >= 150 && currentPrice !== null && currentPrice > 0) {
    const window = closes.slice(-200);
    const sma = window.reduce((sum, v) => sum + v, 0) / window.length;
    if (sma > 0) {
      mayerMultiple = currentPrice / sma;
      if (mayerMultiple < 0.85) {
        parts.push(92);
        highlights.push(`Zona de desconto (Mayer ${mayerMultiple.toFixed(2)})`);
      } else if (mayerMultiple <= 1.5) {
        parts.push(78);
        highlights.push(`Tendência saudável (Mayer ${mayerMultiple.toFixed(2)})`);
      } else if (mayerMultiple <= 2.2) {
        parts.push(50);
        highlights.push(`Esticado frente à MM200 (Mayer ${mayerMultiple.toFixed(2)})`);
      } else {
        parts.push(25);
        highlights.push(`Superaquecimento (Mayer ${mayerMultiple.toFixed(2)})`);
      }
    }
  }

  if (sharpe !== null) {
    // Sharpe -0.5 -> 25, 0 -> 45, 1.0 -> 78, 1.8 -> 100
    const sharpeScore = clamp(45 + sharpe * 33, 10, 100);
    parts.push(sharpeScore);
    if (sharpe >= 0.8) {
      highlights.push(`Bom retorno/risco (Sharpe ${sharpe.toFixed(2)})`);
    } else if (sharpe < -0.3) {
      highlights.push(`Sharpe pressionado (${sharpe.toFixed(2)})`);
    }
  }

  if (vol !== null) {
    // Crypto annual vol: 45% -> 85 pts, 80% -> 60 pts, 130% -> 25 pts
    const volPct = vol * 100;
    parts.push(clamp(115 - volPct * 0.68, 15, 95));
  }

  if (input.marketCapUsd !== null && input.marketCapUsd > 0) {
    let capScore = 40;
    if (input.marketCapUsd >= 50_000_000_000) {
      capScore = 95;
      highlights.push("Alta liquidez e capitalização ($50B+)");
    } else if (input.marketCapUsd >= 10_000_000_000) {
      capScore = 80;
    } else if (input.marketCapUsd >= 1_000_000_000) {
      capScore = 62;
    }
    parts.push(capScore);
  }

  let drawdownFromHighPct: number | null = null;
  if (
    input.fiftyTwoWeekHigh !== null &&
    input.fiftyTwoWeekHigh > 0 &&
    currentPrice !== null &&
    currentPrice > 0
  ) {
    drawdownFromHighPct =
      ((currentPrice - input.fiftyTwoWeekHigh) / input.fiftyTwoWeekHigh) * 100;
    // Healthy pullback (-15% to -45%) -> good asymmetric entry if liquid; extreme crash (>70%) -> lower
    if (drawdownFromHighPct <= -15 && drawdownFromHighPct >= -45) {
      parts.push(80);
    } else if (drawdownFromHighPct > -15) {
      parts.push(65);
    } else {
      parts.push(40);
    }
  }

  const totalScore =
    parts.length > 0
      ? Number(
          (parts.reduce((sum, v) => sum + v, 0) / parts.length).toFixed(1),
        )
      : null;

  let tier: FundamentalTier = "INSUFFICIENT_DATA";
  if (totalScore !== null) {
    if (totalScore >= 70) {
      tier = "STRONG";
    } else if (totalScore >= 45) {
      tier = "NEUTRAL";
    } else {
      tier = "WEAK";
    }
  }

  return {
    symbol: input.symbol,
    name: input.name,
    totalScore,
    tier,
    mayerMultiple:
      mayerMultiple !== null ? Number(mayerMultiple.toFixed(2)) : null,
    annualizedVolatilityPct:
      vol !== null ? Number((vol * 100).toFixed(1)) : null,
    sharpeRatio: sharpe !== null ? Number(sharpe.toFixed(2)) : null,
    drawdownFromHighPct:
      drawdownFromHighPct !== null
        ? Number(drawdownFromHighPct.toFixed(1))
        : null,
    marketCapUsd: input.marketCapUsd,
    highlights: highlights.slice(0, 3),
  };
}

/**
 * Fetches 220-day daily closes + quote metadata from Yahoo Finance for a crypto ticker
 * (e.g. "BTC" -> "BTC-USD") and computes its quantitative score.
 */
export async function fetchCryptoAssetScore(
  symbol: string,
  name: string,
  riskFreeRateAnnual = DEFAULT_RISK_FREE_RATE_ANNUAL,
): Promise<CryptoScoreResult | null> {
  const clean = symbol.trim().toUpperCase();
  if (!clean || STABLECOIN_SYMBOLS.has(clean)) {
    return null;
  }
  const yahooSymbol = clean.endsWith("-USD") ? clean : `${clean}-USD`;

  try {
    const [closes, quote] = await Promise.all([
      fetchYahooDailyCloses(yahooSymbol, 220),
      yahooFinance.quote(yahooSymbol).catch(() => null),
    ]);

    if (closes.length < 10 && !quote) {
      return null;
    }

    const marketCapUsd = finiteOrNull(quote?.marketCap);
    const fiftyTwoWeekHigh = finiteOrNull(quote?.fiftyTwoWeekHigh);

    return computeCryptoScore({
      symbol: clean.replace("-USD", ""),
      name: quote?.shortName || quote?.longName || name,
      closes,
      marketCapUsd,
      fiftyTwoWeekHigh,
      riskFreeRateAnnual,
    });
  } catch {
    return null;
  }
}

const brapiFundamentalResponseSchema = z.object({
  results: z
    .array(
      z
        .object({
          symbol: z.string(),
          priceEarnings: z.coerce.number().nullable().optional(),
          defaultKeyStatistics: z
            .object({
              enterpriseToEbitda: z.coerce.number().nullable().optional(),
              enterpriseValue: z.coerce.number().nullable().optional(),
              forwardPE: z.coerce.number().nullable().optional(),
              profitMargins: z.coerce.number().nullable().optional(),
            })
            .passthrough()
            .nullable()
            .optional(),
          financialData: z
            .object({
              returnOnEquity: z.coerce.number().nullable().optional(),
              returnOnAssets: z.coerce.number().nullable().optional(),
              ebitda: z.coerce.number().nullable().optional(),
              totalDebt: z.coerce.number().nullable().optional(),
              totalCash: z.coerce.number().nullable().optional(),
              profitMargins: z.coerce.number().nullable().optional(),
            })
            .passthrough()
            .nullable()
            .optional(),
          summaryDetail: z
            .object({
              dividendYield: z.coerce.number().nullable().optional(),
              trailingAnnualDividendYield: z.coerce.number().nullable().optional(),
              trailingPE: z.coerce.number().nullable().optional(),
            })
            .passthrough()
            .nullable()
            .optional(),
        })
        .passthrough(),
    )
    .optional(),
});

async function fetchBrapiFundamentalsFallback(symbol: string): Promise<{
  evToEbitda: number | null;
  roicOrRoe: number | null;
  dividendYield: number | null;
  netDebtToEbitda: number | null;
  trailingPE: number | null;
  profitMargins: number | null;
} | null> {
  const token = process.env.BRAPI_TOKEN?.trim();
  if (!token) return null;

  const cleanSymbol = symbol.trim().toUpperCase().replace(".SA", "");
  if (!cleanSymbol) return null;

  try {
    const url = new URL(
      `https://brapi.dev/api/quote/${encodeURIComponent(cleanSymbol)}`,
    );
    url.searchParams.set("fundamental", "true");
    url.searchParams.set(
      "modules",
      "defaultKeyStatistics,financialData,summaryDetail",
    );

    const response = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(6000),
      next: { revalidate: 0 },
    });
    if (!response.ok) return null;

    const json: unknown = await response.json();
    const parsed = brapiFundamentalResponseSchema.safeParse(json);
    const entry = parsed.data?.results?.[0];
    if (!entry) return null;

    const stats = entry.defaultKeyStatistics;
    const fin = entry.financialData;
    const detail = entry.summaryDetail;

    let evToEbitda = finiteOrNull(stats?.enterpriseToEbitda);
    if (
      evToEbitda === null &&
      typeof stats?.enterpriseValue === "number" &&
      typeof fin?.ebitda === "number" &&
      fin.ebitda > 0
    ) {
      evToEbitda = stats.enterpriseValue / fin.ebitda;
    }

    const roicOrRoe =
      finiteOrNull(fin?.returnOnEquity) ?? finiteOrNull(fin?.returnOnAssets);

    let dividendYield =
      finiteOrNull(detail?.dividendYield) ??
      finiteOrNull(detail?.trailingAnnualDividendYield);
    if (dividendYield !== null && dividendYield > 1) {
      dividendYield = dividendYield / 100;
    }

    let netDebtToEbitda: number | null = null;
    if (
      typeof fin?.totalDebt === "number" &&
      typeof fin?.ebitda === "number" &&
      fin.ebitda > 0
    ) {
      const cash = typeof fin.totalCash === "number" ? fin.totalCash : 0;
      netDebtToEbitda = (fin.totalDebt - cash) / fin.ebitda;
    }

    const trailingPE =
      finiteOrNull(detail?.trailingPE) ??
      finiteOrNull(stats?.forwardPE) ??
      finiteOrNull(entry.priceEarnings);

    const profitMargins =
      finiteOrNull(fin?.profitMargins) ?? finiteOrNull(stats?.profitMargins);

    return {
      evToEbitda,
      roicOrRoe,
      dividendYield,
      netDebtToEbitda,
      trailingPE,
      profitMargins,
    };
  } catch {
    return null;
  }
}

function isEtfAsset(
  assetClass: AssetClass,
  quoteType?: {
    quoteType?: string | null;
    shortName?: string | null;
    longName?: string | null;
  } | null,
): boolean {
  if (quoteType?.quoteType === "ETF") {
    return true;
  }
  if (assetClass === AssetClass.FII) {
    return false;
  }
  if (quoteType?.quoteType === "MUTUALFUND") {
    return true;
  }
  const combinedName = `${quoteType?.shortName ?? ""} ${quoteType?.longName ?? ""}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  return /\b(fundo de indice|etf|it now|ishares|vanguard|spdr|invesco)\b/.test(
    combinedName,
  );
}

export async function fetchAssetFundamentals(
  symbol: string,
  yahooSymbol: string,
  assetClass: AssetClass,
  riskFreeRateAnnual = DEFAULT_RISK_FREE_RATE_ANNUAL,
  usRiskFreeRateAnnual = 0.045,
): Promise<FundamentalScoreResult | null> {
  try {
    const summary = await yahooFinance.quoteSummary(yahooSymbol, {
      modules: [
        "quoteType",
        "defaultKeyStatistics",
        "financialData",
        "summaryDetail",
        "fundProfile",
        "price",
      ],
    });

    const stats = summary.defaultKeyStatistics;
    const fin = summary.financialData;
    const detail = summary.summaryDetail;
    const isEtf = isEtfAsset(assetClass, summary.quoteType);

    let dividendYield =
      finiteOrNull(detail?.dividendYield) ??
      finiteOrNull(detail?.trailingAnnualDividendYield) ??
      finiteOrNull(detail?.yield);

    if (isEtf) {
      const closes = await fetchYahooDailyCloses(yahooSymbol, 260).catch(
        () => [],
      );
      const expenseRatio = finiteOrNull(
        summary.fundProfile?.feesExpensesInvestment?.annualReportExpenseRatio,
      );
      const totalAssets = finiteOrNull(detail?.totalAssets);
      const avgVol = finiteOrNull(detail?.averageVolume);
      const mktPrice = finiteOrNull(summary.price?.regularMarketPrice);
      const dailyFinancialVolume =
        avgVol !== null && mktPrice !== null && avgVol > 0 && mktPrice > 0
          ? avgVol * mktPrice
          : null;

      return computeEtfQuantScore({
        symbol,
        assetClass,
        expenseRatio,
        dividendYield,
        totalAssets,
        dailyFinancialVolume,
        closes,
        riskFreeRateAnnual:
          assetClass === AssetClass.US_STOCK
            ? usRiskFreeRateAnnual
            : riskFreeRateAnnual,
      });
    }

    let evToEbitda = finiteOrNull(stats?.enterpriseToEbitda);
    if (
      evToEbitda === null &&
      typeof stats?.enterpriseValue === "number" &&
      typeof fin?.ebitda === "number" &&
      fin.ebitda > 0
    ) {
      evToEbitda = stats.enterpriseValue / fin.ebitda;
    }

    let roicOrRoe =
      finiteOrNull(fin?.returnOnEquity) ?? finiteOrNull(fin?.returnOnAssets);

    let netDebtToEbitda: number | null = null;
    if (
      typeof fin?.totalDebt === "number" &&
      typeof fin?.ebitda === "number" &&
      fin.ebitda > 0
    ) {
      const cash = typeof fin.totalCash === "number" ? fin.totalCash : 0;
      netDebtToEbitda = (fin.totalDebt - cash) / fin.ebitda;
    }

    let trailingPE =
      finiteOrNull(detail?.trailingPE) ?? finiteOrNull(stats?.forwardPE);
    let profitMargins =
      finiteOrNull(fin?.profitMargins) ?? finiteOrNull(stats?.profitMargins);

    const hasMissingMetric =
      evToEbitda === null ||
      roicOrRoe === null ||
      dividendYield === null ||
      netDebtToEbitda === null ||
      trailingPE === null ||
      profitMargins === null;

    if (
      hasMissingMetric &&
      (assetClass === AssetClass.BR_STOCK || assetClass === AssetClass.FII)
    ) {
      const brapiFallback = await fetchBrapiFundamentalsFallback(symbol);
      if (brapiFallback) {
        evToEbitda ??= brapiFallback.evToEbitda;
        roicOrRoe ??= brapiFallback.roicOrRoe;
        dividendYield ??= brapiFallback.dividendYield;
        netDebtToEbitda ??= brapiFallback.netDebtToEbitda;
        trailingPE ??= brapiFallback.trailingPE;
        profitMargins ??= brapiFallback.profitMargins;
      }
    }

    return computeFundamentalScore({
      symbol,
      assetClass,
      evToEbitda,
      roicOrRoe,
      dividendYield,
      netDebtToEbitda,
      trailingPE,
      profitMargins,
    });
  } catch {
    return null;
  }
}

/**
 * Live portfolio quantitative analyzer: fetches historical volatility/Sharpe via
 * yahoo-finance2, fundamental scorings for equities/FIIs, crypto inverse-volatility
 * bands, and Selic/IPCA + Mayer/MVRV/Fear&Greed context.
 */
export async function analyzePortfolioQuant(): Promise<PortfolioQuantAnalysis> {
  const [assets, usdBrlRate, indicators] = await Promise.all([
    prisma.asset.findMany({ orderBy: { symbol: "asc" } }),
    fetchUsdBrlRate().catch(() => 5.7),
    getAllMarketIndicators().catch(() => null),
  ]);

  const selicAnnual =
    indicators?.macro.available && Number.isFinite(indicators.macro.selicMetaPct)
      ? indicators.macro.selicMetaPct / 100
      : DEFAULT_RISK_FREE_RATE_ANNUAL;

  const usRiskFreeAnnual =
    indicators?.usTreasury?.available &&
    Number.isFinite(indicators.usTreasury.tbill3mPct)
      ? indicators.usTreasury.tbill3mPct / 100
      : 0.045;

  const valuedAssets = assets
    .map((asset) => {
      const quantity = toNumber(asset.quantity);
      const currentPrice = toNumber(asset.currentPrice);
      const nativeValue = Math.max(0, quantity * currentPrice);
      const valueBrl =
        asset.currency.toUpperCase() === "USD"
          ? nativeValue * usdBrlRate
          : nativeValue;
      const valueUsd =
        asset.currency.toUpperCase() === "USD"
          ? nativeValue
          : usdBrlRate > 0
            ? nativeValue / usdBrlRate
            : 0;
      return {
        symbol: asset.symbol,
        name: asset.name,
        assetClass: asset.assetClass,
        valueBrl,
        valueUsd,
        yahooSymbol: resolveYahooSymbolForAsset(asset.symbol, asset.assetClass),
      };
    })
    .filter((item) => item.valueBrl > 0);

  const totalAssetsBrl = valuedAssets.reduce((sum, a) => sum + a.valueBrl, 0);

  // Deduplicate Yahoo chart fetches across identical symbols
  const uniqueYahooSymbols = Array.from(
    new Set(
      valuedAssets
        .map((a) => a.yahooSymbol)
        .filter((s): s is string => s !== null),
    ),
  ).slice(0, 25);

  const closesByYahooSymbol = new Map<string, number[]>();
  const chartResults = await Promise.allSettled(
    uniqueYahooSymbols.map(async (yahooSymbol) => ({
      yahooSymbol,
      closes: await fetchYahooDailyCloses(yahooSymbol, 140),
    })),
  );

  for (const res of chartResults) {
    if (res.status === "fulfilled" && res.value.closes.length >= 6) {
      closesByYahooSymbol.set(res.value.yahooSymbol, res.value.closes);
    }
  }

  const assetRiskMetrics: AssetRiskMetric[] = [];
  let weightedVolSum = 0;
  let weightedVolDenom = 0;
  let weightedSharpeSum = 0;
  let weightedSharpeDenom = 0;

  for (const asset of valuedAssets) {
    const tradingDays = asset.assetClass === AssetClass.CRYPTO ? 365 : 252;
    const closes = asset.yahooSymbol
      ? (closesByYahooSymbol.get(asset.yahooSymbol) ?? [])
      : [];

    const vol =
      asset.assetClass === AssetClass.FIXED_INCOME ||
      asset.assetClass === AssetClass.CASH
        ? 0.01
        : computeAnnualizedVolatility(closes, tradingDays);

    const ret =
      asset.assetClass === AssetClass.FIXED_INCOME
        ? selicAnnual
        : asset.assetClass === AssetClass.CASH
          ? 0
          : computeAnnualizedReturn(closes, tradingDays);

    const sharpe =
      asset.assetClass === AssetClass.FIXED_INCOME ||
      asset.assetClass === AssetClass.CASH
        ? null
        : computeSharpeRatio(closes, selicAnnual, tradingDays);

    if (vol !== null) {
      weightedVolSum += vol * asset.valueBrl;
      weightedVolDenom += asset.valueBrl;
    }

    if (sharpe !== null) {
      weightedSharpeSum += sharpe * asset.valueBrl;
      weightedSharpeDenom += asset.valueBrl;
    }

    assetRiskMetrics.push({
      symbol: asset.symbol,
      name: asset.name,
      assetClass: asset.assetClass,
      valueBrl: Number(asset.valueBrl.toFixed(2)),
      weightPct:
        totalAssetsBrl > 0
          ? Number(((asset.valueBrl / totalAssetsBrl) * 100).toFixed(1))
          : 0,
      annualizedVolatilityPct:
        vol !== null ? Number((vol * 100).toFixed(1)) : null,
      annualizedReturnPct:
        ret !== null ? Number((ret * 100).toFixed(1)) : null,
      sharpeRatio: sharpe !== null ? Number(sharpe.toFixed(2)) : null,
    });
  }

  assetRiskMetrics.sort((a, b) => b.valueBrl - a.valueBrl);

  // Fundamental scoring for BR_STOCK, FII, US_STOCK (top holdings by BRL value)
  const equityCandidates = valuedAssets
    .filter(
      (a) =>
        a.yahooSymbol !== null &&
        (a.assetClass === AssetClass.BR_STOCK ||
          a.assetClass === AssetClass.FII ||
          a.assetClass === AssetClass.US_STOCK),
    )
    .sort((a, b) => b.valueBrl - a.valueBrl)
    .slice(0, MAX_FUNDAMENTAL_ASSETS);

  const fundamentalResults = await Promise.allSettled(
    equityCandidates.map(async (candidate) => {
      const score = await fetchAssetFundamentals(
        candidate.symbol,
        candidate.yahooSymbol as string,
        candidate.assetClass,
        selicAnnual,
        usRiskFreeAnnual,
      );
      if (!score) return null;
      const weightPct =
        totalAssetsBrl > 0
          ? Number(((candidate.valueBrl / totalAssetsBrl) * 100).toFixed(1))
          : 0;
      return {
        ...score,
        valueBrl: Number(candidate.valueBrl.toFixed(2)),
        weightPct,
      };
    }),
  );

  const fundamentalScores: FundamentalScoreResult[] = fundamentalResults
    .flatMap((res) =>
      res.status === "fulfilled" && res.value !== null ? [res.value] : [],
    )
    .sort((a, b) => (b.totalScore ?? -1) - (a.totalScore ?? -1));

  let weightedScoreSum = 0;
  let weightedScoreDenom = 0;
  const concentrationAlerts: string[] = [];

  for (const item of fundamentalScores) {
    const val = item.valueBrl ?? 0;
    const weight = item.weightPct ?? 0;
    if (item.totalScore !== null && val > 0) {
      weightedScoreSum += item.totalScore * val;
      weightedScoreDenom += val;
    }
    if (item.tier === "WEAK" && weight >= 10) {
      concentrationAlerts.push(
        `${item.symbol} possui score fundamentalista fraco (${item.totalScore?.toFixed(0)}/100), mas representa ${weight.toFixed(1)}% da carteira.`,
      );
    } else if (weight >= 25) {
      concentrationAlerts.push(
        `${item.symbol} concentra ${weight.toFixed(1)}% da carteira — avalie diluir em novos aportes para reduzir risco específico.`,
      );
    }
  }

  const weightedFundamentalScore =
    weightedScoreDenom > 0
      ? Number((weightedScoreSum / weightedScoreDenom).toFixed(1))
      : null;

  // Crypto inverse-volatility + bands
  const cryptoPositions: CryptoPositionQuantInput[] = valuedAssets
    .filter((a) => a.assetClass === AssetClass.CRYPTO)
    .map((a) => {
      const closes = a.yahooSymbol
        ? (closesByYahooSymbol.get(a.yahooSymbol) ?? [])
        : [];
      const vol = STABLECOIN_SYMBOLS.has(a.symbol.toUpperCase())
        ? 0
        : computeAnnualizedVolatility(closes, 365);
      return {
        symbol: a.symbol,
        valueUsd: a.valueUsd,
        annualizedVolatility: vol,
      };
    });

  const cryptoQuant = computeCryptoInverseVolatilityAndBands({
    positions: cryptoPositions,
    indicators,
  });

  // Quantitative scoring for volatile crypto holdings
  const volatileCryptoAssets = valuedAssets.filter(
    (a) =>
      a.assetClass === AssetClass.CRYPTO &&
      !STABLECOIN_SYMBOLS.has(a.symbol.trim().toUpperCase()),
  );
  const totalCryptoBrl = valuedAssets
    .filter((a) => a.assetClass === AssetClass.CRYPTO)
    .reduce((sum, a) => sum + a.valueBrl, 0);

  const cryptoScoreResults = await Promise.allSettled(
    volatileCryptoAssets.map(async (asset) => {
      const score = await fetchCryptoAssetScore(
        asset.symbol,
        asset.name,
        selicAnnual,
      );
      if (!score) return null;
      const weightPct =
        totalCryptoBrl > 0
          ? Number(((asset.valueBrl / totalCryptoBrl) * 100).toFixed(1))
          : 0;
      return {
        ...score,
        name: asset.name,
        valueBrl: Number(asset.valueBrl.toFixed(2)),
        valueUsd: Number(asset.valueUsd.toFixed(2)),
        weightPct,
      } satisfies CryptoScoreResult;
    }),
  );

  const cryptoScores: CryptoScoreResult[] = cryptoScoreResults
    .flatMap((res) =>
      res.status === "fulfilled" && res.value !== null ? [res.value] : [],
    )
    .sort((a, b) => (b.totalScore ?? -1) - (a.totalScore ?? -1));

  let weightedCryptoSum = 0;
  let weightedCryptoDenom = 0;
  for (const item of cryptoScores) {
    const val = item.valueBrl ?? 0;
    if (item.totalScore !== null && val > 0) {
      weightedCryptoSum += item.totalScore * val;
      weightedCryptoDenom += val;
    }
  }
  const weightedCryptoScore =
    weightedCryptoDenom > 0
      ? Number((weightedCryptoSum / weightedCryptoDenom).toFixed(1))
      : null;

  return {
    generatedAt: new Date().toISOString(),
    usdBrlRate: Number(usdBrlRate.toFixed(2)),
    riskFreeRateAnnualPct: Number((selicAnnual * 100).toFixed(2)),
    portfolioVolatilityPct:
      weightedVolDenom > 0
        ? Number(((weightedVolSum / weightedVolDenom) * 100).toFixed(1))
        : null,
    portfolioSharpeRatio:
      weightedSharpeDenom > 0
        ? Number((weightedSharpeSum / weightedSharpeDenom).toFixed(2))
        : null,
    weightedFundamentalScore,
    weightedCryptoScore,
    concentrationAlerts,
    assetRiskMetrics,
    fundamentalScores,
    cryptoScores,
    cryptoQuant,
    indicators,
  };
}
