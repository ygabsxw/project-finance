import { AccountType, AssetClass, TransactionType } from "@prisma/client";
import { inBrl, toNumber, type NumericLike } from "@/lib/money";
import type { AllMarketIndicators } from "@/lib/integrations/macro-onchain";

export type RecommendationType =
  | "REBALANCE"
  | "EMERGENCY_FUND"
  | "IDLE_CASH"
  | "BUDGET_ALERT"
  | "MACRO_REAL_RATE"
  | "CRYPTO_CYCLE";

export type RecommendationSeverity = "critical" | "warning" | "info" | "success";

export type EmergencyFundStatus = "INSUFFICIENT" | "CRITICAL" | "BUILDING" | "ADEQUATE";

export interface Recommendation {
  id: string;
  type: RecommendationType;
  severity: RecommendationSeverity;
  title: string;
  description: string;
  actionLabel: string;
  actionHref: string;
}

export interface AdvisorAccountInput {
  id: string;
  name: string;
  institution: string;
  type: AccountType;
  balance: NumericLike;
  currency: string;
}

export interface AdvisorAssetInput {
  id: string;
  symbol: string;
  name: string;
  assetClass: AssetClass;
  quantity: NumericLike;
  currentPrice: NumericLike;
  currency: string;
  isLiquid: boolean;
}

export interface AdvisorAllocationTargetInput {
  assetClass: AssetClass;
  targetPercentage: NumericLike;
}

export interface AdvisorBudgetLimitInput {
  category: string;
  monthlyLimit: NumericLike;
}

export interface AdvisorTransactionInput {
  date: Date;
  amount: NumericLike;
  type: TransactionType;
  category: string;
  isInternalTransfer: boolean;
}

export interface AdvisorInput {
  accounts: AdvisorAccountInput[];
  assets: AdvisorAssetInput[];
  allocationTargets: AdvisorAllocationTargetInput[];
  budgetLimits: AdvisorBudgetLimitInput[];
  transactions: AdvisorTransactionInput[];
  usdBrlRate: number | null;
  referenceDate?: Date;
  incomplete?: boolean;
  obligationsBrl?: number;
  committedBrl?: number;
  indicators?: AllMarketIndicators | null;
}

export interface AllocationBreakdownItem {
  assetClass: AssetClass;
  currentValueBrl: number;
  currentPercentage: number;
  targetPercentage: number;
  deltaPercentage: number;
}

export interface EmergencyFundSummary {
  liquidReserveBrl: number;
  monthlyAverageExpensesBrl: number;
  monthsCovered: number | null;
  status: EmergencyFundStatus;
}

export interface AdvisorOutput {
  recommendations: Recommendation[];
  emergencyFund: EmergencyFundSummary;
  allocationBreakdown: AllocationBreakdownItem[];
  monthlyAverageExpensesBrl: number;
  checkingTotalBrl: number;
  totalPortfolioBrl: number;
}

const ASSET_CLASS_LABELS: Record<AssetClass, string> = {
  FIXED_INCOME: "Renda Fixa",
  BR_STOCK: "Ações BR",
  FII: "Fundos Imobiliários (FIIs)",
  US_STOCK: "Exterior (EUA)",
  CRYPTO: "Criptomoedas",
  CASH: "Caixa",
};

const SEVERITY_RANK: Record<RecommendationSeverity, number> = {
  critical: 0,
  warning: 1,
  info: 2,
  success: 3,
};

function convertToBrl(amount: number, currency: string, usdBrlRate: number | null): number {
  return inBrl(amount, currency, usdBrlRate) ?? 0;
}

