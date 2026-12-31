import assert from "node:assert/strict";
import { RecurrenceType, TransactionType } from "@prisma/client";
import { z } from "zod";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CurrencyProvider, PrivateFinancialContent } from "../src/components/providers/currency-provider";
import {
  generateStructuredWithFallback,
  getCandidateModels,
  resolveModelsForTask,
} from "../src/lib/ai/provider";
import {
  sanitizeObjectForAi,
  sanitizeTextForAi,
  sanitizeTransactionForAi,
} from "../src/lib/ai/sanitizer";
import { authorizedAiProviders } from "../src/lib/ai/authorization";
import { chatRequestSchema, limitChatContext } from "../src/lib/ai/chat-context";
import { clearCfoPayload, clearLeakPayload, financialRevision } from "../src/lib/ai/projections";
import { getVaultSession } from "../src/lib/auth-session";
import { parsePrivacyPreference } from "../src/lib/privacy-preference";
import { getAllMarketIndicators } from "../src/lib/integrations/macro-onchain";
import { prisma } from "../src/lib/prisma";

function runSanitizerTests() {
  const maskedCpf = sanitizeTextForAi("Pix CPF 123.456.789-00 para teste@mail.com");
  assert.ok(!maskedCpf.includes("123.456.789-00"));
  assert.ok(!maskedCpf.includes("teste@mail.com"));
  assert.ok(maskedCpf.includes("[CPF]"));
  assert.ok(maskedCpf.includes("[EMAIL]"));

  const maskedAccount = sanitizeTextForAi("TED BCO 348 AGE 1 CTA 8326850");
  assert.ok(!maskedAccount.includes("8326850"));
  assert.ok(maskedAccount.includes("[CONTA]"));

  const maskedPersonPix = sanitizeTextForAi("Pix enviado - Joao Carlos da Silva");
  assert.equal(maskedPersonPix, "Pix enviado - [TERCEIRO]");

  const preservedMerchant = sanitizeTextForAi("Pix enviado - iFood Restaurante Ltda");
  assert.ok(preservedMerchant.includes("iFood"));

  const txPayload = sanitizeTransactionForAi({
    date: new Date("2026-12-10T12:00:00.000Z"),
    amount: "-49.90",
    type: TransactionType.EXPENSE,
    category: "Transfer - PIX",
    description: "Pix enviado - Maria Clara Souza",
    institution: "Inter",
    isRecurring: false,
    recurrenceType: RecurrenceType.NONE,
  });
  assert.equal(txPayload.amount, 49.9);
  assert.equal(txPayload.cleanDescription, "Pix enviado - [TERCEIRO]");

  const strippedObj = sanitizeObjectForAi({
    email: "privado@teste.com",
    rawDescription: "SECRETO",
    note: "Chave a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  }) as Record<string, unknown>;
  assert.equal("email" in strippedObj, false);
  assert.equal("rawDescription" in strippedObj, false);
  assert.ok(String(strippedObj.note).includes("[CHAVE_PIX]"));

  console.log("✔ Testes do sanitizer.ts aprovados");
}

async function runProviderTests() {
  const cfoCandidates = getCandidateModels("CFO_REPORT");
  assert.equal(cfoCandidates[0]?.modelId, "gemini-4-hydrogen");

  const chatCandidates = getCandidateModels("CHAT");
  assert.equal(chatCandidates[0]?.provider, "groq");
  assert.equal(chatCandidates[0]?.modelId, "openai/gpt-oss-120b");

  const batchCandidates = getCandidateModels("BATCH_CLASSIFY");
  assert.equal(batchCandidates[0]?.modelId, "gemini-3.5-flash-lite");

  const envNames = [
    "GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY",
    "AI_ALLOWED_CFO_REPORT", "AI_ALLOWED_CHAT", "AI_ALLOWED_BATCH_CLASSIFY",
    "AI_ALLOWED_LEAK_AUDIT", "AI_ALLOWED_NEWS_SENTIMENT", "AI_ALLOWED_PORTFOLIO_ALLOCATION",
  ];
  const saved = new Map(envNames.map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  const received: Array<{ url: string; body: string }> = [];
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    received.push({ url: request.url, body: await request.text() });
    return new Response(JSON.stringify({ error: { message: "simulated unavailable" } }), {
      status: 503,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    for (const key of envNames) delete process.env[key];
    process.env.GEMINI_API_KEY = "mock-google-key";
    process.env.GROQ_API_KEY = "mock-groq-key";
    process.env.OPENROUTER_API_KEY = "mock-openrouter-key";

    const send = (prompt: string) => generateStructuredWithFallback({
      task: "CFO_REPORT",
      schema: z.object({ ok: z.boolean() }),
      system: "test",
      prompt,
    });
    assert.equal((await send("must not be transmitted")).ok, false);
    assert.equal(resolveModelsForTask("CHAT").length, 0);
    assert.equal(resolveModelsForTask("BATCH_CLASSIFY").length, 0);
    assert.equal(received.length, 0);

    process.env.AI_ALLOWED_CFO_REPORT = "google";
    assert.equal(resolveModelsForTask("CFO_REPORT", "groq").length, 0);
    assert.equal(resolveModelsForTask("LEAK_AUDIT").length, 0);
    assert.equal(resolveModelsForTask("NEWS_SENTIMENT").length, 0);
    assert.equal(resolveModelsForTask("PORTFOLIO_ALLOCATION").length, 0);

    const prompt = JSON.stringify(clearCfoPayload({
      transactionCount: 1,
      incomeBrl: 200,
      expenseBrl: 50,
      fixedExpenseBrl: 0,
      variableExpenseBrl: 50,
      expenseDeltaVs3mPct: null,
      topCategories: [{ category: "PRIVATE_CATEGORY_MARKER", totalBrl: 50 }],
    }));
    assert.equal((await send(prompt)).ok, false);
    assert.ok(received.length > 0);
    for (const event of received) {
      assert.match(event.url, /generativelanguage\.googleapis\.com/);
      assert.equal(event.body.includes("PRIVATE_CATEGORY_MARKER"), false);
      assert.match(event.body, /Outras categorias/);
    }
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  console.log("✔ Testes do provider.ts aprovados");
}

function runPrivacyTests() {
  const longChat = Array.from({ length: 24 }, (_, index) => ({
    role: index % 2 === 0 ? "assistant" as const : "user" as const,
    content: `Mensagem ${index} ${"x".repeat(3_000)}`,
  }));
  const compact = limitChatContext(longChat);
  assert.equal(compact[0]?.role, "user");
  assert.match(compact.at(-1)?.content ?? "", /^Mensagem 23/);
  assert.equal(chatRequestSchema.safeParse({ provider: "groq", messages: compact }).success, true);
  assert.equal(chatRequestSchema.safeParse({ provider: "unknown", messages: compact }).success, false);
  assert.equal(chatRequestSchema.safeParse({ provider: "groq", messages: longChat }).success, false);
  assert.deepEqual([...authorizedAiProviders("CHAT", { AI_ALLOWED_CHAT: " groq, google, qualquer " })], ["google", "groq"]);
  assert.equal(authorizedAiProviders("CHAT", { GROQ_API_KEY: "configured" }).size, 0);

  const finding = {
    id: "PRIVATE_LOOKUP_MARKER",
    kind: "PRICE_CREEP",
    title: "PRIVATE_TITLE_MARKER",
    merchant: "PRIVATE_MERCHANT_MARKER",
    estimatedAnnualImpactBrl: 36,
  };
  const payload = clearLeakPayload({ totalEstimatedAnnualImpactBrl: 36, findings: [finding] });
  assert.deepEqual(payload, {
    totalEstimatedAnnualImpactBrl: 36,
    findings: [{ kind: "PRICE_CREEP", estimatedAnnualImpactBrl: 36 }],
  });

  const row = {
    id: "synthetic",
    date: new Date("2026-01-03T12:00:00Z"),
    period: "2026-01",
    amountBrl: 10,
    type: "EXPENSE",
    category: "Mercado",
    description: "Compra fictícia",
    isRecurring: false,
    recurrenceType: "NONE",
  };
  const another = { ...row, id: "another" };
  const revision = financialRevision([row, another], 0, "2026-01");
  assert.equal(financialRevision([another, row], 0, "2026-01"), revision);
  assert.notEqual(financialRevision([row], 0, "2026-01"), revision);
  assert.notEqual(financialRevision([row, another], 1, "2026-01"), revision);
  assert.notEqual(financialRevision([row, { ...another, amountBrl: 11 }], 0, "2026-01"), revision);

  assert.equal(parsePrivacyPreference("1"), true);
  assert.equal(parsePrivacyPreference("0"), false);
  assert.equal(parsePrivacyPreference("invalid"), null);
  assert.equal(parsePrivacyPreference(undefined), null);
  function renderPrivacyPreference(preference: boolean | null) {
    return renderToStaticMarkup(createElement(CurrencyProvider, {
      usdBrlRate: null,
      initialPrivacyMode: preference,
      children: createElement(PrivateFinancialContent, {
        children: createElement("section", { "aria-label": "SENSITIVE_AXIS_123" }, "SENSITIVE_VALUE_456"),
        fallback: createElement("p", null, "Modo discreto"),
      }),
    }));
  }
  for (const preference of [true, null]) {
    assert.match(renderPrivacyPreference(preference), /Modo discreto/);
    assert.doesNotMatch(renderPrivacyPreference(preference), /SENSITIVE_AXIS|SENSITIVE_VALUE/);
  }
  assert.match(renderPrivacyPreference(false), /SENSITIVE_VALUE/);
  console.log("✔ Privacidade, projeções externas, contexto e versão financeira aprovados");
}

async function runAuthorizationTests() {
  type Client = Parameters<typeof getVaultSession>[0];
  const id = "00000000-0000-0000-0000-000000000001";
  const env = { ALLOWED_USER_EMAIL: "titular@example.test", ALLOWED_USER_ID: id };
  const user = { id, email: "titular@example.test", is_anonymous: false, factors: [] };
  const enrolled = { ...user, factors: [{ status: "verified" }] };

  function mock(current: unknown, claims: unknown = null, expired = false): Client {
    return {
      auth: {
        getUser: async () => ({ data: { user: current }, error: expired ? new Error("Expired") : null }),
        getClaims: async () => ({ data: claims ? { claims } : null, error: null }),
      },
    } as unknown as Client;
  }

  assert.equal((await getVaultSession(mock(user), env)).status, "AUTHORIZED");
  assert.equal((await getVaultSession(mock(user, null, true), env)).status, "UNAUTHENTICATED");
  assert.equal((await getVaultSession(mock(null), env)).status, "UNAUTHENTICATED");
  assert.equal((await getVaultSession(mock({ ...user, id: "other-id" }), env)).status, "FORBIDDEN");
  assert.equal((await getVaultSession(mock({ ...user, email: "outro@example.test" }), env)).status, "FORBIDDEN");
  assert.equal((await getVaultSession(mock({ ...user, is_anonymous: true }), env)).status, "FORBIDDEN");
  assert.equal((await getVaultSession(mock(user), {})).status, "FORBIDDEN");
  const strict = { ...env, AUTH_REQUIRE_MFA: "1" };
  const strongSession = mock(enrolled, { sub: id, aal: "aal2" });
  assert.equal((await getVaultSession(strongSession, strict)).status, "AUTHORIZED");
  assert.equal((await getVaultSession(strongSession, { ...strict, ALLOWED_USER_ID: " " })).status, "FORBIDDEN");
  assert.equal((await getVaultSession(strongSession, { ...strict, ALLOWED_USER_ID: "other" })).status, "FORBIDDEN");
  assert.equal((await getVaultSession(mock(user, { sub: id, aal: "aal2" }), strict)).status, "MFA_REQUIRED");
  assert.equal((await getVaultSession(mock(enrolled, null, true), strict)).status, "UNAUTHENTICATED");
  assert.equal((await getVaultSession(mock(user, { sub: id, aal: "aal1" }), { ...env, AUTH_REQUIRE_MFA: "1" })).status, "MFA_REQUIRED");
  assert.equal((await getVaultSession(mock(enrolled, { sub: id, aal: "aal1" }), env)).status, "MFA_REQUIRED");
  assert.equal((await getVaultSession(mock(enrolled, { sub: id, aal: "aal2" }), env)).status, "AUTHORIZED");
  assert.equal((await getVaultSession(mock(enrolled, { sub: "other-id", aal: "aal2" }), env)).status, "UNAUTHENTICATED");
  console.log("✔ Política de titular, sessão expirada e níveis de MFA aprovada");
}

async function runLiveIndicatorsTest() {
  const indicators = await getAllMarketIndicators({ forceRefresh: true });
  console.log("Indicadores carregados:", {
    macro: indicators.macro,
    mayer: indicators.mayer,
    fearAndGreed: indicators.fearAndGreed,
    onChain: indicators.onChain,
  });

  assert.equal(indicators.mayer.available, true);
  assert.ok(indicators.mayer.mayerMultiple > 0);
  assert.equal(indicators.fearAndGreed.available, true);

  const cachedRows = await prisma.marketIndicatorCache.findMany({
    select: { key: true },
  });
  assert.ok(cachedRows.length >= 4);
  console.log("✔ Teste ao vivo do macro-onchain.ts + cache no Supabase aprovado");
}

async function main() {
  runSanitizerTests();
  await runProviderTests();
  runPrivacyTests();
  await runAuthorizationTests();

  if (process.argv.includes("--with-db")) {
    await runLiveIndicatorsTest();
  }
}

main()
  .catch((error) => {
    console.error("Falha na verificação da Fase 5:", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
