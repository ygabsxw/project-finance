"use client";

import { useActionState } from "react";
import { ShieldAlert } from "lucide-react";
import { signInAction, type AuthActionState } from "@/actions/auth";
import { VaultMark } from "@/components/brand/vault-logo";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SIGN_IN_ERROR } from "@/lib/auth-email";

interface LoginFormProps {
  queryError?: string;
}

const INITIAL_STATE: AuthActionState = {};

export function LoginForm({ queryError }: LoginFormProps) {
  const [state, formAction, isPending] = useActionState(
    signInAction,
    INITIAL_STATE,
  );

  const queryMessage =
    queryError === "acesso"
      ? SIGN_IN_ERROR
      : queryError === "config"
        ? "Variáveis do Supabase Auth não configuradas no ambiente."
        : undefined;

  const errorMessage = state.error ?? queryMessage;

  return (
    <Card className="relative w-full max-w-md border-border bg-card shadow-2xl">
      <CardHeader className="space-y-3 pb-2 text-center">
        <VaultMark className="mx-auto h-12 w-12 rounded-xl" />
        <div className="space-y-1">
          <CardTitle className="text-xl font-semibold tracking-tight">
            Vault Wealth
          </CardTitle>
          <p className="text-[10px] font-medium uppercase tracking-[0.2em] text-gold">
            Private Wealth
          </p>
        </div>
        <CardDescription className="text-xs">
          Acesso privado restrito ao titular autorizado.
        </CardDescription>
      </CardHeader>

      <CardContent>
        <form action={formAction} className="space-y-4">
          {errorMessage ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm text-destructive"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label htmlFor="email" className="text-sm font-medium leading-none">
              E-mail autorizado
            </label>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="seu-email@exemplo.com"
              required
              disabled={isPending}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="password" className="text-sm font-medium leading-none">
              Senha
            </label>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="••••••••"
              required
              disabled={isPending}
            />
          </div>

          <Button type="submit" className="w-full" disabled={isPending}>
            {isPending ? "Validando acesso..." : "Entrar"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
