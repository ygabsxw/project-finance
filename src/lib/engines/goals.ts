import { AssetClass, GoalCategory } from "@prisma/client";
import { getRegressiveIrRate, netFixedIncomeAnnualPct } from "./fixed-income";
export { getRegressiveIrRate } from "./fixed-income";
import type { AllMarketIndicators } from "@/lib/integrations/macro-onchain";

export const GOAL_CATEGORY_LABELS: Record<GoalCategory, string> = {
  TRAVEL: "Viagem",
  VEHICLE: "Veículo / Carro",
  REAL_ESTATE: "Imóvel",
  EMERGENCY: "Reserva",
  PURCHASE: "Compra / Tech",
  CUSTOM: "Projeto Pessoal",
};

export type GoalHorizonBucket = "SHORT" | "MEDIUM" | "LONG";
export type GoalStatus = "COMPLETED" | "ON_TRACK" | "ATTENTION" | "BEHIND" | "OVERDUE";

export const GOAL_HORIZON_LABELS: Record<GoalHorizonBucket, string> = {
  SHORT: "Curto Prazo (≤ 12 meses)",
  MEDIUM: "Médio Prazo (1–4 anos)",
  LONG: "Longo Prazo (4+ anos)",
};

export interface GoalAssetLinkInput {
  id: string;
  assetId: string;
  symbol: string;
  name: string;
  assetClass: AssetClass;
  institution: string;
  currency: "BRL" | "USD";
  totalValueNative: number;
  valuationMissing?: boolean;
  allocationPct: number;
}

export interface FinancialGoalInput {
  id: string;
  name: string;
  category: GoalCategory;
  targetAmount: number;
  downPaymentPct: number | null;
  manualSavedAmount: number;
  monthlyContributionPlan: number | null;
  currency: "BRL" | "USD";
  targetDateIso: string;
  adjustForInflation: boolean;
  notes: string | null;
  assetLinks: GoalAssetLinkInput[];
}

export interface GoalAllocationRecommendation {
  horizon: GoalHorizonBucket;
  horizonLabel: string;
  strategyTitle: string;
  recommendedMix: string;
  rationale: string;
  glidePathWarning: string | null;
  irRatePct: number;
  taxNote: string;
  netAnnualReturnPct: number;
  benchmarkLabel: string;
  cdbNetAnnualPct: number | null;
  lciEquivalentAnnualPct: number | null;
}

export interface EvaluatedGoal {
  id: string;
  name: string;
  category: GoalCategory;
  categoryLabel: string;
  currency: "BRL" | "USD";
  fullAssetTargetAmount: number;
  downPaymentPct: number | null;
  baseTargetAmount: number;
  effectiveTargetAmount: number;
  adjustForInflation: boolean;
  inflationAnnualPct: number;
  manualSavedAmount: number;
  linkedAssetsAmount: number;
  currentSavedAmount: number;
  currentSavedBrl: number;
  effectiveTargetBrl: number;
  remainingAmount: number;
  progressPct: number;
  targetDateIso: string;
  daysRemaining: number;
  monthsRemaining: number;
  monthlyContributionPlan: number | null;
  requiredMonthlyContribution: number;
  requiredMonthlyBrl: number;
  zeroYieldMonthlyContribution: number;
  monthlyYieldSavings: number;
  status: GoalStatus;
  valuationMissing: boolean;
  notes: string | null;
  assetLinks: Array<
    GoalAssetLinkInput & {
      allocatedValueInGoalCurrency: number;
      allocatedValueBrl: number;
    }
  >;
  recommendation: GoalAllocationRecommendation;
}

