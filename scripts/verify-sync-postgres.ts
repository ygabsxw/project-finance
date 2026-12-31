import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { RecurrenceType, TransactionType } from "@prisma/client";
import { POST } from "../src/app/api/webhook/shortcut/route";
import { planRuleChanges } from "../src/lib/engines/classifier";
import { confirmOwnTransfer, confirmShortcutMatch, reopenedImportReviews } from "../src/lib/engines/reconciliation";
import { applyRuleBatch, rulePreviewFingerprint, undoRuleBatch } from "../src/lib/engines/rule-batches";
import { upsertDailyNetWorthSnapshot } from "../src/lib/engines/snapshot";
import { acquireSyncLease, releaseSyncLease, runFullSync } from "../src/lib/engines/sync-orchestrator";
import {statementQuery, statementRow, statementSchema} from "../src/lib/statement";
import {reopenedIds} from "../src/lib/engines/reconciliation";
import { personalLedger } from "../src/lib/ledger";
import { prisma } from "../src/lib/prisma";
import { persistPluggyInventory, persistPluggyTransactions } from "../src/lib/integrations/pluggy";
import { closeMissingBinancePositions, readBinanceInventory } from "../src/lib/integrations/crypto";

for (const variable of ["DATABASE_URL", "DIRECT_URL"]) {
  const value = process.env[variable];
  const url = value ? new URL(value) : null;
  if (!url || !["postgresql:", "postgres:"].includes(url.protocol) ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      !/^\/vault_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error("Configure DATABASE_URL e DIRECT_URL com um PostgreSQL local descartável chamado vault_test.");
  }
}

