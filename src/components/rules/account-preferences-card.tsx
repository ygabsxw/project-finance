"use client";

import { AccountOwnership, AccountType } from "@prisma/client";
import { Check, Landmark, Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { updateAccountProfileAction } from "@/actions/accounts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ACCOUNT_OWNERSHIP_LABELS,
  ACCOUNT_TYPE_LABELS,
} from "@/lib/format";

export interface AccountPreferenceItem {
  id: string;
  name: string;
  institution: string;
  type: AccountType;
  currency: string;
  ownership: AccountOwnership;
  monthlyAllowance: number | null;
}

interface AccountPreferencesCardProps {
  accounts: AccountPreferenceItem[];
}

export function AccountPreferencesCard({
  accounts,
}: AccountPreferencesCardProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [drafts, setDrafts] = useState<
    Record<string, { ownership: AccountOwnership; allowance: string }>
  >(() =>
    Object.fromEntries(
      accounts.map((acc) => [
        acc.id,
        {
          ownership: acc.ownership,
          allowance:
            acc.monthlyAllowance !== null ? String(acc.monthlyAllowance) : "",
        },
      ]),
    ),
  );
  const [savedId, setSavedId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  function handleSave(accountId: string) {
    const draft = drafts[accountId];
    if (!draft) return;

    setErrorMsg(null);
    setSavedId(null);
    setSavingId(accountId);

    startTransition(async () => {
      try {
        const parsedAllowance =
          draft.allowance.trim() !== "" ? Number(draft.allowance) : null;

        await updateAccountProfileAction({
          accountId,
          ownership: draft.ownership,
          monthlyAllowance: parsedAllowance,
        });
        setSavedId(accountId);
        router.refresh();
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : "Não foi possível salvar a configuração da conta.",
        );
      } finally {
        setSavingId(null);
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Landmark className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          Contas & Titularidade (Meu Dinheiro vs. Benefícios vs. Terceiros)
        </CardTitle>
        <CardDescription>
          Defina o papel de cada conta ou cartão para separar automaticamente o
          que sai do seu bolso, o que é benefício mensal (VR/VA com cota) e o
          que pertence a terceiros/adicionais.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-3">
        {errorMsg ? (
          <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {errorMsg}
          </div>
        ) : null}

        {accounts.length > 0 ? (
          <div className="space-y-2.5">
            {accounts.map((acc) => {
              const draft = drafts[acc.id] ?? {
                ownership: acc.ownership,
                allowance:
                  acc.monthlyAllowance !== null
                    ? String(acc.monthlyAllowance)
                    : "",
              };
              const isSavingThis = isPending && savingId === acc.id;
              const isSaved = savedId === acc.id;

              return (
                <div
                  key={acc.id}
                  className="flex flex-col gap-3 rounded-lg border p-3 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-sm">
                        {acc.institution} • {acc.name}
                      </span>
                      <Badge variant="outline" className="text-[10px]">
                        {ACCOUNT_TYPE_LABELS[acc.type]} ({acc.currency})
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Perfil atual: {ACCOUNT_OWNERSHIP_LABELS[draft.ownership]}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      value={draft.ownership}
                      onValueChange={(value) => {
                        setSavedId(null);
                        setDrafts((prev) => ({
                          ...prev,
                          [acc.id]: {
                            ...draft,
                            ownership: value as AccountOwnership,
                          },
                        }));
                      }}
                    >
                      <SelectTrigger className="w-52 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.values(AccountOwnership).map((own) => (
                          <SelectItem key={own} value={own}>
                            {ACCOUNT_OWNERSHIP_LABELS[own]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    {draft.ownership === AccountOwnership.BENEFIT ? (
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        value={draft.allowance}
                        onChange={(e) => {
                          setSavedId(null);
                          setDrafts((prev) => ({
                            ...prev,
                            [acc.id]: {
                              ...draft,
                              allowance: e.target.value,
                            },
                          }));
                        }}
                        placeholder="Cota mensal (ex: 650)"
                        className="w-40 text-xs"
                        aria-label={`Cota mensal de ${acc.name}`}
                      />
                    ) : null}

                    <Button
                      type="button"
                      size="sm"
                      variant={isSaved ? "secondary" : "outline"}
                      disabled={isSavingThis}
                      onClick={() => handleSave(acc.id)}
                    >
                      {isSavingThis ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : isSaved ? (
                        <Check className="mr-1.5 h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Save className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      {isSaved ? "Salvo" : "Salvar"}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed p-5 text-center text-xs text-muted-foreground">
            Nenhuma conta cadastrada ou sincronizada ainda.
          </div>
        )}
      </CardContent>
    </Card>
  );
}
