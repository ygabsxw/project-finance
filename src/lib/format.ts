import {
  AccountOwnership,
  AccountType,
  AssetClass,
  RecurrenceType,
  TransactionType,
} from "@prisma/client";

export type DisplayCurrency = "BRL" | "USD";

export function formatCurrency(
  value: number,
  currency: DisplayCurrency | string = "BRL",
): string {
  const normalized = currency.toUpperCase() === "USD" ? "USD" : "BRL";
  return value.toLocaleString(normalized === "USD" ? "en-US" : "pt-BR", {
    style: "currency",
    currency: normalized,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatPercent(value: number, decimals = 1): string {
  return value.toLocaleString("pt-BR",{minimumFractionDigits:decimals,maximumFractionDigits:decimals})+"%";
}

export function formatDateBr(dateInput: Date | string): string {
  const d = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  return d.toLocaleDateString("pt-BR", {
    timeZone: "UTC",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export function formatDateShortBr(dateInput: Date | string): string {
  const d = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  return d.toLocaleDateString("pt-BR", {
    timeZone: "UTC",
    day: "2-digit",
    month: "2-digit",
  });
}

export const ASSET_CLASS_LABELS: Record<AssetClass, string> = {
  FIXED_INCOME: "Renda Fixa",
  BR_STOCK: "Ações BR",
  FII: "FIIs",
  US_STOCK: "Exterior",
  CRYPTO: "Cripto",
  CASH: "Caixa",
};

export const RECURRENCE_LABELS: Record<RecurrenceType, string> = {
  MONTHLY_FIXED: "Fixo Mensal",
  SUBSCRIPTION: "Assinatura",
  VARIABLE: "Variável",
  NONE: "Avulso",
};

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  CHECKING: "Conta Corrente",
  CREDIT_CARD: "Cartão de Crédito",
  INVESTMENT: "Investimentos",
  CRYPTO_WALLET: "Carteira Cripto",
};

export const ACCOUNT_OWNERSHIP_LABELS: Record<AccountOwnership, string> = {
  PERSONAL: "Própria (Meu dinheiro)",
  BENEFIT: "Benefício (VR / VA)",
  THIRD_PARTY: "Terceiros / Adicional",
};

export function csvCell(cell: string | number | boolean | null | undefined) {
  const raw = cell == null ? "" : String(cell);
  const safe = typeof cell === "string" && /^[\s\u0000-\u001f]*[=+@-]/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export function triggerCsvDownload(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>,
): void {
  const csvBody = [
    headers.map(csvCell).join(";"),
    ...rows.map((row) => row.map(csvCell).join(";")),
  ].join("\r\n");

  const blob = new Blob([`\uFEFF${csvBody}`], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const TRANSACTION_TYPE_LABELS: Record<TransactionType, string> = {
  INCOME: "Receita",
  EXPENSE: "Despesa",
};

export type PaymentMethodKind =
  | "APPLE_PAY"
  | "PIX"
  | "CREDIT_CARD"
  | "DEBIT"
  | "TRANSFER"
  | "OTHER";

export interface PaymentMethodInfo {
  label: string;
  kind: PaymentMethodKind;
}

/**
 * Infers the payment instrument/channel from raw bank description, clean description,
 * and account type for clear display in the Transactions table.
 */
export function detectPaymentMethod(
  rawDescription: string,
  description: string,
  accountType: AccountType,
): PaymentMethodInfo {
  const normalized = `${rawDescription} ${description}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  if (normalized.includes("apple pay")) {
    return { label: "Apple Pay", kind: "APPLE_PAY" };
  }
  if (normalized.includes("pix")) {
    return { label: "Pix", kind: "PIX" };
  }
  if (
    accountType === AccountType.CREDIT_CARD ||
    normalized.includes("cartao") ||
    normalized.includes("credito")
  ) {
    return { label: "Cartão de Crédito", kind: "CREDIT_CARD" };
  }
  if (
    normalized.includes("deb ") ||
    normalized.includes("debito") ||
    normalized.includes("compra deb")
  ) {
    return { label: "Débito", kind: "DEBIT" };
  }
  if (normalized.includes("ted") || normalized.includes("doc")) {
    return { label: "TED / DOC", kind: "TRANSFER" };
  }

  return {
    label: ACCOUNT_TYPE_LABELS[accountType] ?? "Conta",
    kind: "OTHER",
  };
}

