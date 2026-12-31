import {
  AssetClass,
  Prisma,
  RecurrenceType,
  TransactionType,
} from "@prisma/client";
import YahooFinance from "yahoo-finance2";
import { z } from "zod";
import { generateStructuredWithFallback, getCandidateModels } from "@/lib/ai/provider";
import { loadCurrentAllocation } from "@/lib/ai/portfolio-allocation";
import { clearCfoPayload, clearLeakPayload, financialRevision, readFinancialRevision } from "@/lib/ai/projections";
import { sanitizeTextForAi } from "@/lib/ai/sanitizer";
import { toNumber } from "@/lib/money";
import { personalLedger } from "@/lib/ledger";
import { fetchAssetFundamentals, fetchCryptoAssetScore } from "@/lib/engines/quant";
import { ASSET_CLASS_LABELS } from "@/lib/format";
import { getAllMarketIndicators } from "@/lib/integrations/macro-onchain";
import { prisma } from "@/lib/prisma";

const yahooFinance = new YahooFinance({
  suppressNotices: ["yahooSurvey"],
});

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const NEWS_TRADFI_CACHE_KEY = "NEWS:PORTFOLIO:TRADFI";
const NEWS_CRYPTO_CACHE_KEY = "NEWS:PORTFOLIO:CRYPTO";
const OPPORTUNITY_CACHE_KEY = "RADAR:OPPORTUNITIES:V4";
const MIN_OPPORTUNITY_SCORE = 50;
const CRYPTO_OPPORTUNITY_CACHE_KEY = "RADAR:OPPORTUNITIES:CRYPTO";
export const SILENT_LEAKS_CACHE_KEY = "AUDIT:SILENT_LEAKS";

const STABLECOIN_SYMBOLS = new Set(["USDC", "USDT", "FDUSD", "DAI", "BUSD"]);

const monthKeySchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "monthKey deve estar no formato YYYY-MM.");

const cfoReportSchema = z.object({
  wentWell: z.string().min(10).max(900),
  watchOut: z.string().min(10).max(900),
  actionPlan: z.string().min(10).max(900),
});

const leakAuditAiSchema = z.object({
  headline: z.string().min(10).max(240),
  summary: z.string().min(10).max(800),
});

const newsSentimentSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      sentiment: z.enum(["POSITIVO", "NEUTRO", "ATENCAO"]),
      note: z.string().max(160),
    }),
  ),
});

export interface MonthlyCfoMetrics {
  monthKey: string;
  financialRevision?: string;
  pendingTransactions?: number;
  incomeBrl: number;
  expenseBrl: number;
  netSavingsBrl: number;
  savingsRatePct: number | null;
  fixedExpenseBrl: number;
  variableExpenseBrl: number;
  avg3mExpenseBrl: number | null;
  expenseDeltaVs3mPct: number | null;
  transactionCount: number;
  topCategories: Array<{ category: string; totalBrl: number; sharePct: number }>;
  topMerchants: Array<{ merchant: string; totalBrl: number; count: number }>;
  macro: {
    selicAnnualPct: number | null;
    ipca12mPct: number | null;
  };
}

export interface MonthlyCfoInsightResult {
  cached: boolean;
  insight: {
    id: string;
    monthKey: string;
    wentWell: string;
    watchOut: string;
    actionPlan: string;
    modelUsed: string;
    summaryJson: MonthlyCfoMetrics;
    updatedAt: string;
  };
}

export type SilentLeakKind =
  | "PRICE_CREEP"
  | "SMALL_FREQUENT_LEAK"
  | "DUPLICATE_SUBSCRIPTION";

export interface SilentLeakFinding {
  id: string;
  kind: SilentLeakKind;
  title: string;
  description: string;
  estimatedAnnualImpactBrl: number;
  merchant: string;
  severity: "warning" | "info";
}

export interface SilentLeakAuditResult {
  generatedAt: string;
  financialRevision?: string;
  pendingTransactions?: number;
  windowDays: number;
  analyzedTransactions: number;
  totalEstimatedAnnualImpactBrl: number;
  headline: string;
  summary: string;
  modelUsed: string;
  findings: SilentLeakFinding[];
}

export type NewsSentiment = "POSITIVO" | "NEUTRO" | "ATENCAO";

export interface PortfolioNewsItem {
  id: string;
  title: string;
  publisher: string;
  link: string;
  publishedAt: string;
  matchedSymbol: string;
  sentiment: NewsSentiment;
  note: string;
}

export interface PortfolioNewsRadarResult {
  generatedAt: string;
  cached: boolean;
  modelUsed: string;
  tickersSearched: string[];
  items: PortfolioNewsItem[];
}

