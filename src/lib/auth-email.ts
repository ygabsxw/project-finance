import type { User } from "@supabase/supabase-js";

export const SIGN_IN_ERROR = "Não foi possível entrar. Confira seus dados e tente novamente.";
export const MFA_PATH = "/login/segundo-fator";

export function isAuthorizedEmail(
  email: string | null | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  const allowedEmail = env.ALLOWED_USER_EMAIL?.trim().toLowerCase();
  return Boolean(allowedEmail && email && email.trim().toLowerCase() === allowedEmail);
}

export function isVaultOwner(
  user: Pick<User, "id" | "email" | "is_anonymous">,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  if (user.is_anonymous || !isAuthorizedEmail(user.email, env)) return false;
  const ownerId = env.ALLOWED_USER_ID?.trim().toLowerCase();
  // Preserve existing password-only installations, but never drop the
  // identity binding silently when the instance requires a second factor.
  if (!ownerId) return !isMfaEnforced(env);
  return user.id.toLowerCase() === ownerId;
}

export function isMfaEnforced(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.AUTH_REQUIRE_MFA?.trim() === "1";
}

export function isMfaSetupEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.AUTH_ALLOW_MFA_SETUP?.trim() === "1" && Boolean(env.ALLOWED_USER_ID?.trim());
}
