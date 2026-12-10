/**
 * Checks whether the provided e-mail matches the single-tenant ALLOWED_USER_EMAIL.
 * Fails closed if ALLOWED_USER_EMAIL is missing or empty.
 * Kept free of Node-only imports so it can run safely in Edge middleware.
 */
export function isAuthorizedEmail(email: string | null | undefined): boolean {
  const allowedEmail = process.env.ALLOWED_USER_EMAIL?.trim().toLowerCase();
  if (!allowedEmail || !email) {
    return false;
  }

  return email.trim().toLowerCase() === allowedEmail;
}
