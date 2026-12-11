import type { RecurrenceType, TransactionType } from "@prisma/client";
import { toNumber, type NumericLike } from "@/lib/engines/classifier";

const COMMERCIAL_HINT_REGEX =
  /\b(ltda|s\/a|sa|me|epp|eireli|comercio|servicos|banco|bank|ifood|uber|spotify|netflix|google|apple|amazon|mercado|supermercado|drogaria|farmacia|restaurante|padaria|cinemark|fapemig|store|shop|digital|club|assinatura)\b/i;

const TRANSFER_PERSON_PREFIX_REGEX =
  /^(pix\s+(?:enviado|recebido|env|rec)|ted\s+(?:recebida|enviada)|doc\s+(?:recebido|enviado)|transfer[êe]ncia\s+(?:para|de))\s*(?:-|–|:|\bde\b|\bpara\b)\s*(.+)$/i;

/**
 * Masks sensitive personal identifiers (CPF, CNPJ, bank account/branch numbers,
 * e-mails, phones, UUID Pix keys, and individual names on P2P transfers)
 * before any text is sent to an external AI provider.
 */
export function sanitizeTextForAi(text: string): string {
  let out = text.trim();
  if (!out) {
    return "";
  }

  // UUID Pix keys
  out = out.replace(
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    "[CHAVE_PIX]",
  );

  // E-mails
  out = out.replace(
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    "[EMAIL]",
  );

  // CNPJ and CPF (formatted or 11-14 raw digits)
  out = out.replace(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g, "[CNPJ]");
  out = out.replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, "[CPF]");
  out = out.replace(/\b\d{11,14}\b/g, "[DOC]");

  // Brazilian phone numbers
  out = out.replace(
    /(?:\+?55\s?)?(?:\(?\d{2}\)?\s?)9?\d{4}-?\d{4}\b/g,
    "[TELEFONE]",
  );

  // Bank codes, branch and account strings (e.g. "BCO 348 AGE 1 CTA 8326850")
  out = out.replace(
    /\b(bco|banco|age|agencia|agência|cta|conta)\s*[:#-]?\s*[0-9xX-]{1,12}\b/gi,
    "$1 [CONTA]",
  );

  // Mask individual person names on P2P Pix/TED transfers while keeping commercial merchants
  const transferMatch = out.match(TRANSFER_PERSON_PREFIX_REGEX);
  if (transferMatch) {
    const prefix = transferMatch[1];
    const counterparty = transferMatch[2].trim();
    if (counterparty && !COMMERCIAL_HINT_REGEX.test(counterparty)) {
      out = `${prefix} - [TERCEIRO]`;
    }
  }

  return out.replace(/\s+/g, " ").trim();
}

export interface SanitizedTransactionInput {
  date: Date | string;
  amount: NumericLike;
  type: TransactionType;
  category: string;
  description: string;
  institution: string;
  isRecurring?: boolean;
  recurrenceType?: RecurrenceType;
}

export interface SanitizedTransactionPayload {
  date: string;
  amount: number;
  type: TransactionType;
  category: string;
  cleanDescription: string;
  institution: string;
  isRecurring: boolean;
  recurrenceType: RecurrenceType | "NONE";
}

/**
 * Projects only non-PII structured fields of a transaction for AI processing.
 */
export function sanitizeTransactionForAi(
  tx: SanitizedTransactionInput,
): SanitizedTransactionPayload {
  const isoDate =
    typeof tx.date === "string"
      ? tx.date.slice(0, 10)
      : tx.date.toISOString().slice(0, 10);

  return {
    date: isoDate,
    amount: Math.round(Math.abs(toNumber(tx.amount)) * 100) / 100,
    type: tx.type,
    category: sanitizeTextForAi(tx.category),
    cleanDescription: sanitizeTextForAi(tx.description),
    institution: sanitizeTextForAi(tx.institution),
    isRecurring: Boolean(tx.isRecurring),
    recurrenceType: tx.recurrenceType ?? "NONE",
  };
}

/**
 * Recursively sanitizes string leaves inside arbitrary JSON-serializable payloads.
 */
export function sanitizeObjectForAi<T>(value: T): T {
  if (typeof value === "string") {
    return sanitizeTextForAi(value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeObjectForAi(item)) as unknown as T;
  }
  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (
        key === "externalId" ||
        key === "rawDescription" ||
        key === "email" ||
        key === "userEmail"
      ) {
        continue;
      }
      result[key] = sanitizeObjectForAi(val);
    }
    return result as T;
  }
  return value;
}
