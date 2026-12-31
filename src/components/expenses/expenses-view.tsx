"use client";

import { upsertBudgetLimitAction } from "@/actions/rules";

import {
  AccountOwnership,
  AccountType,
  RecurrenceType,
  TransactionType,
} from "@prisma/client";
import {
  ArrowDownRight,
  ArrowUpRight,
  Briefcase,
  CalendarClock,
  CreditCard,
  Download,
  Filter,
  PiggyBank,
  Settings2,
  SlidersHorizontal,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { updateCreditCardBillingAction } from "@/actions/cards";
import { useCurrency } from "@/components/providers/currency-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RECHARTS_TOOLTIP_STYLE } from "@/lib/chart-theme";
import {
  ACCOUNT_OWNERSHIP_LABELS,
  detectPaymentMethod,
  formatDateBr,
  formatPercent,
  RECURRENCE_LABELS,
  triggerCsvDownload,
} from "@/lib/format";
import { cn } from "@/lib/utils";

export interface AccountProfileSummary {
  id: string;
  name: string;
  institution: string;
  type: AccountType;
  ownership: AccountOwnership;
  monthlyAllowanceBrl: number | null;
  currency: string;
}

export interface CreditCardAccountItem {
  id: string;
  name: string;
  institution: string;
  balance: number | null;
  limitBrl: number | null;
  creditLimit: number | null;
  closingDay: number | null;
  dueDay: number | null;
  currency: string;
  ownership: AccountOwnership;
  lastSyncIso: string | null;
}

export interface CashflowExpenseItem {
  id: string;
  accountId: string;
  accountName: string;
  institution: string;
  accountType: AccountType;
  accountOwnership: AccountOwnership;
  currency: string;
  dateIso: string;
  amountBrl: number;
  period: string;
  type: TransactionType;
  category: string;
  description: string;
  rawDescription: string;
  explanation: string;
  recurrenceType: RecurrenceType;
}

interface ExpensesViewProps {
  pending: number;
  budgets: {category:string;limit:number}[];
  accounts: AccountProfileSummary[];
  creditCards: CreditCardAccountItem[];
  transactions: CashflowExpenseItem[];
}

type PeriodFilter = "CURRENT_MONTH" | "LAST_30" | "LAST_90";
type OwnershipPreset = "ALL" | AccountOwnership;
type AccountFilterMode = "INCLUDE" | "EXCLUDE";

const CATEGORY_COLORS = [
  "#f43f5e",
  "#f59e0b",
  "#3b82f6",
  "#8b5cf6",
  "#10b981",
  "#06b6d4",
];

function isFixedExpense(recurrenceType: RecurrenceType): boolean {
  return (
    recurrenceType === RecurrenceType.MONTHLY_FIXED ||
    recurrenceType === RecurrenceType.SUBSCRIPTION
  );
}

function getDaysUntilDay(targetDay: number): number {
  const now = new Date();
  const todayUtc = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );

  const currentMonthLastDay = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const clampedThisMonth = Math.min(targetDay, currentMonthLastDay);

  let nextDate = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), clampedThisMonth),
  );
  if (nextDate < todayUtc) {
    const nextMonthLastDay = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 2, 0),
    ).getUTCDate();
    nextDate = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth() + 1,
        Math.min(targetDay, nextMonthLastDay),
      ),
    );
  }

  return Math.round(
    (nextDate.getTime() - todayUtc.getTime()) / (1000 * 60 * 60 * 24),
  );
}

function getCurrentCycleStart(closingDay: number | null): Date {
  const now = new Date();
  if (!closingDay) {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  }
  const todayDay = now.getUTCDate();
  if (todayDay > closingDay) {
    return new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), closingDay + 1),
    );
  }
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, closingDay + 1),
  );
}