function formatBrl(value: number): string {
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function getDefaultPreviousMonthKey(referenceDate = new Date()): string {
  const prev = new Date(
    Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth() - 1, 1),
  );
  return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, "0")}`;
}

function parseMonthRange(monthKey: string): {
  start: Date;
  end: Date;
  threeMonthsPriorStart: Date;
} {
  const validated = monthKeySchema.parse(monthKey);
  const [yearStr, monthStr] = validated.split("-");
  const year = Number(yearStr);
  const monthIndex = Number(monthStr) - 1;

  const start = new Date(Date.UTC(year, monthIndex, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, monthIndex + 1, 1, 0, 0, 0, 0));
  const threeMonthsPriorStart = new Date(
    Date.UTC(year, monthIndex - 3, 1, 0, 0, 0, 0),
  );

  return { start, end, threeMonthsPriorStart };
}

function normalizeMerchantKey(description: string): string {
  return sanitizeTextForAi(description)
    .toLowerCase()
    .replace(/\d+/g, "")
    .replace(/[^a-zà-ÿ\s]/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 48);
}

/**
 * Pure deterministic fallback narrative for Monthly CFO Insights when AI is unavailable.
 */
export function buildDeterministicCfoNarrative(metrics: MonthlyCfoMetrics): {
  wentWell: string;
  watchOut: string;
  actionPlan: string;
} {
  if (metrics.pendingTransactions) {
    return {
      wentWell: "Os lançamentos elegíveis foram reunidos para conferência.",
      watchOut: `O período tem ${metrics.pendingTransactions} lançamento(s) pendente(s). Os valores disponíveis são parciais.`,
      actionPlan: "Resolva a conciliação e confira os valores em moeda estrangeira antes de concluir a revisão.",
    };
  }
  if (metrics.transactionCount === 0) {
    return {
      wentWell: `Sem lançamentos pessoais elegíveis em ${metrics.monthKey}.`,
      watchOut:
        "Não há lançamentos suficientes neste mês para comparar categorias ou tendência de gastos.",
      actionPlan:
        "Execute uma sincronização com o Open Finance ou registre lançamentos manuais antes de gerar o fechamento.",
    };
  }

  const topCat = metrics.topCategories[0];
  const wentWell = metrics.savingsRatePct !== null && metrics.savingsRatePct >= 20
    ? `Você fechou ${metrics.monthKey} com taxa de poupança de ${metrics.savingsRatePct.toFixed(1)}% (${formatBrl(metrics.netSavingsBrl)} poupados sobre ${formatBrl(metrics.incomeBrl)} de receita).`
    : `Você consolidou ${metrics.transactionCount} transações em ${metrics.monthKey}, mantendo visibilidade clara entre gastos fixos (${formatBrl(metrics.fixedExpenseBrl)}) e variáveis (${formatBrl(metrics.variableExpenseBrl)}).`;

  const deltaClause =
    metrics.expenseDeltaVs3mPct !== null && metrics.avg3mExpenseBrl !== null
      ? metrics.expenseDeltaVs3mPct > 10
        ? `As despesas totais (${formatBrl(metrics.expenseBrl)}) ficaram ${metrics.expenseDeltaVs3mPct.toFixed(1)}% acima da média dos últimos 3 meses (${formatBrl(metrics.avg3mExpenseBrl)}).`
        : `As despesas totais ficaram em ${formatBrl(metrics.expenseBrl)} (${metrics.expenseDeltaVs3mPct >= 0 ? "+" : ""}${metrics.expenseDeltaVs3mPct.toFixed(1)}% vs média trimestral).`
      : `As despesas totais somaram ${formatBrl(metrics.expenseBrl)}.`;

  const topCatClause = topCat
    ? ` A principal categoria foi ${topCat.category} (${formatBrl(topCat.totalBrl)}, ${topCat.sharePct.toFixed(1)}% dos gastos).`
    : "";

  const watchOut = `${deltaClause}${topCatClause}`;

  const reference = metrics.macro.selicAnnualPct === null
    ? ""
    : ` Referência consultada no Banco Central ${metrics.macro.selicAnnualPct.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}% a.a. (Selic).`;
  const actionPlan = topCat
    ? `Confira os maiores lançamentos em ${topCat.category} e avalie um limite compatível com os próximos compromissos.${reference}`
    : `Mantenha o acompanhamento semanal dos gastos variáveis.${reference}`;

  return { wentWell, watchOut, actionPlan };
}

export async function cfoInsightIsCurrent(monthKey: string, summary: unknown): Promise<boolean> {
  const savedRevision = readFinancialRevision(summary);
  if (!savedRevision || !monthKeySchema.safeParse(monthKey).success) return false;
  const { end, threeMonthsPriorStart } = parseMonthRange(monthKey);
  const ledger = await personalLedger(threeMonthsPriorStart, end);
  return savedRevision === financialRevision(ledger.rows, ledger.pending, monthKey);
}

/**
 * Generates (or loads cached) Monthly CFO diagnosis for a given YYYY-MM month.
 */
export async function generateMonthlyCfoInsight(
  options: { monthKey?: string; forceRefresh?: boolean } = {},
): Promise<MonthlyCfoInsightResult> {
  const monthKey = monthKeySchema.parse(
    options.monthKey ?? getDefaultPreviousMonthKey(),
  );

  const { end, threeMonthsPriorStart } = parseMonthRange(monthKey);
  const ledger = await personalLedger(threeMonthsPriorStart, end);
  const revision = financialRevision(ledger.rows, ledger.pending, monthKey);

  if (!options.forceRefresh) {
    const existing = await prisma.monthlyInsight.findUnique({
      where: { monthKey },
    });
    if (existing && readFinancialRevision(existing.summaryJson) === revision) {
      return {
        cached: true,
        insight: {
          id: existing.id,
          monthKey: existing.monthKey,
          wentWell: existing.wentWell,
          watchOut: existing.watchOut,
          actionPlan: existing.actionPlan,
          modelUsed: existing.modelUsed,
          summaryJson: existing.summaryJson as unknown as MonthlyCfoMetrics,
          updatedAt: existing.updatedAt.toISOString(),
        },
      };
    }
  }

  const transactions = ledger.rows;
  const cachedMacro = await prisma.marketIndicatorCache.findUnique({
    where: { key: "MACRO:BCB:V2" },
    select: { payloadJson: true, expiresAt: true },
  });
  const macroSchema = z.object({
    available: z.literal(true),
    selicMetaPct: z.number().finite(),
    ipca12mPct: z.number().finite(),
  });
  const macro = macroSchema.safeParse(
    cachedMacro && cachedMacro.expiresAt > new Date() ? cachedMacro.payloadJson : null,
  );

  let incomeBrl = 0;
  let expenseBrl = 0;
  let fixedExpenseBrl = 0;
  let variableExpenseBrl = 0;
  let transactionCount = 0;

  const categoryTotals = new Map<string, number>();
  const merchantTotals = new Map<string, { totalBrl: number; count: number }>();
  const priorMonthTotals = new Map<string, number>();

  for (const tx of transactions) {
    const absAmount = tx.amountBrl;
    if (tx.period === monthKey) {
      transactionCount += 1;
      if (tx.type === TransactionType.INCOME) {
        incomeBrl += absAmount;
      } else {
        expenseBrl += absAmount;
        if (
          tx.isRecurring ||
          tx.recurrenceType === RecurrenceType.MONTHLY_FIXED ||
          tx.recurrenceType === RecurrenceType.SUBSCRIPTION
        ) {
          fixedExpenseBrl += absAmount;
        } else {
          variableExpenseBrl += absAmount;
        }

        categoryTotals.set(
          tx.category,
          (categoryTotals.get(tx.category) ?? 0) + absAmount,
        );

        const cleanMerchant = sanitizeTextForAi(tx.description).trim() || "Compra";
        const prevMerchant = merchantTotals.get(cleanMerchant) ?? {
          totalBrl: 0,
          count: 0,
        };
        merchantTotals.set(cleanMerchant, {
          totalBrl: prevMerchant.totalBrl + absAmount,
          count: prevMerchant.count + 1,
        });
      }
    } else {
      const prior = priorMonthTotals.get(tx.period) ?? 0;
      priorMonthTotals.set(tx.period, prior + (tx.type === TransactionType.EXPENSE ? absAmount : 0));
    }
  }

  const avg3mExpenseBrl =
    priorMonthTotals.size === 3 && ledger.pending === 0
      ? Array.from(priorMonthTotals.values()).reduce((s, v) => s + v, 0) /
        priorMonthTotals.size
      : null;

  const expenseDeltaVs3mPct =
    avg3mExpenseBrl !== null && avg3mExpenseBrl > 0
      ? ((expenseBrl - avg3mExpenseBrl) / avg3mExpenseBrl) * 100
      : null;

  const netSavingsBrl = incomeBrl - expenseBrl;
  const savingsRatePct =
    incomeBrl > 0 ? (netSavingsBrl / incomeBrl) * 100 : null;

  const topCategories = Array.from(categoryTotals.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([category, total]) => ({
      category,
      totalBrl: Number(total.toFixed(2)),
      sharePct:
        expenseBrl > 0 ? Number(((total / expenseBrl) * 100).toFixed(1)) : 0,
    }));

  const topMerchants = Array.from(merchantTotals.entries())
    .sort((a, b) => b[1].totalBrl - a[1].totalBrl)
    .slice(0, 5)
    .map(([merchant, stats]) => ({
      merchant,
      totalBrl: Number(stats.totalBrl.toFixed(2)),
      count: stats.count,
    }));

  const metrics: MonthlyCfoMetrics = {
    monthKey,
    financialRevision: revision,
    pendingTransactions: ledger.pending,
    incomeBrl: Number(incomeBrl.toFixed(2)),
    expenseBrl: Number(expenseBrl.toFixed(2)),
    netSavingsBrl: Number(netSavingsBrl.toFixed(2)),
    savingsRatePct: savingsRatePct === null ? null : Number(savingsRatePct.toFixed(1)),
    fixedExpenseBrl: Number(fixedExpenseBrl.toFixed(2)),
    variableExpenseBrl: Number(variableExpenseBrl.toFixed(2)),
    avg3mExpenseBrl: avg3mExpenseBrl === null ? null : Number(avg3mExpenseBrl.toFixed(2)),
    expenseDeltaVs3mPct:
      expenseDeltaVs3mPct !== null
        ? Number(expenseDeltaVs3mPct.toFixed(1))
        : null,
    transactionCount,
    topCategories,
    topMerchants,
    macro: {
      selicAnnualPct: macro.success ? macro.data.selicMetaPct : null,
      ipca12mPct: macro.success ? macro.data.ipca12mPct : null,
    },
  };

  const deterministic = buildDeterministicCfoNarrative(metrics);
  let narrative = deterministic;
  let modelUsed = "deterministic-ts";

  if (transactionCount > 0 && ledger.pending === 0) {
    const aiResult = await generateStructuredWithFallback({
      task: "CFO_REPORT",
      schema: cfoReportSchema,
      system: [
        "Você é um CFO pessoal objetivo falando em português do Brasil.",
        "Receberá um JSON compacto com métricas financeiras mensais já calculadas em TypeScript.",
        "NÃO invente números. Cite apenas valores presentes no JSON.",
        "Retorne exatamente 3 blocos práticos: wentWell (O que foi bem), watchOut (Pontos de atenção) e actionPlan (Plano de ação para o próximo mês).",
      ].join(" "),
      prompt: JSON.stringify(clearCfoPayload(metrics)),
      maxOutputTokens: 900,
    });

    if (aiResult.ok) {
      narrative = aiResult.data;
      modelUsed = aiResult.modelUsed;
    }
  }

  const saved = await prisma.monthlyInsight.upsert({
    where: { monthKey },
    update: {
      summaryJson: metrics as unknown as Prisma.InputJsonValue,
      wentWell: narrative.wentWell,
      watchOut: narrative.watchOut,
      actionPlan: narrative.actionPlan,
      modelUsed,
    },
    create: {
      monthKey,
      summaryJson: metrics as unknown as Prisma.InputJsonValue,
      wentWell: narrative.wentWell,
      watchOut: narrative.watchOut,
      actionPlan: narrative.actionPlan,
      modelUsed,
    },
  });

  return {
    cached: false,
    insight: {
      id: saved.id,
      monthKey: saved.monthKey,
      wentWell: saved.wentWell,
      watchOut: saved.watchOut,
      actionPlan: saved.actionPlan,
      modelUsed: saved.modelUsed,
      summaryJson: metrics,
      updatedAt: saved.updatedAt.toISOString(),
    },
  };
}

export interface LeakAuditInputTransaction {
  id: string;
  date: Date;
  amount: number;
  category: string;
  description: string;
  isRecurring: boolean;
  recurrenceType: RecurrenceType;
}

/**
 * Pure deterministic detector for silent leaks: subscription price creep,
 * frequent small expenses, and multiple active subscriptions.
 */
export function detectSilentLeaks(
  transactions: LeakAuditInputTransaction[],
): SilentLeakFinding[] {
  const findings: SilentLeakFinding[] = [];

  const grouped = new Map<
    string,
    {
      displayName: string;
      category: string;
      items: LeakAuditInputTransaction[];
    }
  >();

  for (const tx of transactions) {
    const key = normalizeMerchantKey(tx.description);
    if (!key) {
      continue;
    }
    const existing = grouped.get(key) ?? {
      displayName: sanitizeTextForAi(tx.description).trim() || key,
      category: tx.category,
      items: [],
    };
    existing.items.push(tx);
    grouped.set(key, existing);
  }

  const activeSubscriptionGroups: Array<{
    displayName: string;
    category: string;
    latestAmount: number;
  }> = [];

  for (const [key, group] of grouped.entries()) {
    const sorted = [...group.items].sort(
      (a, b) => a.date.getTime() - b.date.getTime(),
    );

    const hasRecurring = sorted.some(
      (item) =>
        item.isRecurring ||
        item.recurrenceType === RecurrenceType.SUBSCRIPTION ||
        item.recurrenceType === RecurrenceType.MONTHLY_FIXED,
    );

    // 1. Price creep on recurring charges (> 3% increase between oldest and newest)
    if (hasRecurring && sorted.length >= 2) {
      const first = sorted[0];
      const last = sorted[sorted.length - 1];
      const firstAmt = Math.abs(first.amount);
      const lastAmt = Math.abs(last.amount);
      if (firstAmt > 0 && lastAmt > firstAmt) {
        const pctIncrease = ((lastAmt - firstAmt) / firstAmt) * 100;
        const diff = lastAmt - firstAmt;
        if (pctIncrease > 3 && diff >= 1) {
          findings.push({
            id: `creep-${key}`,
            kind: "PRICE_CREEP",
            title: `Reajuste silencioso em ${group.displayName}`,
            description: `Cobrança recorrente subiu ${pctIncrease.toFixed(1)}% (de ${formatBrl(firstAmt)} para ${formatBrl(lastAmt)}) nos últimos 90 dias.`,
            estimatedAnnualImpactBrl: Number((diff * 12).toFixed(2)),
            merchant: group.displayName,
            severity: "warning",
          });
        }
      }
    }

    if (
      hasRecurring &&
      (group.category === "Assinaturas" ||
        sorted.some((item) => item.recurrenceType === RecurrenceType.SUBSCRIPTION))
    ) {
      activeSubscriptionGroups.push({
        displayName: group.displayName,
        category: group.category,
        latestAmount: Math.abs(sorted[sorted.length - 1].amount),
      });
    }

    // 2. Frequent small leaks (<= R$ 80 occurring >= 4x in 90 days)
    const smallItems = sorted.filter((item) => Math.abs(item.amount) <= 80);
    if (!hasRecurring && smallItems.length >= 4) {
      const sum90d = smallItems.reduce(
        (sum, item) => sum + Math.abs(item.amount),
        0,
      );
      const annualized = sum90d * 4;
      if (annualized >= 300) {
        findings.push({
          id: `small-leak-${key}`,
          kind: "SMALL_FREQUENT_LEAK",
          title: `Gasto formiguinha frequente: ${group.displayName}`,
          description: `${smallItems.length} compras pequenas nos últimos 90 dias totalizaram ${formatBrl(sum90d)} (projeção de ${formatBrl(annualized)}/ano).`,
          estimatedAnnualImpactBrl: Number(annualized.toFixed(2)),
          merchant: group.displayName,
          severity: annualized >= 1200 ? "warning" : "info",
        });
      }
    }
  }

  // 3. Duplicate / stacked subscriptions notice when 3+ recurring subscriptions exist
  if (activeSubscriptionGroups.length >= 3) {
    const monthlySum = activeSubscriptionGroups.reduce(
      (sum, sub) => sum + sub.latestAmount,
      0,
    );
    const names = activeSubscriptionGroups
      .slice(0, 4)
      .map((sub) => sub.displayName)
      .join(", ");

    findings.push({
      id: "stacked-subscriptions",
      kind: "DUPLICATE_SUBSCRIPTION",
      title: `${activeSubscriptionGroups.length} assinaturas ativas detectadas`,
      description: `Assinaturas recorrentes (${names}) somam cerca de ${formatBrl(monthlySum)}/mês. Avalie possíveis sobreposições.`,
      estimatedAnnualImpactBrl: Number((monthlySum * 12).toFixed(2)),
      merchant: "Assinaturas",
      severity: "info",
    });
  }

  findings.sort(
    (a, b) => b.estimatedAnnualImpactBrl - a.estimatedAnnualImpactBrl,
  );
  return findings.slice(0, 8);
}

/**
 * Runs a 90-day audit over expenses to uncover price creep, frequent small leaks,
 * and stacked subscriptions, enriched by AI summary when configured, and caches it 7 days.
 */
const LEAK_WINDOW_DAYS = 90;
async function loadLeakAuditLedger(now = new Date()) {
  const cutoff = new Date(now);
  cutoff.setUTCHours(0, 0, 0, 0);
  cutoff.setUTCDate(cutoff.getUTCDate() - LEAK_WINDOW_DAYS + 1);
  const end = new Date(now);
  end.setUTCHours(0, 0, 0, 0);
  end.setUTCDate(end.getUTCDate() + 1);
  const ledger = await personalLedger(cutoff, end);
  const rows = ledger.rows.filter((tx) => tx.type === TransactionType.EXPENSE);
  return { rows, pending: ledger.pending };
}

export async function silentLeakAuditIsCurrent(payload: unknown): Promise<boolean> {
  const savedRevision = readFinancialRevision(payload);
  if (!savedRevision) return false;
  const ledger = await loadLeakAuditLedger();
  return savedRevision === financialRevision(ledger.rows, ledger.pending, "active-leak-window-v1");
}

export async function runSilentLeakAudit(
  options: { forceRefresh?: boolean } = {},
): Promise<SilentLeakAuditResult> {
  const { rows: rawTx, pending } = await loadLeakAuditLedger();
  const revision = financialRevision(rawTx, pending, "active-leak-window-v1");

  if (!options.forceRefresh) {
    const existing = await prisma.marketIndicatorCache.findUnique({
      where: { key: SILENT_LEAKS_CACHE_KEY },
    });
    if (existing && existing.expiresAt > new Date() && readFinancialRevision(existing.payloadJson) === revision) {
      return existing.payloadJson as unknown as SilentLeakAuditResult;
    }
  }

  const normalizedTx: LeakAuditInputTransaction[] = rawTx.map((tx) => ({
    id: tx.id,
    date: tx.date,
    amount: tx.amountBrl,
    category: tx.category,
    description: tx.description,
    isRecurring: tx.isRecurring,
    recurrenceType: tx.recurrenceType,
  }));

  const findings = detectSilentLeaks(normalizedTx);
  const totalEstimatedAnnualImpactBrl = Number(
    findings
      .reduce((sum, item) => sum + item.estimatedAnnualImpactBrl, 0)
      .toFixed(2),
  );

  let headline =
    findings.length > 0
      ? `${findings.length} vazamento(s) potencial(is) mapeados nos últimos 90 dias`
      : "Nenhum vazamento silencioso relevante detectado nos últimos 90 dias";

  let summary =
    findings.length > 0
      ? `Impacto anual estimado de ${formatBrl(totalEstimatedAnnualImpactBrl)}. Priorize revisar ${findings[0].title.toLowerCase()}.`
      : `Foram analisadas ${normalizedTx.length} despesas dos últimos 90 dias sem aumentos bruscos de assinaturas ou microgastos excessivos.`;

  let modelUsed = "deterministic-ts";

  if (pending > 0) {
    headline = "Auditoria parcial de despesas recorrentes";
    summary = `A base tem ${pending} lançamento(s) pendente(s). Confira as pendências para concluir a auditoria.`;
  } else if (normalizedTx.length === 0) {
    headline = "Histórico de despesas insuficiente";
    summary = "Registre ou concilie despesas pessoais para conferir as recorrências do período.";
  } else if (findings.length > 0) {
    const sanitizedPayload = clearLeakPayload({ totalEstimatedAnnualImpactBrl, findings });

    const aiResult = await generateStructuredWithFallback({
      task: "LEAK_AUDIT",
      schema: leakAuditAiSchema,
      system: [
        "Você é um auditor financeiro pessoal brasileiro.",
        "Receberá achados já calculados sobre assinaturas com reajuste e gastos frequentes pequenos.",
        "Gere um título curto (headline) e um parágrafo de síntese prática (summary) em português citando apenas os números fornecidos.",
      ].join(" "),
      prompt: JSON.stringify(sanitizedPayload),
      maxOutputTokens: 400,
    });

    if (aiResult.ok) {
      headline = aiResult.data.headline;
      summary = aiResult.data.summary;
      modelUsed = aiResult.modelUsed;
    }
  }

  const result: SilentLeakAuditResult = {
    generatedAt: new Date().toISOString(),
    financialRevision: revision,
    pendingTransactions: pending,
    windowDays: LEAK_WINDOW_DAYS,
    analyzedTransactions: normalizedTx.length,
    totalEstimatedAnnualImpactBrl,
    headline,
    summary,
    modelUsed,
    findings,
  };

  await prisma.marketIndicatorCache.upsert({
    where: { key: SILENT_LEAKS_CACHE_KEY },
    update: {
      payloadJson: result as unknown as Prisma.InputJsonValue,
      expiresAt: new Date(Date.now() + SEVEN_DAYS_MS),
    },
    create: {
      key: SILENT_LEAKS_CACHE_KEY,
      payloadJson: result as unknown as Prisma.InputJsonValue,
      expiresAt: new Date(Date.now() + SEVEN_DAYS_MS),
    },
  });

  return result;
}

function classifyHeadlineDeterministic(title: string): {
  sentiment: NewsSentiment;
  note: string;
} {
  const lower = title.toLowerCase();
  if (
    /(queda|cai|prejuízo|risco|downgrade|investig|processo|corte|despenca|loss|drop|lawsuit|downgrade)/.test(
      lower,
    )
  ) {
    return {
      sentiment: "ATENCAO",
      note: "Manchete menciona possível pressão negativa ou fator de risco.",
    };
  }
  if (
    /(alta|sobe|lucro|dividendo|provento|recorde|aprova|crescimento|surge|rally|beat|dividend)/.test(
      lower,
    )
  ) {
    return {
      sentiment: "POSITIVO",
      note: "Manchete aponta sinal construtivo ou distribuição de resultado.",
    };
  }
  return {
    sentiment: "NEUTRO",
    note: "Acompanhamento informativo sobre o ativo.",
  };
}

function toNewsYahooSymbol(symbol: string, assetClass: AssetClass): string | null {
  const clean = symbol.trim().toUpperCase();
  if (!clean) return null;
  if (assetClass === AssetClass.BR_STOCK || assetClass === AssetClass.FII) {
    return clean.endsWith(".SA") ? clean : `${clean}.SA`;
  }
  if (assetClass === AssetClass.CRYPTO) {
    if (STABLECOIN_SYMBOLS.has(clean)) return null;
    return clean.endsWith("-USD") ? clean : `${clean}-USD`;
  }
  if (assetClass === AssetClass.US_STOCK) {
    return clean;
  }
  return null;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function extractXmlTag(block: string, tagName: string): string | null {
  const match = block.match(new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "i"));
  return match?.[1] ? decodeXmlEntities(match[1]) : null;
}

interface RawRadarNewsItem {
  id: string;
  title: string;
  publisher: string;
  link: string;
  publishedAt: string;
}

async function fetchGoogleNewsRssBr(
  query: string,
  limit = 3,
): Promise<RawRadarNewsItem[]> {
  try {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=pt-BR&gl=BR&ceid=BR:pt-419`;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(4500),
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; WealthHubBot/1.0)",
      },
      next: { revalidate: 0 },
    });
    if (!response.ok) return [];

    const xml = await response.text();
    const itemMatches = Array.from(xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)).slice(
      0,
      limit,
    );

    const parsed: RawRadarNewsItem[] = [];
    for (const match of itemMatches) {
      const block = match[1];
      const rawTitle = extractXmlTag(block, "title");
      const link = extractXmlTag(block, "link");
      if (!rawTitle || !link) continue;

      const sourceName = extractXmlTag(block, "source");
      const cleanTitle =
        sourceName && rawTitle.endsWith(` - ${sourceName}`)
          ? rawTitle.slice(0, rawTitle.length - sourceName.length - 3).trim()
          : rawTitle;

      const pubDateRaw = extractXmlTag(block, "pubDate");
      const parsedDate = pubDateRaw ? new Date(pubDateRaw) : new Date();
      const publishedAt = Number.isNaN(parsedDate.getTime())
        ? new Date().toISOString()
        : parsedDate.toISOString();

      parsed.push({
        id: extractXmlTag(block, "guid") || link,
        title: cleanTitle,
        publisher: sourceName || "Google News BR",
        link,
        publishedAt,
      });
    }
    return parsed;
  } catch {
    return [];
  }
}