export interface GoalsOverviewResult {
  goals: EvaluatedGoal[];
  totalSavedBrl: number;
  totalTargetBrl: number;
  overallProgressPct: number;
  totalRequiredMonthlyBrl: number;
  estimatedMonthlySurplusBrl: number | null;
  cashflowFeasible: boolean | null;
  earmarkedPortfolioBrl: number;
  freePortfolioBrl: number;
  ratesMissing: boolean;
  ratesUsed: {
    selicPct: number;
    cdiPct: number;
    ipcaPct: number;
    tesouroIpcaRealPct: number;
    usTbillPct: number;
  };
}

function convertCurrency(
  amount: number,
  fromCurrency: "BRL" | "USD",
  toCurrency: "BRL" | "USD",
  usdBrlRate: number | null,
): number {
  if (fromCurrency === toCurrency) return amount;
  if (usdBrlRate === null || usdBrlRate <= 0) return 0;
  return fromCurrency === "USD" ? amount * usdBrlRate : amount / usdBrlRate;
}

export function extractGoalBenchmarkRates(
  indicators: AllMarketIndicators | null,
) {
  const selicPct = indicators?.macro.available
    ? indicators.macro.selicMetaPct
    : 14.25;
  const cdiPct = Math.max(0, selicPct - 0.1);
  const ipcaPct = indicators?.macro.available
    ? indicators.macro.ipca12mPct
    : 4.5;
  const tesouroIpcaRealPct =
    indicators?.tesouroDireto?.ipcaPlusRatePct ?? 6.4;
  const usTbillPct = indicators?.usTreasury?.available ? indicators.usTreasury.tbill3mPct : 4.5;

  return {
    selicPct,
    cdiPct,
    ipcaPct,
    tesouroIpcaRealPct,
    usTbillPct,
    macroObserved: Boolean(indicators?.macro.available),
    treasuryObserved: Boolean(indicators?.tesouroDireto?.available && indicators.tesouroDireto.ipcaPlusRatePct !== null),
    usdObserved: Boolean(indicators?.usTreasury?.available),
  };
}

export function computeRequiredMonthlyContribution(params: {
  currentSaved: number;
  effectiveTarget: number;
  netAnnualReturnPct: number;
  months: number;
}): {
  requiredMonthly: number;
  zeroYieldMonthly: number;
  monthlyYieldSavings: number;
} {
  const safeMonths = Math.max(1, Math.round(params.months));
  const remainingRaw = Math.max(0, params.effectiveTarget - params.currentSaved);
  if (remainingRaw <= 0) {
    return {
      requiredMonthly: 0,
      zeroYieldMonthly: 0,
      monthlyYieldSavings: 0,
    };
  }

  const zeroYieldMonthly = remainingRaw / safeMonths;
  const monthlyRate =
    Math.pow(1 + Math.max(0, params.netAnnualReturnPct) / 100, 1 / 12) - 1;

  const futureValueOfCurrent =
    params.currentSaved * Math.pow(1 + monthlyRate, safeMonths);
  const shortfallAtMaturity = Math.max(
    0,
    params.effectiveTarget - futureValueOfCurrent,
  );

  if (shortfallAtMaturity <= 0) {
    return {
      requiredMonthly: 0,
      zeroYieldMonthly,
      monthlyYieldSavings: zeroYieldMonthly,
    };
  }

  const requiredMonthly =
    monthlyRate > 0.00001
      ? (shortfallAtMaturity * monthlyRate) /
        (Math.pow(1 + monthlyRate, safeMonths) - 1)
      : shortfallAtMaturity / safeMonths;

  return {
    requiredMonthly,
    zeroYieldMonthly,
    monthlyYieldSavings: Math.max(0, zeroYieldMonthly - requiredMonthly),
  };
}

