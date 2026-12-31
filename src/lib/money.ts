import { Prisma, type TransactionType } from "@prisma/client";

export type NumericLike = number | string | { toString(): string };

export function toNumber(value: NumericLike) {
  const n = Number(value.toString());
  if (!Number.isFinite(n)) throw new RangeError("Valor não finito");
  return n;
}

// Prisma Decimal rounds ties away from zero, once per booked amount.
export const decimal = (value: NumericLike) => new Prisma.Decimal(value.toString());
export const money = (value: NumericLike) =>
  decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toNumber();
export function inBrl(amount: NumericLike, currency: string, rate?: NumericLike | null) {
  if (currency === "BRL") return money(amount);
  if (currency !== "USD" || !rate || toNumber(rate) <= 0) return null;
  return money(decimal(amount).mul(rate.toString()));
}

// A new shortcut or wallet can exist before its first balance observation.
export function hasKnownBalance(account: { externalId?: string | null; balanceObservedAt?: Date | null }) {
  return (
    !!account.balanceObservedAt ||
    !(account.externalId?.startsWith("shortcut-acc-") || account.externalId === "binance-wallet-main")
  );
}

export const monthKey = (d: Date) => d.toISOString().slice(0, 7);
export function monthStart(d: Date, offset = 0) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1));
}
export function competence(date: Date, type: TransactionType, category: string, ownership: string) {
  const salary = /salario|salary/i.test(category.normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
  return type === "INCOME" && date.getUTCDate() >= 25 && (salary || ownership === "BENEFIT")
    ? monthStart(date, 1)
    : date;
}

export function snapshotWindow<T extends { dateIso: string }>(rows: T[], days: number, reference: Date) {
  const until = Date.UTC(reference.getUTCFullYear(), reference.getUTCMonth(), reference.getUTCDate() + 1);
  return rows.filter((row) => {
    const time = Date.parse(row.dateIso);
    return time >= until - days * 86400000 && time < until;
  });
}

export const internalCategories = ["Transferência Interna", "Pagamento de Fatura", "Same person transfer"];
export interface Booking {
  amount: NumericLike;
  settledAmount: NumericLike | null;
  accountCurrency: string | null;
  account: { currency: string };
  source: string;
  externalId: string | null;
  fxRate: NumericLike | null;
  fxSource: string | null;
  fxDate: Date | null;
  originalCurrency: string | null;
}

// A legacy bank import may have silently stored the purchase currency instead of settlement.
export function settlement(tx: Booking) {
  const currency = tx.accountCurrency ?? tx.account.currency;
  if (
    tx.settledAmount == null &&
    (((tx.originalCurrency || (tx.source !== "LEGACY" && tx.source !== "MANUAL")) &&
      tx.originalCurrency !== currency) ||
      (tx.source === "LEGACY" && tx.externalId?.startsWith("pluggy-")))
  )
    return null;
  return Math.abs(toNumber(tx.settledAmount ?? tx.amount));
}

export function bookedBrl(tx: Booking): number | null {
  const amount = settlement(tx);
  if (amount == null) return null;
  return inBrl(
    amount,
    tx.accountCurrency ?? tx.account.currency,
    tx.fxDate && tx.fxSource ? tx.fxRate : null,
  );
}
