import type { SupabaseClient, User } from "@supabase/supabase-js";
import { isMfaEnforced, isVaultOwner } from "./auth-email";

type SessionClient = { auth: Pick<SupabaseClient["auth"], "getUser" | "getClaims"> };

export type VaultSession =
  | { status: "UNAUTHENTICATED" | "FORBIDDEN" }
  | { status: "MFA_REQUIRED" | "AUTHORIZED"; user: User };

export async function getVaultSession(
  supabase: SessionClient,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<VaultSession> {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return { status: "UNAUTHENTICATED" };
  if (!isVaultOwner(data.user, env)) return { status: "FORBIDDEN" };

  const user = data.user;
  const hasVerifiedFactor = user.factors?.some((factor) => factor.status === "verified") ?? false;
  if (!isMfaEnforced(env) && !hasVerifiedFactor) return { status: "AUTHORIZED", user };

  const verified = await supabase.auth.getClaims();
  if (verified.error || !verified.data || verified.data.claims.sub !== user.id) {
    return { status: "UNAUTHENTICATED" };
  }
  return {
    status: hasVerifiedFactor && verified.data.claims.aal === "aal2" ? "AUTHORIZED" : "MFA_REQUIRED",
    user,
  };
}
