import { type Prisma, RecurrenceType, TransactionType } from "@prisma/client";
import { z } from "zod";
import { generateStructuredWithFallback, getCandidateModels } from "@/lib/ai/provider";
import { internalCategories, toNumber, type NumericLike } from "@/lib/money";
import { prisma } from "@/lib/prisma";

export { toNumber, type NumericLike } from "@/lib/money";

export interface ClassifierTransactionInput {
  accountId: string;
  institution: string;
  date: Date;
  amount: NumericLike;
  type: TransactionType;
  description: string;
  rawDescription: string;
  suggestedCategory?: string | null;
}

export interface ClassifierCounterpartCandidate {
  id?: string;
  accountId: string;
  date: Date;
  amount: NumericLike;
  type: TransactionType;
}

export interface ClassificationRuleInput {
  id: string;
  name: string;
  institutionFilter: string | null;
  keywordPattern: string | null;
  transactionType: TransactionType | null;
  minAmount: NumericLike | null;
  maxAmount: NumericLike | null;
  dayOfMonthStart: number | null;
  dayOfMonthEnd: number | null;
  targetCategory: string;
  targetRecurrenceType: RecurrenceType;
  generatedExplanation: string;
  isInternalTransfer: boolean;
  priority: number;
  isActive: boolean;
}

export interface ClassificationResult {
  category: string;
  recurrenceType: RecurrenceType;
  isRecurring: boolean;
  isInternalTransfer: boolean;
  explanation: string;
  ruleId: string | null;
}

const INTERNAL_TRANSFER_EXPLANATION =
  "Movimentação interna entre contas próprias / pagamento de fatura";

const INVOICE_PAYMENT_TERMS = [
  "PAGAMENTO FATURA",
  "PGTO FATURA",
  "PAGAMENTO DE FATURA",
];

/**
 * Normalizes text for accent-insensitive, case-insensitive matching.
 */
export function normalizeText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function matchesKeywordPattern(text: string, pattern: string): boolean {
  const trimmed = pattern.trim();
  if (!trimmed) {
    return true;
  }

  try {
    const regex = new RegExp(trimmed, "i");
    if (regex.test(text)) {
      return true;
    }
    return regex.test(normalizeText(text));
  } catch {
    return normalizeText(text).includes(normalizeText(trimmed));
  }
}

function matchesDayOfMonth(
  day: number,
  start: number | null,
  end: number | null,
): boolean {
  if (start === null && end === null) {
    return true;
  }

  const effectiveStart = start ?? 1;
  const effectiveEnd = end ?? 31;

  if (effectiveStart <= effectiveEnd) {
    return day >= effectiveStart && day <= effectiveEnd;
  }

  // Handles wrap-around windows like day 28..5 across month boundaries.
  return day >= effectiveStart || day <= effectiveEnd;
}

function detectInvoicePayment(input: ClassifierTransactionInput): ClassificationResult | null {
  const description = normalizeText(`${input.rawDescription} ${input.description}`);
  if (!INVOICE_PAYMENT_TERMS.some((term) => description.includes(normalizeText(term)))) {
    return null;
  }
  return {
    category: "Pagamento de Fatura",
    recurrenceType: RecurrenceType.NONE,
    isRecurring: false,
    isInternalTransfer: true,
    explanation: INTERNAL_TRANSFER_EXPLANATION,
    ruleId: null,
  };
}

function ruleMatchesTransaction(
  rule: ClassificationRuleInput,
  input: ClassifierTransactionInput,
): boolean {
  if (!rule.isActive) {
    return false;
  }

  if (rule.transactionType && rule.transactionType !== input.type) {
    return false;
  }

  if (rule.institutionFilter) {
    const expectedInstitution = normalizeText(rule.institutionFilter);
    const actualInstitution = normalizeText(input.institution);
    if (!actualInstitution.includes(expectedInstitution)) {
      return false;
    }
  }

  const absAmount = Math.abs(toNumber(input.amount));
  if (rule.minAmount !== null && absAmount < toNumber(rule.minAmount)) {
    return false;
  }
  if (rule.maxAmount !== null && absAmount > toNumber(rule.maxAmount)) {
    return false;
  }

  const dayOfMonth = input.date.getUTCDate();
  if (!matchesDayOfMonth(dayOfMonth, rule.dayOfMonthStart, rule.dayOfMonthEnd)) {
    return false;
  }

  if (rule.keywordPattern) {
    const searchableText = `${input.rawDescription} ${input.description}`;
    if (!matchesKeywordPattern(searchableText, rule.keywordPattern)) {
      return false;
    }
  }

  return true;
}

