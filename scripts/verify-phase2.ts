import assert from "node:assert/strict";
import {
  AccountType,
  AssetClass,
  RecurrenceType,
  TransactionType,
} from "@prisma/client";
import {
  classifyTransaction,
  type ClassificationRuleInput,
} from "../src/lib/engines/classifier";
import { generateRecommendations } from "../src/lib/engines/advisor";
import {
  computeNetWorthBreakdown,
  normalizeToUtcMidnight,
  upsertDailyNetWorthSnapshot,
} from "../src/lib/engines/snapshot";
import { prisma } from "../src/lib/prisma";

function runClassifierTests() {
  const salaryRule: ClassificationRuleInput = {
    id: "rule-itau-salary",
    name: "Salário Mensal Itaú",
    institutionFilter: "Itaú",
    keywordPattern: null,
    transactionType: TransactionType.INCOME,
    minAmount: "1550.00",
    maxAmount: "1650.00",
    dayOfMonthStart: 1,
    dayOfMonthEnd: 10,
    targetCategory: "Salário",
    targetRecurrenceType: RecurrenceType.MONTHLY_FIXED,
    generatedExplanation:
      "Salário mensal recorrente identificado pelo padrão de valor e instituição (Itaú)",
    isInternalTransfer: false,
    priority: 100,
    isActive: true,
  };

  const subscriptionRule: ClassificationRuleInput = {
    id: "rule-sub",
    name: "Assinaturas",
    institutionFilter: null,
    keywordPattern: "SPOTIFY|NETFLIX",
    transactionType: TransactionType.EXPENSE,
    minAmount: null,
    maxAmount: null,
    dayOfMonthStart: null,
    dayOfMonthEnd: null,
    targetCategory: "Assinaturas",
    targetRecurrenceType: RecurrenceType.SUBSCRIPTION,
    generatedExplanation: "Assinatura digital recorrente",
    isInternalTransfer: false,
    priority: 50,
    isActive: true,
  };

  const rules = [subscriptionRule, salaryRule];

  // 1. Salário R$ 1.600 no Itaú deve casar com a regra
  const salaryResult = classifyTransaction(
    {
      accountId: "acc-itau",
      institution: "Itaú",
      date: new Date("2026-12-05T10:00:00.000Z"),
      amount: 1600,
      type: TransactionType.INCOME,
      description: "TED Recebida",
      rawDescription: "TED CREDITO EMPRESA LTDA",
    },
    rules,
  );

  assert.equal(salaryResult.category, "Salário");
  assert.equal(salaryResult.recurrenceType, RecurrenceType.MONTHLY_FIXED);
  assert.equal(salaryResult.isRecurring, true);
  assert.equal(salaryResult.isInternalTransfer, false);
  assert.equal(salaryResult.ruleId, "rule-itau-salary");
  assert.equal(salaryResult.explanation, salaryRule.generatedExplanation);

  // 2. Mesma quantia em outra instituição não deve casar com regra Itaú
  const interIncomeResult = classifyTransaction(
    {
      accountId: "acc-inter",
      institution: "Inter",
      date: new Date("2026-12-05T10:00:00.000Z"),
      amount: 1600,
      type: TransactionType.INCOME,
      description: "Pix Recebido",
      rawDescription: "PIX RECEBIDO CLIENTE",
    },
    rules,
  );
  assert.equal(interIncomeResult.category, "Outros");
  assert.equal(interIncomeResult.ruleId, null);
  assert.match(interIncomeResult.explanation, /Pix.*Inter/);

  // 3. Mesmo valor e intervalo curto não confirmam uma transferência
  const transferOutDate = new Date("2026-12-07T14:00:00.000Z");
  const transferInDate = new Date("2026-12-07T16:30:00.000Z");

  const outResult = classifyTransaction(
    {
      accountId: "acc-itau",
      institution: "Itaú",
      date: transferOutDate,
      amount: 500,
      type: TransactionType.EXPENSE,
      description: "Pix Enviado",
      rawDescription: "PIX ENVIADO CONTA PROPRIA",
    },
    rules,
    [
      {
        accountId: "acc-inter",
        date: transferInDate,
        amount: 500,
        type: TransactionType.INCOME,
      },
    ],
  );

  assert.equal(outResult.isInternalTransfer, false);
  assert.notEqual(outResult.category, "Transferência Interna");

  // 4. Deduplicação de pagamento de fatura
  const invoiceResult = classifyTransaction(
    {
      accountId: "acc-inter",
      institution: "Inter",
      date: new Date("2026-12-10T12:00:00.000Z"),
      amount: 920,
      type: TransactionType.EXPENSE,
      description: "Pagamento Fatura",
      rawDescription: "PAGAMENTO FATURA CARTAO INTER",
    },
    rules,
  );

  assert.equal(invoiceResult.isInternalTransfer, true);
  assert.equal(invoiceResult.category, "Pagamento de Fatura");

  // 5. Regra por palavra-chave
  const subResult = classifyTransaction(
    {
      accountId: "acc-inter-card",
      institution: "Inter",
      date: new Date("2026-12-08T12:00:00.000Z"),
      amount: 21.9,
      type: TransactionType.EXPENSE,
      description: "Spotify",
      rawDescription: "SPOTIFY *BRASIL",
    },
    rules,
  );
  assert.equal(subResult.category, "Assinaturas");
  assert.equal(subResult.recurrenceType, RecurrenceType.SUBSCRIPTION);
  assert.equal(subResult.isRecurring, true);

  console.log("✔ Testes do classifier.ts aprovados");
}

