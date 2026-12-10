"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { isAuthorizedEmail } from "@/lib/auth-guard";
import { createClient } from "@/lib/supabase/server";

const signInSchema = z.object({
  email: z.string().trim().email("Informe um e-mail válido."),
  password: z.string().min(6, "Informe sua senha."),
});

export interface AuthActionState {
  error?: string;
}

export async function signInAction(
  _prevState: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = signInSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Dados de acesso inválidos.",
    };
  }

  // Fail fast before hitting Supabase Auth when the e-mail is not the single authorized owner.
  if (!isAuthorizedEmail(parsed.data.email)) {
    return {
      error: "Este e-mail não possui permissão para acessar esta aplicação.",
    };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error || !data.user) {
    return {
      error: "Credenciais inválidas. Verifique seu e-mail e senha.",
    };
  }

  if (!isAuthorizedEmail(data.user.email)) {
    await supabase.auth.signOut();
    return {
      error: "Este e-mail não possui permissão para acessar esta aplicação.",
    };
  }

  redirect("/");
}

export async function signOutAction(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
