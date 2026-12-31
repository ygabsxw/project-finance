import {
  AccountType,
  AssetClass,
  PrismaClient,
  RecurrenceType,
  TransactionType,
} from "@prisma/client";

const prisma = new PrismaClient();

function utcDate(daysAgo: number, hour = 12): Date {
  const now = new Date();
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - daysAgo,
      hour,
      0,
      0,
      0,
    ),
  );
}

function monthDayDate(monthsAgo: number, day: number, hour = 12): Date {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, day, hour, 0, 0, 0),
  );
}

function utcMidnight(daysAgo: number): Date {
  const now = new Date();
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - daysAgo,
      0,
      0,
      0,
      0,
    ),
  );
}

async function main() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (process.env.VAULT_DEMO !== "1" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    || url.pathname !== "/vault_demo" || url.searchParams.has("host")) {
    throw new Error("A demonstração exige um banco local isolado chamado vault_demo.");
  }
  console.log("Iniciando seed de dados fictícios...");

  // 1. Contas (Itaú CC, Inter CC, Inter Cartão, Binance)
  const itauChecking = await prisma.account.upsert({
    where: { externalId: "seed-account-itau-checking" },
    update: {
      name: "Conta Corrente Itaú",
      institution: "Itaú",
      type: AccountType.CHECKING,
      balance: "3420.50",
      currency: "BRL",
      lastSyncAt: new Date(),
    },
    create: {
      externalId: "seed-account-itau-checking",
      name: "Conta Corrente Itaú",
      institution: "Itaú",
      type: AccountType.CHECKING,
      balance: "3420.50",
      currency: "BRL",
      lastSyncAt: new Date(),
    },
  });

  const interChecking = await prisma.account.upsert({
    where: { externalId: "seed-account-inter-checking" },
    update: {
      name: "Conta Digital Inter",
      institution: "Inter",
      type: AccountType.CHECKING,
      balance: "1850.00",
      currency: "BRL",
      lastSyncAt: new Date(),
    },
    create: {
      externalId: "seed-account-inter-checking",
      name: "Conta Digital Inter",
      institution: "Inter",
      type: AccountType.CHECKING,
      balance: "1850.00",
      currency: "BRL",
      lastSyncAt: new Date(),
    },
  });

  const interCard = await prisma.account.upsert({
    where: { externalId: "seed-account-inter-card" },
    update: {
      name: "Cartão Inter Gold",
      institution: "Inter",
      type: AccountType.CREDIT_CARD,
      balance: "-1145.80",
      currency: "BRL",
      lastSyncAt: new Date(),
    },
    create: {
      externalId: "seed-account-inter-card",
      name: "Cartão Inter Gold",
      institution: "Inter",
      type: AccountType.CREDIT_CARD,
      balance: "-1145.80",
      currency: "BRL",
      lastSyncAt: new Date(),
    },
  });

  await prisma.account.upsert({
    where: { externalId: "seed-account-binance-spot" },
    update: {
      name: "Binance Spot & Earn",
      institution: "Binance",
      type: AccountType.CRYPTO_WALLET,
      balance: "1480.00",
      currency: "USD",
      lastSyncAt: new Date(),
    },
    create: {
      externalId: "seed-account-binance-spot",
      name: "Binance Spot & Earn",
      institution: "Binance",
      type: AccountType.CRYPTO_WALLET,
      balance: "1480.00",
      currency: "USD",
      lastSyncAt: new Date(),
    },
  });

  // 2. Regras de Classificação
  const salaryRule = await prisma.classificationRule.upsert({
    where: { id: "seed-rule-itau-salary" },
    update: {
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
    },
    create: {
      id: "seed-rule-itau-salary",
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
    },
  });

  const streamingRule = await prisma.classificationRule.upsert({
    where: { id: "seed-rule-subscriptions" },
    update: {
      name: "Assinaturas Digitais",
      institutionFilter: null,
      keywordPattern: "SPOTIFY|NETFLIX|ICLOUD|AMAZON PRIME",
      transactionType: TransactionType.EXPENSE,
      minAmount: null,
      maxAmount: null,
      dayOfMonthStart: null,
      dayOfMonthEnd: null,
      targetCategory: "Assinaturas",
      targetRecurrenceType: RecurrenceType.SUBSCRIPTION,
      generatedExplanation: "Assinatura digital recorrente identificada no cartão",
      isInternalTransfer: false,
      priority: 80,
      isActive: true,
    },
    create: {
      id: "seed-rule-subscriptions",
      name: "Assinaturas Digitais",
      institutionFilter: null,
      keywordPattern: "SPOTIFY|NETFLIX|ICLOUD|AMAZON PRIME",
      transactionType: TransactionType.EXPENSE,
      minAmount: null,
      maxAmount: null,
      dayOfMonthStart: null,
      dayOfMonthEnd: null,
      targetCategory: "Assinaturas",
      targetRecurrenceType: RecurrenceType.SUBSCRIPTION,
      generatedExplanation: "Assinatura digital recorrente identificada no cartão",
      isInternalTransfer: false,
      priority: 80,
      isActive: true,
    },
  });

  const transportRule = await prisma.classificationRule.upsert({
    where: { id: "seed-rule-transport" },
    update: {
      name: "Transporte por Aplicativo",
      institutionFilter: null,
      keywordPattern: "UBER|99APP|METRO|BILHETE UNICO",
      transactionType: TransactionType.EXPENSE,
      minAmount: null,
      maxAmount: null,
      dayOfMonthStart: null,
      dayOfMonthEnd: null,
      targetCategory: "Transporte",
      targetRecurrenceType: RecurrenceType.VARIABLE,
      generatedExplanation: "Deslocamento urbano recorrente identificado pela descrição",
      isInternalTransfer: false,
      priority: 70,
      isActive: true,
    },
    create: {
      id: "seed-rule-transport",
      name: "Transporte por Aplicativo",
      institutionFilter: null,
      keywordPattern: "UBER|99APP|METRO|BILHETE UNICO",
      transactionType: TransactionType.EXPENSE,
      minAmount: null,
      maxAmount: null,
      dayOfMonthStart: null,
      dayOfMonthEnd: null,
      targetCategory: "Transporte",
      targetRecurrenceType: RecurrenceType.VARIABLE,
      generatedExplanation: "Deslocamento urbano recorrente identificado pela descrição",
      isInternalTransfer: false,
      priority: 70,
      isActive: true,
    },
  });

  const foodRule = await prisma.classificationRule.upsert({
    where: { id: "seed-rule-food" },
    update: {
      name: "Supermercado & Delivery",
      institutionFilter: null,
      keywordPattern: "IFOOD|SUPERMERCADO|PADARIA|MERCADO",
      transactionType: TransactionType.EXPENSE,
      minAmount: null,
      maxAmount: null,
      dayOfMonthStart: null,
      dayOfMonthEnd: null,
      targetCategory: "Alimentação",
      targetRecurrenceType: RecurrenceType.VARIABLE,
      generatedExplanation: "Gasto recorrente com alimentação e compras de mercado",
      isInternalTransfer: false,
      priority: 60,
      isActive: true,
    },
    create: {
      id: "seed-rule-food",
      name: "Supermercado & Delivery",
      institutionFilter: null,
      keywordPattern: "IFOOD|SUPERMERCADO|PADARIA|MERCADO",
      transactionType: TransactionType.EXPENSE,
      minAmount: null,
      maxAmount: null,
      dayOfMonthStart: null,
      dayOfMonthEnd: null,
      targetCategory: "Alimentação",
      targetRecurrenceType: RecurrenceType.VARIABLE,
      generatedExplanation: "Gasto recorrente com alimentação e compras de mercado",
      isInternalTransfer: false,
      priority: 60,
      isActive: true,
    },
  });

  // 3. Histórico de 3 meses de transações
  const transactionsData = [
    // Salários dos últimos 3 meses (Itaú - R$ 1.600,00)
    ...[2, 1, 0].map((monthsAgo) => ({
      externalId: `seed-tx-salary-m${monthsAgo}`,
      accountId: itauChecking.id,
      date: monthDayDate(monthsAgo, 5, 9),
      amount: "1600.00",
      type: TransactionType.INCOME,
      category: "Salário",
      description: "TED Recebida — Remuneração Mensal",
      rawDescription: "TED CREDITO EMPRESA FICTICIA LTDA",
      explanation: salaryRule.generatedExplanation,
      isRecurring: true,
      recurrenceType: RecurrenceType.MONTHLY_FIXED,
      isInternalTransfer: false,
      ruleId: salaryRule.id,
    })),

    // Renda extra / freelance mês anterior
    {
      externalId: "seed-tx-freelance-m1",
      accountId: interChecking.id,
      date: monthDayDate(1, 18, 15),
      amount: "650.00",
      type: TransactionType.INCOME,
      category: "Renda Extra",
      description: "Pix Recebido — Consultoria Pontual",
      rawDescription: "PIX RECEBIDO CLIENTE FICTICIO",
      explanation: "Recebimento avulso via Pix na conta Inter",
      isRecurring: false,
      recurrenceType: RecurrenceType.NONE,
      isInternalTransfer: false,
      ruleId: null,
    },

    // Transferência interna Itaú -> Inter (último mês)
    {
      externalId: "seed-tx-transfer-out-itau",
      accountId: itauChecking.id,
      date: monthDayDate(0, 7, 14),
      amount: "500.00",
      type: TransactionType.EXPENSE,
      category: "Transferência Interna",
      description: "Pix Enviado — Mesma Titularidade (Inter)",
      rawDescription: "PIX ENV MESMA TITULARIDADE BANCO INTER",
      explanation: "Movimentação interna entre contas próprias / pagamento de fatura",
      isRecurring: false,
      recurrenceType: RecurrenceType.NONE,
      isInternalTransfer: true,
      ruleId: null,
    },
    {
      externalId: "seed-tx-transfer-in-inter",
      accountId: interChecking.id,
      date: monthDayDate(0, 7, 14),
      amount: "500.00",
      type: TransactionType.INCOME,
      category: "Transferência Interna",
      description: "Pix Recebido — Mesma Titularidade (Itaú)",
      rawDescription: "PIX REC MESMA TITULARIDADE ITAU UNIBANCO",
      explanation: "Movimentação interna entre contas próprias / pagamento de fatura",
      isRecurring: false,
      recurrenceType: RecurrenceType.NONE,
      isInternalTransfer: true,
      ruleId: null,
    },

    // Pagamento de fatura do cartão (deduplicado)
    {
      externalId: "seed-tx-fatura-m1",
      accountId: interChecking.id,
      date: monthDayDate(1, 10, 11),
      amount: "920.00",
      type: TransactionType.EXPENSE,
      category: "Pagamento de Fatura",
      description: "Pagamento Fatura Cartão Inter",
      rawDescription: "PAGAMENTO FATURA CARTAO INTER",
      explanation: "Movimentação interna entre contas próprias / pagamento de fatura",
      isRecurring: false,
      recurrenceType: RecurrenceType.NONE,
      isInternalTransfer: true,
      ruleId: null,
    },

    // Despesas recorrentes e variáveis nos últimos 3 meses
    ...[2, 1, 0].flatMap((m) => [
      {
        externalId: `seed-tx-spotify-m${m}`,
        accountId: interCard.id,
        date: monthDayDate(m, 8, 10),
        amount: "21.90",
        type: TransactionType.EXPENSE,
        category: "Assinaturas",
        description: "Spotify Brasil",
        rawDescription: "SPOTIFY *ASSINATURA SAO PAULO",
        explanation: streamingRule.generatedExplanation,
        isRecurring: true,
        recurrenceType: RecurrenceType.SUBSCRIPTION,
        isInternalTransfer: false,
        ruleId: streamingRule.id,
      },
      {
        externalId: `seed-tx-netflix-m${m}`,
        accountId: interCard.id,
        date: monthDayDate(m, 12, 10),
        amount: "44.90",
        type: TransactionType.EXPENSE,
        category: "Assinaturas",
        description: "Netflix",
        rawDescription: "NETFLIX.COM SAO PAULO",
        explanation: streamingRule.generatedExplanation,
        isRecurring: true,
        recurrenceType: RecurrenceType.SUBSCRIPTION,
        isInternalTransfer: false,
        ruleId: streamingRule.id,
      },
      {
        externalId: `seed-tx-supermercado-m${m}`,
        accountId: interCard.id,
        date: monthDayDate(m, 11, 18),
        amount: m === 0 ? "385.40" : m === 1 ? "412.10" : "359.80",
        type: TransactionType.EXPENSE,
        category: "Alimentação",
        description: "Supermercado Central",
        rawDescription: "SUPERMERCADO CENTRAL LTDA",
        explanation: foodRule.generatedExplanation,
        isRecurring: true,
        recurrenceType: RecurrenceType.VARIABLE,
        isInternalTransfer: false,
        ruleId: foodRule.id,
      },
      {
        externalId: `seed-tx-ifood-m${m}`,
        accountId: interCard.id,
        date: monthDayDate(m, 16, 20),
        amount: m === 0 ? "128.50" : m === 1 ? "94.00" : "112.30",
        type: TransactionType.EXPENSE,
        category: "Alimentação",
        description: "iFood Pedido",
        rawDescription: "IFOOD *BR RESTAURANTES",
        explanation: foodRule.generatedExplanation,
        isRecurring: true,
        recurrenceType: RecurrenceType.VARIABLE,
        isInternalTransfer: false,
        ruleId: foodRule.id,
      },
      {
        externalId: `seed-tx-uber-m${m}`,
        accountId: interCard.id,
        date: monthDayDate(m, 14, 19),
        amount: m === 0 ? "78.60" : m === 1 ? "115.20" : "89.40",
        type: TransactionType.EXPENSE,
        category: "Transporte",
        description: "Uber Viagens",
        rawDescription: "UBER *TRIP HELP.UBER.COM",
        explanation: transportRule.generatedExplanation,
        isRecurring: true,
        recurrenceType: RecurrenceType.VARIABLE,
        isInternalTransfer: false,
        ruleId: transportRule.id,
      },
      {
        externalId: `seed-tx-moradia-m${m}`,
        accountId: itauChecking.id,
        date: monthDayDate(m, 6, 10),
        amount: "450.00",
        type: TransactionType.EXPENSE,
        category: "Moradia",
        description: "Rateio Despesas Residenciais",
        rawDescription: "PIX ENV CONDOMINIO E ENERGIA",
        explanation: "Rateio mensal fixo de energia, internet e condomínio via Itaú",
        isRecurring: true,
        recurrenceType: RecurrenceType.MONTHLY_FIXED,
        isInternalTransfer: false,
        ruleId: null,
      },
      {
        externalId: `seed-tx-lazer-m${m}`,
        accountId: interCard.id,
        date: monthDayDate(m, 20, 21),
        amount: m === 0 ? "145.00" : "130.00",
        type: TransactionType.EXPENSE,
        category: "Lazer",
        description: "Cinema & Cafeteria",
        rawDescription: "CINEMARK BRASIL SA",
        explanation: "Gasto eventual de lazer registrado no Cartão Inter",
        isRecurring: false,
        recurrenceType: RecurrenceType.NONE,
        isInternalTransfer: false,
        ruleId: null,
      },
    ]),

    // Despesa recente de saúde
    {
      externalId: "seed-tx-farmacia-recent",
      accountId: itauChecking.id,
      date: utcDate(3, 17),
      amount: "86.90",
      type: TransactionType.EXPENSE,
      category: "Saúde",
      description: "Drogaria São Paulo",
      rawDescription: "COMPRA DEB DROGARIA SP",
      explanation: "Compra em farmácia via débito no Itaú",
      isRecurring: false,
      recurrenceType: RecurrenceType.NONE,
      isInternalTransfer: false,
      ruleId: null,
    },
  ];

  for (const tx of transactionsData) {
    await prisma.transaction.upsert({
      where: { externalId: tx.externalId },
      update: tx,
      create: tx,
    });
  }

  // 4. Carteira de Investimentos Diversificada
  const assetsData = [
    {
      externalId: "seed-asset-cdb-inter",
      symbol: "CDB-INTER-100",
      name: "CDB Inter Liquidez Diária 100% CDI",
      assetClass: AssetClass.FIXED_INCOME,
      institution: "Inter",
      quantity: "1.00000000",
      averagePrice: "8500.0000",
      currentPrice: "9120.0000",
      currency: "BRL",
      isLiquid: true,
    },
    {
      externalId: "seed-asset-tesouro-selic",
      symbol: "TESOURO-SELIC-2029",
      name: "Tesouro Selic 2029",
      assetClass: AssetClass.FIXED_INCOME,
      institution: "Itaú",
      quantity: "0.45000000",
      averagePrice: "14800.0000",
      currentPrice: "15620.0000",
      currency: "BRL",
      isLiquid: true,
    },
    {
      externalId: "seed-asset-itsa4",
      symbol: "ITSA4",
      name: "Itaúsa PN",
      assetClass: AssetClass.BR_STOCK,
      institution: "Inter",
      quantity: "350.00000000",
      averagePrice: "9.4500",
      currentPrice: "10.3500",
      currency: "BRL",
      isLiquid: false,
    },
    {
      externalId: "seed-asset-wege3",
      symbol: "WEGE3",
      name: "WEG ON",
      assetClass: AssetClass.BR_STOCK,
      institution: "Inter",
      quantity: "60.00000000",
      averagePrice: "39.8000",
      currentPrice: "52.1000",
      currency: "BRL",
      isLiquid: false,
    },
    {
      externalId: "seed-asset-mxrf11",
      symbol: "MXRF11",
      name: "Maxi Renda FII",
      assetClass: AssetClass.FII,
      institution: "Inter",
      quantity: "240.00000000",
      averagePrice: "10.1200",
      currentPrice: "9.8500",
      currency: "BRL",
      isLiquid: false,
    },
    {
      externalId: "seed-asset-hglg11",
      symbol: "HGLG11",
      name: "CSHG Logística FII",
      assetClass: AssetClass.FII,
      institution: "Inter",
      quantity: "16.00000000",
      averagePrice: "158.0000",
      currentPrice: "161.5000",
      currency: "BRL",
      isLiquid: false,
    },
    {
      externalId: "seed-asset-voo",
      symbol: "VOO",
      name: "Vanguard S&P 500 ETF",
      assetClass: AssetClass.US_STOCK,
      institution: "Inter Global",
      quantity: "2.50000000",
      averagePrice: "465.0000",
      currentPrice: "548.0000",
      currency: "USD",
      isLiquid: false,
    },
    {
      externalId: "seed-asset-aapl",
      symbol: "AAPL",
      name: "Apple Inc.",
      assetClass: AssetClass.US_STOCK,
      institution: "Inter Global",
      quantity: "3.00000000",
      averagePrice: "188.0000",
      currentPrice: "228.5000",
      currency: "USD",
      isLiquid: false,
    },
    {
      externalId: "seed-asset-btc",
      symbol: "BTC",
      name: "Bitcoin",
      assetClass: AssetClass.CRYPTO,
      institution: "Binance",
      quantity: "0.01150000",
      averagePrice: "62000.0000",
      currentPrice: "94500.0000",
      currency: "USD",
      isLiquid: false,
    },
    {
      externalId: "seed-asset-eth",
      symbol: "ETH",
      name: "Ethereum",
      assetClass: AssetClass.CRYPTO,
      institution: "Binance",
      quantity: "0.12000000",
      averagePrice: "2650.0000",
      currentPrice: "3280.0000",
      currency: "USD",
      isLiquid: false,
    },
  ];

  for (const asset of assetsData) {
    await prisma.asset.upsert({
      where: { externalId: asset.externalId },
      update: asset,
      create: asset,
    });
  }

  // 5. Metas de Alocação (Soma = 100.00%)
  const allocationTargets: Array<{ assetClass: AssetClass; targetPercentage: string }> = [
    { assetClass: AssetClass.FIXED_INCOME, targetPercentage: "35.00" },
    { assetClass: AssetClass.BR_STOCK, targetPercentage: "20.00" },
    { assetClass: AssetClass.FII, targetPercentage: "15.00" },
    { assetClass: AssetClass.US_STOCK, targetPercentage: "15.00" },
    { assetClass: AssetClass.CRYPTO, targetPercentage: "10.00" },
    { assetClass: AssetClass.CASH, targetPercentage: "5.00" },
  ];

  for (const target of allocationTargets) {
    await prisma.allocationTarget.upsert({
      where: { assetClass: target.assetClass },
      update: { targetPercentage: target.targetPercentage },
      create: target,
    });
  }

  // 6. Limites de Orçamento Mensal
  const budgetLimits = [
    { category: "Alimentação", monthlyLimit: "600.00" },
    { category: "Transporte", monthlyLimit: "200.00" },
    { category: "Assinaturas", monthlyLimit: "100.00" },
    { category: "Lazer", monthlyLimit: "200.00" },
    { category: "Saúde", monthlyLimit: "150.00" },
  ];

  for (const limit of budgetLimits) {
    await prisma.budgetLimit.upsert({
      where: { category: limit.category },
      update: { monthlyLimit: limit.monthlyLimit },
      create: limit,
    });
  }

  // 7. 90 dias de NetWorthSnapshot (evolução histórica realista)
  for (let daysAgo = 89; daysAgo >= 0; daysAgo--) {
    const progress = (89 - daysAgo) / 89;
    const wave = Math.sin(daysAgo / 6) * 280;
    const usdBrlRate = 5.65 + Math.cos(daysAgo / 12) * 0.14;

    const cashBrl = 4600 + progress * 670.5;
    const fixedIncomeBrl = 14800 + progress * 1349;
    const equitiesBrl = 18900 + progress * 3950 + wave;
    const cryptoBrl = 6200 + progress * 2250 + wave * 0.6;
    const totalBrl = cashBrl + fixedIncomeBrl + equitiesBrl + cryptoBrl;
    const totalUsd = totalBrl / usdBrlRate;

    const snapshotDate = utcMidnight(daysAgo);

    await prisma.netWorthSnapshot.upsert({
      where: { date: snapshotDate },
      update: {
        totalBrl: totalBrl.toFixed(2),
        totalUsd: totalUsd.toFixed(2),
        cashBrl: cashBrl.toFixed(2),
        fixedIncomeBrl: fixedIncomeBrl.toFixed(2),
        equitiesBrl: equitiesBrl.toFixed(2),
        cryptoBrl: cryptoBrl.toFixed(2),
        usdBrlRate: usdBrlRate.toFixed(4),
      },
      create: {
        date: snapshotDate,
        totalBrl: totalBrl.toFixed(2),
        totalUsd: totalUsd.toFixed(2),
        cashBrl: cashBrl.toFixed(2),
        fixedIncomeBrl: fixedIncomeBrl.toFixed(2),
        equitiesBrl: equitiesBrl.toFixed(2),
        cryptoBrl: cryptoBrl.toFixed(2),
        usdBrlRate: usdBrlRate.toFixed(4),
      },
    });
  }

  console.log("Seed concluído com sucesso!");
}

main()
  .catch(() => {
    console.error("Demonstração não executada. Confira VAULT_DEMO e o banco local vault_demo.");
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
