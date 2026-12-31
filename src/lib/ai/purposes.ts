export const AI_PROVIDERS = ["google", "groq", "openrouter"] as const;
export type AiProviderId = (typeof AI_PROVIDERS)[number];

export const AI_PROVIDER_LABELS: Record<AiProviderId, string> = {
  google: "Google Gemini",
  groq: "Groq",
  openrouter: "OpenRouter",
};

export const AI_PURPOSE_LABELS = {
  CHAT: "Chat com a carteira",
  CFO_REPORT: "Diagnóstico mensal",
  BATCH_CLASSIFY: "Classificação de lançamentos",
  LEAK_AUDIT: "Auditoria de recorrências",
  NEWS_SENTIMENT: "Análise de notícias",
  PORTFOLIO_ALLOCATION: "Sugestão de alocação",
} as const;

export type AiTaskType = keyof typeof AI_PURPOSE_LABELS;
