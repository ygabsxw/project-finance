import assert from "node:assert/strict";
import { AssetClass, AccountType, RecurrenceType, TransactionType } from "@prisma/client";
import {
  buildDeterministicCfoNarrative,
  detectSilentLeaks,
  type MonthlyCfoMetrics,
} from "../src/lib/ai/insights";
import { generateRecommendations } from "../src/lib/engines/advisor";
import {
  analyzePortfolioQuant,
  calculateAlignedRisk,
  computeAnnualizedReturn,
  computeAnnualizedVolatility,
  computeCryptoInverseVolatilityAndBands,
  computeFundamentalScore,
  computeSharpeRatio,
} from "../src/lib/engines/quant";
import { compareGoalPriorities, evaluateFinancialGoal } from "../src/lib/engines/goals";
import { cdbEquivalentPctOfCdi, simulateFixedIncomeInstrument } from "../src/lib/engines/fixed-income";
import { valueAsset } from "../src/lib/engines/asset-valuation";
import type { AllMarketIndicators } from "../src/lib/integrations/macro-onchain";

function runQuantMathChecks() {
  // Deterministic steady upward closes (~+0.5% / ~-0.2% alternating)
  const closes: number[] = [100];
  for (let i = 1; i <= 30; i += 1) {
    const factor = i % 2 === 0 ? 1.008 : 0.996;
    closes.push(closes[i - 1] * factor);
  }

  const vol = computeAnnualizedVolatility(closes, 252);
  const ret = computeAnnualizedReturn(closes, 252);
  const sharpe = computeSharpeRatio(closes, 0.105, 252);

  assert.ok(vol !== null && vol > 0.05 && vol < 0.3, `Unexpected vol: ${vol}`);
  assert.ok(ret !== null && ret > 0.15, `Unexpected return: ${ret}`);
  assert.ok(sharpe !== null && sharpe > 0, `Unexpected Sharpe: ${sharpe}`);
  assert.equal(computeAnnualizedVolatility([100, 101]), null);

  // Fundamental score: strong company
  const strong = computeFundamentalScore({
    symbol: "WEGE3",
    assetClass: AssetClass.BR_STOCK,
    evToEbitda: 6.5,
    roicOrRoe: 0.24,
    dividendYield: 0.075,
    netDebtToEbitda: 0.8,
    trailingPE: 11,
    profitMargins: 0.18,
  });
  assert.equal(strong.tier, "STRONG");
  assert.ok((strong.totalScore ?? 0) >= 70);
  assert.equal(strong.availableMetricsCount, 6);

  // Fundamental score: partial null tolerance
  const partial = computeFundamentalScore({
    symbol: "HGLG11",
    assetClass: AssetClass.FII,
    evToEbitda: null,
    roicOrRoe: null,
    dividendYield: 0.095,
    netDebtToEbitda: null,
    trailingPE: null,
    profitMargins: null,
  });
  assert.equal(partial.availableMetricsCount, 1);
  assert.equal(partial.totalScore, null);
  assert.equal(partial.tier, "INSUFFICIENT_DATA");

  // Fundamental score: all null
  const empty = computeFundamentalScore({
    symbol: "EMPTY",
    assetClass: AssetClass.BR_STOCK,
    evToEbitda: null,
    roicOrRoe: null,
    dividendYield: null,
    netDebtToEbitda: null,
    trailingPE: null,
    profitMargins: null,
  });
  assert.equal(empty.tier, "INSUFFICIENT_DATA");
  assert.equal(empty.totalScore, null);

  // Crypto inverse volatility + +/-5% bands + cycle signal
  const mockIndicators: AllMarketIndicators = {
    updatedAt: new Date().toISOString(),
    macro: {
      available: true,
      selicMetaPct: 14.25,
      ipca12mPct: 4.5,
      realInterestRatePct: 9.33,
      referenceDate: "10/12/2026",
    },
    mayer: {
      available: true,
      source: "binance",
      btcPriceUsd: 62000,
      sma200Usd: 80000,
      mayerMultiple: 0.775,
      zone: "DISCOUNT",
    },
    fearAndGreed: {
      available: true,
      value: 20,
      classification: "Extreme Fear",
      updatedAt: new Date().toISOString(),
    },
    onChain: {
      available: true,
      mvrv: 0.92,
      nupl: -0.05,
      signal: "UNDERVALUED",
    },
  };

  const cryptoRes = computeCryptoInverseVolatilityAndBands({
    positions: [
      { symbol: "BTC", valueUsd: 5000, annualizedVolatility: 0.5 },
      { symbol: "SOL", valueUsd: 4500, annualizedVolatility: 1.0 },
      { symbol: "USDC", valueUsd: 500, annualizedVolatility: 0 },
    ],
    stablecoinTargetPct: 20,
    bandThresholdPct: 5,
    indicators: mockIndicators,
  });

  assert.equal(cryptoRes.totalCryptoUsd, 10000);
  assert.equal(cryptoRes.currentStablecoinPct, 5);
  assert.equal(cryptoRes.targetStablecoinPct, 20);
  assert.equal(cryptoRes.cycleSignal, "STRONG_ACCUMULATE");

  const btc = cryptoRes.allocations.find((a) => a.symbol === "BTC");
  const sol = cryptoRes.allocations.find((a) => a.symbol === "SOL");
  const usdc = cryptoRes.allocations.find((a) => a.symbol === "USDC");
  assert.ok(btc && sol && usdc);
  // Inverse volatility: BTC vol 0.5 vs SOL vol 1.0 -> BTC gets 2x target weight of SOL (53.3% vs 26.7%)
  assert.ok(btc.targetPct > sol.targetPct * 1.9);
  // SOL at 45% vs 26.7% target breaches +5% -> REDUCE_TO_USDC
  assert.equal(sol.bandAction, "REDUCE_TO_USDC");
  // USDC at 5% vs 20% target -> REDUCE_TO_USDC (needs more USDC from volatile coins)
  assert.equal(usdc.bandAction, "REDUCE_TO_USDC");

  // Test Advisor macro + crypto cycle signals
  const history = [0,1,2].map(month=>({date:new Date(Date.UTC(2026,month,12)),amount:100,
    type:TransactionType.EXPENSE,category:"Geral",isInternalTransfer:false}));
  const advisorDiscount = generateRecommendations({
    accounts: [
      {
        id: "acc1",
        name: "Itaú",
        institution: "Itaú",
        type: AccountType.CHECKING,
        balance: 2000,
        currency: "BRL",
      },
    ],
    assets: [],
    allocationTargets: [],
    budgetLimits: [],
    transactions: history,
    referenceDate:new Date("2026-04-08"),
    usdBrlRate: 5.7,
    indicators: mockIndicators,
  });
  assert.ok(
    advisorDiscount.recommendations.some((r) => r.id === "macro-real-rate-high"),
    "Expected macro-real-rate-high recommendation",
  );
  assert.ok(
    advisorDiscount.recommendations.some((r) => r.id === "crypto-cycle-discount"),
    "Expected crypto-cycle-discount recommendation",
  );

  // Euphoria scenario check
  const advisorEuphoria = generateRecommendations({
    accounts: [],
    assets: [],
    allocationTargets: [],
    budgetLimits: [],
    transactions: history,
    referenceDate:new Date("2026-04-08"),
    usdBrlRate: 5.7,
    indicators: {
      ...mockIndicators,
      macro: { ...mockIndicators.macro, realInterestRatePct: 1.8 },
      mayer: {
        ...mockIndicators.mayer,
        mayerMultiple: 2.65,
        zone: "EUPHORIA",
      },
    },
  });
  assert.ok(
    advisorEuphoria.recommendations.some((r) => r.id === "macro-real-rate-low"),
  );
  assert.ok(
    advisorEuphoria.recommendations.some((r) => r.id === "crypto-cycle-euphoria"),
  );

  console.log("✔ Quant math & Advisor signal checks passed.");
}

