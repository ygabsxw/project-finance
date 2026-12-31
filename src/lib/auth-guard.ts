import { timingSafeEqual } from "node:crypto";
import { cache } from "react";
import type { User } from "@supabase/supabase-js";
import { isAuthorizedEmail } from "@/lib/auth-email";
import { getVaultSession } from "@/lib/auth-session";
import { createClient } from "@/lib/supabase/server";

export { isAuthorizedEmail };

export class UnauthorizedError extends Error {
  constructor(message = "Acesso não autorizado.") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

const getCachedAuthorizedUser = cache(async (): Promise<User> => {
  const supabase = await createClient();
  const session = await getVaultSession(supabase);
  if (session.status !== "AUTHORIZED") throw new UnauthorizedError();
  return session.user;
});

/**
 * Validates the authenticated Supabase user and ensures their e-mail matches
 * ALLOWED_USER_EMAIL. Memoized per request via React.cache() so layout and page
 * share a single Supabase Auth round-trip.
 */
export async function requireAuthorizedUser(): Promise<User> {
  return getCachedAuthorizedUser();
}

/**
 * Verifies an HTTP `Authorization: Bearer <token>` header against an expected secret
 * using constant-time comparison to prevent timing attacks.
 */
export function verifyBearerToken(
  authHeader: string | null,
  expectedSecret: string | undefined,
): boolean {
  if (!authHeader || !expectedSecret) {
    return false;
  }

  const prefix = "Bearer ";
  if (!authHeader.startsWith(prefix)) {
    return false;
  }

  const providedToken = authHeader.slice(prefix.length).trim();
  const providedBuf = Buffer.from(providedToken, "utf8");
  const expectedBuf = Buffer.from(expectedSecret, "utf8");

  if (providedBuf.length === 0 || providedBuf.length !== expectedBuf.length) {
    return false;
  }

  return timingSafeEqual(providedBuf, expectedBuf);
}
