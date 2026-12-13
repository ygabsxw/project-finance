"use client";

import { AccountType, RecurrenceType } from "@prisma/client";
import {
  CalendarClock,
  CreditCard,
  Flame,
  Pin,
  Settings2,
  Wallet,
} from "lucide-react";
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
import {
  detectPaymentMethod,
  formatDateBr,
  formatPercent,
  RECURRENCE_LABELS,
} from "@/lib/format";

export interface CreditCardAccountItem {
  id: string;
  name: string;
  institution: string;
  balance: number;
  creditLimit: number | null;
  closingDay: number | null;
  dueDay: number | null;
  currency: string;
  lastSyncIso: string | null;
}

export interface ExpenseItem {
  id: string;
  accountId: string;
  accountName: string;
  institution: string;
  accountType: AccountType;
  currency: string;
  dateIso: string;
  amountBrl: number;
  category: string;
  description: string;
  rawDescription: string;
  explanation: string;
  recurrenceType: RecurrenceType;
}

interface ExpensesViewProps {
  creditCards: CreditCardAccountItem[];
  expenses: ExpenseItem[];
}

type PeriodFilter = "CURRENT_MONTH" | "LAST_30" | "LAST_90";
type ExpenseScopeFilter = "ALL" | "OWN_MONEY" | "FATHER_CAIXA" | "FLASH_VR";

const FLASH_MONTHLY_ALLOWANCE_BRL = 650;

function classifyExpenseOrigin(
  item: ExpenseItem,
): Exclude<ExpenseScopeFilter, "ALL"> {
  const haystack = `${item.institution} ${item.accountName}`.toLowerCase();
  if (haystack.includes("caixa")) {
    return "FATHER_CAIXA";
  }
  if (
    haystack.includes("flash") ||
    haystack.includes("benefits") ||
    haystack.includes("vale")
  ) {
    return "FLASH_VR";
  }
  return "OWN_MONEY";
}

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

