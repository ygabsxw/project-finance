import { RecurrenceType, TransactionType } from "@prisma/client";
import { z } from "zod";
import { generateStructuredWithFallback } from "@/lib/ai/provider";
import { sanitizeTransactionForAi } from "@/lib/ai/sanitizer";
import { prisma } from "@/lib/prisma";

export type NumericLike = number | string | { toString(): string };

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
  "PGTO CARTAO",
  "PGTO FATURA",
  "PAGAMENTO DE FATURA",
  "FATURA CARTAO",
];

const OWN_ACCOUNT_TRANSFER_TERMS = [
  "MESMA TITULARIDADE",
  "TRANSFERENCIA ENTRE CONTAS",
  "TRANSF ENTRE CONTAS",
  "TRANSFERENCIA INTERNA",
  "SAME PERSON TRANSFER",
  "SAME PERSON",
  "INTERNAL TRANSFER",
  "CREDIT CARD PAYMENT",
];

const TRANSFER_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Converts Prisma Decimal, numeric string, or number into a finite JS number.
 */
export function toNumber(value: NumericLike): number {
  if (typeof value === "number") {
    return value;
  }
  const parsed = Number(value.toString());
  return Number.isFinite(parsed) ? parsed : 0;
}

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

function detectInternalTransfer(
  input: ClassifierTransactionInput,
  counterpartCandidates: ClassifierCounterpartCandidate[],
): ClassificationResult | null {
  const normalizedCombined = normalizeText(
    `${input.rawDescription} ${input.description}`,
  );

  const isInvoicePayment = INVOICE_PAYMENT_TERMS.some((term) =>
    normalizedCombined.includes(normalizeText(term)),
  );

  if (isInvoicePayment) {
    return {
      category: "Pagamento de Fatura",
      recurrenceType: RecurrenceType.NONE,
      isRecurring: false,
      isInternalTransfer: true,
      explanation: INTERNAL_TRANSFER_EXPLANATION,
      ruleId: null,
    };
  }

  const inputAbsAmount = Math.abs(toNumber(input.amount));
  const inputTime = input.date.getTime();

  const hasCounterpart = counterpartCandidates.some((candidate) => {
    if (candidate.accountId === input.accountId) {
      return false;
    }
    if (candidate.type === input.type) {
      return false;
    }

    const candidateAbsAmount = Math.abs(toNumber(candidate.amount));
    if (Math.abs(candidateAbsAmount - inputAbsAmount) > 0.01) {
      return false;
    }

    const timeDiff = Math.abs(candidate.date.getTime() - inputTime);
    return timeDiff <= TRANSFER_WINDOW_MS;
  });

  const normalizedCategory = normalizeText(input.suggestedCategory ?? "");
  const hasExplicitOwnTransferTerm = OWN_ACCOUNT_TRANSFER_TERMS.some((term) => {
    const normalizedTerm = normalizeText(term);
    return (
      normalizedCombined.includes(normalizedTerm) ||
      normalizedCategory.includes(normalizedTerm)
    );
  });

  if (hasCounterpart || hasExplicitOwnTransferTerm) {
    return {
      category: "Transferência Interna",
      recurrenceType: RecurrenceType.NONE,
      isRecurring: false,
      isInternalTransfer: true,
      explanation: INTERNAL_TRANSFER_EXPLANATION,
      ruleId: null,
    };
  }

  return null;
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
 * 1) Internal transfers & credit card bill payments deduplication
 * 2) Active ClassificationRule evaluation ordered by descending priority
 * 3) Descriptive fallback preserving suggestedCategory (or "Outros")
 */
export function classifyTransaction(
  input: ClassifierTransactionInput,
  rules: ClassificationRuleInput[],
  counterpartCandidates: ClassifierCounterpartCandidate[] = [],
): ClassificationResult {
  const internalMatch = detectInternalTransfer(input, counterpartCandidates);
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

  const fallbackCategory = input.suggestedCategory?.trim() || "Outros";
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
  onlyUncategorized?: boolean;
}

