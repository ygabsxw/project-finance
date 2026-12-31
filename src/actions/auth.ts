"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { isMfaSetupEnabled, isVaultOwner, MFA_PATH, SIGN_IN_ERROR } from "@/lib/auth-email";
import { getVaultSession } from "@/lib/auth-session";
import { createClient } from "@/lib/supabase/server";

const signInSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(256),
});

const mfaSchema = z.object({
  factorId: z.string().uuid(),
  code: z.string().trim().regex(/^\d{6}$/),
});

export interface AuthActionState {
  error?: string;
}

export async function signInAction(
  _previousState: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = signInSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) return { error: SIGN_IN_ERROR };

  let nextPath: string;
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.signInWithPassword(parsed.data);
    if (error || !data.user) return { error: SIGN_IN_ERROR };
    if (!isVaultOwner(data.user)) {
      await supabase.auth.signOut({ scope: "local" });
      return { error: SIGN_IN_ERROR };
    }

    const session = await getVaultSession(supabase);
    if (session.status === "AUTHORIZED") nextPath = "/";
    else if (session.status === "MFA_REQUIRED") nextPath = MFA_PATH;
    else return { error: SIGN_IN_ERROR };
  } catch {
    return { error: SIGN_IN_ERROR };
  }

  redirect(nextPath);
}

export async function verifySecondFactorAction(
  _previousState: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = mfaSchema.safeParse({
    factorId: formData.get("factorId"),
    code: formData.get("code"),
  });
  const failure = { error: "Não foi possível validar o código. Confira o aplicativo autenticador e tente novamente." };
  if (!parsed.success) return failure;

  try {
    const supabase = await createClient();
    const session = await getVaultSession(supabase);
    if (session.status !== "MFA_REQUIRED") return failure;
    if (!session.user.factors?.some((factor) =>
      factor.id === parsed.data.factorId && factor.factor_type === "totp" && factor.status === "verified"
    )) return failure;

    const result = await supabase.auth.mfa.challengeAndVerify(parsed.data);
    if (result.error) return failure;

    const verified = await getVaultSession(supabase);
    if (verified.status !== "AUTHORIZED") return failure;
  } catch {
    return failure;
  }

  redirect("/");
}

export async function signOutAction(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" });
  redirect("/login");
}

const enrollSchema = z.object({
  label: z.string().trim().min(2).max(32),
  password: z.string().max(256).optional(),
});

const enrollmentError = "Não foi possível configurar o autenticador. Confira a sessão e tente novamente.";

export async function startTotpEnrollmentAction(input: unknown) {
  const data = enrollSchema.safeParse(input);
  if (!isMfaSetupEnabled() || !data.success) return { ok: false as const, error: enrollmentError };

  try {
    const supabase = await createClient();
    const session = await getVaultSession(supabase);
    if (session.status !== "AUTHORIZED") return { ok: false as const, error: enrollmentError };
    const alreadyEnrolled = session.user.factors?.some((factor) => factor.status === "verified");
    if (!alreadyEnrolled) {
      if (!data.data.password || !session.user.email) return { ok: false as const, error: enrollmentError };
      const verifiedPassword = await supabase.auth.signInWithPassword({
        email: session.user.email,
        password: data.data.password,
      });
      if (verifiedPassword.error || verifiedPassword.data.user.id !== session.user.id) {
        return { ok: false as const, error: enrollmentError };
      }
    }

    const enrolled = await supabase.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: data.data.label,
      issuer: "Vault Wealth",
    });
    if (enrolled.error) return { ok: false as const, error: enrollmentError };
    return { ok: true as const, factorId: enrolled.data.id, secret: enrolled.data.totp.secret };
  } catch {
    return { ok: false as const, error: enrollmentError };
  }
}

export async function finishTotpEnrollmentAction(input: unknown) {
  const data = mfaSchema.safeParse(input);
  if (!isMfaSetupEnabled() || !data.success) return { ok: false as const, error: enrollmentError };

  try {
    const supabase = await createClient();
    const session = await getVaultSession(supabase);
    if (session.status !== "AUTHORIZED" || !session.user.factors?.some((factor) =>
      factor.id === data.data.factorId && factor.factor_type === "totp" && factor.status === "unverified"
    )) return { ok: false as const, error: enrollmentError };

    const verified = await supabase.auth.mfa.challengeAndVerify(data.data);
    if (verified.error) return { ok: false as const, error: enrollmentError };
    return { ok: true as const };
  } catch {
    return { ok: false as const, error: enrollmentError };
  }
}

export async function cancelTotpEnrollmentAction(input: unknown) {
  const factorId = z.string().uuid().safeParse(input);
  if (!isMfaSetupEnabled() || !factorId.success) return { ok: false as const, error: enrollmentError };

  try {
    const supabase = await createClient();
    const session = await getVaultSession(supabase);
    if (session.status !== "AUTHORIZED" || !session.user.factors?.some((factor) =>
      factor.id === factorId.data && factor.factor_type === "totp" && factor.status === "unverified"
    )) return { ok: false as const, error: enrollmentError };

    const removal = await supabase.auth.mfa.unenroll({ factorId: factorId.data });
    return removal.error ? { ok: false as const, error: enrollmentError } : { ok: true as const };
  } catch {
    return { ok: false as const, error: enrollmentError };
  }
}