function buildFallbackExplanation(input: ClassifierTransactionInput): string {
  const combined = normalizeText(`${input.rawDescription} ${input.description}`);
  const institution = input.institution.trim() || "conta registrada";

  if (combined.includes("pix")) {
    return `Movimentação via Pix registrada em ${institution}`;
  }
  if (combined.includes("ted") || combined.includes("doc")) {
    return `Transferência via TED/DOC registrada em ${institution}`;
  }
  if (combined.includes("deb") || combined.includes("debito")) {
    return `Compra via débito registrada em ${institution}`;
  }
  if (combined.includes("cartao") || combined.includes("credito")) {
    return `Lançamento no cartão registrado em ${institution}`;
  }

  const direction = input.type === TransactionType.INCOME ? "Entrada" : "Saída";
  return `${direction} registrada em ${institution}`;
}

/**
 * Classifies a transaction in 3 ordered stages:
 * 1) Explicit credit card bill payment description
 * 2) Active ClassificationRule evaluation ordered by descending priority
 * 3) Descriptive fallback preserving suggestedCategory (or "Outros")
 */
export function classifyTransaction(
  input: ClassifierTransactionInput,
  rules: ClassificationRuleInput[],
  _counterpartCandidates: ClassifierCounterpartCandidate[] = [],
): ClassificationResult {
  void _counterpartCandidates; // Retained for caller compatibility. Amount and time do not prove a transfer.
  const internalMatch = detectInvoicePayment(input);
  if (internalMatch) {
    return internalMatch;
  }

  const sortedActiveRules = [...rules]
    .filter((rule) => rule.isActive)
    .sort((a, b) => b.priority - a.priority);

  for (const rule of sortedActiveRules) {
    if (ruleMatchesTransaction(rule, input)) {
      return {
        category: rule.targetCategory,
        recurrenceType: rule.targetRecurrenceType,
        isRecurring: rule.targetRecurrenceType !== RecurrenceType.NONE,
        isInternalTransfer: rule.isInternalTransfer,
        explanation: rule.generatedExplanation,
        ruleId: rule.id,
      };
    }
  }

  const suggestedCategory = input.suggestedCategory?.trim();
  const fallbackCategory = suggestedCategory && internalCategories.some(
    (category) => normalizeText(category) === normalizeText(suggestedCategory),
  ) ? "Transferência" : suggestedCategory || "Outros";
  return {
    category: fallbackCategory,
    recurrenceType: RecurrenceType.NONE,
    isRecurring: false,
    isInternalTransfer: false,
    explanation: buildFallbackExplanation(input),
    ruleId: null,
  };
}

export interface ReprocessOptions {
  ruleId?: string;
  from?: Date;
  until?: Date;
  ids?: string[];
}

export function classificationFields(tx: ClassificationResult): ClassificationResult {
  return {
    category: tx.category,
    recurrenceType: tx.recurrenceType,
    isRecurring: tx.isRecurring,
    isInternalTransfer: tx.isInternalTransfer,
    explanation: tx.explanation,
    ruleId: tx.ruleId,
  };
}

export function preserveManualClassification(
  current: ClassificationResult,
  proposed: ClassificationResult,
  manualFields: readonly string[],
): ClassificationResult {
  const fields = new Set(manualFields);
  const preserveTransfer = fields.has("isInternalTransfer");
  const preserveRecurrence = fields.has("recurrenceType");
  return {
    category: fields.has("category") ? current.category : proposed.category,
    recurrenceType: preserveRecurrence ? current.recurrenceType : proposed.recurrenceType,
    isRecurring: preserveRecurrence ? current.isRecurring : proposed.isRecurring,
    isInternalTransfer: preserveTransfer ? current.isInternalTransfer : proposed.isInternalTransfer,
    explanation: fields.has("explanation") ? current.explanation : proposed.explanation,
    ruleId: fields.has("category") || preserveRecurrence || preserveTransfer || fields.has("explanation")
      ? current.ruleId
      : proposed.ruleId,
  };
}

export const MAX_RULE_PREVIEW_ROWS = 2000;

export async function planRuleChanges(
  db: Prisma.TransactionClient,
  options: ReprocessOptions,
) {
  const rules = await db.classificationRule.findMany({
    where: { isActive: true },
    orderBy: [{ priority: "desc" }, { id: "asc" }],
  });
  const transactions = await db.transaction.findMany({
    where: {
      reconciliation: "CONFIRMED",
      // No legacy per-field provenance exists. Preserve these decisions until reviewed.
      source: { not: "LEGACY" },
      ...(options.ids ? { id: { in: options.ids } } : {}),
      ...(options.from || options.until
        ? { date: { gte: options.from, lt: options.until } }
        : {}),
    },
    include: { account: { select: { institution: true } } },
    orderBy: [{ date: "asc" }, { id: "asc" }],
    take: MAX_RULE_PREVIEW_ROWS + 1,
  });

  if (transactions.length > MAX_RULE_PREVIEW_ROWS) {
    throw new Error("Reduza o intervalo para revisar até 2.000 lançamentos por lote.");
  }

  const changes = transactions.flatMap((tx) => {
    const classified = classifyTransaction({ ...tx, institution: tx.account.institution, suggestedCategory: tx.category }, rules);
    if (!classified.ruleId || (options.ruleId && classified.ruleId !== options.ruleId)) return [];
    const before = classificationFields(tx);
    const after = preserveManualClassification(before, classified, tx.manualFields);
    if ((Object.keys(before) as Array<keyof ClassificationResult>).every((key) => before[key] === after[key])) return [];
    return [{ id: tx.id, updatedAt: tx.updatedAt.toISOString(), before, after, description: tx.description }];
  });
  return { processed: transactions.length, changes };
}