function runDeterministicFallbackChecks() {
  const sampleMetrics: MonthlyCfoMetrics = {
    monthKey: "2026-11",
    incomeBrl: 5000,
    expenseBrl: 3500,
    netSavingsBrl: 1500,
    savingsRatePct: 30,
    fixedExpenseBrl: 1800,
    variableExpenseBrl: 1700,
    avg3mExpenseBrl: 3000,
    expenseDeltaVs3mPct: 16.7,
    transactionCount: 24,
    topCategories: [{ category: "Delivery", totalBrl: 900, sharePct: 25.7 }],
    topMerchants: [{ merchant: "iFood", totalBrl: 900, count: 12 }],
    macro: { selicAnnualPct: 14.25, ipca12mPct: 4.5 },
  };

  const narrative = buildDeterministicCfoNarrative(sampleMetrics);
  assert.ok(narrative.wentWell.includes("30.0%"));
  assert.ok(narrative.watchOut.includes("Delivery"));
  assert.ok(narrative.actionPlan.includes("14,25%"));

  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const leaks = detectSilentLeaks([
    {
      id: "1",
      date: new Date(now - 60 * dayMs),
      amount: 39.9,
      category: "Assinaturas",
      description: "Streaming Plus",
      isRecurring: true,
      recurrenceType: RecurrenceType.SUBSCRIPTION,
    },
    {
      id: "2",
      date: new Date(now - 5 * dayMs),
      amount: 49.9,
      category: "Assinaturas",
      description: "Streaming Plus",
      isRecurring: true,
      recurrenceType: RecurrenceType.SUBSCRIPTION,
    },
    {
      id: "3",
      date: new Date(now - 30 * dayMs),
      amount: 23.99,
      category: "Assinaturas",
      description: "Google One",
      isRecurring: true,
      recurrenceType: RecurrenceType.SUBSCRIPTION,
    },
    {
      id: "4",
      date: new Date(now - 20 * dayMs),
      amount: 55.9,
      category: "Assinaturas",
      description: "Cloud Music",
      isRecurring: true,
      recurrenceType: RecurrenceType.SUBSCRIPTION,
    },
    // Frequent small leak (5x R$ 25 = R$ 125 in 90d -> R$ 500/yr)
    ...[10, 15, 25, 35, 45].map((offset, idx) => ({
      id: `small-${idx}`,
      date: new Date(now - offset * dayMs),
      amount: 25,
      category: "Delivery",
      description: "Cafe Expresso",
      isRecurring: false,
      recurrenceType: RecurrenceType.VARIABLE,
    })),
  ]);

  assert.ok(
    leaks.some((l) => l.kind === "PRICE_CREEP"),
    "Expected PRICE_CREEP finding",
  );
  assert.ok(
    leaks.some((l) => l.kind === "SMALL_FREQUENT_LEAK"),
    "Expected SMALL_FREQUENT_LEAK finding",
  );
  assert.ok(
    leaks.some((l) => l.kind === "DUPLICATE_SUBSCRIPTION"),
    "Expected DUPLICATE_SUBSCRIPTION finding",
  );

  // Also ensure TransactionType import keeps type-check happy
  assert.equal(TransactionType.EXPENSE, "EXPENSE");

  console.log("✔ Deterministic CFO & Silent Leak fallback checks passed.");
}