async function buildNewsRadarForClasses(params: {
  cacheKey: string;
  assetClasses: AssetClass[];
  forceRefresh?: boolean;
}): Promise<PortfolioNewsRadarResult> {
  if (!params.forceRefresh) {
    const cached = await prisma.marketIndicatorCache.findUnique({
      where: { key: params.cacheKey },
    });
    if (cached && cached.expiresAt.getTime() > Date.now()) {
      const payload = cached.payloadJson as unknown as PortfolioNewsRadarResult;
      return {
        ...payload,
        cached: true,
      };
    }
  }

  const assets = await prisma.asset.findMany({
    where: {
      assetClass: {
        in: params.assetClasses,
      },
    },
    orderBy: { symbol: "asc" },
  });

  const rankedTickers = assets
    .map((asset) => ({
      symbol: asset.symbol.toUpperCase(),
      name: asset.name,
      assetClass: asset.assetClass,
      yahooSymbol: toNewsYahooSymbol(asset.symbol, asset.assetClass),
      positionValue: Math.abs(
        toNumber(asset.quantity) * toNumber(asset.currentPrice),
      ),
    }))
    .filter(
      (
        item,
      ): item is {
        symbol: string;
        name: string;
        assetClass: AssetClass;
        yahooSymbol: string;
        positionValue: number;
      } => item.yahooSymbol !== null && item.positionValue > 0,
    )
    .sort((a, b) => b.positionValue - a.positionValue);

  const uniqueQueries: Array<{
    symbol: string;
    name: string;
    assetClass: AssetClass;
    yahooSymbol: string;
  }> = [];
  const seenSymbols = new Set<string>();
  for (const candidate of rankedTickers) {
    if (!seenSymbols.has(candidate.yahooSymbol)) {
      seenSymbols.add(candidate.yahooSymbol);
      uniqueQueries.push({
        symbol: candidate.symbol,
        name: candidate.name,
        assetClass: candidate.assetClass,
        yahooSymbol: candidate.yahooSymbol,
      });
    }
    if (uniqueQueries.length >= 8) break;
  }

  if (uniqueQueries.length === 0) {
    return {
      generatedAt: new Date().toISOString(),
      cached: false,
      modelUsed: "none",
      tickersSearched: [],
      items: [],
    };
  }

  const searchResults = await Promise.allSettled(
    uniqueQueries.map(async (query) => {
      const isBrazilianAsset =
        query.assetClass === AssetClass.BR_STOCK ||
        query.assetClass === AssetClass.FII;

      const [yahooRes, googleBrNews] = await Promise.all([
        yahooFinance
          .search(query.yahooSymbol, {
            quotesCount: 0,
            newsCount: 3,
          })
          .catch(() => null),
        isBrazilianAsset
          ? fetchGoogleNewsRssBr(`"${query.symbol}"`, 3)
          : Promise.resolve<RawRadarNewsItem[]>([]),
      ]);

      const yahooNews: RawRadarNewsItem[] = (yahooRes?.news ?? [])
        .filter((article) => Boolean(article.link && article.title))
        .map((article) => ({
          id: article.uuid || article.link,
          title: article.title,
          publisher: article.publisher || "Yahoo Finance",
          link: article.link,
          publishedAt:
            article.providerPublishTime instanceof Date
              ? article.providerPublishTime.toISOString()
              : new Date().toISOString(),
        }));

      return {
        matchedSymbol: query.symbol,
        news: [...googleBrNews, ...yahooNews],
      };
    }),
  );

  const dedupedByLink = new Map<string, PortfolioNewsItem>();

  for (const res of searchResults) {
    if (res.status !== "fulfilled") continue;
    for (const article of res.value.news) {
      if (!article.link || !article.title) continue;
      if (dedupedByLink.has(article.link)) continue;

      const deterministic = classifyHeadlineDeterministic(article.title);

      dedupedByLink.set(article.link, {
        id: article.id,
        title: article.title,
        publisher: article.publisher,
        link: article.link,
        publishedAt: article.publishedAt,
        matchedSymbol: res.value.matchedSymbol,
        sentiment: deterministic.sentiment,
        note: deterministic.note,
      });
    }
  }

  const items = Array.from(dedupedByLink.values())
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, 10);

  let modelUsed = "deterministic-ts";

  if (items.length > 0) {
    const compactBatch = items.map((item, index) => ({
      id: String(index + 1),
      title: sanitizeTextForAi(item.title).slice(0, 240),
    }));

    const aiResult = await generateStructuredWithFallback({
      task: "NEWS_SENTIMENT",
      schema: newsSentimentSchema,
      system: [
        "Você analisa manchetes financeiras em inglês ou português para os ativos de uma carteira.",
        "Classifique cada manchete em POSITIVO, NEUTRO ou ATENCAO e escreva uma nota curta em português (máx. 120 caracteres).",
      ].join(" "),
      prompt: JSON.stringify(compactBatch),
      maxOutputTokens: 700,
    });

    if (aiResult.ok) {
      modelUsed = aiResult.modelUsed;
      const byId = new Map(aiResult.data.items.map((entry) => [entry.id, entry]));
      for (const [index, item] of items.entries()) {
        const enriched = byId.get(String(index + 1));
        if (enriched) {
          item.sentiment = enriched.sentiment;
          item.note = enriched.note;
        }
      }
    }
  }

  const payload: PortfolioNewsRadarResult = {
    generatedAt: new Date().toISOString(),
    cached: false,
    modelUsed,
    tickersSearched: uniqueQueries.map((q) => q.symbol),
    items,
  };

  await prisma.marketIndicatorCache.upsert({
    where: { key: params.cacheKey },
    update: {
      payloadJson: payload as unknown as Prisma.InputJsonValue,
      expiresAt: new Date(Date.now() + SIX_HOURS_MS),
    },
    create: {
      key: params.cacheKey,
      payloadJson: payload as unknown as Prisma.InputJsonValue,
      expiresAt: new Date(Date.now() + SIX_HOURS_MS),
    },
  });

  return payload;
}

