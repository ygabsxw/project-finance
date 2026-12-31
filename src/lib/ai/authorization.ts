import { AI_PROVIDERS, type AiProviderId, type AiTaskType } from "./purposes";

export function authorizedAiProviders(
  purpose: AiTaskType,
  env: Readonly<Record<string, string | undefined>> = process.env,
): ReadonlySet<AiProviderId> {
  const selected = new Set(
    (env[`AI_ALLOWED_${purpose}`] ?? "")
      .split(",")
      .map((provider) => provider.trim().toLowerCase()),
  );

  return new Set(AI_PROVIDERS.filter((provider) => selected.has(provider)));
}