export function simulateGoalWhatIf(params: {
  currentSaved: number;
  effectiveTarget: number;
  netAnnualReturnPct: number;
  monthlyContribution: number;
  monthsForContributionCalc: number;
}) {
  const monthlyRate =
    Math.pow(1 + Math.max(0, params.netAnnualReturnPct) / 100, 1 / 12) - 1;

  // 1) Given simulated monthlyContribution, how many months to reach effectiveTarget?
  let balance = Math.max(0, params.currentSaved);
  const contribution = Math.max(0, params.monthlyContribution);
  let estimatedMonths: number | null = null;

  if (balance >= params.effectiveTarget) {
    estimatedMonths = 0;
  } else if (contribution > 0 || monthlyRate > 0) {
    for (let m = 1; m <= 600; m += 1) {
      balance = balance * (1 + monthlyRate) + contribution;
      if (balance >= params.effectiveTarget) {
        estimatedMonths = m;
        break;
      }
    }
  }

  // 2) Given simulated monthsForContributionCalc, what monthly contribution is needed?
  const byHorizon = computeRequiredMonthlyContribution({
    currentSaved: params.currentSaved,
    effectiveTarget: params.effectiveTarget,
    netAnnualReturnPct: params.netAnnualReturnPct,
    months: params.monthsForContributionCalc,
  });

  return {
    estimatedMonths,
    requiredMonthlyForHorizon: byHorizon.requiredMonthly,
  };
}