/**
 * Fetches headlines exclusively for traditional investments (BR Stocks, FIIs, US Stocks).
 */
export async function fetchPortfolioNewsRadar(
  options: { forceRefresh?: boolean } = {},
): Promise<PortfolioNewsRadarResult> {
  return buildNewsRadarForClasses({
    cacheKey: NEWS_TRADFI_CACHE_KEY,
    assetClasses: [AssetClass.BR_STOCK, AssetClass.FII, AssetClass.US_STOCK],
    forceRefresh: options.forceRefresh,
  });
}

/**
 * Fetches headlines exclusively for non-stablecoin crypto holdings in the user's portfolio.
 */
export async function fetchCryptoNewsRadar(
  options: { forceRefresh?: boolean } = {},
): Promise<PortfolioNewsRadarResult> {
  return buildNewsRadarForClasses({
    cacheKey: NEWS_CRYPTO_CACHE_KEY,
    assetClasses: [AssetClass.CRYPTO],
    forceRefresh: options.forceRefresh,
  });
}

export type RiskProfile = "CONSERVADOR" | "MODERADO" | "ARROJADO";

export interface AllocationSuggestionResult {
  riskProfile: RiskProfile;
  targets: Record<AssetClass, number>;
  rationaleByClass: Record<AssetClass, string>;
  summary: string;
  modelUsed: string;
}

