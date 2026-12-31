import { createHash } from "node:crypto";

const STANDARD_CATEGORIES = new Set([
  "Alimentação",
  "Delivery",
  "Mercado",
  "Transporte",
  "Moradia",
  "Saúde",
  "Educação",
  "Lazer",
  "Assinaturas",
  "Compras",
  "Viagem",
  "Investimentos",
  "Salário",
  "Renda Extra",
  "Reembolso",
  "Transferência",
  "Outros",
]);

/** A categoria digitada pode conter texto privado. O provedor só recebe rótulos fixos. */
export function externalCategory(category: string): string {
  return STANDARD_CATEGORIES.has(category) ? category : "Outras categorias";
}

export function clearCfoPayload(metrics: {
  transactionCount: number;
  incomeBrl: number;
  expenseBrl: number;
  fixedExpenseBrl: number;
  variableExpenseBrl: number;
  expenseDeltaVs3mPct: number | null;
  topCategories: ReadonlyArray<{ category: string; totalBrl: number }>;
}) {
  const categories = new Map<string, number>();
  for (const entry of metrics.topCategories) {
    const label = externalCategory(entry.category);
    categories.set(label, (categories.get(label) ?? 0) + Math.round(entry.totalBrl * 100));
  }

  return {
    transactionCount: metrics.transactionCount,
    incomeBrl: metrics.incomeBrl,
    expenseBrl: metrics.expenseBrl,
    fixedExpenseBrl: metrics.fixedExpenseBrl,
    variableExpenseBrl: metrics.variableExpenseBrl,
    expenseDeltaVs3mPct: metrics.expenseDeltaVs3mPct,
    topCategories: Array.from(categories, ([category, cents]) => ({
      category,
      totalBrl: cents / 100,
    })),
  };
}

export function clearLeakPayload(data: {
  totalEstimatedAnnualImpactBrl: number;
  findings: ReadonlyArray<{ kind: string; estimatedAnnualImpactBrl: number }>;
}) {
  return {
    totalEstimatedAnnualImpactBrl: data.totalEstimatedAnnualImpactBrl,
    findings: data.findings.slice(0, 12).map((item) => ({
      kind: item.kind,
      estimatedAnnualImpactBrl: item.estimatedAnnualImpactBrl,
    })),
  };
}

interface FinancialRevisionRow {
  id: string;
  date: Date;
  period: string;
  amountBrl: number;
  type: string;
  category: string;
  description: string;
  isRecurring: boolean;
  recurrenceType: string;
}

export function financialRevision(
  rows: readonly FinancialRevisionRow[],
  pending: number,
  scope: string,
): string {
  const selected = [...rows].sort((a, b) => a.id.localeCompare(b.id)).map((row) => [
    row.id,
    row.date.toISOString(),
    row.period,
    row.amountBrl,
    row.type,
    row.category,
    row.description,
    row.isRecurring,
    row.recurrenceType,
  ]);
  return createHash("sha256").update(JSON.stringify([scope, pending, selected])).digest("hex");
}

export function readFinancialRevision(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null || !("financialRevision" in value)) {
    return undefined;
  }
  return typeof value.financialRevision === "string" ? value.financialRevision : undefined;
}