function runAdvisorTests() {
  const refDate = new Date("2026-12-10T12:00:00.000Z");

  // Caso principal: caixa ocioso, déficit em FII, reserva adequada, orçamento >=80% e >100%
  const output = generateRecommendations({
    accounts: [
      {
        id: "acc-1",
        name: "Itaú CC",
        institution: "Itaú",
        type: AccountType.CHECKING,
        balance: "4000.00",
        currency: "BRL",
      },
    ],
    assets: [
      {
        id: "ast-1",
        symbol: "CDB",
        name: "CDB Liquidez",
        assetClass: AssetClass.FIXED_INCOME,
        quantity: 1,
        currentPrice: 12000,
        currency: "BRL",
        isLiquid: true,
      },
      {
        id: "ast-2",
        symbol: "VOO",
        name: "Vanguard S&P 500",
        assetClass: AssetClass.US_STOCK,
        quantity: 2,
        currentPrice: 500,
        currency: "USD",
        isLiquid: false,
      },
    ],
    allocationTargets: [
      { assetClass: AssetClass.FIXED_INCOME, targetPercentage: 40 },
      { assetClass: AssetClass.US_STOCK, targetPercentage: 25 },
      { assetClass: AssetClass.FII, targetPercentage: 25 },
      { assetClass: AssetClass.CASH, targetPercentage: 10 },
    ],
    budgetLimits: [
      { category: "Alimentação", monthlyLimit: 500 }, // 110% -> critical
      { category: "Transporte", monthlyLimit: 200 }, // 85% -> warning
    ],
    transactions: [
      { date: new Date("2026-09-10T12:00:00.000Z"), amount: 720, type: TransactionType.EXPENSE, category: "Alimentação", isInternalTransfer: false },
      {
        date: new Date("2026-10-10T12:00:00.000Z"),
        amount: 1000,
        type: TransactionType.EXPENSE,
        category: "Alimentação",
        isInternalTransfer: false,
      },
      {
        date: new Date("2026-11-10T12:00:00.000Z"),
        amount: 1000,
        type: TransactionType.EXPENSE,
        category: "Alimentação",
        isInternalTransfer: false,
      },
      {
        date: new Date("2026-12-03T12:00:00.000Z"),
        amount: 550,
        type: TransactionType.EXPENSE,
        category: "Alimentação",
        isInternalTransfer: false,
      },
      {
        date: new Date("2026-12-04T12:00:00.000Z"),
        amount: 170,
        type: TransactionType.EXPENSE,
        category: "Transporte",
        isInternalTransfer: false,
      },
      // Transferência interna deve ser ignorada nas médias e orçamentos
      {
        date: new Date("2026-12-05T12:00:00.000Z"),
        amount: 5000,
        type: TransactionType.EXPENSE,
        category: "Transferência Interna",
        isInternalTransfer: true,
      },
    ],
    usdBrlRate: 5.5,
    referenceDate: refDate,
  });

  // Total = 4000 (cash) + 12000 (RF) + 5500 (US: 2*500*5.5) = 21500
  assert.equal(output.totalPortfolioBrl, 21500);
  // Despesas 3 meses: (1000 + 1000 + 720) / 3 = 906.666...
  assert.ok(Math.abs(output.monthlyAverageExpensesBrl - 2720 / 3) < 0.01);
  // Reserva líquida = 4000 + 12000 = 16000 -> ~17.6 meses -> ADEQUATE
  assert.equal(output.emergencyFund.status, "ADEQUATE");

  const types = new Set(output.recommendations.map((r) => r.type));
  assert.ok(types.has("REBALANCE"));
  assert.ok(types.has("EMERGENCY_FUND"));
  assert.ok(types.has("IDLE_CASH"));
  assert.ok(types.has("BUDGET_ALERT"));

  const rebalance = output.recommendations.find((r) => r.type === "REBALANCE");
  assert.ok(rebalance?.title.includes("FIIs"));

  const criticalBudget = output.recommendations.find(
    (r) => r.id === "budget-exceeded-Alimentação",
  );
  assert.equal(criticalBudget?.severity, "critical");

  const warningBudget = output.recommendations.find(
    (r) => r.id === "budget-warning-Transporte",
  );
  assert.equal(warningBudget?.severity, "warning");

  // Teste rápido para CRITICAL (< 3 meses) e BUILDING (3..6 meses)
  const criticalFund = generateRecommendations({
    accounts: [
      {
        id: "a",
        name: "CC",
        institution: "Itaú",
        type: AccountType.CHECKING,
        balance: 2000,
        currency: "BRL",
      },
    ],
    assets: [],
    allocationTargets: [],
    budgetLimits: [],
    transactions: [9,10,11].map(month=>({
        date: new Date(Date.UTC(2026,month-1,10)),
        amount: 1000,
        type: TransactionType.EXPENSE,
        category: "Geral",
        isInternalTransfer: false,
      })),
    usdBrlRate: 5.5,
    referenceDate: refDate,
  });
  assert.equal(criticalFund.emergencyFund.status, "CRITICAL");

  const buildingFund = generateRecommendations({
    accounts: [
      {
        id: "a",
        name: "CC",
        institution: "Itaú",
        type: AccountType.CHECKING,
        balance: 4000,
        currency: "BRL",
      },
    ],
    assets: [],
    allocationTargets: [],
    budgetLimits: [],
    transactions: [9,10,11].map(month=>({
        date: new Date(Date.UTC(2026,month-1,10)),
        amount: 1000,
        type: TransactionType.EXPENSE,
        category: "Geral",
        isInternalTransfer: false,
      })),
    usdBrlRate: 5.5,
    referenceDate: refDate,
  });
  assert.equal(buildingFund.emergencyFund.status, "BUILDING");

  console.log("✔ Testes do advisor.ts aprovados");
}