const aiAllocationSchema = z.object({
  targets: z.object({
    FIXED_INCOME: z.number().min(0).max(100),
    BR_STOCK: z.number().min(0).max(100),
    FII: z.number().min(0).max(100),
    US_STOCK: z.number().min(0).max(100),
    CRYPTO: z.number().min(0).max(100),
    CASH: z.number().min(0).max(100),
  }),
  rationaleByClass: z.object({
    FIXED_INCOME: z.string().min(5).max(240),
    BR_STOCK: z.string().min(5).max(240),
    FII: z.string().min(5).max(240),
    US_STOCK: z.string().min(5).max(240),
    CRYPTO: z.string().min(5).max(240),
    CASH: z.string().min(5).max(240),
  }),
  summary: z.string().min(10).max(500),
});

function normalizeTargetsTo100(
  raw: Record<AssetClass, number>,
): Record<AssetClass, number> {
  const classes = Object.values(AssetClass);
  const clamped: Record<AssetClass, number> = {
    FIXED_INCOME: Math.max(0, raw.FIXED_INCOME),
    BR_STOCK: Math.max(0, raw.BR_STOCK),
    FII: Math.max(0, raw.FII),
    US_STOCK: Math.max(0, raw.US_STOCK),
    CRYPTO: Math.max(0, raw.CRYPTO),
    CASH: Math.max(0, raw.CASH),
  };

  const sum = classes.reduce((acc, cls) => acc + clamped[cls], 0);
  if (sum <= 0) {
    return {
      FIXED_INCOME: 45,
      BR_STOCK: 15,
      FII: 10,
      US_STOCK: 20,
      CRYPTO: 5,
      CASH: 5,
    };
  }

  const normalized = { ...clamped };
  let running = 0;
  for (let i = 0; i < classes.length; i += 1) {
    const cls = classes[i];
    if (i === classes.length - 1) {
      normalized[cls] = Math.max(0, Math.round(100 - running));
    } else {
      const pct = Math.round((clamped[cls] / sum) * 100);
      normalized[cls] = pct;
      running += pct;
    }
  }

  // Re-ensure exact sum === 100
  const finalSum = classes.reduce((acc, cls) => acc + normalized[cls], 0);
  if (finalSum !== 100) {
    normalized.FIXED_INCOME = Math.max(
      0,
      normalized.FIXED_INCOME + (100 - finalSum),
    );
  }
  return normalized;
}

