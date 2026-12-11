import assert from "node:assert/strict";
import { RecurrenceType, TransactionType } from "@prisma/client";
import { z } from "zod";
import {
  generateStructuredWithFallback,
  getCandidateModels,
} from "../src/lib/ai/provider";
import {
  sanitizeObjectForAi,
  sanitizeTextForAi,
  sanitizeTransactionForAi,
} from "../src/lib/ai/sanitizer";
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

  // Without keys in sandbox env, router must fail gracefully without throwing
  const origGemini = process.env.GEMINI_API_KEY;
  const origGoogle = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  const origGroq = process.env.GROQ_API_KEY;
  const origOpenRouter = process.env.OPENROUTER_API_KEY;

  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  delete process.env.GROQ_API_KEY;
  delete process.env.OPENROUTER_API_KEY;

  const fallbackRes = await generateStructuredWithFallback({
    task: "CFO_REPORT",
    schema: z.object({ ok: z.boolean() }),
    system: "test",
    prompt: "test",
  });
  assert.equal(fallbackRes.ok, false);

  if (origGemini) process.env.GEMINI_API_KEY = origGemini;
  if (origGoogle) process.env.GOOGLE_GENERATIVE_AI_API_KEY = origGoogle;
  if (origGroq) process.env.GROQ_API_KEY = origGroq;
  if (origOpenRouter) process.env.OPENROUTER_API_KEY = origOpenRouter;

  console.log("✔ Testes do provider.ts aprovados");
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
