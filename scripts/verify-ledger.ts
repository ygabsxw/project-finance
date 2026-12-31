import assert from "node:assert/strict";
import { bookedBrl, competence, monthKey, money, snapshotWindow } from "../src/lib/money";
import { computeNetWorthBreakdown } from "../src/lib/engines/snapshot";
import { generateRecommendations } from "../src/lib/engines/advisor";

const date = new Date("2026-12-25T12:00:00Z");
const tx = {
  account: { currency: "USD" },
  accountCurrency: "USD",
  originalCurrency: "USD",
  source: "MANUAL",
  externalId: null,
  amount: 100,
  settledAmount: 100,
  fxDate: date,
  fxSource: "manual",
  fxRate: 5,
};
const amount = bookedBrl(tx)!;
assert.deepEqual([amount, (amount / 400) * 100, amount - 400], [500, 125, 100]);
assert.equal(bookedBrl({ ...tx, fxDate: null }), null);
assert.equal(bookedBrl({ ...tx, accountCurrency: "EUR" }), null);
for (const fxRate of [5, 8, null])
  assert.equal(bookedBrl({ ...tx, amount: 10, settledAmount: 52, accountCurrency: "BRL", fxRate }), 52);
assert.equal(money("-1.005"), -1.01);
assert.equal(monthKey(competence(date, "INCOME", "Salário", "PERSONAL")), "2027-01");
assert.equal(monthKey(competence(date, "INCOME", "VR", "BENEFIT")), "2027-01");
assert.equal(monthKey(competence(new Date("2026-12-24"), "INCOME", "Salary", "PERSONAL")), "2026-12");
assert.equal(date.getUTCDate(), 25);
const accounts = [1000, -200, 100, 500].map((balance, i) => ({
  balance,
  currency: "BRL",
  type: i === 2 ? ("CREDIT_CARD" as const) : ("CHECKING" as const),
  ownership: i === 3 ? ("THIRD_PARTY" as const) : ("PERSONAL" as const),
}));
const result = computeNetWorthBreakdown(accounts, [], null);
assert.deepEqual(
  [result.grossBrl, result.liabilitiesBrl, result.totalBrl, result.totalUsd],
  [1000, 300, 700, null],
);
assert.equal(computeNetWorthBreakdown([{ ...accounts[0], currency: "USD" }], [], null).complete, false);
const placeholder = { ...accounts[0], balance: 0, externalId: "shortcut-acc-synthetic" };
assert.equal(computeNetWorthBreakdown([placeholder], [], null).complete, false);
assert.equal(
  computeNetWorthBreakdown([{ ...placeholder, balanceObservedAt: date }], [], null).complete,
  true,
);
const history = Array.from({ length: 91 }, (_, i) => ({
  dateIso: new Date(+date - (90 - i) * 86400000).toISOString(),
  rate: i + 1,
}));
assert.equal(snapshotWindow(history, 90, date).at(-1)?.rate, 91);
assert.equal(
  snapshotWindow(
    history.filter((r) => r.rate !== 88),
    7,
    date,
  ).length,
  6,
);
for (const balance of [0, 1]) {
  const advisor = generateRecommendations({
    accounts: [{ ...accounts[0], id: "a", name: "a", institution: "test", balance }],
    assets: [],
    allocationTargets: [],
    budgetLimits: [],
    transactions: [],
    usdBrlRate: 5,
  });
  assert.equal(advisor.emergencyFund.status, "INSUFFICIENT");
  assert.deepEqual(advisor.recommendations, []);
}
console.log("F01–03, F07, câmbio, janelas e falta de histórico verificados");