/**
 * Generates AI-assisted (with deterministic macro-adjusted fallback) target
 * allocation percentages summing exactly 100% across all AssetClasses.
 */
export async function suggestAllocationTargetsWithAi(params: {
  riskProfile: RiskProfile;
}): Promise<AllocationSuggestionResult> {
  const indicators = await getAllMarketIndicators().catch(() => null);

  // Deterministic macro-aware baseline by risk profile
  const baselineByProfile: Record<RiskProfile, Record<AssetClass, number>> = {
    CONSERVADOR: {
      FIXED_INCOME: 60,
      BR_STOCK: 10,
      FII: 10,
      US_STOCK: 10,
      CRYPTO: 2,
      CASH: 8,
    },
    MODERADO: {
      FIXED_INCOME: 40,
      BR_STOCK: 15,
      FII: 12,
      US_STOCK: 20,
      CRYPTO: 8,
      CASH: 5,
    },
    ARROJADO: {
      FIXED_INCOME: 22,
      BR_STOCK: 20,
      FII: 13,
      US_STOCK: 25,
      CRYPTO: 15,
      CASH: 5,
    },
  };

  const baselineTargets = normalizeTargetsTo100(
    baselineByProfile[params.riskProfile],
  );

  const macroSelic = indicators?.macro.available
    ? indicators.macro.selicMetaPct
    : null;
  const macroReal = indicators?.macro.available
    ? indicators.macro.realInterestRatePct
    : null;
  const mayer = indicators?.mayer.available
    ? indicators.mayer.mayerMultiple
    : null;

  const deterministicRationale: Record<AssetClass, string> = {
    FIXED_INCOME:
      macroReal !== null && macroReal >= 5
        ? `Aproveita o juro real elevado (${macroReal.toFixed(1)}% a.a.) para liquidez e títulos pós/IPCA+.`
        : "Base defensiva para estabilidade e liquidez da carteira.",
    BR_STOCK:
      "Exposição a ações brasileiras geradoras de caixa e dividendos.",
    FII: "Renda passiva mensal em fundos imobiliários para compor fluxo.",
    US_STOCK:
      "Proteção cambial em dólar e participação nas maiores empresas globais.",
    CRYPTO:
      mayer !== null && mayer < 1.0
        ? `Assimetria favorável com Múltiplo de Mayer em ${mayer.toFixed(2)}, mantendo disciplina de risco.`
        : "Parcela assimétrica de longo prazo controlada por bandas de volatilidade.",
    CASH: "Reserva operacional imediata para oportunidades e despesas mensais.",
  };

  const fallbackResult: AllocationSuggestionResult = {
    riskProfile: params.riskProfile,
    targets: baselineTargets,
    rationaleByClass: deterministicRationale,
    summary: `Cenário de referência para o perfil ${params.riskProfile.toLowerCase()} com metas que somam 100%.`,
    modelUsed: "deterministic-ts",
  };

  if (getCandidateModels("PORTFOLIO_ALLOCATION", true).length === 0) return fallbackResult;
  const currentBreakdownPct = await loadCurrentAllocation();
  if (!currentBreakdownPct) return fallbackResult;

  const contextPayload = {
    riskProfile: params.riskProfile,
    currentBreakdownPct,
    macro: {
      selicPct: macroSelic,
      ipca12mPct: indicators?.macro.available
        ? indicators.macro.ipca12mPct
        : null,
      realInterestRatePct: macroReal,
    },
    cryptoCycle: {
      mayerMultiple: mayer,
      fearAndGreed: indicators?.fearAndGreed.available
        ? indicators.fearAndGreed.value
        : null,
    },
    classLabels: ASSET_CLASS_LABELS,
  };

  const aiResult = await generateStructuredWithFallback({
    task: "PORTFOLIO_ALLOCATION",
    schema: aiAllocationSchema,
    system: [
      "Você é um estrategista quantitativo de alocação de ativos falando em português do Brasil.",
      "Receberá o perfil de risco do usuário, alocação atual (%) e indicadores macro/cripto.",
      "Sugira metas percentuais inteiras para as 6 classes (FIXED_INCOME, BR_STOCK, FII, US_STOCK, CRYPTO, CASH) cuja soma dê EXATAMENTE 100.",
      "Escreva uma justificativa objetiva de 1 frase por classe e um resumo geral curto.",
    ].join(" "),
    prompt: JSON.stringify(contextPayload),
    maxOutputTokens: 900,
  });

  if (!aiResult.ok) {
    return fallbackResult;
  }

  return {
    riskProfile: params.riskProfile,
    targets: normalizeTargetsTo100(aiResult.data.targets),
    rationaleByClass: aiResult.data.rationaleByClass,
    summary: aiResult.data.summary,
    modelUsed: aiResult.modelUsed,
  };
}

