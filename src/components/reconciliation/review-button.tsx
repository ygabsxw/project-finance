"use client";

import { useActionState } from "react";
import { reviewDecisionAction } from "@/actions/reconciliation";
import { Button } from "@/components/ui/button";

export function ReviewButton({
  fields,
  label,
  secondary = false,
}: {
  fields: Record<string, string>;
  label: string;
  secondary?: boolean;
}) {
  const [result, action, pending] = useActionState(reviewDecisionAction, {});
  return (
    <form action={action} className="min-w-0 space-y-1">
      {Object.entries({ candidateId: "", ...fields }).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Button type="submit" size="sm" variant={secondary ? "outline" : "default"} disabled={pending} className="h-auto min-h-8 whitespace-normal text-left">
        {pending ? "Registrando…" : label}
      </Button>
      {result.error && <p role="alert" className="text-xs text-destructive">{result.error}</p>}
      {result.success && <p role="status" className="text-xs text-muted-foreground">{result.success}</p>}
    </form>
  );
}
