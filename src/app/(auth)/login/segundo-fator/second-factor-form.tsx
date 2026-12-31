"use client";

import { useActionState } from "react";
import { signOutAction, verifySecondFactorAction, type AuthActionState } from "@/actions/auth";
import { VaultMark } from "@/components/brand/vault-logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

const INITIAL_STATE: AuthActionState = {};

export function SecondFactorForm({ options }: { options: Array<{ id: string; label: string }> }) {
  const [state, action, pending] = useActionState(verifySecondFactorAction, INITIAL_STATE);

  return (
    <Card className="w-full max-w-md">
      <CardHeader className="space-y-2 text-center">
        <VaultMark className="mx-auto h-12 w-12 rounded-xl" />
        <CardTitle>Verificação em duas etapas</CardTitle>
        <CardDescription>Confirme o segundo fator para abrir seus dados financeiros.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {options.length > 0 ? (
          <form action={action} className="space-y-3">
            {state.error && (
              <p role="alert" className="text-sm text-destructive">
                {state.error}
              </p>
            )}
            {options.length > 1 ? (
              <div className="space-y-1">
                <label htmlFor="factor-id" className="text-sm">
                  Aplicativo autenticador
                </label>
                <select
                  id="factor-id"
                  name="factorId"
                  className="w-full rounded-md border bg-background px-2 py-2"
                  disabled={pending}
                >
                  {options.map(({ id, label }) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <input type="hidden" name="factorId" value={options[0].id} />
            )}
            <div className="space-y-1">
              <label htmlFor="mfa-code" className="text-sm">
                Código de 6 dígitos
              </label>
              <Input
                id="mfa-code"
                name="code"
                type="text"
                autoComplete="one-time-code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                disabled={pending}
              />
            </div>
            <Button className="w-full" type="submit" disabled={pending}>
              {pending ? "Validando…" : "Verificar"}
            </Button>
          </form>
        ) : (
          <p role="alert" className="text-sm text-destructive">
            A sessão exige um segundo fator. Confira a configuração do titular com o administrador da
            instância.
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          Se perdeu o aparelho, use o autenticador de reserva ou acesse o procedimento de recuperação da
          instância.
        </p>
        <form action={signOutAction}>
          <Button className="w-full" type="submit" variant="outline">
            Voltar ao login
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
