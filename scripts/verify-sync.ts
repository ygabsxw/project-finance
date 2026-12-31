import assert from "node:assert/strict";
import { RecurrenceType, TransactionType } from "@prisma/client";
import { z } from "zod";
import { classificationClues, classifyTransaction, preserveManualClassification } from "../src/lib/engines/classifier";
import { allowsDailySnapshot } from "../src/lib/engines/sync-orchestrator";
import { binanceFailureCode, readBinanceInventory } from "../src/lib/integrations/crypto";
import { readCursorPages, readNumberedPages } from "../src/lib/integrations/pagination";
import { pluggyMonetaryValues, readPendingPluggyTransactions } from "../src/lib/integrations/pluggy";

import { selectPtaxObservation } from "../src/lib/integrations/ptax";

async function main() {
  const cutoff = new Date("2026-12-23T00:00:00Z");
  assert.deepEqual(selectPtaxObservation({ value: [
    { cotacaoVenda: 4.1, dataHoraCotacao: "2026-12-19 10:00:00.000" },
    { cotacaoVenda: 4.2, dataHoraCotacao: "2026-12-22 13:00:00.000123" },
    { cotacaoVenda: 4.3, dataHoraCotacao: "2026-12-23 10:00:00.000" },
  ] }, cutoff), { rate: 4.2, observedAt: "2026-12-22T16:00:00.000Z", source: "BCB_PTAX_SELL" });
  assert.equal(selectPtaxObservation({ value: [] }, cutoff), null);
  assert.equal(binanceFailureCode(451, { msg: "provider response" }), "BINANCE_REGION_RESTRICTED");
  assert.equal(binanceFailureCode(401, { code: -2015 }), "BINANCE_KEY_IP_OR_PERMISSION");
  assert.equal(binanceFailureCode(403, { msg: "provider response" }), "BINANCE_FORBIDDEN");
  const date = new Date("2026-12-23T12:00:00.000Z");
  const transaction = { accountId: "one", institution: "Synthetic Bank", date, amount: 50,
    type: TransactionType.EXPENSE, description: "Pix mercado", rawDescription: "PIX MERCADO" };
  const expense = classifyTransaction(transaction, [], [{ accountId: "two", date, amount: 50, type: TransactionType.INCOME }]);
  assert.equal(expense.isInternalTransfer, false);
  assert.equal(classifyTransaction({ ...transaction, suggestedCategory: "Same person transfer" }, []).category, "Transferência");
  const receipt = classifyTransaction({ ...transaction, accountId: "two", type: TransactionType.INCOME, description: "Reembolso" }, [], [transaction]);
  assert.equal(receipt.isInternalTransfer, false);

  const original = {
    category: "Pagamento de Fatura", recurrenceType: RecurrenceType.MONTHLY_FIXED, isRecurring: true,
    isInternalTransfer: true, explanation: "Confirmação manual fictícia", ruleId: null,
  };
  const rule = { ...expense, category: "Compras", explanation: "Regra", ruleId: "new-rule" };
  assert.deepEqual(
    preserveManualClassification(original, rule, ["category", "recurrenceType", "isInternalTransfer", "explanation"]),
    original,
  );
  assert.equal(preserveManualClassification(original, rule, ["explanation"]).category, "Compras");
  assert.deepEqual(classificationClues("MARCADOR PRIVADO Farmácia Nome-sintético R$ 40"), ["SAUDE"]);

  // Preserve the original USD amount and use the actual BRL settlement.
  assert.deepEqual(pluggyMonetaryValues({ amount: 10, amountInAccountCurrency: 52, currencyCode: "USD" }, "BRL"), {
    amount: "52.00", originalAmount: "10.00", originalCurrency: "USD", settledAmount: "52.00", accountCurrency: "BRL",
  });
  assert.equal(pluggyMonetaryValues({ amount: 10, currencyCode: "USD" }, "BRL").settledAmount, null);
  assert.equal(pluggyMonetaryValues({ amount: -10, currencyCode: "USD" }, "USD").settledAmount, "10.00");

  const record = z.object({ id: z.string() });
  const pages = await readNumberedPages(
    async (page) => ({ page, total: 2, totalPages: 2, results: [{ id: String(page) }] }),
    record, (row) => row.id,
  );
  assert.deepEqual(pages.records.map((row) => row.id), ["1", "2"]);
  await assert.rejects(readNumberedPages(
    async (page) => ({ page, total: 2, totalPages: 2, results: page === 1 ? [{ id: "one" }] : [] }),
    record, (row) => row.id,
  ));
  await assert.rejects(readCursorPages(
    async () => ({ results: [{ id: "same" }], next: "?after=unchanged" }),
    record, (row) => row.id,
  ));
  assert.deepEqual(await readCursorPages(
    async (cursor) => cursor ? { results: [{ id: "two" }], next: null } : { results: [{ id: "one" }], next: "?after=two" },
    record, (row) => row.id,
  ), { records: [{ id: "one" }, { id: "two" }], pages: 2 });

  const oldRow = { id: "old", accountId: "bank", date: "2026-11-01", type: "DEBIT",
    amount: -50, currencyCode: "BRL", description: "Registro sintético", status: "PENDING" };
  const queried = await readPendingPluggyTransactions("bank", ["old", "other"], async (ids, after) => {
    assert.deepEqual(ids, ["old", "other"]);
    return after
      ? { results: [{ ...oldRow, id: "other", status: "POSTED" }], next: null }
      : { results: [oldRow], next: "?after=second" };
  });
  assert.deepEqual(queried.records.map((row) => row.status), ["PENDING", "POSTED"]);
  assert.equal(queried.pages, 2);
  assert.equal(queried.failed, false);
  for (const row of [{ ...oldRow, id: "different" }, { ...oldRow, accountId: "other-bank" }]) {
    const mismatch = await readPendingPluggyTransactions("bank", ["old"], async () => ({ results: [row], next: null }));
    assert.deepEqual(mismatch, { records: [], pages: 0, failed: true });
  }

  const complete = await readBinanceInventory(async (path) =>
    path.endsWith("/account")
      ? { balances: [{ asset: "BTC", free: "0.01", locked: "0.02" }] }
      : { rows: [], total: 0 },
  );
  assert.equal(complete.complete, true);
  if (complete.complete) assert.equal(complete.balances.get("BTC")?.toString(), "0.03");
  const spotUsd = { asset: "USDT", free: "2", locked: "1" };
  const marker = { asset: "LDUSDT", free: "0.00000001", locked: "0" };
  const inventory = (wallet: unknown, spot = marker) => readBinanceInventory(async (path) => {
    if (path === "/sapi/v3/asset/getUserAsset") {
      if (wallet === null) throw new Error("wallet offline");
      return wallet;
    }
    if (path.endsWith("/account")) return { balances: [spotUsd, spot] };
    return path.includes("/flexible/")
      ? { total: 1, rows: [{ asset: "USDT", productId: "flex", totalAmount: marker.free }] }
      : { total: 0, rows: [] };
  });
  const mirrored = await inventory([spotUsd]);
  assert(mirrored.complete);
  assert.equal(mirrored.balances.get("USDT")?.toFixed(8), "3.00000001");
  assert.equal(mirrored.balances.has("LDUSDT"), false);
  for (const wallet of [null, [], [spotUsd, marker], [spotUsd, spotUsd], [{ ...spotUsd, free: "3" }], [{}]]) {
    const ambiguous = await inventory(wallet);
    assert(ambiguous.complete && ambiguous.balances.has("LDUSDT"));
  }
  for (const other of [{ ...marker, free: "2" }, { ...marker, locked: "1" }, { ...marker, asset: "LDABC" }]) {
    const distinct = await inventory([spotUsd], other);
    assert(distinct.complete && distinct.balances.has(other.asset));
  }
  for (const free of ["0.00000000", "0.01"]) {
    const spot = await readBinanceInventory(async (path) =>
      path.endsWith("/account")
        ? { balances: [{ asset: "OLD-TICKER", free, locked: "0" }] }
        : { rows: [], total: 0 },
    );
    assert.equal(spot.complete, free === "0.00000000");
    if (spot.complete) assert.equal(spot.balances.size, 0);
  }

  const partial = await readBinanceInventory(async (path) => {
    if (path.includes("/locked/")) throw new Error("Synthetic Earn outage");
    return path.endsWith("/account") ? { balances: [] } : { rows: [], total: 0 };
  });
  assert.equal(partial.complete, false);

  const success = { state: "SUCCESS", durationMs: 1 } as const;
  const disabled = { state: "DISABLED", durationMs: 1 } as const;
  const sources = { pluggy: success, binance: disabled, cryptoQuotes: success, market: success };
  assert.equal(allowsDailySnapshot(sources), true);
  assert.equal(allowsDailySnapshot({ ...sources, binance: { state: "PARTIAL", durationMs: 1 } }), false);
  assert.equal(allowsDailySnapshot({ ...sources, pluggy: { state: "STALE", durationMs: 1 } }), false);
  console.log("Conciliação e conectores: cenários sintéticos F02/F04/F06/F08/F10 verificados em memória.");

  const results = [];
  for (const size of [2000, 4000, 8000]) {
    const fixtures = Array.from({ length: size }, () => transaction);
    const batch = () => fixtures.reduce((count, entry) => count + Number(!classifyTransaction(entry, []).isInternalTransfer), 0);
    assert.equal(batch(), size);
    const samples = Array.from({ length: 9 }, () => {
      const start = performance.now();
      const count = batch();
      assert.equal(count, size);
      return performance.now() - start;
    }).sort((a, b) => a - b);
    results.push(`${size} = ${samples[4].toFixed(2)} ms`);
  }
  console.log(`Mediana da classificação em memória com 9 passagens por volume (sem I/O). ${results.join(" · ")}`);
}

void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
