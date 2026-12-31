import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createOpenAI } from "@ai-sdk/openai";
import { generateText, Output, type LanguageModel } from "ai";
import type { z } from "zod";

import { authorizedAiProviders } from "./authorization";
import type { AiProviderId, AiTaskType } from "./purposes";

export type { AiProviderId, AiTaskType } from "./purposes";

const TOTAL_BUDGET_MS = 25_000;
const MODEL_BUDGET_MS = 10_000;

export interface ModelCandidate {
  provider: AiProviderId;
  modelId: string;
  label: string;
}

const ROUTING_TEMPLATES: Record<"CFO_REPORT" | "CHAT" | "BATCH_CLASSIFY", ModelCandidate[]> = {
  CFO_REPORT: [
    {
      provider: "google",
      modelId: "gemini-4-hydrogen",
      label: "google/gemini-4-hydrogen",
    },
    {
      provider: "google",
      modelId: "gemini-3.8-flash",
      label: "google/gemini-3.8-flash",
    },
    {
      provider: "groq",
      modelId: "openai/gpt-oss-120b",
      label: "groq/openai/gpt-oss-120b",
    },
    {
      provider: "openrouter",
      modelId: "nvidia/nemotron-3-ultra-550b-a55b:free",
      label: "openrouter/nvidia/nemotron-3-ultra-550b-a55b:free",
    },
  ],
  CHAT: [
    {
      provider: "groq",
      modelId: "openai/gpt-oss-120b",
      label: "groq/openai/gpt-oss-120b",
    },
    {
      provider: "openrouter",
      modelId: "nvidia/nemotron-3-ultra-550b-a55b:free",
      label: "openrouter/nvidia/nemotron-3-ultra-550b-a55b:free",
    },
    {
      provider: "google",
      modelId: "gemini-3.8-flash",
      label: "google/gemini-3.8-flash",
    },
  ],
  BATCH_CLASSIFY: [
    {
      provider: "google",
      modelId: "gemini-3.5-flash-lite",
      label: "google/gemini-3.5-flash-lite",
    },
    {
      provider: "google",
      modelId: "gemma-4-31b-it",
      label: "google/gemma-4-31b-it",
    },
    {
      provider: "groq",
      modelId: "qwen/qwen3.8-27b",
      label: "groq/qwen/qwen3.8-27b",
    },
  ],
};

const TASK_ROUTING: Record<AiTaskType, ModelCandidate[]> = {
  ...ROUTING_TEMPLATES,
  LEAK_AUDIT: ROUTING_TEMPLATES.CFO_REPORT,
  NEWS_SENTIMENT: ROUTING_TEMPLATES.BATCH_CLASSIFY,
  PORTFOLIO_ALLOCATION: ROUTING_TEMPLATES.CFO_REPORT,
};

function getGoogleApiKey(): string | undefined {
  return (
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ||
    undefined
  );
}

function buildLanguageModel(candidate: ModelCandidate): LanguageModel | null {
  if (candidate.provider === "google") {
    const apiKey = getGoogleApiKey();
    if (!apiKey) return null;
    const google = createGoogleGenerativeAI({ apiKey });
    return google(candidate.modelId);
  }

  if (candidate.provider === "groq") {
    const apiKey = process.env.GROQ_API_KEY?.trim();
    if (!apiKey) return null;
    const groq = createGroq({ apiKey });
    return groq(candidate.modelId);
  }

  const openrouterKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!openrouterKey) return null;
  const openrouter = createOpenAI({
    apiKey: openrouterKey,
    baseURL: "https://openrouter.ai/api/v1",
  });
  return openrouter.chat(candidate.modelId);
}

/** Configuration metadata without credentials or permission overrides. */
export function getCandidateModels(
  task: AiTaskType,
  onlyConfigured = false,
): ModelCandidate[] {
  const candidates = TASK_ROUTING[task];
  if (!onlyConfigured) return [...candidates];

  return resolveModelsForTask(task).map(({ candidate }) => candidate);
}

export function resolveModelsForTask(task: AiTaskType, provider?: AiProviderId): Array<{
  candidate: ModelCandidate;
  model: LanguageModel;
}> {
  const authorized = authorizedAiProviders(task);
  const resolved: Array<{ candidate: ModelCandidate; model: LanguageModel }> = [];
  for (const candidate of TASK_ROUTING[task]) {
    if (!authorized.has(candidate.provider) || (provider && provider !== candidate.provider)) {
      continue;
    }
    const model = buildLanguageModel(candidate);
    if (model) resolved.push({ candidate, model });
  }
  return resolved;
}

export function availableAiProviders(task: AiTaskType): AiProviderId[] {
  return Array.from(new Set(getCandidateModels(task, true).map(({ provider }) => provider)));
}

export type StructuredAiResult<T> =
  | { ok: true; data: T; modelUsed: string }
  | { ok: false; reason: string };

/**
 * Executes a structured JSON generation request validated with Zod across
 * the 3-level fallback chain without exposing secrets or crashing on 429/errors.
 */
export async function generateStructuredWithFallback<T>(params: {
  task: AiTaskType;
  schema: z.ZodType<T>;
  system: string;
  prompt: string;
  maxOutputTokens?: number;
}): Promise<StructuredAiResult<T>> {
  const resolved = resolveModelsForTask(params.task);
  if (resolved.length === 0) {
    return {
      ok: false,
      reason: "IA externa indisponível para esta finalidade. Verifique a autorização e a configuração do provedor.",
    };
  }

  const deadline = Date.now() + TOTAL_BUDGET_MS;
  for (const { candidate, model } of resolved) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    try {
      const response = await generateText({
        model,
        system: params.system,
        prompt: params.prompt,
        output: Output.object({ schema: params.schema }),
        maxOutputTokens: params.maxOutputTokens ?? 1200,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(Math.min(MODEL_BUDGET_MS, remaining)),
      });

      if (response.output) {
        return {
          ok: true,
          data: response.output,
          modelUsed: candidate.label,
        };
      }
    } catch {
      // Automatically fall through to the next candidate on rate-limit or model error
    }
  }

  return {
    ok: false,
    reason: "Todos os provedores de IA falharam ou atingiram limite de cota.",
  };
}

export type TextAiResult =
  | { ok: true; text: string; modelUsed: string }
  | { ok: false; reason: string };

/**
 * Executes a plain-text generation request across the configured fallback chain.
 */
export async function generateTextWithFallback(params: {
  task: AiTaskType;
  system: string;
  prompt: string;
  maxOutputTokens?: number;
}): Promise<TextAiResult> {
  const resolved = resolveModelsForTask(params.task);
  if (resolved.length === 0) {
    return {
      ok: false,
      reason: "IA externa indisponível para esta finalidade. Verifique a autorização e a configuração do provedor.",
    };
  }

  const deadline = Date.now() + TOTAL_BUDGET_MS;
  for (const { candidate, model } of resolved) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    try {
      const response = await generateText({
        model,
        system: params.system,
        prompt: params.prompt,
        maxOutputTokens: params.maxOutputTokens ?? 1200,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(Math.min(MODEL_BUDGET_MS, remaining)),
      });

      if (response.text.trim()) {
        return {
          ok: true,
          text: response.text.trim(),
          modelUsed: candidate.label,
        };
      }
    } catch {
      // Fall through to next provider
    }
  }

  return {
    ok: false,
    reason: "Todos os provedores de IA falharam ou atingiram limite de cota.",
  };
}