export interface OpportunityRadarItem {
  symbol: string;
  name: string;
  assetClass: AssetClass;
  totalScore: number | null;
  magicFormulaScore: number | null;
  qualityDividendScore: number | null;
  highlights: string[];
  positiveHeadline: string | null;
  headlineLink: string | null;
  headlinePublisher: string | null;
  reason: string;
}

export interface OpportunityRadarResult {
  generatedAt: string;
  cached: boolean;
  disclaimer: string;
  items: OpportunityRadarItem[];
}

const REFERENCE_OPPORTUNITY_UNIVERSE: Array<{
  symbol: string;
  yahooSymbol: string;
  name: string;
  assetClass: AssetClass;
}> = [
  {
    symbol: "WEGE3",
    yahooSymbol: "WEGE3.SA",
    name: "WEG S.A.",
    assetClass: AssetClass.BR_STOCK,
  },
  {
    symbol: "ITUB4",
    yahooSymbol: "ITUB4.SA",
    name: "Itaú Unibanco",
    assetClass: AssetClass.BR_STOCK,
  },
  {
    symbol: "BBAS3",
    yahooSymbol: "BBAS3.SA",
    name: "Banco do Brasil",
    assetClass: AssetClass.BR_STOCK,
  },
  {
    symbol: "EGIE3",
    yahooSymbol: "EGIE3.SA",
    name: "Engie Brasil",
    assetClass: AssetClass.BR_STOCK,
  },
  {
    symbol: "TAEE11",
    yahooSymbol: "TAEE11.SA",
    name: "Taesa",
    assetClass: AssetClass.BR_STOCK,
  },
  {
    symbol: "BBSE3",
    yahooSymbol: "BBSE3.SA",
    name: "BB Seguridade",
    assetClass: AssetClass.BR_STOCK,
  },
  {
    symbol: "HGLG11",
    yahooSymbol: "HGLG11.SA",
    name: "CSHG Logística FII",
    assetClass: AssetClass.FII,
  },
  {
    symbol: "KNRI11",
    yahooSymbol: "KNRI11.SA",
    name: "Kinea Renda Imobiliária FII",
    assetClass: AssetClass.FII,
  },
  {
    symbol: "MXRF11",
    yahooSymbol: "MXRF11.SA",
    name: "Maxi Renda FII",
    assetClass: AssetClass.FII,
  },
  {
    symbol: "BTLG11",
    yahooSymbol: "BTLG11.SA",
    name: "BTG Pactual Logística FII",
    assetClass: AssetClass.FII,
  },
  {
    symbol: "XPML11",
    yahooSymbol: "XPML11.SA",
    name: "XP Malls FII",
    assetClass: AssetClass.FII,
  },
  {
    symbol: "MSFT",
    yahooSymbol: "MSFT",
    name: "Microsoft Corp.",
    assetClass: AssetClass.US_STOCK,
  },
  {
    symbol: "AAPL",
    yahooSymbol: "AAPL",
    name: "Apple Inc.",
    assetClass: AssetClass.US_STOCK,
  },
  {
    symbol: "GOOGL",
    yahooSymbol: "GOOGL",
    name: "Alphabet Inc.",
    assetClass: AssetClass.US_STOCK,
  },
  {
    symbol: "META",
    yahooSymbol: "META",
    name: "Meta Platforms Inc.",
    assetClass: AssetClass.US_STOCK,
  },
  {
    symbol: "VOO",
    yahooSymbol: "VOO",
    name: "Vanguard S&P 500 ETF",
    assetClass: AssetClass.US_STOCK,
  },
  {
    symbol: "SCHD",
    yahooSymbol: "SCHD",
    name: "Schwab US Dividend Equity ETF",
    assetClass: AssetClass.US_STOCK,
  },
  {
    symbol: "V",
    yahooSymbol: "V",
    name: "Visa Inc.",
    assetClass: AssetClass.US_STOCK,
  },
  {
    symbol: "JPM",
    yahooSymbol: "JPM",
    name: "JPMorgan Chase & Co.",
    assetClass: AssetClass.US_STOCK,
  },
];

/**
 * Evaluates liquid reference equities/FIIs NOT currently held in the user's
 * portfolio using quantitative fundamentals (24h cache, quality floor >= 50, up to 12 items).
 */