function buildGoalRecommendation(params: {
  currency: "BRL" | "USD";
  category: GoalCategory;
  daysRemaining: number;
  monthsRemaining: number;
  rates: ReturnType<typeof extractGoalBenchmarkRates>;
}): GoalAllocationRecommendation {
  const { currency, category, daysRemaining, monthsRemaining, rates } = params;
  const horizon: GoalHorizonBucket =
    monthsRemaining <= 12
      ? "SHORT"
      : monthsRemaining <= 48
        ? "MEDIUM"
        : "LONG";
  const horizonLabel = GOAL_HORIZON_LABELS[horizon];

  if (currency === "USD") {
    const netAnnualReturnPct =
      horizon === "SHORT"
        ? Number((rates.usTbillPct * 0.85).toFixed(2))
        : Number((rates.usTbillPct * 0.85 + 1.4).toFixed(2));

    return {
      horizon,
      horizonLabel,
      strategyTitle: "Hedge Cambial USD • Preço Médio Mensal",
      recommendedMix:
        horizon === "SHORT"
          ? "100% Conta Global Remunerada / T-Bills Curtos (USD)"
          : "70% T-Bills / Renda Fixa USD + 30% ETFs Globais",
      rationale:
        "Para objetivos em dólar, faça compras fracionadas todo mês (preço médio cambial) em vez de travar o câmbio na véspera.",
      glidePathWarning:
        horizon === "LONG" && monthsRemaining <= 18
          ? "Faltam ≤ 18 meses: comece a migrar a fatia de ETFs para caixa/T-Bills em USD."
          : null,
      irRatePct: 15,
      taxNote: "Ganho de capital/rendimentos no exterior sujeitos a 15% anual (Lei 14.754).",
      netAnnualReturnPct,
      benchmarkLabel: `T-Bill US ${rates.usdObserved ? "de referência" : "hipotético"} ~${rates.usTbillPct.toFixed(2)}% a.a.`,
      cdbNetAnnualPct: null,
      lciEquivalentAnnualPct: null,
    };
  }

  const irRate = getRegressiveIrRate(daysRemaining);
  const irRatePct = Number((irRate * 100).toFixed(1));
  const cdb100NetAnnual = netFixedIncomeAnnualPct(rates.cdiPct, daysRemaining);
  const lci92Annual = rates.cdiPct * 0.92;

  if (horizon === "SHORT" || category === GoalCategory.EMERGENCY) {
    const useLci = category !== GoalCategory.EMERGENCY && daysRemaining >= 270 && lci92Annual > cdb100NetAnnual;
    const netAnnualReturnPct = Number(
      (useLci ? lci92Annual : cdb100NetAnnual).toFixed(2),
    );

    return {
      horizon,
      horizonLabel,
      strategyTitle:
        category === GoalCategory.EMERGENCY
          ? "Liquidez Imediata & Preservação"
          : "Curto prazo • Liquidez antes do vencimento",
      recommendedMix:
        category === GoalCategory.EMERGENCY
          ? "100% Tesouro Selic ou CDB Liquidez Diária (≥ 100% CDI)"
          : daysRemaining >= 270
            ? "LCI/LCA Isenta (≥ 92% CDI) casada com a data ou Tesouro Selic / CDB Diário"
            : "100% Tesouro Selic ou CDB Liquidez Diária (≥ 100% CDI)",
      rationale:
        category === GoalCategory.EMERGENCY
          ? "Reserva exige resgate em D+0/D+1 sem volatilidade. Evite papéis com carência ou risco de crédito."
          : `Em ${monthsRemaining} meses o IR sobre CDB/Selic é de ${irRatePct}%. Renda variável ou IPCA+ longo podem perder valor na marcação a mercado se precisar resgatar na data.`,
      glidePathWarning: null,
      irRatePct,
      taxNote:
        daysRemaining >= 270
          ? `IR regressivo de ${irRatePct}% no CDB (${cdb100NetAnnual.toFixed(2)}% líq.) vs. LCI/LCA isenta (${lci92Annual.toFixed(2)}% a 92% CDI).`
          : `O cenário usa CDB com IR de ${irRatePct}%. Confira a carência de cada produto.`,
      netAnnualReturnPct,
      benchmarkLabel: `CDI ${rates.macroObserved ? "estimado" : "hipotético"} ${rates.cdiPct.toFixed(2)}% a.a.`,
      cdbNetAnnualPct: Number(cdb100NetAnnual.toFixed(2)),
      lciEquivalentAnnualPct: Number(lci92Annual.toFixed(2)),
    };
  }

  if (horizon === "MEDIUM") {
    const ipcaNominalGross =
      ((1 + rates.ipcaPct / 100) * (1 + rates.tesouroIpcaRealPct / 100) - 1) *
      100;
    const ipcaNet = netFixedIncomeAnnualPct(ipcaNominalGross, daysRemaining);
    const cdb110Net = netFixedIncomeAnnualPct(rates.cdiPct * 1.1, daysRemaining);
    const blendNet = Number((0.65 * Math.max(cdb110Net, lci92Annual) + 0.35 * ipcaNet).toFixed(2));

    return {
      horizon,
      horizonLabel,
      strategyTitle: "Médio Prazo • Eficiência Tributária (IR 15%–17,5%)",
      recommendedMix:
        "65% CDB ≥ 110% CDI / LCI-LCA Isenta + 35% Tesouro IPCA+ ou Prefixado casado com o vencimento",
      rationale:
        "A partir de 2 anos o IR cai para a faixa mínima de 15%. Casar parte em IPCA+/Prefixado próximo à data da compra protege contra cortes futuros da Selic.",
      glidePathWarning:
        monthsRemaining <= 15
          ? "Faltam ≤ 15 meses: direcione novos aportes apenas para pós-fixado líquido (Selic/CDI) para evitar oscilação até a compra."
          : null,
      irRatePct,
      taxNote: `Alíquota regressiva de ${irRatePct}% sobre CDB/Tesouro; LCI/LCA isentas seguem competitivas acima de 85% do CDI.`,
      netAnnualReturnPct: blendNet,
      benchmarkLabel: `CDI ${rates.macroObserved ? "estimado" : "hipotético"} ${rates.cdiPct.toFixed(2)}% • IPCA+${rates.tesouroIpcaRealPct.toFixed(1)}% ${rates.treasuryObserved ? "de referência" : "hipotético"}`,
      cdbNetAnnualPct: Number(cdb110Net.toFixed(2)),
      lciEquivalentAnnualPct: Number(lci92Annual.toFixed(2)),
    };
  }

  // LONG (> 48m)
  const ipcaNominalGross =
    ((1 + rates.ipcaPct / 100) * (1 + rates.tesouroIpcaRealPct / 100) - 1) * 100;
  const ipcaNet = netFixedIncomeAnnualPct(ipcaNominalGross, daysRemaining);
  const cdiNet = netFixedIncomeAnnualPct(rates.cdiPct, daysRemaining);
  const equityExpectedNet = netFixedIncomeAnnualPct(ipcaNominalGross, daysRemaining) + 1.5;
  const blendNet = Number(
    (0.45 * ipcaNet + 0.25 * cdiNet + 0.3 * equityExpectedNet).toFixed(2),
  );

  return {
    horizon,
    horizonLabel,
    strategyTitle: "Longo Prazo • Acúmulo Real (IPCA+) & Crescimento",
    recommendedMix:
      "45% Tesouro IPCA+ (Juro Real) + 25% Pós-Fixado (CDI) + 30% Crescimento (Ações / FIIs / Exterior)",
    rationale:
      "Horizonte acima de 4 anos permite capturar juros reais compostos e prêmio de risco em ações/exterior com IR mínimo de 15%.",
    glidePathWarning:
      "Regra do Glide Path: ao atingir 18 meses do objetivo, trave os ganhos migrando a parcela de ações/IPCA+ longo para Selic/CDI.",
    irRatePct: 15,
    taxNote: "Faixa mínima de IR (15%) para renda fixa acima de 720 dias.",
    netAnnualReturnPct: blendNet,
    benchmarkLabel: `IPCA+${rates.tesouroIpcaRealPct.toFixed(1)}% ${rates.treasuryObserved ? "de referência" : "hipotético"} • CDI ${rates.cdiPct.toFixed(2)}%`,
    cdbNetAnnualPct: Number((netFixedIncomeAnnualPct(rates.cdiPct, daysRemaining)).toFixed(2)),
    lciEquivalentAnnualPct: Number(lci92Annual.toFixed(2)),
  };
}

