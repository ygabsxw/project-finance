"use client";

import { useActionState } from "react";
import { LockKeyhole, ShieldAlert } from "lucide-react";
import { signInAction, type AuthActionState } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";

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
    queryError === "unauthorized"
      ? "Acesso negado: este e-mail não está autorizado."
      : queryError === "config"
        ? "Variáveis do Supabase Auth não configuradas no ambiente."
        : undefined;

  const errorMessage = state.error ?? queryMessage;

  return (
    <Card className="w-full max-w-md border-border/80 shadow-lg">
      <CardHeader className="space-y-2 text-center">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary">
          <LockKeyhole className="h-5 w-5" />
        </div>
        <CardTitle className="text-xl font-semibold tracking-tight">
          Personal Finance & Wealth Hub
        </CardTitle>
        <CardDescription>
          Acesso privado restrito ao titular autorizado. Cadastro público desabilitado.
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