export function ExpensesView({ creditCards, expenses }: ExpensesViewProps) {
  const router = useRouter();
  const { currency, convertFromBrl, formatMoney } = useCurrency();
  const [mounted, setMounted] = useState(false);
  const [period, setPeriod] = useState<PeriodFilter>("CURRENT_MONTH");
  const [scope, setScope] = useState<ExpenseScopeFilter>("ALL");
  const [selectedMonthKey, setSelectedMonthKey] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Card config modal state
  const [editingCard, setEditingCard] = useState<CreditCardAccountItem | null>(
    null,
  );
  const [closingDayInput, setClosingDayInput] = useState("");
  const [dueDayInput, setDueDayInput] = useState("");
  const [creditLimitInput, setCreditLimitInput] = useState("");
  const [cardError, setCardError] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const periodFilteredExpenses = useMemo(() => {
    const now = new Date();
    const currentYear = now.getUTCFullYear();
    const currentMonth = now.getUTCMonth();

    return expenses.filter((item) => {
      const d = new Date(item.dateIso);
      if (selectedMonthKey) {
        const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
        return key === selectedMonthKey;
      }
      if (period === "CURRENT_MONTH") {
        return (
          d.getUTCFullYear() === currentYear &&
          d.getUTCMonth() === currentMonth
        );
      }
      const diffDays = (now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24);
      return period === "LAST_30" ? diffDays <= 30 : diffDays <= 90;
    });
  }, [expenses, period, selectedMonthKey]);

  const originBreakdown = useMemo(() => {
    let ownBrl = 0;
    let caixaBrl = 0;
    let flashBrl = 0;

    for (const item of periodFilteredExpenses) {
      const origin = classifyExpenseOrigin(item);
      if (origin === "FATHER_CAIXA") {
        caixaBrl += item.amountBrl;
      } else if (origin === "FLASH_VR") {
        flashBrl += item.amountBrl;
      } else {
        ownBrl += item.amountBrl;
      }
    }

    return {
      ownBrl,
      caixaBrl,
      flashBrl,
      flashRemainingBrl: Math.max(0, FLASH_MONTHLY_ALLOWANCE_BRL - flashBrl),
    };
  }, [periodFilteredExpenses]);

  const filteredExpenses = useMemo(() => {
    if (scope === "ALL") {
      return periodFilteredExpenses;
    }
    return periodFilteredExpenses.filter(
      (item) => classifyExpenseOrigin(item) === scope,
    );
  }, [periodFilteredExpenses, scope]);

  const summary = useMemo(() => {
    let fixedBrl = 0;
    let variableBrl = 0;
    const categoryMap = new Map<string, number>();
    const merchantMap = new Map<
      string,
      { valueBrl: number; category: string; count: number }
    >();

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

    const totalBrl = fixedBrl + variableBrl;
    const fixedPct = totalBrl > 0 ? (fixedBrl / totalBrl) * 100 : 0;
    const variablePct = totalBrl > 0 ? (variableBrl / totalBrl) * 100 : 0;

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
      totalBrl,
      fixedBrl,
      variableBrl,
      fixedPct,
      variablePct,
      categoryData,
      topMerchants,
      splitData,
    };
  }, [filteredExpenses, convertFromBrl]);

  const monthlyComparisonData = useMemo(() => {
    const byMonth = new Map<
      string,
      { monthLabel: string; Fixos: number; Variáveis: number }
    >();

    for (const item of expenses) {
      const d = new Date(item.dateIso);
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
      const existing = byMonth.get(key) ?? {
        monthLabel: d.toLocaleDateString("pt-BR", {
          timeZone: "UTC",
          month: "short",
          year: "2-digit",
        }),
        Fixos: 0,
        Variáveis: 0,
      };

      const displayAmount = convertFromBrl(item.amountBrl);
      if (isFixedExpense(item.recurrenceType)) {
        existing.Fixos += displayAmount;
      } else {
        existing.Variáveis += displayAmount;
      }
      byMonth.set(key, existing);
    }

    return Array.from(byMonth.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-6)
      .map(([monthKey, v]) => ({
        monthKey,
        monthLabel: v.monthLabel,
        Fixos: Number(v.Fixos.toFixed(2)),
        Variáveis: Number(v.Variáveis.toFixed(2)),
      }));
  }, [expenses, convertFromBrl]);

  const selectedMonthLabel = useMemo(() => {
    if (!selectedMonthKey) return null;
    return (
      monthlyComparisonData.find((m) => m.monthKey === selectedMonthKey)
        ?.monthLabel ?? selectedMonthKey
    );
  }, [selectedMonthKey, monthlyComparisonData]);

  const enrichedCards = useMemo(() => {
    return creditCards.map((card) => {
      const cycleStart = getCurrentCycleStart(card.closingDay);
      const cycleSumBrl = expenses
        .filter(
          (tx) =>
            tx.accountId === card.id && new Date(tx.dateIso) >= cycleStart,
        )
        .reduce((sum, tx) => sum + tx.amountBrl, 0);

      const reportedBalance = Math.abs(card.balance);
      const openInvoiceBrl = reportedBalance > 0 ? reportedBalance : cycleSumBrl;
      const daysToClose =
        card.closingDay !== null ? getDaysUntilDay(card.closingDay) : null;
      const limitUsagePct =
        card.creditLimit && card.creditLimit > 0
          ? Math.min(100, (openInvoiceBrl / card.creditLimit) * 100)
          : null;

      return {
        ...card,
        openInvoiceBrl,
        daysToClose,
        limitUsagePct,
      };
    });
  }, [creditCards, expenses]);

  const totalOpenInvoicesBrl = useMemo(
    () => enrichedCards.reduce((sum, c) => sum + c.openInvoiceBrl, 0),
    [enrichedCards],
  );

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

  function renderExpensesTable(rows: ExpenseItem[]) {
    return (
      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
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
                    const fixed = isFixedExpense(tx.recurrenceType);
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
                          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                            <span>{tx.accountName}</span>
                            <Badge variant="outline" className="text-[10px]">
                              {method.label}
                            </Badge>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="font-medium text-sm">
                            {tx.description}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {tx.explanation}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant="secondary">{tx.category}</Badge>
                        </TableCell>
                        <TableCell>
                          <Badge variant={fixed ? "default" : "outline"}>
                            {fixed ? "Fixo" : "Variável"} (
                            {RECURRENCE_LABELS[tx.recurrenceType]})
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right font-semibold text-rose-600 whitespace-nowrap">
                          -{formatMoney(tx.amountBrl)}
                        </TableCell>
                      </TableRow>
                    );
                  })
                ) : (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="h-24 text-center text-muted-foreground"
                    >
                      Nenhuma despesa encontrada nesta seleção.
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

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Gastos & Cartões
          </h1>
          <p className="text-sm text-muted-foreground">
            Controle de gastos fixos vs. variáveis e faturas abertas dos seus
            cartões em {currency}.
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
        </div>
      </div>

      {/* Expense Origin / Scope Filter */}
      <div className="flex flex-col gap-3 rounded-xl border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs
          value={scope}
          onValueChange={(v) => setScope(v as ExpenseScopeFilter)}
        >
          <TabsList className="flex-wrap h-auto">
            <TabsTrigger value="ALL">Todos os gastos</TabsTrigger>
            <TabsTrigger value="OWN_MONEY">Meu dinheiro</TabsTrigger>
            <TabsTrigger value="FATHER_CAIXA">Cartão Caixa (pai)</TabsTrigger>
            <TabsTrigger value="FLASH_VR">Flash VR</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span>
            Meu bolso:{" "}
            <strong className="text-foreground">
              {formatMoney(originBreakdown.ownBrl)}
            </strong>
          </span>
          <span>•</span>
          <span>
            Caixa (pai):{" "}
            <strong className="text-foreground">
              {formatMoney(originBreakdown.caixaBrl)}
            </strong>
          </span>
          <span>•</span>
          <span>
            Flash VR:{" "}
            <strong className="text-foreground">
              {formatMoney(originBreakdown.flashBrl)}
            </strong>{" "}
            / {formatMoney(FLASH_MONTHLY_ALLOWANCE_BRL)}
          </span>
        </div>
      </div>

      {/* KPI Cards */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription>Total Gasto no Período</CardDescription>
            <Wallet className="h-4 w-4 text-rose-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-rose-600">
              {formatMoney(summary.totalBrl)}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {filteredExpenses.length} despesa(s) reais no período
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription>Gastos Fixos & Assinaturas</CardDescription>
            <Pin className="h-4 w-4 text-blue-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {formatMoney(summary.fixedBrl)}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {formatPercent(summary.fixedPct)} do total gasto
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription>Gastos Variáveis</CardDescription>
            <Flame className="h-4 w-4 text-amber-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {formatMoney(summary.variableBrl)}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {formatPercent(summary.variablePct)} do total gasto
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription>Total em Faturas Abertas</CardDescription>
            <CreditCard className="h-4 w-4 text-violet-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {formatMoney(totalOpenInvoicesBrl)}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {enrichedCards.length} cartão(ões) cadastrado(s)
            </p>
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
            Fatura aberta atual, dia de fechamento e vencimento de cada cartão.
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
                    <CardDescription>{card.name}</CardDescription>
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
                      Fatura aberta atual
                    </div>
                    <div className="text-2xl font-bold">
                      {formatMoney(card.openInvoiceBrl, card.currency)}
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

                  {card.creditLimit && card.creditLimit > 0 ? (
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
            <CardContent className="py-8 text-center text-sm text-muted-foreground">
              Nenhum cartão de crédito cadastrado ainda. Conecte no Meu Pluggy ou
              envie uma compra via Apple Pay.
            </CardContent>
          </Card>
        )}
      </section>

      {/* Charts Grid */}
      <section className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Gastos Fixos vs. Variáveis
            </CardTitle>
            <CardDescription>
              Proporção no período selecionado em {currency}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-64 w-full min-w-0">
              {mounted && summary.splitData.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={summary.splitData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={52}
                      outerRadius={84}
                      paddingAngle={3}
                    >
                      <Cell fill="#3b82f6" />
                      <Cell fill="#f59e0b" />
                    </Pie>
                    <Tooltip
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
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Gastos por Categoria</CardTitle>
            <CardDescription>
              Maiores categorias de despesa no período em {currency}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-64 w-full min-w-0">
              {mounted && summary.categoryData.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={summary.categoryData}
                    layout="vertical"
                    margin={{ left: 8, right: 16 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                    <XAxis type="number" tick={{ fontSize: 11 }} />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={96}
                      tick={{ fontSize: 11 }}
                    />
                    <Tooltip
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
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">
              Onde Você Mais Gasta (Top Estabelecimentos)
            </CardTitle>
            <CardDescription>
              Maiores despesas do período agrupadas por estabelecimento /
              descrição em {currency}.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-6 lg:grid-cols-2">
            <div className="h-64 w-full min-w-0">
              {mounted && summary.topMerchants.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={summary.topMerchants}
                    layout="vertical"
                    margin={{ left: 8, right: 16 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                    <XAxis type="number" tick={{ fontSize: 11 }} />
                    <YAxis
                      type="category"
                      dataKey="shortName"
                      width={122}
                      tick={{ fontSize: 11 }}
                    />
                    <Tooltip
                      formatter={(value) =>
                        formatMoney(Number(value ?? 0), currency)
                      }
                    />
                    <Bar
                      dataKey="value"
                      name="Total gasto"
                      fill="#f43f5e"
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
                    className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-medium">{item.name}</span>
                      <Badge variant="outline" className="text-[10px]">
                        {item.category}
                      </Badge>
                      <span className="shrink-0 text-muted-foreground">
                        ({item.count}x)
                      </span>
                    </div>
                    <span className="shrink-0 font-semibold text-rose-600">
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
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-base">
                Evolução Mensal: Fixos vs. Variáveis
              </CardTitle>
              <CardDescription>
                Clique em uma barra ou no mês abaixo para filtrar os gastos e
                gráficos daquele mês ({currency}).
              </CardDescription>
            </div>
            {monthlyComparisonData.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {monthlyComparisonData.map((m) => {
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
          <CardContent>
            <div className="h-72 w-full min-w-0">
              {mounted && monthlyComparisonData.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={monthlyComparisonData}
                    className="cursor-pointer"
                    onClick={(state) => {
                      const label = state?.activeLabel;
                      if (!label) return;
                      const match = monthlyComparisonData.find(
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
                    <XAxis dataKey="monthLabel" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} width={64} />
                    <Tooltip
                      formatter={(value) =>
                        formatMoney(Number(value ?? 0), currency)
                      }
                    />
                    <Legend />
                    <Bar
                      dataKey="Fixos"
                      stackId="a"
                      fill="#3b82f6"
                      radius={[0, 0, 0, 0]}
                    />
                    <Bar
                      dataKey="Variáveis"
                      stackId="a"
                      fill="#f59e0b"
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
      </section>

      {/* Detailed Tabs */}
      <Tabs defaultValue="all" className="space-y-4">
        <TabsList className="flex h-auto flex-wrap justify-start">
          <TabsTrigger value="all">
            Todos ({filteredExpenses.length})
          </TabsTrigger>
          <TabsTrigger value="fixed">
            Gastos Fixos (
            {filteredExpenses.filter((e) => isFixedExpense(e.recurrenceType)).length}
            )
          </TabsTrigger>
          <TabsTrigger value="variable">
            Gastos Variáveis (
            {filteredExpenses.filter((e) => !isFixedExpense(e.recurrenceType)).length}
            )
          </TabsTrigger>
          <TabsTrigger value="cards">
            Compras no Cartão (
            {
              filteredExpenses.filter(
                (e) => e.accountType === AccountType.CREDIT_CARD,
              ).length
            }
            )
          </TabsTrigger>
        </TabsList>

        <TabsContent value="all">
          {renderExpensesTable(filteredExpenses)}
        </TabsContent>
        <TabsContent value="fixed">
          {renderExpensesTable(
            filteredExpenses.filter((e) => isFixedExpense(e.recurrenceType)),
          )}
        </TabsContent>
        <TabsContent value="variable">
          {renderExpensesTable(
            filteredExpenses.filter((e) => !isFixedExpense(e.recurrenceType)),
          )}
        </TabsContent>
        <TabsContent value="cards">
          {renderExpensesTable(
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