export function evaluateFinancialGoal(params: {
  goal: FinancialGoalInput;
  usdBrlRate: number | null;
  indicators: AllMarketIndicators | null;
  now?: Date;
}): EvaluatedGoal {
  const { goal, usdBrlRate, indicators, now = new Date() } = params;
  const rates = extractGoalBenchmarkRates(indicators);

  const downPaymentPct =
    goal.downPaymentPct && goal.downPaymentPct > 0 && goal.downPaymentPct < 100
      ? goal.downPaymentPct
      : null;
  const fundingRatio = downPaymentPct ? downPaymentPct / 100 : 1;
  const baseTargetAmount = goal.targetAmount * fundingRatio;

  const targetDate = new Date(goal.targetDateIso);
  const daysRemaining = Math.max(
    0,
    Math.ceil((targetDate.getTime() - now.getTime()) / 86_400_000),
  );
  const overdue = targetDate < now;
  const monthsRemaining = overdue ? 0 : Math.max(1, Math.ceil(daysRemaining / 30.4375));

  const inflationAnnualPct = goal.adjustForInflation
    ? goal.currency === "USD"
      ? 2.5
      : rates.ipcaPct
    : 0;
  const effectiveTargetAmount =
    inflationAnnualPct > 0
      ? baseTargetAmount * Math.pow(1 + inflationAnnualPct / 100, daysRemaining / 365)
      : baseTargetAmount;

  const valuationMissing = goal.assetLinks.some((link) => link.valuationMissing ||
    (link.currency !== goal.currency && link.totalValueNative > 0 && !usdBrlRate));
  const assetLinks = goal.assetLinks.map((link) => {
    const rawAllocatedNative =
      link.totalValueNative * (Math.min(100, Math.max(0, link.allocationPct)) / 100);
    const allocatedValueInGoalCurrency = convertCurrency(
      rawAllocatedNative,
      link.currency,
      goal.currency,
      usdBrlRate,
    );
    const allocatedValueBrl = convertCurrency(
      rawAllocatedNative,
      link.currency,
      "BRL",
      usdBrlRate,
    );

    return {
      ...link,
      allocatedValueInGoalCurrency,
      allocatedValueBrl,
    };
  });

  const linkedAssetsAmount = assetLinks.reduce(
    (sum, item) => sum + item.allocatedValueInGoalCurrency,
    0,
  );
  const currentSavedAmount = Math.max(0, goal.manualSavedAmount) + linkedAssetsAmount;

  const recommendation = buildGoalRecommendation({
    currency: goal.currency,
    category: goal.category,
    daysRemaining,
    monthsRemaining,
    rates,
  });

  const { requiredMonthly, zeroYieldMonthly, monthlyYieldSavings } =
    overdue ? { requiredMonthly: 0, zeroYieldMonthly: 0, monthlyYieldSavings: 0 } : computeRequiredMonthlyContribution({
      currentSaved: currentSavedAmount,
      effectiveTarget: effectiveTargetAmount,
      netAnnualReturnPct: recommendation.netAnnualReturnPct,
      months: monthsRemaining,
    });

  const remainingAmount = Math.max(0, effectiveTargetAmount - currentSavedAmount);
  const progressPct =
    effectiveTargetAmount > 0
      ? Math.min(100, (currentSavedAmount / effectiveTargetAmount) * 100)
      : 100;

  let status: GoalStatus = "ON_TRACK";
  if (remainingAmount <= 0.01) {
    status = "COMPLETED";
  } else if (overdue) {
    status = "OVERDUE";
  } else if (
    goal.monthlyContributionPlan !== null &&
    goal.monthlyContributionPlan > 0
  ) {
    if (goal.monthlyContributionPlan >= requiredMonthly * 0.95) {
      status = "ON_TRACK";
    } else if (goal.monthlyContributionPlan >= requiredMonthly * 0.65) {
      status = "ATTENTION";
    } else {
      status = "BEHIND";
    }
  } else if (requiredMonthly > 0.01) {
    status = "ATTENTION";
  }

  const currentSavedBrl = convertCurrency(
    currentSavedAmount,
    goal.currency,
    "BRL",
    usdBrlRate,
  );
  const effectiveTargetBrl = convertCurrency(
    effectiveTargetAmount,
    goal.currency,
    "BRL",
    usdBrlRate,
  );
  const requiredMonthlyBrl = convertCurrency(
    requiredMonthly,
    goal.currency,
    "BRL",
    usdBrlRate,
  );

  return {
    id: goal.id,
    name: goal.name,
    category: goal.category,
    categoryLabel: GOAL_CATEGORY_LABELS[goal.category],
    currency: goal.currency,
    fullAssetTargetAmount: goal.targetAmount,
    downPaymentPct,
    baseTargetAmount,
    effectiveTargetAmount,
    adjustForInflation: goal.adjustForInflation,
    inflationAnnualPct,
    manualSavedAmount: goal.manualSavedAmount,
    linkedAssetsAmount,
    currentSavedAmount,
    currentSavedBrl,
    effectiveTargetBrl,
    remainingAmount,
    progressPct,
    targetDateIso: goal.targetDateIso,
    daysRemaining,
    monthsRemaining,
    monthlyContributionPlan: goal.monthlyContributionPlan,
    requiredMonthlyContribution: requiredMonthly,
    requiredMonthlyBrl,
    zeroYieldMonthlyContribution: zeroYieldMonthly,
    monthlyYieldSavings,
    status,
    valuationMissing,
    notes: goal.notes,
    assetLinks,
    recommendation,
  };
}

