"use client";

import { TransactionType } from "@prisma/client";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { createManualTransactionAction } from "@/actions/transactions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export interface QuickTransactionAccount {
  id: string;
  name: string;
  institution: string;
  currency: string;
}

interface QuickTransactionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: QuickTransactionAccount[];
  onSuccess?: (message: string) => void;
}

export function QuickTransactionDialog({
  open,
  onOpenChange,
  accounts,
  onSuccess,
}: QuickTransactionDialogProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [type, setType] = useState<TransactionType>(TransactionType.EXPENSE);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(() =>
    new Date().toLocaleDateString("en-CA"),
  );
  const [description, setDescription] = useState("");
  const [fx,setFx]=useState("");
  const [category, setCategory] = useState("");

  useEffect(() => {
    if (open) {
      setErrorMsg(null);
      if (!accountId && accounts.length > 0) {
        setAccountId(accounts[0].id);
      }
    }
  }, [open, accountId, accounts]);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMsg(null);

    if (!accountId) {
      setErrorMsg("Selecione uma conta antes de salvar.");
      return;
    }

    startTransition(async () => {
      try {
        await createManualTransactionAction({
          accountId,
          date,
          amount: Number(amount),
          fxRate:fx?Number(fx):undefined,
          type,
          description: description.trim(),
          category: category.trim() || undefined,
        });

        setAmount("");
        setFx("");
        setDescription("");
        setCategory("");
        onOpenChange(false);
        onSuccess?.("Lançamento registrado com sucesso.");
        router.refresh();
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : "Não foi possível salvar o lançamento.",
        );
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Lançamento Rápido</DialogTitle>
          <DialogDescription>
            Registre uma despesa ou receita manualmente em qualquer conta ou
            cartão sem sair da tela atual.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-3">
          {errorMsg ? (
            <div role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {errorMsg}
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-1">
              <label htmlFor="quick-type" className="text-xs font-medium">Tipo</label>
              <Select
                value={type}
                onValueChange={(v) => setType(v as TransactionType)}
              >
                <SelectTrigger id="quick-type" className="w-full min-w-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={TransactionType.EXPENSE}>Despesa</SelectItem>
                  <SelectItem value={TransactionType.INCOME}>Receita</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="min-w-0 space-y-1">
              <label htmlFor="quick-account" className="text-xs font-medium">Conta / Cartão</label>
              <Select value={accountId} onValueChange={v=>{setAccountId(v);setFx("");}}>
                <SelectTrigger
                  id="quick-account"
                  className="w-full min-w-0 text-left data-[size=default]:h-auto [&>span]:line-clamp-none [&>span]:whitespace-normal [&>span]:break-words"
                >
                  <SelectValue placeholder="Selecione a conta" />
                </SelectTrigger>
                <SelectContent position="popper" className="max-w-[calc(100vw-2rem)]">
                  {accounts.map((acc) => (
                    <SelectItem key={acc.id} value={acc.id}>
                      {acc.currency} · {acc.name} · {acc.institution}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="quick-amount" className="text-xs font-medium">
                Valor em {accounts.find((account) => account.id === accountId)?.currency ?? "moeda da conta"}
              </label>
              <Input id="quick-amount"
                type="number"
                step="0.01"
                min="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                required
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="quick-date" className="text-xs font-medium">Data</label>
              <Input id="quick-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
              />
            </div>
          </div>

          {accounts.find(a=>a.id===accountId)?.currency==="USD" && <label className="block text-xs">R$ por USD na data do gasto<Input type="number" step="any" min="0.000001" value={fx} onChange={e=>setFx(e.target.value)} required/></label>}
          <div className="space-y-1">
            <label htmlFor="quick-description" className="text-xs font-medium">Descrição / Estabelecimento</label>
            <Input id="quick-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ex. Mercado"
              required
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="quick-category" className="text-xs font-medium">Categoria (opcional)</label>
            <Input id="quick-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Automática se vazio"
            />
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={isPending || accounts.length === 0}>
              {isPending ? "Salvando..." : "Salvar Lançamento"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
