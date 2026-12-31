import assert from "node:assert/strict";
import { verifyGoalsPostgres } from "./verify-goals-postgres";
import { prisma } from "../src/lib/prisma";
import { saveClose } from "../src/lib/closing";
import { personalLedger } from "../src/lib/ledger";
import { statementQuery, statementRow, statementSchema } from "../src/lib/statement";
import { upsertDailyNetWorthSnapshot } from "../src/lib/engines/snapshot";

async function main() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  assert.match(url.pathname, /^\/vault_test(?:_[a-z0-9_]+)?$/);
  assert.equal(url.username, "vault_test");
  assert.equal(url.hostname, "localhost");
  assert.equal(url.searchParams.get("host"), "/private/tmp/vault-pg");
  assert.equal(url.port, "55482");
  assert.equal(await prisma.account.count(), 0);
  const id = "synthetic-usd";
  const date = new Date("2025-01-11T12:00Z");
  await prisma.account.create({
    data: { id, name: "Teste", institution: "Simulada", type: "CHECKING", currency: "USD", balance: 200 },
  });
  const expense = await prisma.transaction.create({
    data: {
      accountId: id,
      amount: 100,
      settledAmount: 100,
      accountCurrency: "USD",
      source: "MANUAL",
      fxRate: 5,
      fxDate: date,
      fxSource: "synthetic",
      date,
      type: "EXPENSE",
      category: "Teste",
      description: "Teste",
      rawDescription: "Teste",
      explanation: "Teste",
    },
  });
  const ledger = await personalLedger(new Date("2025-01-01"), new Date("2025-02-01"));
  assert.deepEqual(
    ledger.rows.map((r) => r.amountBrl),
    [500],
  );
  const query = await statementQuery(
    statementSchema.parse({ month: "2025-01", personal: "1", type: "EXPENSE" }),
  );
  assert.deepEqual(
    (await prisma.transaction.findMany(query)).map((r) => statementRow(r).amountBrl),
    [500],
  );
  const accounts = await prisma.account.findMany();
  const input = {
    month: "2025-01",
    entries: accounts.map((a) => ({
      id: a.id,
      opening: 300,
      closing: a.id === id ? 200 : 300,
      adjustment: 0,
      reason: "",
    })),
  };
  const [first, retry] = await Promise.all([saveClose(input), saveClose(input)]);
  assert.equal(first.id, retry.id);
  assert.equal(first.final, true);
  const second = await saveClose({
    month: "2025-02",
    entries: input.entries.map((e) => ({ ...e, opening: e.closing })),
  });
  assert.equal(second.final, true);
  await prisma.transaction.update({ where: { id: expense.id }, data: { settledAmount: 105 } });
  const changed = await saveClose(input);
  assert.equal(changed.final, false);
  assert.equal(changed.version, first.version + 1);
  assert.equal((await prisma.monthlyClose.findUniqueOrThrow({ where: { id: first.id } })).final, true);
  const snaps = await Promise.all([1, 2, 3].map(() => upsertDailyNetWorthSnapshot({ date, usdBrlRate: 5 })));
  assert.equal(new Set(snaps.map((s) => s.id)).size, 1);
  await assert.rejects(upsertDailyNetWorthSnapshot({ date: new Date("2025-02-03") }));
  assert.equal(await prisma.netWorthSnapshot.count({ where: { date: new Date("2025-02-03") } }), 0);
  await prisma.syncRun.create({ data: { state: "PARTIAL", stages: { pluggy: { state: "PARTIAL" } } } });
  await prisma.account.update({ where: { id }, data: { balance: 42 } });
  await assert.rejects(upsertDailyNetWorthSnapshot({ date, usdBrlRate: 5 }), /Fontes incompletas/);
  assert.equal(
    (await prisma.netWorthSnapshot.findUniqueOrThrow({ where: { id: snaps[0].id } })).totalBrl.toNumber(),
    1000,
  );
  await verifyGoalsPostgres(prisma);
  console.log(
    "PostgreSQL: metas concorrentes, F01, duas competências, versão tardia, reenvio concorrente e snapshot parcial",
  );
}
main().finally(() => prisma.$disconnect());