function formatBrl(value: number): string {
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function getMonthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function computeMonthlyAverageExpenses(
  transactions: AdvisorTransactionInput[],
  referenceDate: Date,
): number {
  const threeMonthsAgo = new Date(
    Date.UTC(
      referenceDate.getUTCFullYear(),
      referenceDate.getUTCMonth() - 3,
      1,
      0,
      0,
      0,
      0,
    ),
  );

  const expensesByMonth = new Map<string, number>();

  for (const tx of transactions) {
    if (
      tx.type !== TransactionType.EXPENSE ||
      tx.isInternalTransfer ||
      tx.date < threeMonthsAgo ||
      tx.date >= new Date(Date.UTC(referenceDate.getUTCFullYear(),referenceDate.getUTCMonth(),1))
    ) {
      continue;
    }

    const key = getMonthKey(tx.date);
    const current = expensesByMonth.get(key) ?? 0;
    expensesByMonth.set(key, current + Math.abs(toNumber(tx.amount)));
  }

  if (expensesByMonth.size !== 3) {
    return 0;
  }

  const totalExpenses = Array.from(expensesByMonth.values()).reduce(
    (sum, val) => sum + val,
    0,
  );
  return totalExpenses / 3;
}

/**
 * Pure deterministic advisor engine analyzing allocation targets, emergency fund coverage,
 * idle checking cash, and monthly category budget limits.
 */
export function generateRecommendations(input: AdvisorInput): AdvisorOutput {
  const referenceDate = input.referenceDate ?? new Date();
  const { usdBrlRate } = input;
  const incomplete = input.incomplete || [...input.accounts, ...input.assets].some(
    item => inBrl(1, item.currency, usdBrlRate) === null,
  );
  const recommendations: Recommendation[] = [];

  // 1. Checking cash and portfolio value by AssetClass
  const checkingTotalBrl = input.accounts
    .filter((acc) => acc.type === AccountType.CHECKING)
    .reduce((sum, acc) => {
      const bal = Math.max(0, toNumber(acc.balance));
      return sum + convertToBrl(bal, acc.currency, usdBrlRate);
    }, 0);

  const classTotals = new Map<AssetClass, number>();
  for (const assetClass of Object.values(AssetClass)) {
    classTotals.set(assetClass, 0);
  }
  classTotals.set(AssetClass.CASH, checkingTotalBrl);

  let liquidAssetsBrl = 0;

  for (const asset of input.assets) {
    const positionValue =
      toNumber(asset.quantity) * toNumber(asset.currentPrice);
    const valueBrl = Math.max(
      0,
      convertToBrl(positionValue, asset.currency, usdBrlRate),
    );

    classTotals.set(
      asset.assetClass,
      (classTotals.get(asset.assetClass) ?? 0) + valueBrl,
    );

    if (asset.isLiquid) {
      liquidAssetsBrl += valueBrl;
    }
  }

  const totalPortfolioBrl = Array.from(classTotals.values()).reduce(
    (sum, val) => sum + val,
    0,
  );

  const targetByClass = new Map<AssetClass, number>();
  for (const target of input.allocationTargets) {
    targetByClass.set(target.assetClass, toNumber(target.targetPercentage));
  }

  const allocationBreakdown: AllocationBreakdownItem[] = Object.values(
    AssetClass,
  ).map((assetClass) => {
    const currentValueBrl = classTotals.get(assetClass) ?? 0;
    const currentPercentage =
      totalPortfolioBrl > 0 ? (currentValueBrl / totalPortfolioBrl) * 100 : 0;
    const targetPercentage = targetByClass.get(assetClass) ?? 0;
    const deltaPercentage = targetPercentage - currentPercentage;

    return {
      assetClass,
      currentValueBrl,
      currentPercentage,
      targetPercentage,
      deltaPercentage,
    };
  });

  // Rebalance recommendation for the most underweight class (> 2% deficit)
  if (totalPortfolioBrl > 0 && allocationBreakdown.length > 0) {
    const mostUnderweight = [...allocationBreakdown].sort(
      (a, b) => b.deltaPercentage - a.deltaPercentage,
    )[0];

    if (mostUnderweight && mostUnderweight.deltaPercentage > 2) {
      const targetValueBrl =
        (mostUnderweight.targetPercentage / 100) * totalPortfolioBrl;
      const deficitBrl = Math.max(
        0,
        targetValueBrl - mostUnderweight.currentValueBrl,
      );
      const label = ASSET_CLASS_LABELS[mostUnderweight.assetClass];

      recommendations.push({
        id: `rebalance-${mostUnderweight.assetClass.toLowerCase()}`,
        type: "REBALANCE",
        severity: mostUnderweight.deltaPercentage > 8 ? "warning" : "info",
        title: `Direcione o próximo aporte para ${label}`,
        description: `${label} está em ${mostUnderweight.currentPercentage.toFixed(1)}% da carteira frente à meta de ${mostUnderweight.targetPercentage.toFixed(1)}% (déficit de ${formatBrl(deficitBrl)}).`,
        actionLabel: "Ver carteira e metas",
        actionHref: "/investimentos",
      });
    }
  }

  // 2. Emergency Fund thermometer
  const monthlyAverageExpensesBrl = computeMonthlyAverageExpenses(
    input.transactions,
    referenceDate,
  );
  const liquidReserveBrl = Math.max(0, liquidAssetsBrl + checkingTotalBrl - (input.obligationsBrl ?? 0) - (input.committedBrl ?? 0));
  const monthsCovered =
    !incomplete && monthlyAverageExpensesBrl > 0
      ? liquidReserveBrl / monthlyAverageExpensesBrl
      : null;

  const emergencyStatus: EmergencyFundStatus =
    monthsCovered === null ? "INSUFFICIENT" : monthsCovered < 3
      ? "CRITICAL"
      : monthsCovered < 6
        ? "BUILDING"
        : "ADEQUATE";

  if (monthsCovered === null) {
    recommendations.length = 0;
  } else if (emergencyStatus === "CRITICAL") {
    recommendations.push({
      id: "emergency-fund-critical",
      type: "EMERGENCY_FUND",
      severity: "critical",
      title: "Reserva de emergência em nível crítico",
      description: `Seus ativos líquidos (${formatBrl(liquidReserveBrl)}) cobrem ${monthsCovered.toFixed(1)} meses de despesas médias (${formatBrl(monthlyAverageExpensesBrl)}/mês). Priorize atingir ao menos 6 meses.`,
      actionLabel: "Reforçar liquidez",
      actionHref: "/investimentos",
    });
  } else if (emergencyStatus === "BUILDING") {
    recommendations.push({
      id: "emergency-fund-building",
      type: "EMERGENCY_FUND",
      severity: "warning",
      title: "Reserva de emergência em construção",
      description: `Você possui ${monthsCovered.toFixed(1)} meses de cobertura líquida (${formatBrl(liquidReserveBrl)}). Faltam ${(6 - monthsCovered).toFixed(1)} meses para atingir o patamar ideal de 6 meses.`,
      actionLabel: "Acompanhar reserva",
      actionHref: "/investimentos",
    });
  } else {
    recommendations.push({
      id: "emergency-fund-adequate",
      type: "EMERGENCY_FUND",
      severity: "success",
      title: "Reserva de emergência adequada",
      description: `Sua liquidez imediata (${formatBrl(liquidReserveBrl)}) cobre ${monthsCovered.toFixed(1)} meses de despesas médias, dentro da faixa segura (>= 6 meses).`,
      actionLabel: "Ver distribuição",
      actionHref: "/investimentos",
    });
  }

  // 3. Idle cash alert (> 1.5x average monthly expenses)
  const idleCashThreshold = 1.5 * monthlyAverageExpensesBrl;
  if (monthsCovered !== null && checkingTotalBrl > idleCashThreshold && !input.obligationsBrl && !input.committedBrl) {
    const excessCash = checkingTotalBrl - idleCashThreshold;
    recommendations.push({
      id: "idle-cash-alert",
      type: "IDLE_CASH",
      severity: "warning",
      title: "Caixa parado em conta corrente",
      description: `Você mantém ${formatBrl(checkingTotalBrl)} sem rendimento em conta corrente (acima de 1,5x sua despesa média mensal). Considere mover ${formatBrl(excessCash)} para liquidez diária.`,
      actionLabel: "Otimizar caixa",
      actionHref: "/investimentos",
    });
  }

  // 4. Current-month budget alerts (>= 80% and > 100%)
  const currentMonthKey = getMonthKey(referenceDate);
  const currentMonthCategoryExpenses = new Map<string, number>();

  for (const tx of input.transactions) {
    if (
      tx.type !== TransactionType.EXPENSE ||
      tx.isInternalTransfer ||
      getMonthKey(tx.date) !== currentMonthKey
    ) {
      continue;
    }

    const prev = currentMonthCategoryExpenses.get(tx.category) ?? 0;
    currentMonthCategoryExpenses.set(
      tx.category,
      prev + Math.abs(toNumber(tx.amount)),
    );
  }

  for (const limit of input.budgetLimits) {
    const monthlyLimit = toNumber(limit.monthlyLimit);
    if (monthlyLimit <= 0) {
      continue;
    }

    const spent = currentMonthCategoryExpenses.get(limit.category) ?? 0;
    const usageRatio = spent / monthlyLimit;
    const usagePct = usageRatio * 100;

    if (usageRatio > 1) {
      recommendations.push({
        id: `budget-exceeded-${limit.category}`,
        type: "BUDGET_ALERT",
        severity: "critical",
        title: `Orçamento estourado em ${limit.category}`,
        description: `Gasto atual de ${formatBrl(spent)} atingiu ${usagePct.toFixed(0)}% do teto mensal de ${formatBrl(monthlyLimit)}.`,
        actionLabel: "Revisar gastos",
        actionHref: `/transacoes?personal=1&type=EXPENSE&month=${currentMonthKey}&category=${encodeURIComponent(limit.category)}`,
      });
    } else if (usageRatio >= 0.8) {
      recommendations.push({
        id: `budget-warning-${limit.category}`,
        type: "BUDGET_ALERT",
        severity: "warning",
        title: `Atenção ao orçamento de ${limit.category}`,
        description: `Você já utilizou ${usagePct.toFixed(0)}% (${formatBrl(spent)}) do limite mensal de ${formatBrl(monthlyLimit)}.`,
        actionLabel: "Ver transações",
        actionHref: `/transacoes?personal=1&type=EXPENSE&month=${currentMonthKey}&category=${encodeURIComponent(limit.category)}`,
      });
    }
  }

  // 5. Macro real rate context (Selic vs IPCA 12m)
  const macro = input.indicators?.macro;
  if (macro?.available && Number.isFinite(macro.realInterestRatePct)) {
    const selicLabel = `${macro.selicMetaPct.toFixed(2)}%`;
    const ipcaLabel = `${macro.ipca12mPct.toFixed(2)}%`;

    if (macro.realInterestRatePct >= 5) {
      recommendations.push({
        id: "macro-real-rate-high",
        type: "MACRO_REAL_RATE",
        severity: "info",
        title: `Juro real elevado no Brasil (${macro.realInterestRatePct.toFixed(2)}% a.a.)`,
        description: `Com Selic em ${selicLabel} e IPCA 12m em ${ipcaLabel}, títulos Pós-Fixados e IPCA+ oferecem retorno real atrativo para caixa e Renda Fixa.`,
        actionLabel: "Ver Renda Fixa",
        actionHref: "/investimentos",
      });
    } else if (macro.realInterestRatePct < 2.5) {
      recommendations.push({
        id: "macro-real-rate-low",
        type: "MACRO_REAL_RATE",
        severity: "warning",
        title: `Juro real comprimido (${macro.realInterestRatePct.toFixed(2)}% a.a.)`,
        description: `Selic (${selicLabel}) próxima ao IPCA (${ipcaLabel}) reduz o ganho real de liquidez parada; avalie diversificação gradual em ativos reais e exterior.`,
        actionLabel: "Analisar carteira",
        actionHref: "/investimentos",
      });
    }
  }

  // 6. Bitcoin / Crypto cycle signal (Mayer Multiple + On-chain + Fear & Greed)
  const mayer = input.indicators?.mayer;
  const fg = input.indicators?.fearAndGreed;
  const onChain = input.indicators?.onChain;
  if (mayer?.available && mayer.mayerMultiple !== null) {
    const fgNote =
      fg?.available && fg.value !== null
        ? ` Fear & Greed em ${fg.value}/100 (${fg.classification ?? "Neutro"}).`
        : "";
    const mvrvNote =
      onChain?.available && onChain.mvrv !== null
        ? ` MVRV on-chain em ${onChain.mvrv.toFixed(2)}.`
        : "";

    if (mayer.mayerMultiple < 0.8) {
      recommendations.push({
        id: "crypto-cycle-discount",
        type: "CRYPTO_CYCLE",
        severity: "success",
        title: `Bitcoin em zona histórica de desconto (Mayer ${mayer.mayerMultiple.toFixed(2)})`,
        description: `BTC negocia abaixo de 0,8x a média de 200 dias.${fgNote}${mvrvNote} Cenário favorável para acelerar DCA com reserva em USDC.`,
        actionLabel: "Abrir Análise Cripto",
        actionHref: "/analise-cripto",
      });
    } else if (mayer.mayerMultiple > 2.4) {
      recommendations.push({
        id: "crypto-cycle-euphoria",
        type: "CRYPTO_CYCLE",
        severity: "warning",
        title: `Sinal de euforia no Bitcoin (Mayer ${mayer.mayerMultiple.toFixed(2)})`,
        description: `BTC acima de 2,4x a média de 200 dias.${fgNote}${mvrvNote} Considere respeitar as bandas de ±5% e realizar lucros parciais para USDC.`,
        actionLabel: "Revisar bandas cripto",
        actionHref: "/analise-cripto",
      });
    } else if (fg?.available && fg.value !== null && fg.value <= 25) {
      recommendations.push({
        id: "crypto-cycle-extreme-fear",
        type: "CRYPTO_CYCLE",
        severity: "info",
        title: `Medo Extremo no mercado cripto (${fg.value}/100)`,
        description: `Múltiplo de Mayer em ${mayer.mayerMultiple.toFixed(2)}.${mvrvNote} Sentimento de pânico favorece aportes disciplinados se cripto estiver abaixo da meta.`,
        actionLabel: "Ver indicadores cripto",
        actionHref: "/analise-cripto",
      });
    }
  }

  if (incomplete) recommendations.length = 0;
  else if (monthsCovered === null) {
    const alerts = recommendations.filter(item => item.type === "BUDGET_ALERT");
    recommendations.splice(0, recommendations.length, ...alerts);
  }
  recommendations.sort(
    (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity],
  );

  return {
    recommendations,
    emergencyFund: {
      liquidReserveBrl,
      monthlyAverageExpensesBrl,
      monthsCovered,
      status: emergencyStatus,
    },
    allocationBreakdown,
    monthlyAverageExpensesBrl,
    checkingTotalBrl,
    totalPortfolioBrl,
  };
}