function runInvestmentAndGoalChecks() {
  const dated = (opposite: boolean) => {
    let price = 100;
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(Date.UTC(2030, 0, index + 1)).toISOString().slice(0, 10);
      if (index) price *= 1 + (index % 2 ? 0.01 : -0.01) * (opposite ? -1 : 1);
      return { date, price };
    });
  };
  const flat = calculateAlignedRisk([{ weight: 50, series: dated(false) }, { weight: 50, series: dated(true) }], 0.1);
  assert.equal(flat.observations, 41);
  assert.equal(flat.annualizedVolatilityPct, 0);
  assert.equal(flat.sharpeRatio, null);
  const missing = calculateAlignedRisk([{ weight: 50, series: dated(false) }, { weight: 50, series: dated(true).slice(15) }], 0.1);
  assert.equal(missing.annualizedVolatilityPct, null);

  const purchase = { quantity: 1, currentPrice: 100, currency: "USD", costCurrency: "BRL", averagePrice: 500, costKnown: true };
  assert.equal(valueAsset(purchase, 5).performance?.profit, 0); // F09
  assert.equal(valueAsset({ ...purchase, costKnown: false }, 5).performance, null);
  assert.equal(valueAsset(purchase, null).performance, null);
  assert.equal(valueAsset({ ...purchase, currentPrice: 0 }, 5).totalBrl, null);
  assert.equal(valueAsset(purchase, 6).performance?.profit, 100);
  const tokenCost = { ...purchase, costCurrency: "USDT", averagePrice: 80 };
  assert.deepEqual(valueAsset(tokenCost, 5, 1.25).performance, { currency: "USDT", profit: 0, returnPct: 0 });
  assert.equal(valueAsset(tokenCost, 5).performance, null);
  assert.equal(valueAsset({ ...purchase, averagePrice: 0 }, 5).performance, null);

  for (const days of [180, 181, 360, 361, 720, 721, 730, 1095]) {
    const rate = cdbEquivalentPctOfCdi(90, 14.15, days)!;
    const params = { id: "test", name: "CDB", taxLabel: "", principal: 10_000, days, ipcaPct: 4.5 };
    const taxed = simulateFixedIncomeInstrument({ ...params, taxExempt: false, grossAnnualPct: Number(rate.toFixed(4)) * 14.15 / 100 });
    const exempt = simulateFixedIncomeInstrument({ ...params, taxExempt: true, grossAnnualPct: 0.9 * 14.15 });
    assert(Math.abs(taxed.netProfitBrl - exempt.netProfitBrl) < 0.01, `Equivalence at ${days} days`);
  }

  const overdue = evaluateFinancialGoal({
    goal: {
      id: "test", name: "Viagem", category: "TRAVEL", currency: "BRL", targetAmount: 100,
      downPaymentPct: null, manualSavedAmount: 70, monthlyContributionPlan: null,
      targetDateIso: "2030-01-01T00:00:00.000Z", adjustForInflation: false, notes: null, assetLinks: [],
    },
    now: new Date("2030-02-01T00:00:00.000Z"), usdBrlRate: null, indicators: null,
  });
  assert.equal(overdue.status, "OVERDUE");
  assert.equal(overdue.monthsRemaining, 0);
  const plans = compareGoalPriorities([
    { id: "A", currentSavedBrl: 0, effectiveTargetBrl: 120 },
    { id: "B", currentSavedBrl: 0, effectiveTargetBrl: 80 },
    { id: "C", currentSavedBrl: 100, effectiveTargetBrl: 110 },
  ], 100);
  assert.deepEqual(plans.map((plan) => plan.completionMonth), [2, 2, 3]);
  console.log("✔ Aligned risk, F09 cost, fixed-income equivalence and goal scenarios passed.");
}

async function main() {
  runQuantMathChecks();
  runInvestmentAndGoalChecks();
  runDeterministicFallbackChecks();

  if (process.argv.includes("--with-db")) {
    const liveQuant = await analyzePortfolioQuant();
    console.log("✔ Live analyzePortfolioQuant completed:", {
      assetsAnalyzed: liveQuant.assetRiskMetrics.length,
      fundamentalScores: liveQuant.fundamentalScores.length,
      portfolioVolatilityPct: liveQuant.portfolioVolatilityPct,
      portfolioSharpeRatio: liveQuant.portfolioSharpeRatio,
      cryptoCycleSignal: liveQuant.cryptoQuant.cycleSignal,
    });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