export function evaluateGoalsOverview(params: {
  goals: FinancialGoalInput[];
  totalPortfolioBrl: number;
  estimatedMonthlySurplusBrl: number | null;
  usdBrlRate: number | null;
  indicators: AllMarketIndicators | null;
  now?: Date;
  portfolioValuationMissing?: boolean;
}): GoalsOverviewResult {
  const ratesUsed = extractGoalBenchmarkRates(params.indicators);
  const evaluated = params.goals
    .map((goal) =>
      evaluateFinancialGoal({
        goal,
        usdBrlRate: params.usdBrlRate,
        indicators: params.indicators,
        now: params.now,
      }),
    )
    .sort((a, b) => a.targetDateIso.localeCompare(b.targetDateIso));

  const totalSavedBrl = evaluated.reduce((sum, g) => sum + g.currentSavedBrl, 0);
  const totalTargetBrl = evaluated.reduce(
    (sum, g) => sum + g.effectiveTargetBrl,
    0,
  );
  const overallProgressPct =
    totalTargetBrl > 0 ? Math.min(100, (totalSavedBrl / totalTargetBrl) * 100) : 0;

  const totalRequiredMonthlyBrl = evaluated.reduce(
    (sum, g) => sum + g.requiredMonthlyBrl,
    0,
  );

  // Sum unique earmarked BRL by assetId (avoid double counting if same asset linked cleanly <= 100%)
  const earmarkedByAssetId = new Map<string, number>();
  for (const g of evaluated) {
    for (const link of g.assetLinks) {
      earmarkedByAssetId.set(
        link.assetId,
        (earmarkedByAssetId.get(link.assetId) ?? 0) + link.allocatedValueBrl,
      );
    }
  }
  const earmarkedPortfolioBrl = Math.min(
    params.totalPortfolioBrl,
    Array.from(earmarkedByAssetId.values()).reduce((sum, v) => sum + v, 0),
  );
  const freePortfolioBrl = Math.max(
    0,
    params.totalPortfolioBrl - earmarkedPortfolioBrl,
  );

  const ratesMissing = Boolean(params.portfolioValuationMissing) || evaluated.some((goal) =>
    goal.valuationMissing || (!params.usdBrlRate && (goal.currency === "USD" ||
      goal.assetLinks.some((asset) => asset.currency === "USD" && asset.totalValueNative > 0))));
  const cashflowFeasible = ratesMissing || params.estimatedMonthlySurplusBrl === null
    ? null
    : params.estimatedMonthlySurplusBrl >= totalRequiredMonthlyBrl;

  return {
    goals: evaluated,
    totalSavedBrl,
    totalTargetBrl,
    overallProgressPct,
    totalRequiredMonthlyBrl,
    estimatedMonthlySurplusBrl: params.estimatedMonthlySurplusBrl === null
      ? null : Math.max(0, params.estimatedMonthlySurplusBrl),
    cashflowFeasible,
    earmarkedPortfolioBrl,
    freePortfolioBrl,
    ratesMissing,
    ratesUsed,
  };
}

/** Scenario in BRL with one shared monthly budget, applied in priority order. */
export function compareGoalPriorities(
  goals: ReadonlyArray<Pick<EvaluatedGoal, "id" | "currentSavedBrl" | "effectiveTargetBrl">>,
  monthlyBudgetBrl: number,
) {
  const cents = (amount: number) => Math.max(0, Math.round(amount * 100));
  const budget = Number.isFinite(monthlyBudgetBrl) && monthlyBudgetBrl <= 1_000_000_000 ? cents(monthlyBudgetBrl) : 0;
  let monthsElapsed = 0;
  let usedThisMonth = 0;

  return goals.map((goal) => {
    const shortfall = Math.max(0, cents(goal.effectiveTargetBrl) - cents(goal.currentSavedBrl));
    if (shortfall === 0) return { id: goal.id, completionMonth: 0 };
    if (budget <= 0) return { id: goal.id, completionMonth: null };

    const required = usedThisMonth + shortfall;
    const completionMonth = monthsElapsed + Math.ceil(required / budget);
    monthsElapsed += Math.floor(required / budget);
    usedThisMonth = required % budget;
    return { id: goal.id, completionMonth };
  });
}