export async function fetchOpportunityRadar(
  options: { forceRefresh?: boolean } = {},
): Promise<OpportunityRadarResult> {
  if (!options.forceRefresh) {
    const cached = await prisma.marketIndicatorCache.findUnique({
      where: { key: OPPORTUNITY_CACHE_KEY },
    });
    if (cached && cached.expiresAt.getTime() > Date.now()) {
      const payload = cached.payloadJson as unknown as OpportunityRadarResult;
      return {
        ...payload,
        cached: true,
      };
    }
  }

  const ownedAssets = await prisma.asset.findMany({
    select: { symbol: true },
  });
  const ownedSet = new Set(
    ownedAssets.map((a) => a.symbol.trim().toUpperCase().replace(".SA", "")),
  );

  const unowned = REFERENCE_OPPORTUNITY_UNIVERSE.filter(
    (entry) => !ownedSet.has(entry.symbol.toUpperCase()),
  );
  const candidates = [
    ...unowned.filter((e) => e.assetClass === AssetClass.BR_STOCK).slice(0, 5),
    ...unowned.filter((e) => e.assetClass === AssetClass.FII).slice(0, 5),
    ...unowned.filter((e) => e.assetClass === AssetClass.US_STOCK).slice(0, 6),
  ];

  const evaluated = await Promise.allSettled(
    candidates.map(async (candidate) => {
      const score = await fetchAssetFundamentals(
        candidate.symbol,
        candidate.yahooSymbol,
        candidate.assetClass,
      ).catch(() => null);

      const totalScore = score?.totalScore ?? null;
      if (totalScore === null || totalScore < MIN_OPPORTUNITY_SCORE) {
        return null;
      }

      const reasonParts: string[] = [`Score quantitativo ${totalScore.toFixed(0)}/100`];
      if (score && score.highlights.length > 0) {
        reasonParts.push(score.highlights[0]);
      }

      const item: OpportunityRadarItem = {
        symbol: candidate.symbol,
        name: candidate.name,
        assetClass: candidate.assetClass,
        totalScore,
        magicFormulaScore: score?.magicFormulaScore ?? null,
        qualityDividendScore: score?.qualityDividendScore ?? null,
        highlights: score?.highlights ?? [],
        positiveHeadline: null,
        headlineLink: null,
        headlinePublisher: null,
        reason: reasonParts.join(" • "),
      };

      return item;
    }),
  );

  const sortedQualified = evaluated
    .filter(
      (res): res is PromiseFulfilledResult<OpportunityRadarItem | null> =>
        res.status === "fulfilled",
    )
    .map((res) => res.value)
    .filter((item): item is OpportunityRadarItem => item !== null)
    .sort((a, b) => (b.totalScore ?? -1) - (a.totalScore ?? -1));

  // Keep up to 5 per class so strong classes fill remaining slots without forcing weak assets
  const classCounts = new Map<AssetClass, number>();
  const items: OpportunityRadarItem[] = [];
  for (const item of sortedQualified) {
    const count = classCounts.get(item.assetClass) ?? 0;
    if (count >= 5) continue;
    classCounts.set(item.assetClass, count + 1);
    items.push(item);
    if (items.length >= 12) break;
  }

  const payload: OpportunityRadarResult = {
    generatedAt: new Date().toISOString(),
    cached: false,
    disclaimer:
      "Radar informativo baseado em múltiplos fundamentalistas públicos fora da carteira (cache 24h) — não constitui recomendação personalizada de compra.",
    items,
  };

  await prisma.marketIndicatorCache.upsert({
    where: { key: OPPORTUNITY_CACHE_KEY },
    update: {
      payloadJson: payload as unknown as Prisma.InputJsonValue,
      expiresAt: new Date(Date.now() + TWENTY_FOUR_HOURS_MS),
    },
    create: {
      key: OPPORTUNITY_CACHE_KEY,
      payloadJson: payload as unknown as Prisma.InputJsonValue,
      expiresAt: new Date(Date.now() + TWENTY_FOUR_HOURS_MS),
    },
  });

  return payload;
}

export interface CryptoOpportunityRadarItem {
  symbol: string;
  name: string;
  totalScore: number | null;
  mayerMultiple: number | null;
  annualizedVolatilityPct: number | null;
  sharpeRatio: number | null;
  drawdownFromHighPct: number | null;
  highlights: string[];
  positiveHeadline: string | null;
  headlineLink: string | null;
  headlinePublisher: string | null;
  reason: string;
}

export interface CryptoOpportunityRadarResult {
  generatedAt: string;
  cached: boolean;
  disclaimer: string;
  items: CryptoOpportunityRadarItem[];
}

const REFERENCE_CRYPTO_UNIVERSE: Array<{
  symbol: string;
  name: string;
}> = [
  { symbol: "BTC", name: "Bitcoin" },
  { symbol: "ETH", name: "Ethereum" },
  { symbol: "SOL", name: "Solana" },
  { symbol: "LINK", name: "Chainlink" },
  { symbol: "BNB", name: "BNB" },
  { symbol: "AVAX", name: "Avalanche" },
  { symbol: "XRP", name: "XRP" },
  { symbol: "ADA", name: "Cardano" },
];

/**
 * Evaluates liquid cryptocurrencies NOT currently held in the user's portfolio,
 * combining quantitative crypto scoring and recent positive headlines.
 */
export async function fetchCryptoOpportunityRadar(
  options: { forceRefresh?: boolean } = {},
): Promise<CryptoOpportunityRadarResult> {
  if (!options.forceRefresh) {
    const cached = await prisma.marketIndicatorCache.findUnique({
      where: { key: CRYPTO_OPPORTUNITY_CACHE_KEY },
    });
    if (cached && cached.expiresAt.getTime() > Date.now()) {
      const payload = cached.payloadJson as unknown as CryptoOpportunityRadarResult;
      return {
        ...payload,
        cached: true,
      };
    }
  }

  const ownedCrypto = await prisma.asset.findMany({
    where: { assetClass: AssetClass.CRYPTO },
    select: { symbol: true },
  });
  const ownedSet = new Set(
    ownedCrypto.map((a) => a.symbol.trim().toUpperCase().replace("-USD", "")),
  );

  const candidates = REFERENCE_CRYPTO_UNIVERSE.filter(
    (entry) => !ownedSet.has(entry.symbol),
  ).slice(0, 6);

  const evaluated = await Promise.allSettled(
    candidates.map(async (candidate) => {
      const score = await fetchCryptoAssetScore(
        candidate.symbol,
        candidate.name,
      ).catch(() => null);

      const totalScore = score?.totalScore ?? null;
      if (totalScore === null) {
        return null;
      }

      const reasonParts: string[] = [`Score Cripto ${totalScore.toFixed(0)}/100`];
      if (score && score.highlights.length > 0) {
        reasonParts.push(score.highlights[0]);
      }

      const item: CryptoOpportunityRadarItem = {
        symbol: candidate.symbol,
        name: score?.name || candidate.name,
        totalScore,
        mayerMultiple: score?.mayerMultiple ?? null,
        annualizedVolatilityPct: score?.annualizedVolatilityPct ?? null,
        sharpeRatio: score?.sharpeRatio ?? null,
        drawdownFromHighPct: score?.drawdownFromHighPct ?? null,
        highlights: score?.highlights ?? [],
        positiveHeadline: null,
        headlineLink: null,
        headlinePublisher: null,
        reason: reasonParts.join(" • "),
      };

      return item;
    }),
  );

  const items = evaluated
    .flatMap((res) =>
      res.status === "fulfilled" && res.value !== null ? [res.value] : [],
    )
    .sort((a, b) => (b.totalScore ?? -1) - (a.totalScore ?? -1))
    .slice(0, 6);

  const payload: CryptoOpportunityRadarResult = {
    generatedAt: new Date().toISOString(),
    cached: false,
    disclaimer:
      "Radar informativo baseado em tendência (MM200), Sharpe, volatilidade e capitalização fora da carteira (cache 24h) — não constitui recomendação de compra.",
    items,
  };

  await prisma.marketIndicatorCache.upsert({
    where: { key: CRYPTO_OPPORTUNITY_CACHE_KEY },
    update: {
      payloadJson: payload as unknown as Prisma.InputJsonValue,
      expiresAt: new Date(Date.now() + TWENTY_FOUR_HOURS_MS),
    },
    create: {
      key: CRYPTO_OPPORTUNITY_CACHE_KEY,
      payloadJson: payload as unknown as Prisma.InputJsonValue,
      expiresAt: new Date(Date.now() + TWENTY_FOUR_HOURS_MS),
    },
  });

  return payload;
}