export function ExpensesView({
  pending, budgets,
  accounts,
  creditCards,
  transactions,
}: ExpensesViewProps) {
  const router = useRouter();
  const { currency, convertFromBrl, formatMoney } = useCurrency();
  const [mounted, setMounted] = useState(false);
  const [period, setPeriod] = useState<PeriodFilter>("CURRENT_MONTH");
  const [selectedMonthKey, setSelectedMonthKey] = useState<string | null>(null);
  const [ownershipPreset, setOwnershipPreset] =
    useState<OwnershipPreset>("PERSONAL");
  const [accountFilterMode, setAccountFilterMode] =
    useState<AccountFilterMode>("INCLUDE");
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [breakdownView, setBreakdownView] = useState<
    "category" | "split" | "merchants"
  >("category");
  const [isPending, startTransition] = useTransition();

  // Card config modal state
  const [editingCard, setEditingCard] = useState<CreditCardAccountItem | null>(
    null,
  );
  const [closingDayInput, setClosingDayInput] = useState("");
  const [dueDayInput, setDueDayInput] = useState("");
  const [creditLimitInput, setCreditLimitInput] = useState("");
  const [budgetNotice,setBudgetNotice] = useState("");
  const [cardError, setCardError] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const periodFilteredTransactions = useMemo(() => {
    const now = new Date();
    const currentMonthKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;

    return transactions.filter((item) => {
      if (selectedMonthKey) {
        return item.period === selectedMonthKey;
      }
      if (period === "CURRENT_MONTH") {
        return item.period === currentMonthKey;
      }
      const d = new Date(item.dateIso);
      const diffDays = (now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24);
      return diffDays >= 0 && diffDays <= (period === "LAST_30" ? 30 : 90);
    });
  }, [transactions, period, selectedMonthKey]);

  const accountOwnershipMap = useMemo(
    () => new Map(accounts.map((acc) => [acc.id, acc.ownership])),
    [accounts],
  );

  // Compensation (Salary + Extra Income + Benefits) & Ownership Spending Breakdown
  const remunerationAndOwnership = useMemo(() => {
    let salaryIncomeBrl = 0;
    let extraIncomeBrl = 0;
    let otherOwnIncomeBrl = 0;
    let benefitIncomeBrl = 0;
    let thirdPartyIncomeBrl = 0;

    let personalExpenseBrl = 0;
    let benefitExpenseBrl = 0;
    let thirdPartyExpenseBrl = 0;

    const spentByAccountId = new Map<string, number>();

    for (const tx of periodFilteredTransactions) {
      if (tx.type === TransactionType.INCOME) {
        if (tx.accountOwnership === AccountOwnership.BENEFIT) {
          benefitIncomeBrl += tx.amountBrl;
        } else if (tx.accountOwnership === AccountOwnership.THIRD_PARTY) {
          thirdPartyIncomeBrl += tx.amountBrl;
        } else {
          const normCat = tx.category
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase();
          if (normCat.includes("salario") || normCat.includes("salary")) {
            salaryIncomeBrl += tx.amountBrl;
          } else if (
            normCat.includes("renda extra") ||
            normCat.includes("freela") ||
            normCat.includes("bonus")
          ) {
            extraIncomeBrl += tx.amountBrl;
          } else {
            otherOwnIncomeBrl += tx.amountBrl;
          }
        }
      } else {
        spentByAccountId.set(
          tx.accountId,
          (spentByAccountId.get(tx.accountId) ?? 0) + tx.amountBrl,
        );
        if (tx.accountOwnership === AccountOwnership.BENEFIT) {
          benefitExpenseBrl += tx.amountBrl;
        } else if (tx.accountOwnership === AccountOwnership.THIRD_PARTY) {
          thirdPartyExpenseBrl += tx.amountBrl;
        } else {
          personalExpenseBrl += tx.amountBrl;
        }
      }
    }

    const benefitAccounts = accounts
      .filter((acc) => acc.ownership === AccountOwnership.BENEFIT)
      .map((acc) => {
        const spentBrl = spentByAccountId.get(acc.id) ?? 0;
        const allowanceBrl = acc.monthlyAllowanceBrl ?? 0;
        const usedPct =
          allowanceBrl > 0 ? Math.min(100, (spentBrl / allowanceBrl) * 100) : 0;
        return {
          ...acc,
          spentBrl,
          allowanceBrl,
          remainingBrl: Math.max(0, allowanceBrl - spentBrl),
          usedPct,
        };
      });

    const configuredAllowancesBrl = benefitAccounts.reduce(
      (sum, acc) => sum + acc.allowanceBrl,
      0,
    );
    const effectiveBenefitsBrl =
      benefitIncomeBrl > 0 ? benefitIncomeBrl : configuredAllowancesBrl;

    const personalIncomeBrl = salaryIncomeBrl + extraIncomeBrl;

    return {
      salaryIncomeBrl,
      extraIncomeBrl,
      otherOwnIncomeBrl,
      personalIncomeBrl,
      benefitIncomeBrl,
      configuredAllowancesBrl,
      effectiveBenefitsBrl,
      totalCompensationBrl: personalIncomeBrl + effectiveBenefitsBrl,
      thirdPartyIncomeBrl,
      personalExpenseBrl,
      benefitExpenseBrl,
      thirdPartyExpenseBrl,
      benefitAccounts,
    };
  }, [periodFilteredTransactions, accounts]);

  // Dynamic account/card chips respecting ownershipPreset
  const accountOptions = useMemo(() => {
    const map = new Map<
      string,
      {
        accountId: string;
        label: string;
        ownership: AccountOwnership;
        expenseBrl: number;
        incomeBrl: number;
      }
    >();

    for (const tx of periodFilteredTransactions) {
      if (
        ownershipPreset !== "ALL" &&
        tx.accountOwnership !== ownershipPreset
      ) {
        continue;
      }
      const existing = map.get(tx.accountId) ?? {
        accountId: tx.accountId,
        label: `${tx.institution} • ${tx.accountName}`,
        ownership: tx.accountOwnership,
        expenseBrl: 0,
        incomeBrl: 0,
      };
      if (tx.type === TransactionType.INCOME) {
        existing.incomeBrl += tx.amountBrl;
      } else {
        existing.expenseBrl += tx.amountBrl;
      }
      map.set(tx.accountId, existing);
    }

    return Array.from(map.values()).sort(
      (a, b) => b.expenseBrl + b.incomeBrl - (a.expenseBrl + a.incomeBrl),
    );
  }, [periodFilteredTransactions, ownershipPreset]);

  const selectedSet = useMemo(
    () => new Set(selectedAccountIds),
    [selectedAccountIds],
  );

  const accountMatches = useMemo(() => {
    return (accountId: string, txOwnership?: AccountOwnership) => {
      const resolvedOwnership =
        txOwnership ??
        accountOwnershipMap.get(accountId) ??
        AccountOwnership.PERSONAL;

      if (ownershipPreset !== "ALL" && resolvedOwnership !== ownershipPreset) {
        return false;
      }
      if (selectedSet.size === 0) return true;
      const isSelected = selectedSet.has(accountId);
      return accountFilterMode === "INCLUDE" ? isSelected : !isSelected;
    };
  }, [
    accountOwnershipMap,
    ownershipPreset,
    selectedSet,
    accountFilterMode,
  ]);

  const filteredTransactions = useMemo(
    () =>
      periodFilteredTransactions.filter((item) =>
        accountMatches(item.accountId, item.accountOwnership),
      ),
    [periodFilteredTransactions, accountMatches],
  );

  const filteredExpenses = useMemo(
    () =>
      filteredTransactions.filter(
        (item) => item.type === TransactionType.EXPENSE,
      ),
    [filteredTransactions],
  );

  const filteredIncomes = useMemo(
    () =>
      filteredTransactions.filter(
        (item) => item.type === TransactionType.INCOME,
      ),
    [filteredTransactions],
  );

  const summary = useMemo(() => {
    let incomeBrl = 0;
    let fixedBrl = 0;
    let variableBrl = 0;
    const categoryMap = new Map<string, number>();
    const merchantMap = new Map<
      string,
      { valueBrl: number; category: string; count: number }
    >();

    for (const item of filteredIncomes) {
      incomeBrl += item.amountBrl;
    }

    for (const item of filteredExpenses) {
      if (isFixedExpense(item.recurrenceType)) {
        fixedBrl += item.amountBrl;
      } else {
        variableBrl += item.amountBrl;
      }
      categoryMap.set(
        item.category,
        (categoryMap.get(item.category) ?? 0) + item.amountBrl,
      );

      const merchantName = item.description.trim() || item.category;
      const existingMerchant = merchantMap.get(merchantName) ?? {
        valueBrl: 0,
        category: item.category,
        count: 0,
      };
      existingMerchant.valueBrl += item.amountBrl;
      existingMerchant.count += 1;
      merchantMap.set(merchantName, existingMerchant);
    }

    const totalExpenseBrl = fixedBrl + variableBrl;
    const netBalanceBrl = incomeBrl - totalExpenseBrl;
    const savingsRatePct =
      incomeBrl > 0 ? (netBalanceBrl / incomeBrl) * 100 : 0;
    const fixedPct =
      totalExpenseBrl > 0 ? (fixedBrl / totalExpenseBrl) * 100 : 0;
    const variablePct =
      totalExpenseBrl > 0 ? (variableBrl / totalExpenseBrl) * 100 : 0;

    const categoryData = Array.from(categoryMap.entries())
      .map(([name, valueBrl]) => ({
        name,
        valueBrl,
        value: Number(convertFromBrl(valueBrl).toFixed(2)),
      }))
      .sort((a, b) => b.valueBrl - a.valueBrl);

    const topMerchants = Array.from(merchantMap.entries())
      .map(([name, info]) => ({
        name,
        shortName: name.length > 22 ? `${name.slice(0, 20)}…` : name,
        valueBrl: info.valueBrl,
        value: Number(convertFromBrl(info.valueBrl).toFixed(2)),
        category: info.category,
        count: info.count,
      }))
      .sort((a, b) => b.valueBrl - a.valueBrl)
      .slice(0, 8);

    const splitData = [
      {
        name: "Gastos Fixos",
        valueBrl: fixedBrl,
        value: Number(convertFromBrl(fixedBrl).toFixed(2)),
      },
      {
        name: "Gastos Variáveis",
        valueBrl: variableBrl,
        value: Number(convertFromBrl(variableBrl).toFixed(2)),
      },
    ].filter((s) => s.valueBrl > 0);

    return {
      incomeBrl,
      totalExpenseBrl,
      netBalanceBrl,
      savingsRatePct,
      fixedBrl,
      variableBrl,
      fixedPct,
      variablePct,
      categoryData,
      topMerchants,
      splitData,
    };
  }, [filteredIncomes, filteredExpenses, convertFromBrl]);

  const monthlyCashflowData = useMemo(() => {
    const byMonth = new Map<
      string,
      {
        monthLabel: string;
        ReceitasBrl: number;
        DespesasBrl: number;
      }
    >();

    for (const item of transactions) {
      if (!accountMatches(item.accountId, item.accountOwnership)) {
        continue;
      }
      const key = item.period;
      const d = new Date(key + "-01T12:00:00Z");
      const existing = byMonth.get(key) ?? {
        monthLabel: d.toLocaleDateString("pt-BR", {
          timeZone: "UTC",
          month: "short",
          year: "2-digit",
        }),
        ReceitasBrl: 0,
        DespesasBrl: 0,
      };

      if (item.type === TransactionType.INCOME) {
        existing.ReceitasBrl += item.amountBrl;
      } else {
        existing.DespesasBrl += item.amountBrl;
      }
      byMonth.set(key, existing);
    }

    return Array.from(byMonth.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-6)
      .map(([monthKey, val]) => ({
        monthKey,
        monthLabel: val.monthLabel,
        Receitas: Number(convertFromBrl(val.ReceitasBrl).toFixed(2)),
        Despesas: Number(convertFromBrl(val.DespesasBrl).toFixed(2)),
      }));
  }, [transactions, accountMatches, convertFromBrl]);

  const enrichedCards = useMemo(() => {
    const expenseOnly = transactions.filter(
      (t) => t.type === TransactionType.EXPENSE,
    );

    return creditCards
      .filter((card) => accountMatches(card.id, card.ownership))
      .map((card) => {
        const cycleStart = getCurrentCycleStart(card.closingDay);
        const cycleSum = expenseOnly
          .filter(
            (e) => e.accountId === card.id && new Date(e.dateIso) >= cycleStart,
          )
          .reduce((sum, e) => sum + e.amountBrl, 0);

        const openInvoiceBrl = card.balance === null ? null : Math.max(0,card.balance);
        const daysToClose =
          card.closingDay !== null ? getDaysUntilDay(card.closingDay) : null;
        const limitUsagePct =
          card.limitBrl && card.limitBrl > 0 && openInvoiceBrl !== null
            ? Math.min(100, (openInvoiceBrl / card.limitBrl) * 100)
            : null;

        return {
          ...card,
          openInvoiceBrl, cycleSum,
          daysToClose,
          limitUsagePct,
        };
      });
  }, [creditCards, transactions, accountMatches]);

  const totalOpenInvoicesBrl = useMemo(
    () => enrichedCards.some(c=>c.openInvoiceBrl===null) ? null : enrichedCards.reduce((sum, c) => sum + (c.openInvoiceBrl ?? 0), 0),
    [enrichedCards],
  );

  function toggleAccountChip(accountId: string) {
    setSelectedAccountIds((prev) =>
      prev.includes(accountId)
        ? prev.filter((id) => id !== accountId)
        : [...prev, accountId],
    );
  }

  function handleExportCsv() {
    const labelSuffix =
      selectedMonthKey ?? period.toLowerCase().replace("_", "-");
    triggerCsvDownload(
      `fluxo-gastos-${labelSuffix}.csv`,
      [
        "Data",
        "Instituição",
        "Conta",
        "Titularidade",
        "Tipo",
        "Descrição",
        "Categoria",
        "Recorrência",
        "Valor (BRL)",
        "Explicação",
      ],
      filteredTransactions.map((tx) => [
        formatDateBr(tx.dateIso),
        tx.institution,
        tx.accountName,
        ACCOUNT_OWNERSHIP_LABELS[tx.accountOwnership],
        tx.type === TransactionType.INCOME ? "Receita" : "Despesa",
        tx.description,
        tx.category,
        RECURRENCE_LABELS[tx.recurrenceType],
        tx.amountBrl.toFixed(2).replace(".", ","),
        tx.explanation,
      ]),
    );
  }

  function openCardModal(card: CreditCardAccountItem) {
    setEditingCard(card);
    setClosingDayInput(card.closingDay !== null ? String(card.closingDay) : "");
    setDueDayInput(card.dueDay !== null ? String(card.dueDay) : "");
    setCreditLimitInput(
      card.creditLimit !== null ? String(card.creditLimit) : "",
    );
    setCardError(null);
  }

  function handleSaveCardBilling(e: React.FormEvent) {
    e.preventDefault();
    if (!editingCard) return;
    setCardError(null);

    startTransition(async () => {
      try {
        await updateCreditCardBillingAction({
          accountId: editingCard.id,
          closingDay: closingDayInput ? Number(closingDayInput) : null,
          dueDay: dueDayInput ? Number(dueDayInput) : null,
          creditLimit: creditLimitInput ? Number(creditLimitInput) : null,
        });
        setEditingCard(null);
        router.refresh();
      } catch (err) {
        setCardError(
          err instanceof Error
            ? err.message
            : "Erro ao salvar configuração do cartão.",
        );
      }
    });
  }

  function renderTransactionsTable(rows: CashflowExpenseItem[]) {
    return (
      <Card className="min-w-0 overflow-hidden">
        <CardContent className="p-0">
          {/* Mobile Native Cards */}
          <div className="divide-y md:hidden">
            {rows.length > 0 ? (
              rows.map((tx) => {
                const isIncome = tx.type === TransactionType.INCOME;
                const fixed = !isIncome && isFixedExpense(tx.recurrenceType);
                const method = detectPaymentMethod(
                  tx.rawDescription,
                  tx.description,
                  tx.accountType,
                );
                return (
                  <div key={`m-${tx.id}`} className="space-y-1.5 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">
                          {tx.description}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span>{formatDateBr(tx.dateIso)}</span>
                          <span>•</span>
                          <span className="truncate">
                            {tx.institution} · {tx.accountName}
                          </span>
                        </div>
                      </div>
                      <div
                        className={cn(
                          "shrink-0 whitespace-nowrap text-right text-sm font-semibold",
                          isIncome ? "text-emerald-600" : "text-rose-600",
                        )}
                      >
                        {isIncome ? "+" : "-"}
                        {formatMoney(tx.amountBrl)}
                      </div>
                    </div>

                    {tx.explanation ? (
                      <p className="line-clamp-2 text-xs text-muted-foreground">
                        {tx.explanation}
                      </p>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <Badge variant="outline" className="text-[10px]">
                        {tx.category}
                      </Badge>
                      <Badge variant="outline" className="text-[10px]">
                        {method.label}
                      </Badge>
                      {isIncome ? (
                        <Badge className="bg-emerald-600/15 text-[10px] text-emerald-700 hover:bg-emerald-600/20 dark:text-emerald-400">
                          Entrada
                        </Badge>
                      ) : (
                        <Badge
                          variant={fixed ? "secondary" : "outline"}
                          className="text-[10px]"
                        >
                          {fixed
                            ? RECURRENCE_LABELS[tx.recurrenceType]
                            : "Variável"}
                        </Badge>
                      )}
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="py-8 text-center text-xs text-muted-foreground">
                Nenhuma movimentação encontrada neste recorte.
              </div>
            )}
          </div>

          <div className="hidden overflow-x-auto md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Data</TableHead>
                  <TableHead>Conta & Meio</TableHead>
                  <TableHead>O que foi</TableHead>
                  <TableHead>Categoria</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length > 0 ? (
                  rows.map((tx) => {
                    const isIncome = tx.type === TransactionType.INCOME;
                    const fixed = !isIncome && isFixedExpense(tx.recurrenceType);
                    const method = detectPaymentMethod(
                      tx.rawDescription,
                      tx.description,
                      tx.accountType,
                    );
                    return (
                      <TableRow key={tx.id}>
                        <TableCell className="whitespace-nowrap text-xs sm:text-sm">
                          {formatDateBr(tx.dateIso)}
                        </TableCell>
                        <TableCell>
                          <div className="text-xs font-medium">
                            {tx.institution}
                          </div>
                          <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                            <span>{tx.accountName}</span>
                            <Badge variant="outline" className="text-[10px]">
                              {method.label}
                            </Badge>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="text-sm font-medium">
                            {tx.description}
                          </div>
                          <div className="max-w-xs truncate text-xs text-muted-foreground">
                            {tx.explanation}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline">{tx.category}</Badge>
                        </TableCell>
                        <TableCell>
                          {isIncome ? (
                            <Badge className="bg-emerald-600/15 text-emerald-700 hover:bg-emerald-600/20 dark:text-emerald-400">
                              Entrada
                            </Badge>
                          ) : (
                            <Badge variant={fixed ? "secondary" : "outline"}>
                              {fixed
                                ? RECURRENCE_LABELS[tx.recurrenceType]
                                : "Variável"}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell
                          className={cn(
                            "whitespace-nowrap text-right font-semibold",
                            isIncome ? "text-emerald-600" : "text-rose-600",
                          )}
                        >
                          {isIncome ? "+" : "-"}
                          {formatMoney(tx.amountBrl)}
                        </TableCell>
                      </TableRow>
                    );
                  })
                ) : (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="py-8 text-center text-sm text-muted-foreground"
                    >
                      Nenhuma movimentação encontrada neste recorte.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    );
  }

  const selectedMonthLabel = selectedMonthKey
    ? monthlyCashflowData.find((m) => m.monthKey === selectedMonthKey)
        ?.monthLabel ?? selectedMonthKey
    : null;

  return (
    <div className="space-y-6">
      {/* Header & Actions */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Fluxo de Caixa, Gastos & Benefícios
          </h1>
          <p className="text-sm text-muted-foreground">
            Competência em UTC. Salários e benefícios a partir do dia 25 entram no mês seguinte. Os filtros de dias usam a data de caixa.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedMonthLabel ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setSelectedMonthKey(null)}
            >
              Mês: {selectedMonthLabel} ✕
            </Button>
          ) : null}

          <Tabs
            value={selectedMonthKey ? "" : period}
            onValueChange={(v) => {
              if (!v) return;
              setSelectedMonthKey(null);
              setPeriod(v as PeriodFilter);
            }}
          >
            <TabsList>
              <TabsTrigger value="CURRENT_MONTH">Mês atual</TabsTrigger>
              <TabsTrigger value="LAST_30">30 dias</TabsTrigger>
              <TabsTrigger value="LAST_90">90 dias</TabsTrigger>
            </TabsList>
          </Tabs>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleExportCsv}
            disabled={filteredTransactions.length === 0}
          >
            <Download className="mr-1.5 h-3.5 w-3.5" />
            Exportar CSV
          </Button>
        </div>
      </div>

      {pending > 0 && <p role="status" className="text-sm">Visão parcial. Há {pending} {pending === 1 ? "lançamento pendente" : "lançamentos pendentes"} de confirmação ou conversão na janela consultada.</p>}
      {/* 4 Unified KPIs (2x2 on mobile, 4 cols on xl) */}
      <section className="grid min-[360px]:grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between px-3.5 pb-1.5 sm:px-5">
            <CardDescription className="text-xs">Receitas</CardDescription>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-emerald-500" />
          </CardHeader>
          <CardContent className="px-3.5 sm:px-5">
            <div className="text-lg font-semibold tabular-nums text-emerald-500 sm:text-2xl">
              {formatMoney(summary.incomeBrl)}
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground sm:text-xs">
              {filteredIncomes.length} entrada(s)
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between px-3.5 pb-1.5 sm:px-5">
            <CardDescription className="text-xs">Despesas</CardDescription>
            <ArrowDownRight className="h-4 w-4 shrink-0 text-rose-500" />
          </CardHeader>
          <CardContent className="px-3.5 sm:px-5">
            <div className="text-lg font-semibold tabular-nums text-rose-500 sm:text-2xl">
              {formatMoney(summary.totalExpenseBrl)}
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground sm:text-xs">
              {formatPercent(summary.fixedPct)} fixos •{" "}
              {formatPercent(summary.variablePct)} var.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between px-3.5 pb-1.5 sm:px-5">
            <CardDescription className="text-xs">Saldo Líquido</CardDescription>
            <PiggyBank className="h-4 w-4 shrink-0 text-gold" />
          </CardHeader>
          <CardContent className="px-3.5 sm:px-5">
            <div
              className={cn(
                "text-lg font-semibold tabular-nums sm:text-2xl",
                summary.netBalanceBrl >= 0
                  ? "text-emerald-500"
                  : "text-rose-500",
              )}
            >
              {formatMoney(summary.netBalanceBrl)}
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground sm:text-xs">
              Poupança: {summary.incomeBrl > 0 ? formatPercent(summary.savingsRatePct) : "—"}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between px-3.5 pb-1.5 sm:px-5">
            <CardDescription className="text-xs">Faturas Abertas</CardDescription>
            <CreditCard className="h-4 w-4 shrink-0 text-sky-400" />
          </CardHeader>
          <CardContent className="px-3.5 sm:px-5">
            <div className="text-lg font-semibold tabular-nums sm:text-2xl">
              {totalOpenInvoicesBrl === null ? "Indisponível" : formatMoney(totalOpenInvoicesBrl)}
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground sm:text-xs">
              {enrichedCards.length} cartão(ões)
            </p>
          </CardContent>
        </Card>
      </section>

      {period === "CURRENT_MONTH" && !selectedMonthKey && ownershipPreset === "PERSONAL" && !selectedAccountIds.length &&
      <details className="rounded-xl border bg-card p-4">
        <summary className="cursor-pointer text-sm font-medium">Orçamentos por categoria · editar limites em reais</summary>
        <div className="mt-3 divide-y">
          {Array.from(new Set([...summary.categoryData.map(x=>x.name),...budgets.map(x=>x.category)])).map(category=>{
            const limit = budgets.find(x=>x.category===category)?.limit;
            const spent = summary.categoryData.find(x=>x.name===category)?.valueBrl ?? 0;
            return <form key={category} className="flex flex-wrap items-center gap-2 py-2 text-sm" action={async data=>{
              try {await upsertBudgetLimitAction({category,monthlyLimit:Number(data.get("limit"))});setBudgetNotice("Limite salvo.");router.refresh();}
              catch {setBudgetNotice("Confira o limite e tente novamente.");}
            }}>
              <a className="mr-auto text-gold hover:underline" href={`/transacoes?personal=1&type=EXPENSE&month=${new Date().toISOString().slice(0,7)}&category=${encodeURIComponent(category)}`}>{category} · {formatMoney(spent)} {limit ? `(${formatPercent(100*spent/limit)})` : ""}</a>
              <Input aria-label={`Limite em reais de ${category}`} className="w-28" name="limit" type="number" required step="0.01" min="0.01" defaultValue={limit} />
              <Button size="sm">Salvar</Button>
            </form>;
          })}
          <p role="status" className="text-xs">{budgetNotice}</p>
        </div>
      </details>}
      {/* Two-level Filter Bar: Ownership Presets + Fine Account Chips */}
      <Card>
        <CardContent className="space-y-3 p-3.5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                Titularidade:
              </span>
              <Tabs
                value={ownershipPreset}
                onValueChange={(v) => {
                  setOwnershipPreset(v as OwnershipPreset);
                  setSelectedAccountIds([]);
                }}
                className="w-full sm:w-auto"
              >
                <TabsList className="grid h-auto w-full grid-cols-2 gap-1 sm:inline-flex sm:w-fit">
                  <TabsTrigger value="ALL" className="text-xs sm:text-sm">
                    Tudo
                  </TabsTrigger>
                  <TabsTrigger
                    value={AccountOwnership.PERSONAL}
                    className="text-xs sm:text-sm"
                  >
                    Meu Dinheiro
                  </TabsTrigger>
                  <TabsTrigger
                    value={AccountOwnership.BENEFIT}
                    className="text-xs sm:text-sm"
                  >
                    Benefícios (VR/VA)
                  </TabsTrigger>
                  <TabsTrigger
                    value={AccountOwnership.THIRD_PARTY}
                    className="text-xs sm:text-sm"
                  >
                    Terceiros / Adicional
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>
                Meu bolso:{" "}
                <strong className="text-foreground">
                  {formatMoney(remunerationAndOwnership.personalExpenseBrl)}
                </strong>
              </span>
              <span>•</span>
              <span>
                Benefícios:{" "}
                <strong className="text-foreground">
                  {formatMoney(remunerationAndOwnership.benefitExpenseBrl)}
                </strong>
              </span>
              <span>•</span>
              <span>
                Terceiros:{" "}
                <strong className="text-foreground">
                  {formatMoney(remunerationAndOwnership.thirdPartyExpenseBrl)}
                </strong>
              </span>
              <Button asChild size="sm" variant="ghost" className="h-7 px-2">
                <Link href="/regras">
                  <SlidersHorizontal className="mr-1 h-3 w-3" />
                  Configurar contas
                </Link>
              </Button>
            </div>
          </div>

          <div className="border-t pt-2.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium">
                <Filter className="h-3.5 w-3.5 text-muted-foreground" />
                <span>Isolar ou excluir conta / cartão:</span>
                <div className="inline-flex rounded-md border bg-muted p-0.5">
                  <button
                    type="button"
                    onClick={() => setAccountFilterMode("INCLUDE")}
                    className={cn(
                      "rounded px-2 py-0.5 text-[11px] font-medium transition-colors",
                      accountFilterMode === "INCLUDE"
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Incluir selecionadas
                  </button>
                  <button
                    type="button"
                    onClick={() => setAccountFilterMode("EXCLUDE")}
                    className={cn(
                      "rounded px-2 py-0.5 text-[11px] font-medium transition-colors",
                      accountFilterMode === "EXCLUDE"
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Excluir selecionadas
                  </button>
                </div>
              </div>

              {selectedAccountIds.length > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => setSelectedAccountIds([])}
                >
                  Limpar seleção ({accountOptions.length})
                </Button>
              ) : null}
            </div>

            {accountOptions.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {accountOptions.map((opt) => {
                  const isSelected = selectedSet.has(opt.accountId);
                  return (
                    <button
                      key={opt.accountId}
                      type="button"
                      onClick={() => toggleAccountChip(opt.accountId)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors",
                        isSelected
                          ? accountFilterMode === "INCLUDE"
                            ? "border-emerald-600 bg-emerald-600/15 font-medium text-emerald-700 dark:text-emerald-300"
                            : "border-rose-500 bg-rose-500/15 font-medium text-rose-700 line-through dark:text-rose-300"
                          : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      <span>{opt.label}</span>
                      {opt.expenseBrl > 0 ? (
                        <span className="text-[10px] opacity-75">
                          ({formatMoney(opt.expenseBrl)})
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Nenhuma conta com movimentação neste filtro.
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Salary + Benefits Compensation Card */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Briefcase className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            Remuneração Total (Salário + Benefícios)
          </CardTitle>
          <CardDescription>
            Soma de transações categorizadas como{" "}
            <strong className="text-foreground">Salário</strong> ou{" "}
            <strong className="text-foreground">Renda Extra</strong> com
            benefícios configurados (VR/VA), ignorando Pix avulsos e reembolsos.
            Salários e benefícios recebidos a partir do dia 25 contam para a
            competência do mês seguinte.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border bg-secondary/35 p-3.5">
              <div className="text-xs text-muted-foreground">
                Salário + Renda Extra
              </div>
              <div className="mt-1 text-xl font-semibold tabular-nums text-emerald-500">
                {formatMoney(remunerationAndOwnership.personalIncomeBrl)}
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {remunerationAndOwnership.extraIncomeBrl > 0
                  ? `Salário: ${formatMoney(remunerationAndOwnership.salaryIncomeBrl)} • Extra: ${formatMoney(remunerationAndOwnership.extraIncomeBrl)}`
                  : 'Filtra categorias "Salário" e "Renda Extra"'}
              </p>
              {remunerationAndOwnership.otherOwnIncomeBrl > 0 ? (
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  + {formatMoney(remunerationAndOwnership.otherOwnIncomeBrl)} em
                  Pix/reembolsos ignorados
                </p>
              ) : null}
            </div>

            <div className="rounded-xl border bg-secondary/35 p-3.5">
              <div className="text-xs text-muted-foreground">
                Benefícios (VR / VA)
              </div>
              <div className="mt-1 text-xl font-semibold tabular-nums text-sky-400">
                {formatMoney(remunerationAndOwnership.effectiveBenefitsBrl)}
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {remunerationAndOwnership.benefitIncomeBrl > 0
                  ? "Baseado em entradas lançadas"
                  : remunerationAndOwnership.configuredAllowancesBrl > 0
                    ? "Baseado na cota mensal configurada"
                    : "Configure a cota em Configurações"}
              </p>
            </div>

            <div className="rounded-xl border border-gold/30 bg-gold/5 p-3.5">
              <div className="text-xs text-muted-foreground">
                Pacote Mensal Total
              </div>
              <div className="mt-1 text-xl font-semibold tabular-nums">
                {formatMoney(remunerationAndOwnership.totalCompensationBrl)}
              </div>
            </div>
          </div>

          {remunerationAndOwnership.benefitAccounts.length > 0 ? (
            <div className="grid gap-3 md:grid-cols-2">
              {remunerationAndOwnership.benefitAccounts.map((acc) => (
                <div key={acc.id} className="space-y-1.5 rounded-lg border p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold">
                      {acc.institution} • {acc.name}
                    </span>
                    {acc.allowanceBrl > 0 ? (
                      <span className="text-muted-foreground">
                        {formatMoney(acc.spentBrl)} /{" "}
                        {formatMoney(acc.allowanceBrl)}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">
                        Gasto: {formatMoney(acc.spentBrl)}
                      </span>
                    )}
                  </div>
                  {acc.allowanceBrl > 0 ? (
                    <>
                      <Progress value={acc.usedPct} className="h-2" />
                      <div className="flex justify-between text-[11px] text-muted-foreground">
                        <span>{acc.usedPct.toFixed(0)}% da cota usada</span>
                        <span>
                          Restante est.: {formatMoney(acc.remainingBrl)}
                        </span>
                      </div>
                    </>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Rich Primary Charts Section (no hiding behind extra clicks) */}
      <section className="grid gap-6 lg:grid-cols-2">
        <Card className="min-w-0 overflow-hidden lg:col-span-2">
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-base">
                Receita vs. Despesa Mensal
              </CardTitle>
              <CardDescription>
                Clique em uma barra ou no mês abaixo para filtrar todo o painel
                por aquele mês ({currency}).
              </CardDescription>
            </div>
            {monthlyCashflowData.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {monthlyCashflowData.map((m) => {
                  const isActive = selectedMonthKey === m.monthKey;
                  return (
                    <Button
                      key={m.monthKey}
                      type="button"
                      size="sm"
                      variant={isActive ? "default" : "outline"}
                      onClick={() =>
                        setSelectedMonthKey(isActive ? null : m.monthKey)
                      }
                    >
                      {m.monthLabel}
                    </Button>
                  );
                })}
              </div>
            ) : null}
          </CardHeader>
          <CardContent className="px-2 sm:px-6">
            <div className="h-64 w-full min-w-0 sm:h-72">
              {mounted && monthlyCashflowData.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={monthlyCashflowData}
                    margin={{ left: 0, right: 8, top: 8, bottom: 0 }}
                    className="cursor-pointer"
                    onClick={(state) => {
                      const label = state?.activeLabel;
                      if (!label) return;
                      const match = monthlyCashflowData.find(
                        (m) => m.monthLabel === String(label),
                      );
                      if (match) {
                        setSelectedMonthKey((prev) =>
                          prev === match.monthKey ? null : match.monthKey,
                        );
                      }
                    }}
                  >
                    <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                    <XAxis
                      dataKey="monthLabel"
                      tick={{ fontSize: 10 }}
                      interval={0}
                    />
                    <YAxis
                      tick={{ fontSize: 10 }}
                      width={42}
                      tickFormatter={(v) =>
                        Number(v) >= 1000
                          ? `${(Number(v) / 1000).toFixed(Number(v) % 1000 === 0 ? 0 : 1)}k`
                          : String(v)
                      }
                    />
                    <Tooltip
                      {...RECHARTS_TOOLTIP_STYLE}
                      formatter={(value) =>
                        formatMoney(Number(value ?? 0), currency)
                      }
                    />
                    <Legend />
                    <Bar
                      dataKey="Receitas"
                      fill="#10b981"
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey="Despesas"
                      fill="#f43f5e"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                  Sem histórico mensal suficiente.
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Unified Switchable Breakdown Card (replaces 3 heavy stacked charts) */}
        <Card className="min-w-0 overflow-hidden lg:col-span-2">
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-base">Raio-X dos Gastos</CardTitle>
              <CardDescription>
                Alterne entre categorias, fixos vs. variáveis e estabelecimentos
                no recorte atual ({currency}).
              </CardDescription>
            </div>
            <div className="inline-flex w-full rounded-lg border bg-secondary/60 p-0.5 sm:w-auto">
              {(
                [
                  { key: "category", label: "Categorias" },
                  { key: "split", label: "Fixo vs. Var." },
                  { key: "merchants", label: "Estabelecimentos" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setBreakdownView(tab.key)}
                  className={cn(
                    "flex-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 sm:flex-none",
                    breakdownView === tab.key
                      ? "bg-card text-gold shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </CardHeader>

          <CardContent className="px-3 sm:px-6">
            {breakdownView === "category" ? (
              <div className="h-64 w-full min-w-0">
                {mounted && summary.categoryData.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={summary.categoryData}
                      layout="vertical"
                      margin={{ left: 0, right: 12 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" opacity={0.08} />
                      <XAxis
                        type="number"
                        tick={{ fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v) =>
                          Number(v) >= 1000
                            ? `${(Number(v) / 1000).toFixed(1)}k`
                            : String(v)
                        }
                      />
                      <YAxis
                        type="category"
                        dataKey="name"
                        width={92}
                        tick={{ fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        {...RECHARTS_TOOLTIP_STYLE}
                        formatter={(value) =>
                          formatMoney(Number(value ?? 0), currency)
                        }
                      />
                      <Bar dataKey="value" name="Gasto" radius={[0, 4, 4, 0]}>
                        {summary.categoryData.map((item, idx) => (
                          <Cell
                            key={item.name}
                            fill={CATEGORY_COLORS[idx % CATEGORY_COLORS.length]}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                    Sem despesas neste período.
                  </div>
                )}
              </div>
            ) : breakdownView === "split" ? (
              <div className="h-64 w-full min-w-0">
                {mounted && summary.splitData.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={summary.splitData}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={54}
                        outerRadius={86}
                        paddingAngle={3}
                      >
                        <Cell fill="#D8B66B" />
                        <Cell fill="#38bdf8" />
                      </Pie>
                      <Tooltip
                        {...RECHARTS_TOOLTIP_STYLE}
                        formatter={(value) =>
                          formatMoney(Number(value ?? 0), currency)
                        }
                      />
                      <Legend />
                    </PieChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                    Sem despesas para exibir.
                  </div>
                )}
              </div>
            ) : (
              <div className="grid gap-6 lg:grid-cols-2">
                <div className="h-64 w-full min-w-0">
                  {mounted && summary.topMerchants.length > 0 ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={summary.topMerchants}
                        layout="vertical"
                        margin={{ left: 0, right: 12 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" opacity={0.08} />
                        <XAxis
                          type="number"
                          tick={{ fontSize: 10 }}
                          axisLine={false}
                          tickLine={false}
                          tickFormatter={(v) =>
                            Number(v) >= 1000
                              ? `${(Number(v) / 1000).toFixed(1)}k`
                              : String(v)
                          }
                        />
                        <YAxis
                          type="category"
                          dataKey="shortName"
                          width={96}
                          tick={{ fontSize: 10 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          {...RECHARTS_TOOLTIP_STYLE}
                          formatter={(value) =>
                            formatMoney(Number(value ?? 0), currency)
                          }
                        />
                        <Bar
                          dataKey="value"
                          name="Total gasto"
                          fill="#fb7185"
                          radius={[0, 4, 4, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                      Sem despesas neste período.
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  {summary.topMerchants.length > 0 ? (
                    summary.topMerchants.map((item) => (
                      <div
                        key={item.name}
                        className="flex items-center justify-between gap-2 rounded-lg border bg-secondary/25 px-3 py-2 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate font-medium">
                            {item.name}
                          </span>
                          <Badge variant="outline" className="text-[10px]">
                            {item.category}
                          </Badge>
                          <span className="shrink-0 text-muted-foreground">
                            ({item.count}x)
                          </span>
                        </div>
                        <span className="shrink-0 font-semibold tabular-nums text-rose-500">
                          {formatMoney(item.valueBrl)}
                        </span>
                      </div>
                    ))
                  ) : (
                    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                      Nenhum estabelecimento registrado.
                    </div>
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </section>

      {/* Credit Cards & Open Invoices */}
      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">
            Cartões de Crédito & Faturas Abertas
          </h2>
          <p className="text-sm text-muted-foreground">
            Fatura informada, dia de fechamento, vencimento e titularidade.
          </p>
        </div>

        {enrichedCards.length > 0 ? (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {enrichedCards.map((card) => (
              <Card key={card.id}>
                <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <CreditCard className="h-4 w-4 text-violet-600" />
                      <CardTitle className="text-base">
                        {card.institution}
                      </CardTitle>
                    </div>
                    <CardDescription>
                      {card.name} • {ACCOUNT_OWNERSHIP_LABELS[card.ownership]}
                    </CardDescription>
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => openCardModal(card)}
                  >
                    <Settings2 className="mr-1.5 h-3.5 w-3.5" />
                    Configurar
                  </Button>
                </CardHeader>

                <CardContent className="space-y-3">
                  <div>
                    <div className="text-xs text-muted-foreground">
                      Fatura informada · compras no ciclo estimado {formatMoney(card.cycleSum)}
                    </div>
                    <div className="text-2xl font-bold">
                      {card.openInvoiceBrl === null ? "Indisponível" : formatMoney(card.openInvoiceBrl)}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Badge variant="outline" className="gap-1">
                      <CalendarClock className="h-3 w-3" />
                      {card.closingDay !== null
                        ? card.daysToClose === 0
                          ? `Fecha hoje (dia ${card.closingDay})`
                          : `Fecha dia ${card.closingDay} (em ${card.daysToClose} dia${card.daysToClose === 1 ? "" : "s"})`
                        : "Fechamento não definido"}
                    </Badge>
                    {card.dueDay !== null ? (
                      <Badge variant="secondary">
                        Vence dia {card.dueDay}
                      </Badge>
                    ) : null}
                  </div>

                  {card.limitUsagePct !== null && card.creditLimit !== null ? (
                    <div className="space-y-1">
                      <Progress
                        value={card.limitUsagePct ?? 0}
                        className="h-2"
                      />
                      <div className="flex justify-between text-[11px] text-muted-foreground">
                        <span>
                          Uso: {(card.limitUsagePct ?? 0).toFixed(0)}%
                        </span>
                        <span>
                          Limite: {formatMoney(card.creditLimit, card.currency)}
                        </span>
                      </div>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            ))}
          </div>
        ) : (
          <Card>
            <CardContent className="py-6 text-center text-sm text-muted-foreground">
              Nenhum cartão de crédito exibido no filtro atual.
            </CardContent>
          </Card>
        )}
      </section>

      {/* Detailed Ledger Tabs */}
      <Tabs defaultValue="all" className="space-y-4">
        <TabsList className="flex h-auto w-full flex-wrap justify-start gap-1">
          <TabsTrigger value="all">
            Todas ({filteredTransactions.length})
          </TabsTrigger>
          <TabsTrigger value="incomes">
            Receitas ({filteredIncomes.length})
          </TabsTrigger>
          <TabsTrigger value="fixed">
            Fixos (
            {
              filteredExpenses.filter((e) => isFixedExpense(e.recurrenceType))
                .length
            }
            )
          </TabsTrigger>
          <TabsTrigger value="variable">
            Variáveis (
            {
              filteredExpenses.filter((e) => !isFixedExpense(e.recurrenceType))
                .length
            }
            )
          </TabsTrigger>
          <TabsTrigger value="cards">
            Cartões (
            {
              filteredExpenses.filter(
                (e) => e.accountType === AccountType.CREDIT_CARD,
              ).length
            }
            )
          </TabsTrigger>
        </TabsList>

        <TabsContent value="all">
          {renderTransactionsTable(filteredTransactions)}
        </TabsContent>
        <TabsContent value="incomes">
          {renderTransactionsTable(filteredIncomes)}
        </TabsContent>
        <TabsContent value="fixed">
          {renderTransactionsTable(
            filteredExpenses.filter((e) => isFixedExpense(e.recurrenceType)),
          )}
        </TabsContent>
        <TabsContent value="variable">
          {renderTransactionsTable(
            filteredExpenses.filter((e) => !isFixedExpense(e.recurrenceType)),
          )}
        </TabsContent>
        <TabsContent value="cards">
          {renderTransactionsTable(
            filteredExpenses.filter(
              (e) => e.accountType === AccountType.CREDIT_CARD,
            ),
          )}
        </TabsContent>
      </Tabs>

      {/* Card Billing Configuration Dialog */}
      <Dialog
        open={Boolean(editingCard)}
        onOpenChange={(open) => {
          if (!open) setEditingCard(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Configurar Cartão & Fatura</DialogTitle>
            <DialogDescription>
              Defina o dia de fechamento, vencimento e limite do cartão{" "}
              {editingCard?.institution} ({editingCard?.name}).
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveCardBilling} className="space-y-3">
            {cardError ? (
              <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {cardError}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium">
                  Dia de fechamento (1–31)
                </label>
                <Input
                  type="number"
                  min={1}
                  max={31}
                  value={closingDayInput}
                  onChange={(e) => setClosingDayInput(e.target.value)}
                  placeholder="Ex: 10"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium">
                  Dia de vencimento (1–31)
                </label>
                <Input
                  type="number"
                  min={1}
                  max={31}
                  value={dueDayInput}
                  onChange={(e) => setDueDayInput(e.target.value)}
                  placeholder="Ex: 17"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium">
                Limite do cartão (R$, opcional)
              </label>
              <Input
                type="number"
                step="0.01"
                min={0}
                value={creditLimitInput}
                onChange={(e) => setCreditLimitInput(e.target.value)}
                placeholder="Ex: 5000.00"
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditingCard(null)}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "Salvando..." : "Salvar"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
