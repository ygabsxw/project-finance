import type { Account, FinancialGoal, NetWorthSnapshot, Transaction } from "@prisma/client";
import { z } from "zod";
import { hasKnownBalance, bookedBrl, inBrl, internalCategories, money, toNumber } from "./money";

const DAY = 86400000;
export interface CashEvent {
  date: string;
  name: string;
  amount: number;
  kind: "Confirmado" | "Estimado" | "Meta" | "Simulação";
}
const iso = (date: Date) => date.toISOString().slice(0, 10);
function dayOfMonth(now: Date, day: number, offset: number) {
  const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset + 1, 0));
  last.setUTCDate(Math.min(day, last.getUTCDate()));
  return last;
}

export function calendar(
  now: Date,
  accounts: Account[],
  txs: Transaction[],
  goals: FinancialGoal[],
  rate: number | null,
  pending: ReadonlySet<string> = new Set(),
) {
  const start = new Date(iso(now));
  const end = new Date(+start + 30 * DAY);
  const events: CashEvent[] = [];
  const gaps: string[] = [];
  let cash = 0,
    cashKnown = false;
  const owned = new Map(accounts.filter((a) => a.ownership === "PERSONAL").map((a) => [a.id, a]));
  const next = (day: number) => {
    const current = dayOfMonth(now, day, 0);
    return current < start ? dayOfMonth(now, day, 1) : current;
  };
  for (const account of owned.values()) {
    if (!["CHECKING", "CREDIT_CARD"].includes(account.type)) continue;
    if (!hasKnownBalance(account)) {
      gaps.push(account.name + " sem saldo informado");
      continue;
    }
    const value = inBrl(account.balance, account.currency, rate);
    if (value === null) {
      gaps.push(account.name + " sem câmbio");
      continue;
    }
    if (account.type === "CHECKING") {
      cashKnown = true;
      cash = money(cash + value);
      continue;
    }
    if (value <= 0) continue;
    if (!account.dueDay) {
      gaps.push(account.name + " sem vencimento");
      continue;
    }
    const due = next(account.dueDay);
    if (due < end)
      events.push({ date: iso(due), name: "Fatura · " + account.name, amount: -value, kind: "Estimado" });
  }
  if (!cashKnown) gaps.push("Sem saldo de conta corrente");
  const seen = new Set<string>();
  for (const tx of [...txs].sort((a, b) => +b.date - +a.date)) {
    const account = owned.get(tx.accountId);
    if (
      !account ||
      account.type !== "CHECKING" ||
      tx.isInternalTransfer ||
      internalCategories.includes(tx.category)
    )
      continue;
    if (pending.has(tx.id)) {
      gaps.push("Possível duplicidade");
      continue;
    }
    if (tx.reconciliation !== "CONFIRMED") {
      if (tx.reconciliation === "PENDING") gaps.push("Lançamento a conferir");
      continue;
    }
    const key = JSON.stringify([tx.accountId, tx.type, tx.description.toLowerCase()]);
    const future = iso(tx.date) > iso(start);
    if (!future && (!tx.isRecurring || seen.has(key))) continue;
    seen.add(key);
    const date = future ? tx.date : next(tx.date.getUTCDate());
    if (!future && iso(tx.date) === iso(date)) continue;
    if (date < start || date >= end) continue;
    const amount = bookedBrl({ ...tx, account });
    if (amount === null) {
      gaps.push(tx.description + " sem conversão");
      continue;
    }
    events.push({
      date: iso(date),
      name: tx.description,
      amount: tx.type === "INCOME" ? amount : -amount,
      kind: future ? "Confirmado" : "Estimado",
    });
  }
  for (const goal of goals) {
    if (!goal.monthlyContributionPlan || goal.targetDate < start) continue;
    const amount = inBrl(goal.monthlyContributionPlan, goal.currency, rate);
    if (amount === null) {
      gaps.push(goal.name + " sem conversão");
      continue;
    }
    const due = next(goal.targetDate.getUTCDate());
    if (due < end && amount > 0)
      events.push({ date: iso(due), name: goal.name, amount: -amount, kind: "Meta" });
  }
  return { cash, cashKnown, events, gaps };
}

export function project(cash: number, events: CashEvent[]) {
  let balance = cash,
    minimum = cash,
    lowDate: string | null = null;
  const rows = [...events]
    .sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount)
    .map((event) => {
      balance = money(balance + event.amount);
      if (balance < minimum) {
        minimum = balance;
        lowDate = event.date;
      }
      return { ...event, balance };
    });
  return { rows, balance, minimum, lowDate };
}

const holdings = z.object({
  assets: z.array(
    z.object({
      id: z.string(),
      currency: z.string(),
      quantity: z.coerce.number().finite(),
      price: z.coerce.number().finite(),
    }),
  ),
});
export function attribution(
  before: NetWorthSnapshot,
  after: NetWorthSnapshot,
  flows: { deposits: number; withdrawals: number },
) {
  const change = money(toNumber(after.totalBrl) - toNumber(before.totalBrl));
  const a = holdings.safeParse(before.positions),
    b = holdings.safeParse(after.positions);
  let price = 0,
    fx = 0,
    covered = 0;
  if (a.success && b.success) {
    const byId = new Map(a.data.assets.map((x) => [x.id, x]));
    for (const item of b.data.assets) {
      const prior = byId.get(item.id);
      if (!prior || prior.currency !== item.currency || prior.quantity !== item.quantity) continue;
      const r0 =
        item.currency === "BRL"
          ? 1
          : item.currency === "USD" && before.usdBrlRate
            ? toNumber(before.usdBrlRate)
            : null;
      const r1 =
        item.currency === "BRL"
          ? 1
          : item.currency === "USD" && after.usdBrlRate
            ? toNumber(after.usdBrlRate)
            : null;
      if (!r0 || !r1) continue;
      price += item.quantity * (item.price - prior.price) * r0;
      fx += item.quantity * item.price * (r1 - r0);
      covered++;
    }
  }
  return {
    change,
    ...flows,
    price: money(price),
    fx: money(fx),
    covered,
    residual: money(change - flows.deposits + flows.withdrawals - money(price) - money(fx)),
  };
}