export interface AiBatchClassifyResult {
  skipped: boolean;
  reason?: string;
  candidates: number;
  updated: number;
  modelUsed?: string;
}

const ALLOWED_AI_CATEGORIES = [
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
] as const;

const CLASSIFICATION_CLUES: ReadonlyArray<readonly [string, RegExp]> = [
  ["ALIMENTACAO", /restaurante|lanchonete|padaria|pizzaria/],
  ["MERCADO", /supermercado|mercearia|atacarejo/],
  ["TRANSPORTE", /combustivel|auto posto|pedagio|estacionamento/],
  ["SAUDE", /farmacia|drogaria|clinica|hospital/],
  ["EDUCACAO", /universidade|colegio|escola|curso/],
  ["ASSINATURA", /assinatura|mensalidade/],
  ["SALARIO", /salario|folha de pagamento/],
  ["TRANSFERENCIA", /\bpix\b|\bted\b/],
];

export function classificationClues(description: string) {
  const normalized = normalizeText(description);
  return CLASSIFICATION_CLUES.flatMap(([label, pattern]) => pattern.test(normalized) ? [label] : []);
}

const aiClassificationBatchSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      category: z.enum(ALLOWED_AI_CATEGORIES),
      explanation: z.string().min(3).max(160),
      confidence: z.number().min(0).max(1),
    }),
  ),
});

/**
 * Classifies transactions left in generic categories ("Outros", "Transfer - PIX", etc.)
 * after fixed rules run, sending only sanitized fields to the lightweight AI tier.
 */
export async function classifyUnknownTransactionsWithAi(
  options: { limit?: number } = {},
): Promise<AiBatchClassifyResult> {
  const limit = Math.min(Math.max(options.limit ?? 15, 1), 30);

  if (getCandidateModels("BATCH_CLASSIFY", true).length === 0) {
    return { skipped: true, reason: "IA externa desabilitada para classificação.", candidates: 0, updated: 0 };
  }

  const candidates = await prisma.transaction.findMany({
    where: {
      isInternalTransfer: false,
      ruleId: null,
      reconciliation: "CONFIRMED",
      source: { not: "LEGACY" },
      NOT: [{ manualFields: { hasSome: ["category", "explanation"] } }, { explanation: { startsWith: "[IA]" } }],
      category: {
        in: [
          "Outros",
          "Transfer - PIX",
          "Transfer - TED",
          "Uncategorized",
          "Sem Categoria",
        ],
      },
    },
    orderBy: { date: "desc" },
    take: limit,
  });

  if (candidates.length === 0) {
    return {
      skipped: false,
      candidates: 0,
      updated: 0,
    };
  }

  const sanitizedBatch = candidates.map((tx, index) => ({
    id: String(index + 1),
    type: tx.type,
    clues: classificationClues(tx.description + " " + tx.rawDescription),
  }));

  const aiResult = await generateStructuredWithFallback({
    task: "BATCH_CLASSIFY",
    schema: aiClassificationBatchSchema,
    system: [
      "Você é um classificador financeiro pessoal brasileiro.",
      "Receberá um lote JSON com direção e pistas de categoria, sem descrição original.",
      "Para cada item, escolha a melhor categoria dentro da lista permitida, escreva uma explicação curta em português (ex.: 'Possível gasto com delivery ou alimentação') e informe confidence de 0 a 1.",
      "Se não houver pista suficiente (ex.: transferência genérica sem estabelecimento identificável), mantenha 'Outros' com confidence abaixo de 0.6.",
    ].join(" "),
    prompt: `Classifique estas transações:\n${JSON.stringify(sanitizedBatch)}`,
    maxOutputTokens: 1200,
  });

  if (!aiResult.ok) {
    return {
      skipped: true,
      reason: aiResult.reason,
      candidates: candidates.length,
      updated: 0,
    };
  }

  const candidateById = new Map(candidates.map((tx, index) => [String(index + 1), tx]));
  let updated = 0;

  for (const item of aiResult.data.items) {
    const candidate = candidateById.get(item.id);
    if (!candidate) {
      continue;
    }

    if (
      item.confidence < 0.65 ||
      item.category === "Outros" ||
      item.category === candidate.category
    ) {
      continue;
    }

    const result = await prisma.transaction.updateMany({
      where: { id: candidate.id, updatedAt: candidate.updatedAt },
      data: {
        category: item.category,
        explanation: `[IA] ${item.explanation}`,
      },
    });
    updated += result.count;
  }

  return {
    skipped: false,
    candidates: candidates.length,
    updated,
    modelUsed: aiResult.modelUsed,
  };
}
