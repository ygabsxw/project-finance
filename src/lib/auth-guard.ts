import { timingSafeEqual } from "node:crypto";
import type { User } from "@supabase/supabase-js";
import { isAuthorizedEmail } from "@/lib/auth-email";
import { createClient } from "@/lib/supabase/server";

export { isAuthorizedEmail };

export class UnauthorizedError extends Error {
  constructor(message = "Acesso não autorizado.") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

/**
 * Validates the authenticated Supabase user and ensures their e-mail matches
 * ALLOWED_USER_EMAIL. Intended for Server Components, Server Actions, and Route Handlers.
 */
export async function requireAuthorizedUser(): Promise<User> {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user || !isAuthorizedEmail(user.email)) {
    throw new UnauthorizedError();
  }

  return user;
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