async function main() {
  const [accounts, transactions, assets, snapshots, runs, leases, rules] = await Promise.all([
    prisma.account.count(), prisma.transaction.count(), prisma.asset.count(), prisma.netWorthSnapshot.count(),
    prisma.syncRun.count(), prisma.syncLease.count(), prisma.classificationRule.count(),
  ]);
  assert.equal(accounts + transactions + assets + snapshots + runs + leases + rules, 0,
    "O teste exige um banco descartável vazio e migrado.");

  const [account, another] = await Promise.all(["Conta sintética 1", "Conta sintética 2"].map((name) =>
    prisma.account.create({
      data: { name, institution: "Banco sintético", type: "CHECKING", currency: "BRL", balance: "100.00", balanceObservedAt: new Date() },
    }),
  ));

  const fixtureTime = "2026-12-27T12:00:00.000Z";
  const date = new Date(fixtureTime);
  const secret = randomUUID();
  process.env.WEBHOOK_SECRET = secret;
  const post = (eventId: string, merchant: string) => POST(new Request("http://localhost/api/webhook/shortcut", {
    method: "POST",
    headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
    body: JSON.stringify({ eventId, accountId: account.id, date: fixtureTime, amount: 50, currency: "BRL", merchant }),
  }));
  const deliveries = await Promise.all([post("synthetic-event-1", "Padaria"), post("synthetic-event-1", "Padaria"), post("synthetic-event-2", "Mercado")]);
  assert.deepEqual(deliveries.map((response) => response.status).sort(), [200, 201, 201]);
  assert.equal(await prisma.transaction.count({ where: { source: "SHORTCUT", reconciliation: "PENDING" } }), 2);

  const ledgerBase = {
    date, originalAmount: 50, originalCurrency: "BRL", settledAmount: 50, accountCurrency: "BRL",
    amount: 50, category: "Outros", rawDescription: "Registro sintético", explanation: "Observação inicial",
  };
  const bank = await prisma.transaction.create({
    data: { ...ledgerBase, accountId: account.id, externalId: "pluggy-tx-synthetic", type: "EXPENSE",
      source: "PLUGGY", description: "Padaria" },
  });
  const provisional = await prisma.transaction.findUniqueOrThrow({ where: { externalId: "shortcut-synthetic-event-1" } });
  await confirmShortcutMatch(provisional.id, bank.id);
  assert.equal(await prisma.transaction.count({ where: { reconciliation: "MATCHED", matchedId: bank.id } }), 1);
  assert.equal(await prisma.transaction.count({ where: { reconciliation: "PENDING" } }), 1);
  assert.equal((await post("synthetic-event-1", "Padaria")).status, 200);

  const expense = await prisma.transaction.create({
    data: { ...ledgerBase, accountId: account.id, type: TransactionType.EXPENSE, source: "MANUAL", description: "PIX conta própria" },
  });
  const income = await prisma.transaction.create({
    data: { ...ledgerBase, accountId: another.id, type: TransactionType.INCOME, source: "MANUAL", description: "Recebimento conta própria" },
  });
  await confirmOwnTransfer(expense.id, income.id);
  assert.equal(await prisma.transaction.count({ where: { id: { in: [expense.id, income.id] }, isInternalTransfer: true } }), 2);
  assert.equal(await prisma.transaction.count({ where: { id: { in: [expense.id, income.id] }, matchedId: { not: null } } }), 1);

  const laterBank = await prisma.transaction.create({
    data: { ...ledgerBase, accountId: account.id, externalId: "pluggy-tx-first", type: "EXPENSE",
      source: "PLUGGY", description: "Loja" },
  });
  const reverse = await post("synthetic-event-3", "Loja");
  assert.equal(reverse.status, 201);
  const reverseEntry = await prisma.transaction.findUniqueOrThrow({ where: { externalId: "shortcut-synthetic-event-3" } });
  await confirmShortcutMatch(reverseEntry.id, laterBank.id);
  assert.equal(await prisma.transaction.count({ where: { source: "PLUGGY", reconciliation: "CONFIRMED", isInternalTransfer: false } }), 2);

  const confirmedImport = await prisma.transaction.create({
    data: {
      ...ledgerBase, accountId: account.id, externalId: "csv-synthetic-confirmed", type: "EXPENSE",
      source: "CSV", reconciliation: "CONFIRMED", description: "Compra importada sintética",
      createdAt: date, reviewDismissedAt: date,
    },
  });
  const bankAfterReview = await prisma.transaction.create({
    data: {
      ...ledgerBase, accountId: account.id, externalId: "pluggy-tx-after-review", type: "EXPENSE",
      source: "PLUGGY", description: confirmedImport.description,
      createdAt: new Date(date.getTime() + 86_400_000),
    },
  });
  const reopened = await reopenedImportReviews();
  assert.ok(reopened.some(({ entry, matches }) => entry.id === confirmedImport.id && matches.some(({ candidate }) => candidate.id === bankAfterReview.id)));
  assert.equal((await prisma.transaction.findUniqueOrThrow({ where: { id: confirmedImport.id } })).reconciliation, "CONFIRMED");
  const stmt = await prisma.transaction.findMany(await statementQuery(statementSchema.parse({personal:"1"})));
  assert(!stmt.some(t=>t.id===confirmedImport.id));
  const raw = await prisma.transaction.findUniqueOrThrow({where:{id:confirmedImport.id},include:{account:true}});
  assert.equal(statementRow(raw,await reopenedIds()).pending,true);
  const provisionalFlow = await personalLedger(new Date("2026-12-01"),new Date("2027-01-01"));
  assert(!provisionalFlow.rows.some(tx=>tx.id===confirmedImport.id));
  assert(provisionalFlow.rows.some(tx=>tx.id===bankAfterReview.id));
  await confirmShortcutMatch(confirmedImport.id, bankAfterReview.id);
  const resolvedFlow = await personalLedger(new Date("2026-12-01"),new Date("2027-01-01"));
  assert.equal(provisionalFlow.rows.length,resolvedFlow.rows.length);
  assert.equal(provisionalFlow.pending,resolvedFlow.pending+1);
  assert.equal((await prisma.transaction.findUniqueOrThrow({ where: { id: confirmedImport.id } })).reconciliation, "MATCHED");

  const manuallySettled = await prisma.transaction.create({ data: {
    ...ledgerBase,
    accountId: account.id,
    externalId: "pluggy-tx-manual-settlement",
    type: "EXPENSE",
    source: "PLUGGY",
    description: "Liquidação corrigida",
    originalCurrency: "USD",
    originalAmount: 10,
    settledAmount: 52,
    manualFields: ["settledAmount", "accountCurrency", "fxRate"],
  } });
  await prisma.$transaction((db) => persistPluggyTransactions(db, [{
    id: "manual-settlement", accountId: account.id, type: "DEBIT",
    date, description: "Liquidação corrigida",
    amount: 10, currencyCode: "USD", amountInAccountCurrency: null,
  }], account, [], new Map()));
  assert.equal((await prisma.transaction.findUniqueOrThrow({ where: { id: manuallySettled.id } })).settledAmount?.toNumber(), 52);

  const oldDate = new Date("2026-11-01T00:00:00Z");
  const oldPending = await prisma.transaction.create({ data: {
    ...ledgerBase, date: oldDate, accountId: account.id, externalId: "pluggy-tx-old",
    type: "EXPENSE", source: "PLUGGY", reconciliation: "PENDING",
    description: "Descrição do titular", category: "Compras", manualFields: ["description", "category"],
  } });
  const oldObservation = { id: "old", accountId: "provider-bank", date: oldDate, type: "DEBIT" as const,
    amount: -50, currencyCode: "BRL", description: "Descrição do provedor" };
  await prisma.$transaction((db) => persistPluggyTransactions(db, [oldObservation], account, [], new Map()));
  const recheck = (status: "PENDING" | "POSTED" | undefined) => prisma.$transaction((db) =>
    persistPluggyTransactions(db, [{ ...oldObservation, status }, { ...oldObservation, id: "missing", status }],
      account, [], new Map(), true));
  assert.equal(await recheck(undefined), 0);
  assert.equal(await recheck("PENDING"), 0);
  assert.equal((await prisma.transaction.findUniqueOrThrow({ where: { id: oldPending.id } })).reconciliation, "PENDING");
  assert.equal(await recheck("POSTED"), 1);
  assert.equal(await recheck("POSTED"), 0);
  const confirmed = await prisma.transaction.findUniqueOrThrow({ where: { id: oldPending.id } });
  assert.equal(confirmed.reconciliation, "CONFIRMED");
  assert.equal(confirmed.description, "Descrição do titular");
  assert.equal(confirmed.category, "Compras");
  assert.equal(await prisma.transaction.count({ where: { externalId: "pluggy-tx-missing" } }), 0);

  const manual = await prisma.transaction.create({ data: {
    ...ledgerBase,
    accountId: account.id,
    type: "EXPENSE",
    source: "MANUAL",
    description: "Assinatura sintética",
    explanation: "Explicação escolhida pelo titular",
    recurrenceType: RecurrenceType.SUBSCRIPTION,
    isRecurring: true,
    manualFields: ["explanation", "recurrenceType"],
  } });
  const beforeRule = await planRuleChanges(prisma, { ids: [manual.id] });
  assert.equal(beforeRule.changes.length, 0);
  const rule = await prisma.classificationRule.create({ data: {
    name: "Regra sintética", generatedExplanation: "Explicação automática",
    targetCategory: "Compras", targetRecurrenceType: RecurrenceType.NONE, keywordPattern: "assinatura",
  } });
  const opts = { ids: [manual.id], ruleId: rule.id };
  const plan = await planRuleChanges(prisma, opts);
  assert.equal((await applyRuleBatch(opts, rulePreviewFingerprint(plan.changes))).count, 1);
  assert.equal((await planRuleChanges(prisma, opts)).changes.length, 0);
  const after = await prisma.transaction.findUniqueOrThrow({ where: { id: manual.id } });
  assert.equal(after.category, "Compras");
  assert.equal(after.recurrenceType, RecurrenceType.SUBSCRIPTION);
  assert.equal(after.explanation, "Explicação escolhida pelo titular");
  const applied = await prisma.ruleApplication.findFirstOrThrow();
  assert.deepEqual(await undoRuleBatch(applied.id), { reverted: 1, preserved: 0 });
  assert.equal((await prisma.transaction.findUniqueOrThrow({ where: { id: manual.id } })).category, "Outros");

  const owners = [randomUUID(), randomUUID()];
  const attempts = await Promise.all(owners.map(acquireSyncLease));
  assert.equal(attempts.filter(Boolean).length, 1);
  const winner = owners[attempts.indexOf(true)];
  await releaseSyncLease(owners[attempts.indexOf(false)]);
  assert.equal((await runFullSync()).state, "BUSY");
  await releaseSyncLease(winner);
  assert.equal(await acquireSyncLease(winner), true);
  await releaseSyncLease(winner);

  // An interrupted derived stage can be rerun independently, on the same day.
  const first = await upsertDailyNetWorthSnapshot({ date });
  const second = await upsertDailyNetWorthSnapshot({ date });
  assert.equal(first.id, second.id);
  assert.equal(await prisma.netWorthSnapshot.count(), 1);
  assert.equal(second.totalBrl.toNumber(), 200);

  // F08: incomplete inventories cannot erase prior holdings, and a confirmed
  // withdrawal/sale archives existing records without removing goal links.
  const investment = await prisma.asset.create({
    data: {
      externalId: "pluggy-inv-synthetic", sourceItemId: "test-item", symbol: "TEST",
      name: "Renda fixa fictícia", assetClass: "FIXED_INCOME", institution: "Banco sintético",
      quantity: 1, currentPrice: 1000, averagePrice: 500, costKnown: true, costCurrency: "BRL",
      currency: "BRL", priceAt: date,
    },
  });
  const cryptoAsset = await prisma.asset.create({
    data: {
      externalId: "binance-asset-ETH", symbol: "ETH", name: "Dados sintéticos",
      assetClass: "CRYPTO", institution: "Binance", quantity: 2,
      currentPrice: 1000, averagePrice: 500, costKnown: true, costCurrency: "BRL", currency: "USD", priceAt: date,
    },
  });
  const goal = await prisma.financialGoal.create({
    data: {
      name: "Meta fictícia", targetAmount: 1000, targetDate: date,
      assetLinks: { create: [{ assetId: investment.id }, { assetId: cryptoAsset.id }] },
    },
  });
  await persistPluggyInventory([], "test-item", "Banco sintético", date, false);
  assert.equal((await prisma.asset.findUniqueOrThrow({ where: { id: investment.id } })).quantity.toNumber(), 1);
  await persistPluggyInventory([{
    id: "synthetic", itemId: "test-item", name: "Renda fixa fictícia", type: "FIXED_INCOME",
    status: "TOTAL_WITHDRAWAL",
  }], "test-item", "Banco sintético", date, true);
  assert.equal((await prisma.asset.findUniqueOrThrow({ where: { id: investment.id } })).quantity.toNumber(), 0);
  const failedEarn = await readBinanceInventory(async (path) => {
    if (path.includes("/flexible/")) throw new Error("synthetic timeout");
    return path.endsWith("/account") ? { balances: [] } : { rows: [], total: 0 };
  });
  assert.equal(await closeMissingBinancePositions(prisma, failedEarn, date), 0);
  assert.equal((await prisma.asset.findUniqueOrThrow({ where: { id: cryptoAsset.id } })).quantity.toNumber(), 2);
  const confirmedSale = await readBinanceInventory(async (path) =>
    path.endsWith("/account") ? { balances: [] } : { rows: [], total: 0 },
  );
  assert.equal(await closeMissingBinancePositions(prisma, confirmedSale, date), 1);
  assert.equal((await prisma.asset.findUniqueOrThrow({ where: { id: cryptoAsset.id } })).quantity.toNumber(), 0);
  assert.equal(await prisma.goalAssetLink.count({ where: { goalId: goal.id } }), 2);

  console.log("PostgreSQL descartável: F04, F05, F06, F08 e F10 com webhook concorrente, conciliação, regras, lock e snapshot idempotente.");
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
