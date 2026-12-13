"use client";

import { AccountType, RecurrenceType, TransactionType } from "@prisma/client";
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import {
  ArrowUpDown,
  Check,
  Download,
  HelpCircle,
  Link2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import {
  createManualTransactionAction,
  createRuleFromTransactionAction,
  deleteTransactionAction,
  reconcileInvoicePaymentAction,
  updateTransactionInlineAction,
} from "@/actions/transactions";
import { useCurrency } from "@/components/providers/currency-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  detectPaymentMethod,
  formatDateBr,
  RECURRENCE_LABELS,
  TRANSACTION_TYPE_LABELS,
  triggerCsvDownload,
} from "@/lib/format";
import { cn } from "@/lib/utils";

export interface AccountOption {
  id: string;
  name: string;
  institution: string;
  currency: string;
}

export interface TransactionRow {
  id: string;
  accountId: string;
  accountName: string;
  institution: string;
  accountType: AccountType;
  currency: string;
  dateIso: string;
  amount: number;
  type: TransactionType;
  category: string;
  description: string;
  rawDescription: string;
  explanation: string;
  isRecurring: boolean;
  recurrenceType: RecurrenceType;
  isInternalTransfer: boolean;
}

function isUnspecifiedPurchase(tx: TransactionRow): boolean {
  if (tx.isInternalTransfer) {
    return false;
  }
  const desc = tx.description.toLowerCase();
  return (
    tx.category === "Outros" ||
    desc.includes("não especificada") ||
    desc === "compra" ||
    desc === "pix enviado" ||
    desc === "pix recebido"
  );
}

interface TransactionsViewProps {
  accounts: AccountOption[];
  transactions: TransactionRow[];
}