export interface ReprocessSummary {
  processed: number;
  updated: number;
}

/**
 * Re-evaluates persisted transactions against active ClassificationRules (or a newly
 * created rule) and updates only rows whose classification changed.
 */
export async function reprocessTransactionsWithRules(
  options: ReprocessOptions = {},
): Promise<ReprocessSummary> {
  const activeRules = await prisma.classificationRule.findMany({
    where: {
      isActive: true,
      ...(options.ruleId ? { id: options.ruleId } : {}),
    },
    orderBy: { priority: "desc" },
  });

  const transactions = await prisma.transaction.findMany({
    where: options.onlyUncategorized ? { category: "Outros" } : undefined,
    include: {
      account: {
        select: {
          institution: true,
        },
      },
    },
    orderBy: { date: "asc" },
  });

  let updated = 0;

  for (const tx of transactions) {
    const txTime = tx.date.getTime();
    const counterparts: ClassifierCounterpartCandidate[] = transactions.filter(
      (candidate) =>
        candidate.id !== tx.id &&
        Math.abs(candidate.date.getTime() - txTime) <= TRANSFER_WINDOW_MS,
    );

    const next = classifyTransaction(
      {
        accountId: tx.accountId,
        institution: tx.account.institution,
        date: tx.date,
        amount: tx.amount,
        type: tx.type,
        description: tx.description,
        rawDescription: tx.rawDescription,
        suggestedCategory: tx.category,
      },
      activeRules,
      counterparts,
    );

    // When filtering by a single newly created rule, skip rows that didn't match it
    // unless they were already marked as internal transfers.
    if (options.ruleId && next.ruleId !== options.ruleId && !next.isInternalTransfer) {
      continue;
    }

    const hasChanged =
      next.category !== tx.category ||
      next.recurrenceType !== tx.recurrenceType ||
      next.isRecurring !== tx.isRecurring ||
      next.isInternalTransfer !== tx.isInternalTransfer ||
      next.explanation !== tx.explanation ||
      next.ruleId !== tx.ruleId;

    if (!hasChanged) {
      continue;
    }

    await prisma.transaction.update({
      where: { id: tx.id },
      data: {
        category: next.category,
        recurrenceType: next.recurrenceType,
        isRecurring: next.isRecurring,
        isInternalTransfer: next.isInternalTransfer,
        explanation: next.explanation,
        ruleId: next.ruleId,
      },
    });

    updated += 1;
  }

  return {
    processed: transactions.length,
    updated,
  };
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

  const candidates = await prisma.transaction.findMany({
    where: {
      isInternalTransfer: false,
      ruleId: null,
      category: {
        in: [
          "Outros",
          "Transfer - PIX",
          "Transfer - TED",
          "Uncategorized",
          "Sem Categoria",
        ],
      },
      NOT: {
        explanation: {
          startsWith: "[IA]",
        },
      },
    },
    include: {
      account: {
        select: {
          institution: true,
        },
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

  const sanitizedBatch = candidates.map((tx) => ({
    id: tx.id,
    ...sanitizeTransactionForAi({
      date: tx.date,
      amount: toNumber(tx.amount),
      type: tx.type,
      category: tx.category,
      description: tx.description || tx.rawDescription,
      institution: tx.account.institution,
      isRecurring: tx.isRecurring,
      recurrenceType: tx.recurrenceType,
    }),
  }));

  const aiResult = await generateStructuredWithFallback({
    task: "BATCH_CLASSIFY",
    schema: aiClassificationBatchSchema,
    system: [
      "Você é um classificador financeiro pessoal brasileiro.",
      "Receberá um lote JSON de transações bancárias já anonimizadas.",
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

  const candidateById = new Map(candidates.map((tx) => [tx.id, tx]));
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

    await prisma.transaction.update({
      where: { id: candidate.id },
      data: {
        category: item.category,
        explanation: `[IA] ${item.explanation}`,
      },
    });
    updated += 1;
  }

  return {
    skipped: false,
    candidates: candidates.length,
    updated,
    modelUsed: aiResult.modelUsed,
  };
}
