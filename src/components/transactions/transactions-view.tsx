"use client";

import { AccountType, RecurrenceType, TransactionType } from "@prisma/client";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import {
  ArrowUpDown,
  Check,
  ChevronRight,
  Download,
  HelpCircle,
  Link2,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { completeSettlement, exportStatement } from "@/actions/statement";
import type { StatementFilters, statementRow } from "@/lib/statement";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useRef, useEffect, useMemo, useState, useTransition } from "react";
import {
  createManualTransactionAction,
  createRuleFromTransactionAction,
  deleteTransactionAction,
  reconcileInvoicePaymentAction,
  updateTransactionInlineAction,
} from "@/actions/transactions";
import { DetailDrawer } from "@/components/ui/detail-drawer";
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

export type TransactionRow = ReturnType<typeof statementRow>;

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
  filters:StatementFilters; total:number; categories:string[]; monthOptions:{key:string;label:string}[];
  accounts: AccountOption[];
  transactions: TransactionRow[];
}

function formatDayGroupLabel(dateIso: string): string {
  const dateKey = dateIso.slice(0, 10);
  const now = new Date();
  const todayKey = now.toISOString().slice(0, 10);
  const yesterdayKey = new Date(now.getTime() - 86_400_000)
    .toISOString()
    .slice(0, 10);

  if (dateKey === todayKey) return "Hoje";
  if (dateKey === yesterdayKey) return "Ontem";

  return new Date(dateIso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function TransactionsView({
  filters, total, categories, monthOptions,
  accounts,
  transactions,
}: TransactionsViewProps) {
  const router = useRouter();
  const { formatMoney } = useCurrency();
  const [isPending, startTransition] = useTransition();

  // Filters
  const params = useSearchParams();
  const [search,setSearch] = useState(filters.q ?? "");
  const accountFilter = filters.account ?? "ALL";
  const typeFilter = filters.type ?? "ALL";
  const categoryFilter = filters.category ?? "ALL";
  const recurrenceFilter = filters.recurrence ?? "ALL";
  const periodFilter = filters.month ? "MONTH:"+filters.month : filters.days ? "LAST_"+filters.days : "ALL";
  const showInternal = !filters.personal && !filters.internal;
  const sorting: SortingState = [{id:filters.sort,desc:filters.direction==="desc"}];
  const change = useCallback((values:Record<string,string>)=>{
    const next = new URLSearchParams(params);
    next.delete("page");
    for(const [key,value] of Object.entries(values)){
      if(value && value!=="ALL") next.set(key,value); else next.delete(key);
    }
    startTransition(()=>router.replace("/transacoes?"+next,{scroll:false}));
  },[params,router]);
  function setPeriodFilter(value:string){
    change({months:"",month:value==="CURRENT_MONTH"?new Date().toISOString().slice(0,7):value.startsWith("MONTH:")?value.slice(6):"", days:value.startsWith("LAST_")?value.slice(5):""});
  }
  useEffect(()=>{setSearch(filters.q ?? "");},[filters.q]);
  useEffect(()=>{
    if(search===(filters.q ?? "")) return;
    const timer = window.setTimeout(()=>change({q:search}),350);
    return ()=>window.clearTimeout(timer);
  },[search,change,filters.q]);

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
  const [newFx,setNewFx] = useState("");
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

  // Mobile collapsible filters & Detail Drawer state
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [detailTx, setDetailTx] = useState<TransactionRow | null>(null);
  const [detailEditing, setDetailEditing] = useState(false);

  const activeFiltersCount = useMemo(() => {
    let count = 0;
    if (accountFilter !== "ALL") count += 1;
    if (typeFilter !== "ALL") count += 1;
    if (categoryFilter !== "ALL") count += 1;
    if (recurrenceFilter !== "ALL") count += 1;
    if (periodFilter !== "ALL") count += 1;
    if (!showInternal) count += 1;
    return count;
  }, [
    accountFilter,
    typeFilter,
    categoryFilter,
    recurrenceFilter,
    periodFilter,
    showInternal,
  ]);

  const detailFocus=useRef<HTMLElement|null>(null);
  function openDetailDrawer(tx: TransactionRow) {
    detailFocus.current=document.activeElement as HTMLElement|null;
    setDetailTx(tx);
    setDetailEditing(false);
    setEditDescription(tx.description);
    setEditCategory(tx.category);
    setEditExplanation(tx.explanation);
    setEditRecurrence(tx.recurrenceType);
  }

  function handleSaveDetailEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!detailTx) return;
    startTransition(async () => {
      await updateTransactionInlineAction({
        id: detailTx.id,
        description: editDescription,
        category: editCategory,
        explanation: editExplanation,
        recurrenceType: editRecurrence,
      });
      setDetailTx({
        ...detailTx,
        description: editDescription,
        category: editCategory,
        explanation: editExplanation,
        recurrenceType: editRecurrence,
      });
      setDetailEditing(false);
      router.refresh();
    });
  }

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
            candidate.id !== tx.id && candidate.currency === tx.currency && !candidate.isInternalTransfer &&
            candidate.accountType === AccountType.CREDIT_CARD &&
            candidate.type === TransactionType.INCOME &&
            Math.abs(new Date(candidate.dateIso).getTime() - txTime) <=
              TWO_DAYS_MS &&
            candidate.amount === tx.amount,
        );
        return {
          debit: tx,
          matchedCredit: match ?? null,
        };
      });
  }, [transactions]);

  function startInlineEdit(tx: TransactionRow) {
    setEditingId(tx.id);
    setEditDescription(tx.description);
    setEditCategory(tx.category);
    setEditRecurrence(tx.recurrenceType);
    setEditExplanation(tx.explanation);
  }

  const saveInlineEdit = useCallback((id: string) => {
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
  },[editDescription,editCategory,editRecurrence,editExplanation,router]);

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

  const handleDeleteTransaction = useCallback((id: string) => {
    startTransition(async () => {
      await deleteTransactionAction({ id });
      router.refresh();
    });
  },[router]);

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
        setRuleSourceTx(null);
        if (result.preview) {
          router.push(`/revisao?regra=${encodeURIComponent(result.ruleId)}`);
        } else {
          setRuleFeedback("Regra criada.");
          router.refresh();
        }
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
          fxRate: newFx ? Number(newFx) : undefined,
          type: newTxType,
          description: newTxDescription,
          category: newTxCategory || undefined,
          explanation: newTxExplanation || undefined,
        });
        setNewTxOpen(false);
        setNewFx("");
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
                "whitespace-nowrap font-semibold tabular-nums",
                tx.isInternalTransfer
                  ? "text-muted-foreground"
                  : isIncome
                    ? "text-emerald-500"
                    : "text-rose-500",
              )}
            >
              {isIncome ? "+" : "-"}
              {tx.pending ? "Pendente" : formatMoney(tx.amountBrl!)}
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
                onClick={() => router.push(`/revisao?transferencia=${encodeURIComponent(tx.id)}`)}
                title="Procurar a outra ponta de uma transferência"
                aria-label="Revisar transferência"
              >
                <Link2 className="h-3.5 w-3.5" />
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
      handleDeleteTransaction, saveInlineEdit, router,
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
    data: transactions, columns,
    state: {sorting, pagination:{pageIndex:filters.page-1,pageSize:15}},
    manualPagination:true, manualSorting:true, rowCount:total,
    onPaginationChange:update=>{
      const next = typeof update==="function" ? update({pageIndex:filters.page-1,pageSize:15}) : update;
      change({page:String(next.pageIndex+1)});
    },
    onSortingChange:update=>{
      const next = (typeof update==="function" ? update(sorting) : update)[0];
      change({sort:next?.id ?? "dateIso",direction:next?.desc?"desc":"asc"});
    },
    getCoreRowModel:getCoreRowModel(),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
            Extrato
          </h1>
          <p className="text-xs text-muted-foreground sm:text-sm">
            Toque em qualquer lançamento para ver detalhes, editar categoria ou
            criar uma regra automática.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={total === 0}
            onClick={async () =>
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
                  "Liquidação", "Moeda da conta", "Original", "BRL", "Competência", "Conferência",
                  "Explicação",
                ],
                (await exportStatement(filters)).map((tx) => [
                  formatDateBr(tx.dateIso),
                  tx.institution,
                  tx.accountName,
                  TRANSACTION_TYPE_LABELS[tx.type],
                  tx.description,
                  tx.category,
                  RECURRENCE_LABELS[tx.recurrenceType],
                  tx.isInternalTransfer ? "Sim" : "Não",
                  tx.settled?.toFixed(2).replace(".", ","), tx.currency, tx.original, tx.amountBrl, tx.period, tx.pending ? "Pendente":"Confirmado",
                  tx.explanation,
                ]),
              )
            }
          >
            <Download className="mr-1.5 h-3.5 w-3.5" />
            Exportar CSV
          </Button>

          <Button
            type="button"
            size="sm"
            onClick={() => setNewTxOpen(true)}
            disabled={accounts.length === 0}
          >
            <Plus className="mr-1.5 h-4 w-4" />
            Nova Transação
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-sm text-gold">
        <a href="/importar">Importar CSV ou OFX</a><a href="/revisao">Revisar correspondências</a>
        <a href="/transacoes">Limpar filtros</a>
      </div>
      {filters.months && <p className="text-sm">Período de {filters.months} meses desde {filters.month} · {filters.containsCategory} {filters.containsText}</p>}
      {filters.personal && <p className="text-xs text-muted-foreground">Recorte pessoal por competência em UTC. Exclui benefícios, terceiros, transferências, faturas pagas e pendências. Salários desde o dia 25 contam no próximo mês.</p>}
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

      {/* Filters (compact collapsible on mobile, full grid on desktop) */}
      <Card>
        <CardContent className="space-y-3 p-3.5 sm:p-4">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Buscar no extrato" maxLength={160} placeholder="Buscar"
                className="pl-8"
              />
            </div>
            <Button
              type="button"
              size="sm"
              variant={
                mobileFiltersOpen || activeFiltersCount > 0
                  ? "secondary"
                  : "outline"
              }
              className="shrink-0 md:hidden"
              onClick={() => setMobileFiltersOpen((prev) => !prev)}
            >
              <SlidersHorizontal className="mr-1.5 h-3.5 w-3.5" />
              Filtros{activeFiltersCount > 0 ? ` (${activeFiltersCount})` : ""}
            </Button>
          </div>

          <div
            className={cn(
              "grid gap-2.5 sm:grid-cols-2 lg:grid-cols-6",
              mobileFiltersOpen ? "grid" : "hidden md:grid",
            )}
          >

          <Select value={accountFilter} onValueChange={v=>change({account:v})}>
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

          <Select value={typeFilter} onValueChange={v=>change({type:v})}>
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

          <Select value={categoryFilter} onValueChange={v=>change({category:v})}>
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

          <Select value={recurrenceFilter} onValueChange={v=>change({recurrence:v})}>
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
              onChange={(e) => change({internal:e.target.checked?"":"0",personal:""})}
              className="h-4 w-4 rounded border-input"
            />
            Mostrar transferências internas / faturas
          </label>
          </div>
        </CardContent>
      </Card>

      {/* Statement List (Day-Grouped Minimalist on Mobile, Clean Table on Desktop) */}
      <Card className="min-w-0 overflow-hidden">
        <CardContent className="p-0">
          {/* Mobile Day-Grouped Minimalist List */}
          <div className="md:hidden">
            {table.getRowModel().rows.length > 0 ? (
              (() => {
                const groups: Array<{
                  dayKey: string;
                  label: string;
                  rows: TransactionRow[];
                }> = [];
                for (const row of table.getRowModel().rows) {
                  const tx = row.original;
                  const dayKey = tx.dateIso.slice(0, 10);
                  const lastGroup = groups[groups.length - 1];
                  if (lastGroup && lastGroup.dayKey === dayKey) {
                    lastGroup.rows.push(tx);
                  } else {
                    groups.push({
                      dayKey,
                      label: formatDayGroupLabel(tx.dateIso),
                      rows: [tx],
                    });
                  }
                }

                return groups.map((group) => (
                  <div key={group.dayKey}>
                    <div className="border-y bg-secondary/40 px-4 py-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground first:border-t-0">
                      {group.label}
                    </div>
                    <div className="divide-y">
                      {group.rows.map((tx) => {
                        const isIncome = tx.type === TransactionType.INCOME;
                        const needsSpecification = isUnspecifiedPurchase(tx);
                        const method = detectPaymentMethod(
                          tx.rawDescription,
                          tx.description,
                          tx.accountType,
                        );

                        return (
                          <button
                            key={`m-${tx.id}`}
                            type="button"
                            onClick={() => openDetailDrawer(tx)}
                            className={cn(
                              "flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-150 active:bg-secondary/60",
                              tx.isInternalTransfer && "opacity-70",
                            )}
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-sm font-medium text-foreground">
                                  {tx.description}
                                </span>
                                {needsSpecification ? (
                                  <span
                                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                                    title="Precisa especificar"
                                  />
                                ) : null}
                              </div>
                              <div className="truncate text-xs text-muted-foreground">
                                {tx.institution} · {method.label}
                                {tx.isInternalTransfer ? " · Interna" : ""}
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              <div className="text-right">
                                <div
                                  className={cn(
                                    "whitespace-nowrap text-sm font-semibold tabular-nums",
                                    tx.isInternalTransfer
                                      ? "text-muted-foreground"
                                      : isIncome
                                        ? "text-emerald-500"
                                        : "text-rose-500",
                                  )}
                                >
                                  {isIncome ? "+" : "-"}
                                  {tx.pending ? "Pendente" : formatMoney(tx.amountBrl!)}
                                </div>
                                <div className="max-w-[110px] truncate text-[11px] text-muted-foreground">
                                  {tx.category}
                                </div>
                              </div>
                              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60" />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ));
              })()
            ) : (
              <div className="py-12 text-center text-xs text-muted-foreground">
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
                      tabIndex={0}
                      onKeyDown={(event) => {
                        if (event.currentTarget !== event.target || editingId === row.original.id) return;
                        if (event.key === "Enter" || event.key === " ") {
                          // Avoid activating the close button as focus enters the drawer.
                          event.preventDefault();
                          openDetailDrawer(row.original);
                        }
                      }}
                      onClick={(e) => {
                        const target = e.target as HTMLElement;
                        if (
                          editingId === row.original.id ||
                          target.closest("button, input, select, a")
                        ) {
                          return;
                        }
                        openDetailDrawer(row.original);
                      }}
                      className={cn(
                        "cursor-pointer transition-colors duration-150 hover:bg-secondary/40",
                        row.original.isInternalTransfer && "opacity-75",
                      )}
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
              {total} lançamento(s) • Página{" "}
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
                  onValueChange={v=>{setNewTxAccountId(v);setNewFx("");}}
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

                {accounts.find(a=>a.id===newTxAccountId)?.currency==="USD" && <label className="block text-xs">R$ por USD na data do gasto<Input type="number" step="any" min="0.000001" value={newFx} onChange={e=>setNewFx(e.target.value)} required/></label>}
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
              Revisar aplicação retroativa às transações existentes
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

      {/* Transaction Detail Drawer (Bottom Sheet on Mobile, Side Sheet on Desktop) */}
      {detailTx ? (
        <DetailDrawer title="Detalhes do lançamento" onClose={()=>{setDetailTx(null);setDetailEditing(false);}} restoreFocus={()=>detailFocus.current?.focus()}>
            <div className="flex items-start justify-between gap-3 border-b px-5 py-4">
              <div className="min-w-0 space-y-1">
                <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  {formatDateBr(detailTx.dateIso)} · {detailTx.institution} · {detailTx.source}
                  <br />Liquidação {detailTx.settled === null ? "pendente" : detailTx.settled+" "+detailTx.currency} {detailTx.original && " · Original "+detailTx.original}
                  {detailTx.rate && " · Câmbio "+detailTx.rate}
                </div>
                <div
                  className={cn(
                    "text-2xl font-semibold tabular-nums",
                    detailTx.isInternalTransfer
                      ? "text-muted-foreground"
                      : detailTx.type === TransactionType.INCOME
                        ? "text-emerald-500"
                        : "text-rose-500",
                  )}
                >
                  {detailTx.type === TransactionType.INCOME ? "+" : "-"}
                  {detailTx.pending ? "Pendente" : formatMoney(detailTx.amountBrl!)}
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0"
                onClick={() => {
                  setDetailTx(null);
                  setDetailEditing(false);
                }}
                aria-label="Fechar detalhes"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {detailTx.canComplete && <details>
                <summary className="cursor-pointer text-sm text-gold">Conferir liquidação e câmbio</summary>
                <form className="mt-3 space-y-2 text-sm" action={async data=>{
                  const ok=await completeSettlement({id:detailTx.id,version:detailTx.version,settled:data.get("settled"),fxDate:data.get("fxDate")||undefined,fxRate:data.get("fxRate")||undefined});
                  if(ok){setDetailTx(null);router.refresh();}else setFormError("Confira os valores e atualize o extrato.");
                }}>
                  <label>Liquidado em {detailTx.currency}<Input type="number" name="settled" min="0.01" step="0.01" defaultValue={detailTx.settled??""} required/></label>
                  {detailTx.currency==="USD" && <>
                    <label>Reais por dólar<Input type="number" min="0.000001" step="any" name="fxRate" required/></label>
                    <label>Data do câmbio<Input type="date" name="fxDate" defaultValue={detailTx.dateIso.slice(0,10)} required/></label>
                  </>}
                  <Button size="sm">Registrar conferência</Button>
                  {formError && <p role="alert">{formError}</p>}
                </form>
              </details>}
              {detailEditing ? (
                <form onSubmit={handleSaveDetailEdit} className="space-y-3">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground">
                      Descrição
                    </label>
                    <Input
                      value={editDescription}
                      onChange={(e) => setEditDescription(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground">
                      Categoria
                    </label>
                    <Input
                      value={editCategory}
                      onChange={(e) => setEditCategory(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground">
                      Recorrência
                    </label>
                    <Select
                      value={editRecurrence}
                      onValueChange={(v) =>
                        setEditRecurrence(v as RecurrenceType)
                      }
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
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground">
                      Explicação
                    </label>
                    <Input
                      value={editExplanation}
                      onChange={(e) => setEditExplanation(e.target.value)}
                    />
                  </div>
                  <div className="flex gap-2 pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="flex-1"
                      onClick={() => setDetailEditing(false)}
                    >
                      Cancelar
                    </Button>
                    <Button
                      type="submit"
                      className="flex-1"
                      disabled={isPending}
                    >
                      {isPending ? "Salvando..." : "Salvar alterações"}
                    </Button>
                  </div>
                </form>
              ) : (
                <>
                  <div className="space-y-1">
                    <div className="text-xs text-muted-foreground">
                      Descrição
                    </div>
                    <div className="text-sm font-medium">
                      {detailTx.description}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 rounded-xl border bg-secondary/35 p-3.5 text-xs">
                    <div>
                      <div className="text-muted-foreground">Conta</div>
                      <div className="mt-0.5 font-medium">
                        {detailTx.accountName}
                      </div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">Meio</div>
                      <div className="mt-0.5 font-medium">
                        {
                          detectPaymentMethod(
                            detailTx.rawDescription,
                            detailTx.description,
                            detailTx.accountType,
                          ).label
                        }
                      </div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">Categoria</div>
                      <div className="mt-0.5 font-medium">
                        {detailTx.category}
                      </div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">Recorrência</div>
                      <div className="mt-0.5 font-medium">
                        {RECURRENCE_LABELS[detailTx.recurrenceType]}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-xs text-muted-foreground">
                      Explicação / Contexto
                    </div>
                    <div className="rounded-xl border bg-secondary/35 p-3 text-xs leading-relaxed text-foreground">
                      {detailTx.explanation || "Sem explicação registrada."}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const target = detailTx;
                        setDetailTx(null);
                        openSpecifyDialog(target);
                      }}
                    >
                      <HelpCircle className="mr-1.5 h-3.5 w-3.5 text-sky-400" />
                      Especificar
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setDetailEditing(true)}
                    >
                      <Pencil className="mr-1.5 h-3.5 w-3.5" />
                      Editar
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const target = detailTx;
                        setDetailTx(null);
                        openRuleDialogFromTx(target);
                      }}
                    >
                      <Sparkles className="mr-1.5 h-3.5 w-3.5 text-gold" />
                      Criar Regra
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      disabled={isPending}
                      onClick={() => {
                        const id = detailTx.id;
                        setDetailTx(null);
                        handleDeleteTransaction(id);
                      }}
                    >
                      <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                      Excluir
                    </Button>
                  </div>
                </>
              )}
            </div>
        </DetailDrawer>
      ) : null}
    </div>
  );
}