export function TransactionsView({
  accounts,
  transactions,
}: TransactionsViewProps) {
  const router = useRouter();
  const { formatMoney } = useCurrency();
  const [isPending, startTransition] = useTransition();

  // Filters
  const [search, setSearch] = useState("");
  const [accountFilter, setAccountFilter] = useState("ALL");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [recurrenceFilter, setRecurrenceFilter] = useState("ALL");
  const [periodFilter, setPeriodFilter] = useState("ALL");
  const [showInternal, setShowInternal] = useState(true);
  const [sorting, setSorting] = useState<SortingState>([
    { id: "dateIso", desc: true },
  ]);

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDescription, setEditDescription] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editRecurrence, setEditRecurrence] = useState<RecurrenceType>(
    RecurrenceType.NONE,
  );
  const [editExplanation, setEditExplanation] = useState("");

  // Specify purchase dialog state
  const [specifyTx, setSpecifyTx] = useState<TransactionRow | null>(null);
  const [specifyDescription, setSpecifyDescription] = useState("");
  const [specifyCategory, setSpecifyCategory] = useState("");
  const [specifyExplanation, setSpecifyExplanation] = useState("");

  // New transaction dialog state
  const [newTxOpen, setNewTxOpen] = useState(false);
  const [newTxAccountId, setNewTxAccountId] = useState(accounts[0]?.id ?? "");
  const [newTxDate, setNewTxDate] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [newTxAmount, setNewTxAmount] = useState("");
  const [newTxType, setNewTxType] = useState<TransactionType>(
    TransactionType.EXPENSE,
  );
  const [newTxDescription, setNewTxDescription] = useState("");
  const [newTxCategory, setNewTxCategory] = useState("");
  const [newTxExplanation, setNewTxExplanation] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  // Create rule from transaction dialog state
  const [ruleSourceTx, setRuleSourceTx] = useState<TransactionRow | null>(null);
  const [ruleName, setRuleName] = useState("");
  const [ruleInstitution, setRuleInstitution] = useState("");
  const [ruleKeyword, setRuleKeyword] = useState("");
  const [ruleMinAmount, setRuleMinAmount] = useState("");
  const [ruleMaxAmount, setRuleMaxAmount] = useState("");
  const [ruleDayStart, setRuleDayStart] = useState("");
  const [ruleDayEnd, setRuleDayEnd] = useState("");
  const [ruleCategory, setRuleCategory] = useState("");
  const [ruleRecurrence, setRuleRecurrence] = useState<RecurrenceType>(
    RecurrenceType.MONTHLY_FIXED,
  );
  const [ruleExplanation, setRuleExplanation] = useState("");
  const [ruleApplyRetro, setRuleApplyRetro] = useState(true);
  const [ruleFeedback, setRuleFeedback] = useState<string | null>(null);

  const categories = useMemo(() => {
    const set = new Set(transactions.map((t) => t.category));
    return Array.from(set).sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [transactions]);

  const probableInvoicePayments = useMemo(() => {
    const INVOICE_REGEX =
      /(fatura|pag(?:amento)?\s*(?:de\s*)?cart[aã]o|itaucard|card\s*payment)/i;
    const TWO_DAYS_MS = 48 * 60 * 60 * 1000;

    return transactions
      .filter(
        (tx) =>
          tx.type === TransactionType.EXPENSE &&
          !tx.isInternalTransfer &&
          tx.accountType === AccountType.CHECKING &&
          INVOICE_REGEX.test(
            `${tx.description} ${tx.rawDescription} ${tx.category}`,
          ),
      )
      .slice(0, 5)
      .map((tx) => {
        const txTime = new Date(tx.dateIso).getTime();
        const match = transactions.find(
          (candidate) =>
            candidate.id !== tx.id &&
            candidate.accountType === AccountType.CREDIT_CARD &&
            candidate.type === TransactionType.INCOME &&
            Math.abs(new Date(candidate.dateIso).getTime() - txTime) <=
              TWO_DAYS_MS &&
            Math.abs(candidate.amount - tx.amount) <=
              Math.max(0.5, tx.amount * 0.01),
        );
        return {
          debit: tx,
          matchedCredit: match ?? null,
        };
      });
  }, [transactions]);

  const monthOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const tx of transactions) {
      const d = new Date(tx.dateIso);
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
      if (!map.has(key)) {
        map.set(
          key,
          d.toLocaleDateString("pt-BR", {
            timeZone: "UTC",
            month: "short",
            year: "2-digit",
          }),
        );
      }
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([key, label]) => ({ key, label }));
  }, [transactions]);

  const filteredData = useMemo(() => {
    const query = search.trim().toLowerCase();
    const now = new Date();
    const currentYear = now.getUTCFullYear();
    const currentMonth = now.getUTCMonth();

    return transactions.filter((tx) => {
      if (!showInternal && tx.isInternalTransfer) {
        return false;
      }
      if (accountFilter !== "ALL" && tx.accountId !== accountFilter) {
        return false;
      }
      if (typeFilter !== "ALL" && tx.type !== typeFilter) {
        return false;
      }
      if (categoryFilter !== "ALL" && tx.category !== categoryFilter) {
        return false;
      }
      if (
        recurrenceFilter !== "ALL" &&
        tx.recurrenceType !== recurrenceFilter
      ) {
        return false;
      }

      if (periodFilter !== "ALL") {
        const d = new Date(tx.dateIso);
        if (periodFilter.startsWith("MONTH:")) {
          const targetKey = periodFilter.slice("MONTH:".length);
          const txKey = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
          if (txKey !== targetKey) {
            return false;
          }
        } else {
          const diffDays =
            (now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24);
          if (
            periodFilter === "CURRENT_MONTH" &&
            (d.getUTCFullYear() !== currentYear ||
              d.getUTCMonth() !== currentMonth)
          ) {
            return false;
          }
          if (periodFilter === "LAST_30" && diffDays > 30) {
            return false;
          }
          if (periodFilter === "LAST_90" && diffDays > 90) {
            return false;
          }
        }
      }

      if (query) {
        const haystack =
          `${tx.description} ${tx.rawDescription} ${tx.explanation} ${tx.category} ${tx.institution}`.toLowerCase();
        if (!haystack.includes(query)) {
          return false;
        }
      }

      return true;
    });
  }, [
    transactions,
    showInternal,
    accountFilter,
    typeFilter,
    categoryFilter,
    recurrenceFilter,
    periodFilter,
    search,
  ]);

  function startInlineEdit(tx: TransactionRow) {
    setEditingId(tx.id);
    setEditDescription(tx.description);
    setEditCategory(tx.category);
    setEditRecurrence(tx.recurrenceType);
    setEditExplanation(tx.explanation);
  }

  function saveInlineEdit(id: string) {
    startTransition(async () => {
      await updateTransactionInlineAction({
        id,
        description: editDescription,
        category: editCategory,
        recurrenceType: editRecurrence,
        explanation: editExplanation,
      });
      setEditingId(null);
      router.refresh();
    });
  }

  function openSpecifyDialog(tx: TransactionRow) {
    setSpecifyTx(tx);
    setSpecifyDescription(
      tx.description === "Compra não especificada" ? "" : tx.description,
    );
    setSpecifyCategory(tx.category === "Outros" ? "" : tx.category);
    setSpecifyExplanation(tx.explanation);
  }

  function handleSaveSpecify(e: React.FormEvent) {
    e.preventDefault();
    if (!specifyTx) return;

    startTransition(async () => {
      await updateTransactionInlineAction({
        id: specifyTx.id,
        description: specifyDescription.trim() || specifyTx.description,
        category: specifyCategory.trim() || "Outros",
        recurrenceType: specifyTx.recurrenceType,
        explanation:
          specifyExplanation.trim() ||
          `Compra especificada manualmente: ${specifyDescription.trim()}`,
      });
      setSpecifyTx(null);
      router.refresh();
    });
  }

  function handleDeleteTransaction(id: string) {
    startTransition(async () => {
      await deleteTransactionAction({ id });
      router.refresh();
    });
  }

  function openRuleDialogFromTx(tx: TransactionRow) {
    const day = new Date(tx.dateIso).getUTCDate();
    const min = Math.max(0, tx.amount * 0.95);
    const max = tx.amount * 1.05;
    const rawWithoutTag = tx.rawDescription.replace(/^\[[^\]]*\]\s*/, "").trim();
    const keywordCandidate =
      tx.description.trim() &&
      tx.description.trim().toLowerCase() !== "compra não especificada"
        ? tx.description.trim()
        : rawWithoutTag;
    const cleanKeyword = keywordCandidate
      .replace(/[.*+?^${}()|[\]\\]/g, "")
      .trim()
      .slice(0, 40);

    setRuleSourceTx(tx);
    setRuleName(tx.description.slice(0, 45));
    setRuleInstitution(tx.institution);
    setRuleKeyword(cleanKeyword);
    setRuleMinAmount(min.toFixed(2));
    setRuleMaxAmount(max.toFixed(2));
    setRuleDayStart(String(Math.max(1, day - 2)));
    setRuleDayEnd(String(Math.min(31, day + 2)));
    setRuleCategory(tx.category);
    setRuleRecurrence(
      tx.recurrenceType === RecurrenceType.NONE
        ? RecurrenceType.MONTHLY_FIXED
        : tx.recurrenceType,
    );
    setRuleExplanation(tx.explanation);
    setRuleApplyRetro(true);
    setRuleFeedback(null);
  }

  function handleCreateRuleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!ruleSourceTx) return;

    startTransition(async () => {
      try {
        const result = await createRuleFromTransactionAction({
          name: ruleName,
          institutionFilter: ruleInstitution || null,
          keywordPattern: ruleKeyword || null,
          transactionType: ruleSourceTx.type,
          minAmount: ruleMinAmount ? Number(ruleMinAmount) : null,
          maxAmount: ruleMaxAmount ? Number(ruleMaxAmount) : null,
          dayOfMonthStart: ruleDayStart ? Number(ruleDayStart) : null,
          dayOfMonthEnd: ruleDayEnd ? Number(ruleDayEnd) : null,
          targetCategory: ruleCategory,
          targetRecurrenceType: ruleRecurrence,
          generatedExplanation: ruleExplanation,
          isInternalTransfer: false,
          priority: 90,
          applyRetroactively: ruleApplyRetro,
        });
        setRuleFeedback(
          `Regra criada! ${result.updatedCount} transação(ões) atualizada(s).`,
        );
        setRuleSourceTx(null);
        router.refresh();
      } catch (err) {
        setRuleFeedback(
          err instanceof Error ? err.message : "Erro ao criar regra.",
        );
      }
    });
  }

  function handleCreateTransactionSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    startTransition(async () => {
      try {
        await createManualTransactionAction({
          accountId: newTxAccountId,
          date: newTxDate,
          amount: Number(newTxAmount),
          type: newTxType,
          description: newTxDescription,
          category: newTxCategory || undefined,
          explanation: newTxExplanation || undefined,
        });
        setNewTxOpen(false);
        setNewTxAmount("");
        setNewTxDescription("");
        setNewTxCategory("");
        setNewTxExplanation("");
        router.refresh();
      } catch (err) {
        setFormError(
          err instanceof Error ? err.message : "Erro ao criar transação.",
        );
      }
    });
  }

  const columns = useMemo<ColumnDef<TransactionRow>[]>(
    () => [
      {
        accessorKey: "dateIso",
        header: ({ column }) => (
          <Button
            variant="ghost"
            size="sm"
            className="-ml-3"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Data
            <ArrowUpDown className="ml-1.5 h-3.5 w-3.5" />
          </Button>
        ),
        cell: ({ row }) => (
          <div className="whitespace-nowrap text-xs sm:text-sm">
            {formatDateBr(row.original.dateIso)}
          </div>
        ),
      },
      {
        accessorKey: "accountName",
        header: "Conta & Meio",
        cell: ({ row }) => {
          const tx = row.original;
          const method = detectPaymentMethod(
            tx.rawDescription,
            tx.description,
            tx.accountType,
          );
          return (
            <div className="max-w-[130px] space-y-1">
              <div className="truncate text-xs font-medium">
                {tx.institution}
              </div>
              <div
                className="truncate text-[11px] text-muted-foreground"
                title={tx.accountName}
              >
                {tx.accountName}
              </div>
              <Badge
                variant={method.kind === "APPLE_PAY" ? "default" : "outline"}
                className="text-[10px]"
              >
                {method.label}
              </Badge>
            </div>
          );
        },
      },
      {
        accessorKey: "description",
        header: "O que foi & Explicação",
        cell: ({ row }) => {
          const tx = row.original;
          const isEditing = editingId === tx.id;
          const needsSpecification = isUnspecifiedPurchase(tx);

          return (
            <div className="min-w-[180px] max-w-[320px] space-y-1.5">
              {isEditing ? (
                <Input
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="h-8 text-xs font-medium"
                  aria-label="O que foi a compra"
                />
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className="max-w-full truncate font-medium"
                    title={tx.description}
                  >
                    {tx.description}
                  </span>
                  {tx.isInternalTransfer ? (
                    <Badge variant="outline" className="shrink-0 text-[10px]">
                      Interna (Deduplicada)
                    </Badge>
                  ) : null}
                  {needsSpecification ? (
                    <button
                      type="button"
                      onClick={() => openSpecifyDialog(tx)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-600 hover:bg-amber-500/20 dark:text-amber-400"
                    >
                      <HelpCircle className="h-3 w-3" />
                      Especificar
                    </button>
                  ) : null}
                </div>
              )}

              {isEditing ? (
                <Input
                  value={editExplanation}
                  onChange={(e) => setEditExplanation(e.target.value)}
                  className="h-8 text-xs"
                  aria-label="Explicação"
                />
              ) : (
                <div
                  className="line-clamp-2 rounded-md bg-muted/70 px-2 py-1 text-xs leading-relaxed text-muted-foreground"
                  title={tx.explanation}
                >
                  {tx.explanation}
                </div>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: "category",
        header: "Categoria & Recorrência",
        cell: ({ row }) => {
          const tx = row.original;
          const isEditing = editingId === tx.id;

          if (isEditing) {
            return (
              <div className="min-w-[160px] space-y-1.5">
                <Input
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value)}
                  className="h-8 text-xs"
                  aria-label="Categoria"
                />
                <Select
                  value={editRecurrence}
                  onValueChange={(val) =>
                    setEditRecurrence(val as RecurrenceType)
                  }
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.values(RecurrenceType).map((rec) => (
                      <SelectItem key={rec} value={rec}>
                        {RECURRENCE_LABELS[rec]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            );
          }

          return (
            <div className="flex max-w-[140px] flex-col gap-1">
              <Badge
                variant="secondary"
                className="w-fit max-w-full truncate text-xs"
                title={tx.category}
              >
                {tx.category}
              </Badge>
              <span className="truncate text-[11px] text-muted-foreground">
                {RECURRENCE_LABELS[tx.recurrenceType]}
              </span>
            </div>
          );
        },
      },
      {
        accessorKey: "amount",
        header: ({ column }) => (
          <Button
            variant="ghost"
            size="sm"
            className="-ml-3"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Valor
            <ArrowUpDown className="ml-1.5 h-3.5 w-3.5" />
          </Button>
        ),
        cell: ({ row }) => {
          const tx = row.original;
          const isIncome = tx.type === TransactionType.INCOME;
          return (
            <div
              className={cn(
                "whitespace-nowrap font-semibold",
                tx.isInternalTransfer
                  ? "text-muted-foreground"
                  : isIncome
                    ? "text-emerald-600"
                    : "text-rose-600",
              )}
            >
              {isIncome ? "+" : "-"}
              {formatMoney(tx.amount, tx.currency)}
            </div>
          );
        },
      },
      {
        id: "actions",
        header: "Ações",
        cell: ({ row }) => {
          const tx = row.original;
          const isEditing = editingId === tx.id;

          if (isEditing) {
            return (
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  disabled={isPending}
                  onClick={() => saveInlineEdit(tx.id)}
                  aria-label="Salvar edição"
                >
                  <Check className="h-4 w-4 text-emerald-600" />
                </Button>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  onClick={() => setEditingId(null)}
                  aria-label="Cancelar edição"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            );
          }

          return (
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="icon"
                variant="ghost"
                onClick={() => openSpecifyDialog(tx)}
                title="Especificar o que foi esta compra"
                aria-label="Especificar compra"
              >
                <HelpCircle className="h-3.5 w-3.5 text-blue-500" />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                onClick={() => startInlineEdit(tx)}
                title="Editar descrição, categoria e explicação"
                aria-label="Editar transação"
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                onClick={() => openRuleDialogFromTx(tx)}
                title="Criar regra a partir desta transação"
                aria-label="Criar regra a partir desta transação"
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-500" />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                disabled={isPending}
                onClick={() => handleDeleteTransaction(tx.id)}
                title="Excluir lançamento"
                aria-label="Excluir lançamento"
              >
                <Trash2 className="h-3.5 w-3.5 text-destructive" />
              </Button>
            </div>
          );
        },
      },
    ],
    [
      editingId,
      editDescription,
      editCategory,
      editRecurrence,
      editExplanation,
      isPending,
      formatMoney,
    ],
  );

  const table = useReactTable({
    data: filteredData,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: {
      pagination: { pageSize: 15 },
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Transações & Explicações
          </h1>
          <p className="text-sm text-muted-foreground">
            Extrato consolidado com classificação automática, edição rápida e
            criação de regras.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={filteredData.length === 0}
            onClick={() =>
              triggerCsvDownload(
                "transacoes-extrato.csv",
                [
                  "Data",
                  "Instituição",
                  "Conta",
                  "Tipo",
                  "Descrição",
                  "Categoria",
                  "Recorrência",
                  "Transferência Interna",
                  "Valor",
                  "Moeda",
                  "Explicação",
                ],
                filteredData.map((tx) => [
                  formatDateBr(tx.dateIso),
                  tx.institution,
                  tx.accountName,
                  TRANSACTION_TYPE_LABELS[tx.type],
                  tx.description,
                  tx.category,
                  RECURRENCE_LABELS[tx.recurrenceType],
                  tx.isInternalTransfer ? "Sim" : "Não",
                  tx.amount.toFixed(2).replace(".", ","),
                  tx.currency,
                  tx.explanation,
                ]),
              )
            }
          >
            <Download className="mr-1.5 h-4 w-4" />
            Exportar CSV
          </Button>

          <Button
            type="button"
            onClick={() => setNewTxOpen(true)}
            disabled={accounts.length === 0}
          >
            <Plus className="mr-2 h-4 w-4" />
            Nova Transação
          </Button>
        </div>
      </div>

      {probableInvoicePayments.length > 0 ? (
        <Card className="border-amber-500/40 bg-amber-500/5">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Link2 className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              Pagamentos de Fatura Pendentes de Conciliação (
              {probableInvoicePayments.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="text-xs text-muted-foreground">
              Detectamos débito(s) de fatura em conta corrente que ainda estão
              contando como gasto. Concilie para marcar como transferência
              interna e evitar dupla contagem com as compras do cartão:
            </p>
            <div className="space-y-2">
              {probableInvoicePayments.map(({ debit, matchedCredit }) => (
                <div
                  key={debit.id}
                  className="flex flex-col gap-2 rounded-lg border bg-background p-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="font-medium">
                      {formatDateBr(debit.dateIso)} • {debit.institution} —{" "}
                      {debit.description} (
                      {formatMoney(debit.amount, debit.currency)})
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {matchedCredit
                        ? `Par encontrado no cartão ${matchedCredit.institution} (${matchedCredit.accountName})`
                        : "Marcar como Pagamento de Fatura (transferência interna)"}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isPending}
                    onClick={() => {
                      startTransition(async () => {
                        await reconcileInvoicePaymentAction({
                          transactionIds: matchedCredit
                            ? [debit.id, matchedCredit.id]
                            : [debit.id],
                        });
                        router.refresh();
                      });
                    }}
                  >
                    <Check className="mr-1 h-3.5 w-3.5 text-emerald-600" />
                    Conciliar Fatura
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {ruleFeedback ? (
        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-sm text-emerald-700 dark:text-emerald-300">
          {ruleFeedback}
        </div>
      ) : null}

      {/* Filters */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium">Filtros</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative lg:col-span-2">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar descrição, categoria ou explicação..."
              className="pl-8"
            />
          </div>

          <Select value={accountFilter} onValueChange={setAccountFilter}>
            <SelectTrigger>
              <SelectValue placeholder="Conta" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Todas as contas</SelectItem>
              {accounts.map((acc) => (
                <SelectItem key={acc.id} value={acc.id}>
                  {acc.institution} — {acc.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={typeFilter} onValueChange={setTypeFilter}>
            <SelectTrigger>
              <SelectValue placeholder="Tipo" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Receitas e Despesas</SelectItem>
              {Object.values(TransactionType).map((type) => (
                <SelectItem key={type} value={type}>
                  {TRANSACTION_TYPE_LABELS[type]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger>
              <SelectValue placeholder="Categoria" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Todas categorias</SelectItem>
              {categories.map((cat) => (
                <SelectItem key={cat} value={cat}>
                  {cat}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={periodFilter} onValueChange={setPeriodFilter}>
            <SelectTrigger>
              <SelectValue placeholder="Período" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Todo período</SelectItem>
              <SelectItem value="CURRENT_MONTH">Mês atual</SelectItem>
              <SelectItem value="LAST_30">Últimos 30 dias</SelectItem>
              <SelectItem value="LAST_90">Últimos 90 dias</SelectItem>
              {monthOptions.map((m) => (
                <SelectItem key={m.key} value={`MONTH:${m.key}`}>
                  Mês: {m.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={recurrenceFilter} onValueChange={setRecurrenceFilter}>
            <SelectTrigger>
              <SelectValue placeholder="Recorrência" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Todas recorrências</SelectItem>
              {Object.values(RecurrenceType).map((rec) => (
                <SelectItem key={rec} value={rec}>
                  {RECURRENCE_LABELS[rec]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <label className="flex items-center gap-2 text-sm text-muted-foreground lg:col-span-2">
            <input
              type="checkbox"
              checked={showInternal}
              onChange={(e) => setShowInternal(e.target.checked)}
              className="h-4 w-4 rounded border-input"
            />
            Mostrar transferências internas / faturas
          </label>
        </CardContent>
      </Card>

      {/* TanStack Table */}
      <Card>
        <CardContent className="p-0">
          {/* Mobile Native Cards */}
          <div className="divide-y md:hidden">
            {table.getRowModel().rows.length > 0 ? (
              table.getRowModel().rows.map((row) => {
                const tx = row.original;
                const isIncome = tx.type === TransactionType.INCOME;
                const isEditing = editingId === tx.id;
                const needsSpecification = isUnspecifiedPurchase(tx);
                const method = detectPaymentMethod(
                  tx.rawDescription,
                  tx.description,
                  tx.accountType,
                );

                return (
                  <div
                    key={`m-${tx.id}`}
                    className={cn(
                      "space-y-2 p-3.5",
                      tx.isInternalTransfer && "opacity-75",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        {isEditing ? (
                          <Input
                            value={editDescription}
                            onChange={(e) => setEditDescription(e.target.value)}
                            className="h-8 text-base font-medium sm:text-xs"
                            aria-label="O que foi a compra"
                          />
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-medium leading-snug">
                              {tx.description}
                            </span>
                            {tx.isInternalTransfer ? (
                              <Badge variant="outline" className="text-[10px]">
                                Interna
                              </Badge>
                            ) : null}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span>{formatDateBr(tx.dateIso)}</span>
                          <span>•</span>
                          <span className="truncate">
                            {tx.institution} · {tx.accountName}
                          </span>
                        </div>
                      </div>

                      <div
                        className={cn(
                          "shrink-0 text-right text-sm font-semibold whitespace-nowrap",
                          tx.isInternalTransfer
                            ? "text-muted-foreground"
                            : isIncome
                              ? "text-emerald-600"
                              : "text-rose-600",
                        )}
                      >
                        {isIncome ? "+" : "-"}
                        {formatMoney(tx.amount, tx.currency)}
                      </div>
                    </div>

                    {isEditing ? (
                      <div className="space-y-2">
                        <Input
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value)}
                          className="h-8 text-base sm:text-xs"
                          aria-label="Categoria"
                        />
                        <Select
                          value={editRecurrence}
                          onValueChange={(val) =>
                            setEditRecurrence(val as RecurrenceType)
                          }
                        >
                          <SelectTrigger className="h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {Object.values(RecurrenceType).map((rec) => (
                              <SelectItem key={rec} value={rec}>
                                {RECURRENCE_LABELS[rec]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Input
                          value={editExplanation}
                          onChange={(e) => setEditExplanation(e.target.value)}
                          className="h-8 text-base sm:text-xs"
                          aria-label="Explicação"
                        />
                      </div>
                    ) : (
                      <div className="line-clamp-2 rounded-md bg-muted/60 px-2.5 py-1.5 text-xs text-muted-foreground">
                        {tx.explanation}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="secondary" className="text-[10px]">
                          {tx.category}
                        </Badge>
                        <Badge
                          variant={
                            method.kind === "APPLE_PAY" ? "default" : "outline"
                          }
                          className="text-[10px]"
                        >
                          {method.label}
                        </Badge>
                        <span className="text-[10px] text-muted-foreground">
                          {RECURRENCE_LABELS[tx.recurrenceType]}
                        </span>
                      </div>

                      {isEditing ? (
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            disabled={isPending}
                            onClick={() => saveInlineEdit(tx.id)}
                            aria-label="Salvar edição"
                          >
                            <Check className="h-4 w-4 text-emerald-600" />
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            onClick={() => setEditingId(null)}
                            aria-label="Cancelar edição"
                          >
                            <X className="h-4 w-4" />
                          </Button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-0.5">
                          {needsSpecification ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="mr-1 h-7 border-amber-500/40 bg-amber-500/10 px-2 text-[10px] text-amber-600 dark:text-amber-400"
                              onClick={() => openSpecifyDialog(tx)}
                            >
                              <HelpCircle className="mr-1 h-3 w-3" />
                              Especificar
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7"
                              onClick={() => openSpecifyDialog(tx)}
                              aria-label="Especificar compra"
                            >
                              <HelpCircle className="h-3.5 w-3.5 text-blue-500" />
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            onClick={() => startInlineEdit(tx)}
                            aria-label="Editar transação"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            onClick={() => openRuleDialogFromTx(tx)}
                            aria-label="Criar regra a partir desta transação"
                          >
                            <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            disabled={isPending}
                            onClick={() => handleDeleteTransaction(tx.id)}
                            aria-label="Excluir lançamento"
                          >
                            <Trash2 className="h-3.5 w-3.5 text-destructive" />
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="py-10 text-center text-xs text-muted-foreground">
                Nenhuma transação encontrada para os filtros aplicados.
              </div>
            )}
          </div>

          <div className="hidden overflow-x-auto md:block">
            <Table>
              <TableHeader>
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id}>
                    {headerGroup.headers.map((header) => (
                      <TableHead key={header.id} className="px-2.5">
                        {header.isPlaceholder
                          ? null
                          : flexRender(
                              header.column.columnDef.header,
                              header.getContext(),
                            )}
                      </TableHead>
                    ))}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {table.getRowModel().rows.length > 0 ? (
                  table.getRowModel().rows.map((row) => (
                    <TableRow
                      key={row.id}
                      className={
                        row.original.isInternalTransfer ? "opacity-75" : undefined
                      }
                    >
                      {row.getVisibleCells().map((cell) => (
                        <TableCell
                          key={cell.id}
                          className="px-2.5 align-top whitespace-normal"
                        >
                          {flexRender(
                            cell.column.columnDef.cell,
                            cell.getContext(),
                          )}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell
                      colSpan={columns.length}
                      className="h-24 text-center text-muted-foreground"
                    >
                      Nenhuma transação encontrada para os filtros aplicados.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>

          <div className="flex items-center justify-between border-t px-4 py-3 text-xs text-muted-foreground">
            <span>
              {filteredData.length} lançamento(s) • Página{" "}
              {table.getState().pagination.pageIndex + 1} de{" "}
              {Math.max(1, table.getPageCount())}
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => table.previousPage()}
                disabled={!table.getCanPreviousPage()}
              >
                Anterior
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => table.nextPage()}
                disabled={!table.getCanNextPage()}
              >
                Próxima
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* New Transaction Modal */}
      <Dialog open={newTxOpen} onOpenChange={setNewTxOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Nova Transação Manual</DialogTitle>
            <DialogDescription>
              Se categoria e explicação ficarem em branco, o motor de regras
              classificará o lançamento automaticamente.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateTransactionSubmit} className="space-y-3">
            {formError ? (
              <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {formError}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium">Conta</label>
                <Select
                  value={newTxAccountId}
                  onValueChange={setNewTxAccountId}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {accounts.map((acc) => (
                      <SelectItem key={acc.id} value={acc.id}>
                        {acc.institution} — {acc.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium">Tipo</label>
                <Select
                  value={newTxType}
                  onValueChange={(v) => setNewTxType(v as TransactionType)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={TransactionType.EXPENSE}>
                      Despesa
                    </SelectItem>
                    <SelectItem value={TransactionType.INCOME}>
                      Receita
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium">Data</label>
                <Input
                  type="date"
                  value={newTxDate}
                  onChange={(e) => setNewTxDate(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium">Valor</label>
                <Input
                  type="number"
                  step="0.01"
                  min="0.01"
                  placeholder="0.00"
                  value={newTxAmount}
                  onChange={(e) => setNewTxAmount(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium">Descrição</label>
              <Input
                value={newTxDescription}
                onChange={(e) => setNewTxDescription(e.target.value)}
                placeholder="Ex: TED Salário ou Mercado"
                required
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium">
                  Categoria (opcional)
                </label>
                <Input
                  value={newTxCategory}
                  onChange={(e) => setNewTxCategory(e.target.value)}
                  placeholder="Automática se vazio"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">
                  Explicação (opcional)
                </label>
                <Input
                  value={newTxExplanation}
                  onChange={(e) => setNewTxExplanation(e.target.value)}
                  placeholder="Automática se vazio"
                />
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setNewTxOpen(false)}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "Salvando..." : "Salvar Transação"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Create Rule From Transaction Modal */}
      <Dialog
        open={Boolean(ruleSourceTx)}
        onOpenChange={(open) => {
          if (!open) setRuleSourceTx(null);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Criar Regra a Partir da Transação</DialogTitle>
            <DialogDescription>
              Automatize lançamentos futuros semelhantes e aplique
              retroativamente se desejar.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateRuleSubmit} className="space-y-3">
            <div className="space-y-1">
              <label className="text-xs font-medium">Nome da regra</label>
              <Input
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                required
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium">Instituição</label>
                <Input
                  value={ruleInstitution}
                  onChange={(e) => setRuleInstitution(e.target.value)}
                  placeholder="Qualquer"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">
                  Palavra-chave / Regex
                </label>
                <Input
                  value={ruleKeyword}
                  onChange={(e) => setRuleKeyword(e.target.value)}
                  placeholder="Ex: SPOTIFY|NETFLIX"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-4">
              <div className="space-y-1">
                <label className="text-xs font-medium">Valor mín.</label>
                <Input
                  type="number"
                  step="0.01"
                  value={ruleMinAmount}
                  onChange={(e) => setRuleMinAmount(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Valor máx.</label>
                <Input
                  type="number"
                  step="0.01"
                  value={ruleMaxAmount}
                  onChange={(e) => setRuleMaxAmount(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Dia início</label>
                <Input
                  type="number"
                  min={1}
                  max={31}
                  value={ruleDayStart}
                  onChange={(e) => setRuleDayStart(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Dia fim</label>
                <Input
                  type="number"
                  min={1}
                  max={31}
                  value={ruleDayEnd}
                  onChange={(e) => setRuleDayEnd(e.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium">Categoria alvo</label>
                <Input
                  value={ruleCategory}
                  onChange={(e) => setRuleCategory(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Recorrência</label>
                <Select
                  value={ruleRecurrence}
                  onValueChange={(v) => setRuleRecurrence(v as RecurrenceType)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.values(RecurrenceType).map((rec) => (
                      <SelectItem key={rec} value={rec}>
                        {RECURRENCE_LABELS[rec]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium">
                Explicação gerada automaticamente
              </label>
              <Input
                value={ruleExplanation}
                onChange={(e) => setRuleExplanation(e.target.value)}
                required
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={ruleApplyRetro}
                onChange={(e) => setRuleApplyRetro(e.target.checked)}
                className="h-4 w-4 rounded border-input"
              />
              Aplicar retroativamente às transações existentes
            </label>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRuleSourceTx(null)}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "Criando..." : "Criar Regra"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Specify Unknown/Generic Purchase Modal */}
      <Dialog
        open={Boolean(specifyTx)}
        onOpenChange={(open) => {
          if (!open) setSpecifyTx(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Especificar Compra</DialogTitle>
            <DialogDescription>
              Detalhe exatamente o que foi essa movimentação para facilitar sua
              análise futura.
            </DialogDescription>
          </DialogHeader>

          {specifyTx ? (
            <form onSubmit={handleSaveSpecify} className="space-y-3">
              <div className="rounded-md border bg-muted/40 p-3 text-xs space-y-1">
                <div className="flex items-center justify-between font-medium">
                  <span>
                    {specifyTx.institution} — {specifyTx.accountName}
                  </span>
                  <span>{formatMoney(specifyTx.amount, specifyTx.currency)}</span>
                </div>
                <div className="text-muted-foreground">
                  Meio:{" "}
                  {
                    detectPaymentMethod(
                      specifyTx.rawDescription,
                      specifyTx.description,
                      specifyTx.accountType,
                    ).label
                  }{" "}
                  • {formatDateBr(specifyTx.dateIso)}
                </div>
                <div className="text-[11px] text-muted-foreground break-all">
                  Original do banco: {specifyTx.rawDescription}
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium">
                  O que foi essa compra?
                </label>
                <Input
                  value={specifyDescription}
                  onChange={(e) => setSpecifyDescription(e.target.value)}
                  placeholder="Ex: Almoço com equipe, Remédio, Presente..."
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium">Categoria</label>
                <Input
                  value={specifyCategory}
                  onChange={(e) => setSpecifyCategory(e.target.value)}
                  placeholder="Ex: Alimentação, Saúde, Lazer..."
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium">
                  Detalhe / Explicação (opcional)
                </label>
                <Input
                  value={specifyExplanation}
                  onChange={(e) => setSpecifyExplanation(e.target.value)}
                  placeholder="Ex: Pago no cartão Caixa via Apple Pay"
                />
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSpecifyTx(null)}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={isPending}>
                  {isPending ? "Salvando..." : "Salvar Especificação"}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
