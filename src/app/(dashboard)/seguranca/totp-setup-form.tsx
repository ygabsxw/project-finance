"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { cancelTotpEnrollmentAction, finishTotpEnrollmentAction, startTotpEnrollmentAction } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function TotpSetupForm({ requirePassword }: { requirePassword: boolean }) {
  const router = useRouter();
  const [busy, startTransition] = useTransition();
  const [setup, setSetup] = useState<{ factorId: string; secret: string } | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    startTransition(async () => {
      setMessage(null);
      const result = await startTotpEnrollmentAction({
        label: fields.get("label"),
        password: fields.get("password") ?? undefined,
      }).catch(() => ({ ok: false as const, error: "Falha ao iniciar a configuração." }));
      if (!result.ok) {
        setMessage({ text: result.error, error: true });
        return;
      }
      form.reset();
      setSetup(result);
    });
  }

  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!setup) return;
    const fields = new FormData(event.currentTarget);
    startTransition(async () => {
      setMessage(null);
      const result = await finishTotpEnrollmentAction({ factorId: setup.factorId, code: fields.get("code") })
        .catch(() => ({ ok: false as const, error: "Falha ao validar o código." }));
      if (!result.ok) {
        setMessage({ text: result.error, error: true });
        return;
      }
      setSetup(null);
      setMessage({ text: "Autenticador confirmado.", error: false });
      router.refresh();
    });
  }

  function cancel() {
    if (!setup) return;
    startTransition(async () => {
      const result = await cancelTotpEnrollmentAction(setup.factorId)
        .catch(() => ({ ok: false as const, error: "Falha ao cancelar a configuração." }));
      if (!result.ok) setMessage({ text: result.error, error: true });
      else {
        setSetup(null);
        setMessage(null);
      }
    });
  }

  return (
    <div className="space-y-3">
      {message && <p role={message.error ? "alert" : "status"} className={message.error ? "text-sm text-destructive" : "text-sm"}>{message.text}</p>}
      {setup ? (
        <form onSubmit={confirm} className="space-y-3">
          <p className="text-sm text-muted-foreground">
            No seu aplicativo autenticador, configure uma conta por código TOTP e insira a chave mostrada abaixo. Guarde uma cópia offline protegida para recuperação.
          </p>
          <code className="block break-all rounded-md bg-muted px-2 py-1.5 text-sm" aria-label="Chave secreta temporária">{setup.secret}</code>
          <div className="space-y-1">
            <label htmlFor="totp-confirm-code" className="text-sm">Código de 6 dígitos</label>
            <Input id="totp-confirm-code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required disabled={busy} />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>Confirmar autenticador</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={cancel}>Cancelar configuração</Button>
          </div>
        </form>
      ) : (
        <form onSubmit={start} className="space-y-3">
          <div className="space-y-1">
            <label htmlFor="totp-name" className="text-sm">Nome do autenticador</label>
            <Input id="totp-name" name="label" maxLength={32} minLength={2} placeholder="Ex. Autenticador de reserva" required disabled={busy} />
          </div>
          {requirePassword && (
            <div className="space-y-1">
              <label htmlFor="totp-password" className="text-sm">Senha atual</label>
              <Input id="totp-password" name="password" type="password" autoComplete="current-password" maxLength={256} required disabled={busy} />
            </div>
          )}
          <Button type="submit" disabled={busy}>Preparar autenticador</Button>
        </form>
      )}
    </div>
  );
}
