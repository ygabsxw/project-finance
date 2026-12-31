import assert from "node:assert/strict";
import type { Account, NetWorthSnapshot } from "@prisma/client";
import { parseFile } from "../src/lib/import-file";
import { attribution, calendar, project } from "../src/lib/planning";
import { csvCell } from "../src/lib/format";
const csv = {
  accountId: "fixture",
  kind: "CSV",
  text: 'data;descricao;valor;id\n2026-01-02;"Loja; teste";-12,34;a\n2026-01-02;Loja;-12,34;b',
};
const rows = parseFile(csv, "BRL");
assert.equal(rows[0].amount, -12.34);
assert.notEqual(rows[0].externalId, rows[1].externalId);
assert.deepEqual(parseFile(csv, "BRL"), rows);
assert.throws(() => parseFile({ ...csv, text: csv.text.replace("Loja", "=cmd") }, "BRL"));
assert.throws(() => parseFile({ ...csv, text: csv.text.replace("2026-01-02", "2026-02-31") }, "BRL"));
assert.match(csvCell("  =1+2"), /^"'/);
const ofx = {
  ...csv,
  kind: "OFX",
  text: "<OFX><CURDEF>BRL<STMTTRN><DTPOSTED>20260102120000<TRNAMT>-12.34<FITID>item<NAME>Loja</STMTTRN></OFX>",
};
assert.equal(parseFile(ofx, "BRL")[0].amount, -12.34);
assert.throws(() => parseFile(ofx, "USD"));
assert.throws(() => parseFile({ ...ofx, text: "<!DOCTYPE x>" + ofx.text }, "BRL"));
const account = {
  id: "cash",
  type: "CHECKING",
  balance: 1000,
  ownership: "PERSONAL",
  currency: "BRL",
} as unknown as Account;
const card = {
  ...account,
  id: "card",
  type: "CREDIT_CARD" as const,
  dueDay: 3,
  balance: 100 as unknown as Account["balance"],
};
const forecast = calendar(
  new Date("2026-12-28"),
  [account, card, { ...account, id: "vr", ownership: "BENEFIT" }],
  [],
  [],
  null,
);
assert.equal(project(forecast.cash, forecast.events).minimum, 900);
assert.equal(forecast.events[0].kind, "Estimado");
assert.equal(
  calendar(new Date("2026-12-28"), [{ ...account, externalId: "shortcut-acc-synthetic" }], [], [], null)
    .cashKnown,
  false,
);
assert.equal(forecast.events[0].date, "2027-01-03");
assert.equal(
  calendar(
    new Date("2026-12-28"),
    [account, { ...card, balance: 0 as unknown as Account["balance"] }],
    [],
    [],
    null,
  ).events.length,
  0,
);
const snap = (totalBrl: number, usdBrlRate: number, price: number) =>
  ({
    totalBrl,
    usdBrlRate,
    positions: { assets: [{ id: "x", currency: "USD", quantity: 1, price }] },
  }) as unknown as NetWorthSnapshot;
assert.deepEqual(attribution(snap(500, 5, 100), snap(752, 6, 110), { deposits: 100, withdrawals: 10 }), {
  change: 252,
  deposits: 100,
  withdrawals: 10,
  price: 50,
  fx: 110,
  covered: 1,
  residual: 2,
});
console.log("CSV, OFX, calendário e decomposição patrimonial verificados");
