import { AccountType, AssetClass, TransactionType } from "@prisma/client";
import { toNumber, type NumericLike } from "@/lib/engines/classifier";

export type RecommendationType =
  | "REBALANCE"
  | "EMERGENCY_FUND"
  | "IDLE_CASH"
  | "BUDGET_ALERT";

export type RecommendationSeverity = "critical" | "warning" | "info" | "success";

export type EmergencyFundStatus = "CRITICAL" | "BUILDING" | "ADEQUATE";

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
  usdBrlRate: number;
  referenceDate?: Date;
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
  monthsCovered: number;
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

function convertToBrl(amount: number, currency: string, usdBrlRate: number): number {
  if (currency.toUpperCase() === "USD") {
    return amount * usdBrlRate;
  }
  return amount;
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
      referenceDate.getUTCMonth() - 2,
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
      tx.date > referenceDate
    ) {
      continue;
    }

    const key = getMonthKey(tx.date);
    const current = expensesByMonth.get(key) ?? 0;
    expensesByMonth.set(key, current + Math.abs(toNumber(tx.amount)));
  }

  if (expensesByMonth.size === 0) {
    return 0;
  }

  const totalExpenses = Array.from(expensesByMonth.values()).reduce(
    (sum, val) => sum + val,
    0,
  );
  return totalExpenses / Math.min(3, expensesByMonth.size);
}

/**
 * Pure deterministic advisor engine analyzing allocation targets, emergency fund coverage,
 * idle checking cash, and monthly category budget limits.
 */
export function generateRecommendations(input: AdvisorInput): AdvisorOutput {
  const referenceDate = input.referenceDate ?? new Date();
  const usdBrlRate = input.usdBrlRate > 0 ? input.usdBrlRate : 5.7;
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
  const liquidReserveBrl = liquidAssetsBrl + checkingTotalBrl;
  const monthsCovered =
    monthlyAverageExpensesBrl > 0
      ? liquidReserveBrl / monthlyAverageExpensesBrl
      : liquidReserveBrl > 0
        ? 12
        : 0;

  const emergencyStatus: EmergencyFundStatus =
    monthsCovered < 3
      ? "CRITICAL"
      : monthsCovered < 6
        ? "BUILDING"
        : "ADEQUATE";

  if (emergencyStatus === "CRITICAL") {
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
  if (monthlyAverageExpensesBrl > 0 && checkingTotalBrl > idleCashThreshold) {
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
        actionHref: "/transacoes",
      });
    } else if (usageRatio >= 0.8) {
      recommendations.push({
        id: `budget-warning-${limit.category}`,
        type: "BUDGET_ALERT",
        severity: "warning",
        title: `Atenção ao orçamento de ${limit.category}`,
        description: `Você já utilizou ${usagePct.toFixed(0)}% (${formatBrl(spent)}) do limite mensal de ${formatBrl(monthlyLimit)}.`,
        actionLabel: "Ver transações",
        actionHref: "/transacoes",
      });
    }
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