function runSnapshotUnitTests() {
  const normalized = normalizeToUtcMidnight(new Date("2026-12-10T23:45:12.345Z"));
  assert.equal(normalized.toISOString(), "2026-12-10T00:00:00.000Z");

  const breakdown = computeNetWorthBreakdown(
    [
      { type: AccountType.CHECKING, balance: "3000.00", currency: "BRL" },
      { type: AccountType.CREDIT_CARD, balance: "1200.00", currency: "BRL" },
    ],
    [
      {
        assetClass: AssetClass.FIXED_INCOME,
        quantity: 1,
        currentPrice: 10000,
        currency: "BRL",
      },
      {
        assetClass: AssetClass.US_STOCK,
        quantity: 2,
        currentPrice: 100,
        currency: "USD",
      },
      {
        assetClass: AssetClass.CRYPTO,
        quantity: 0.1,
        currentPrice: 50000,
        currency: "USD",
      },
    ],
    5.0,
  );

  assert.equal(breakdown.cashBrl, 3000);
  assert.equal(breakdown.fixedIncomeBrl, 10000);
  assert.equal(breakdown.equitiesBrl, 1000);
  assert.equal(breakdown.cryptoBrl, 25000);
  assert.equal(breakdown.grossBrl, 39000);
  assert.equal(breakdown.totalBrl, 37800);
  assert.equal(breakdown.totalUsd, 7560);

  console.log("✔ Testes unitários do snapshot.ts aprovados");
}

async function runDbIdempotencyTest() {
  const today = normalizeToUtcMidnight(new Date());
  const first = await upsertDailyNetWorthSnapshot({ date: today, usdBrlRate: 5.75 });
  const second = await upsertDailyNetWorthSnapshot({ date: today, usdBrlRate: 5.75 });

  assert.equal(first.id, second.id);
  assert.equal(first.date.toISOString(), today.toISOString());
  assert.equal(second.date.toISOString(), today.toISOString());
  console.log("✔ Teste de idempotência do snapshot no banco aprovado");
}

async function main() {
  runClassifierTests();
  runAdvisorTests();
  runSnapshotUnitTests();

  if (process.argv.includes("--with-db")) {
    await runDbIdempotencyTest();
  }
}

main()
  .catch((error) => {
    console.error("Falha na verificação da Fase 2:", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
