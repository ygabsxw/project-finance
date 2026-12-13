"use client";

import { AccountType, TransactionType } from "@prisma/client";
import {
  ArrowDownRight,
  ArrowUpRight,
  PiggyBank,
  Scale,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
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
  detectPaymentMethod,
  formatDateBr,
  formatPercent,
} from "@/lib/format";
import { cn } from "@/lib/utils";

export interface CashflowTransactionItem {
  id: string;
  accountName: string;
  institution: string;
  accountType: AccountType;
  dateIso: string;
  amountBrl: number;
  type: TransactionType;
  category: string;
  description: string;
  rawDescription: string;
  explanation: string;
}

interface CashflowViewProps {
  transactions: CashflowTransactionItem[];
}

type CashflowPeriod = "CURRENT_MONTH" | "LAST_30" | "LAST_90" | "ALL";

export function CashflowView({ transactions }: CashflowViewProps) {
  const { currency, convertFromBrl, formatMoney } = useCurrency();
  const [mounted, setMounted] = useState(false);
  const [period, setPeriod] = useState<CashflowPeriod>("CURRENT_MONTH");
  const [selectedMonthKey, setSelectedMonthKey] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const monthlySeries = useMemo(() => {
    const byMonth = new Map<
      string,
      { monthLabel: string; incomeBrl: number; expenseBrl: number }
    >();

    for (const tx of transactions) {
      const d = new Date(tx.dateIso);
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
      const existing = byMonth.get(key) ?? {
        monthLabel: d.toLocaleDateString("pt-BR", {
          timeZone: "UTC",
          month: "short",
          year: "2-digit",
        }),
        incomeBrl: 0,
        expenseBrl: 0,
      };

      if (tx.type === TransactionType.INCOME) {
        existing.incomeBrl += tx.amountBrl;
      } else {
        existing.expenseBrl += tx.amountBrl;
      }
      byMonth.set(key, existing);
    }

    return Array.from(byMonth.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-12)
      .map(([monthKey, val]) => ({
        monthKey,
        monthLabel: val.monthLabel,
        Receitas: Number(convertFromBrl(val.incomeBrl).toFixed(2)),
        Despesas: Number(convertFromBrl(val.expenseBrl).toFixed(2)),
      }));
  }, [transactions, convertFromBrl]);

  const filtered = useMemo(() => {
    const now = new Date();
    const currentYear = now.getUTCFullYear();
    const currentMonth = now.getUTCMonth();

    return transactions.filter((tx) => {
      const d = new Date(tx.dateIso);
      if (selectedMonthKey) {
        const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
        return key === selectedMonthKey;
      }
      if (period === "ALL") return true;
      if (period === "CURRENT_MONTH") {
        return (
          d.getUTCFullYear() === currentYear &&
          d.getUTCMonth() === currentMonth
        );
      }
      const diffDays = (now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24);
      return period === "LAST_30" ? diffDays <= 30 : diffDays <= 90;
    });
  }, [transactions, period, selectedMonthKey]);

  const summary = useMemo(() => {
    let incomeBrl = 0;
    let expenseBrl = 0;
    const incomeSources = new Map<string, number>();
    const expenseCategories = new Map<string, number>();

    for (const tx of filtered) {
      if (tx.type === TransactionType.INCOME) {
        incomeBrl += tx.amountBrl;
        const label = tx.description.trim() || tx.category;
        incomeSources.set(label, (incomeSources.get(label) ?? 0) + tx.amountBrl);
      } else {
        expenseBrl += tx.amountBrl;
        expenseCategories.set(
          tx.category,
          (expenseCategories.get(tx.category) ?? 0) + tx.amountBrl,
        );
      }
    }

    const netBrl = incomeBrl - expenseBrl;
    const savingsRatePct = incomeBrl > 0 ? (netBrl / incomeBrl) * 100 : 0;

    const topIncomeSources = Array.from(incomeSources.entries())
      .map(([name, valueBrl]) => ({
        name,
        shortName: name.length > 22 ? `${name.slice(0, 20)}…` : name,
        valueBrl,
        value: Number(convertFromBrl(valueBrl).toFixed(2)),
      }))
      .sort((a, b) => b.valueBrl - a.valueBrl)
      .slice(0, 6);

    const topExpenseCategories = Array.from(expenseCategories.entries())
      .map(([name, valueBrl]) => ({
        name,
        valueBrl,
        value: Number(convertFromBrl(valueBrl).toFixed(2)),
      }))
      .sort((a, b) => b.valueBrl - a.valueBrl)
      .slice(0, 6);

    return {
      incomeBrl,
      expenseBrl,
      netBrl,
      savingsRatePct,
      topIncomeSources,
      topExpenseCategories,
    };
  }, [filtered, convertFromBrl]);

  const selectedMonthLabel = useMemo(() => {
    if (!selectedMonthKey) return null;
    return (
      monthlySeries.find((m) => m.monthKey === selectedMonthKey)?.monthLabel ??
      selectedMonthKey
    );
  }, [selectedMonthKey, monthlySeries]);

  function renderTable(rows: CashflowTransactionItem[]) {
    return (
      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Data</TableHead>
                  <TableHead>Conta & Meio</TableHead>
                  <TableHead>Descrição & Explicação</TableHead>
                  <TableHead>Categoria</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length > 0 ? (
                  rows.map((tx) => {
                    const isIncome = tx.type === TransactionType.INCOME;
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
                        <TableCell
                          className={cn(
                            "text-right font-semibold whitespace-nowrap",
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
                      colSpan={5}
                      className="h-24 text-center text-muted-foreground"
                    >
                      Nenhuma movimentação encontrada para este período.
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
            Fluxo de Caixa (Receitas vs. Despesas)
          </h1>
          <p className="text-sm text-muted-foreground">
            Entradas e saídas reais em {currency}, desconsiderando
            transferências entre contas próprias.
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
              setPeriod(v as CashflowPeriod);
            }}
          >
            <TabsList>
              <TabsTrigger value="CURRENT_MONTH">Mês atual</TabsTrigger>
              <TabsTrigger value="LAST_30">30 dias</TabsTrigger>
              <TabsTrigger value="LAST_90">90 dias</TabsTrigger>
              <TabsTrigger value="ALL">Tudo</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      </div>

      {/* KPIs */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription>Receitas no Período</CardDescription>
            <ArrowUpRight className="h-4 w-4 text-emerald-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-emerald-600">
              {formatMoney(summary.incomeBrl)}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {filtered.filter((t) => t.type === TransactionType.INCOME).length}{" "}
              entrada(s) reais
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription>Despesas no Período</CardDescription>
            <ArrowDownRight className="h-4 w-4 text-rose-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-rose-600">
              {formatMoney(summary.expenseBrl)}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {filtered.filter((t) => t.type === TransactionType.EXPENSE).length}{" "}
              saída(s) reais
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription>Saldo Líquido</CardDescription>
            <Scale className="h-4 w-4 text-blue-600" />
          </CardHeader>
          <CardContent>
            <div
              className={cn(
                "text-2xl font-bold",
                summary.netBrl >= 0 ? "text-emerald-600" : "text-rose-600",
              )}
            >
              {summary.netBrl >= 0 ? "+" : ""}
              {formatMoney(summary.netBrl)}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Receitas menos despesas
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription>Taxa de Poupança</CardDescription>
            <PiggyBank className="h-4 w-4 text-amber-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {formatPercent(summary.savingsRatePct)}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Percentual retido no período
            </p>
          </CardContent>
        </Card>
      </section>

      {/* Charts */}
      <section className="grid gap-6 lg:grid-cols-2">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-base">
                Receitas vs. Despesas por Mês
              </CardTitle>
              <CardDescription>
                Clique em uma barra ou no mês para detalhar as entradas e saídas
                daquele mês ({currency}).
              </CardDescription>
            </div>
            {monthlySeries.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {monthlySeries.map((m) => {
                  const active = selectedMonthKey === m.monthKey;
                  return (
                    <Button
                      key={m.monthKey}
                      type="button"
                      size="sm"
                      variant={active ? "default" : "outline"}
                      onClick={() =>
                        setSelectedMonthKey(active ? null : m.monthKey)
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
              {mounted && monthlySeries.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={monthlySeries}
                    className="cursor-pointer"
                    onClick={(state) => {
                      const label = state?.activeLabel;
                      if (!label) return;
                      const match = monthlySeries.find(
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
                      {...RECHARTS_TOOLTIP_STYLE}
                      formatter={(value) =>
                        formatMoney(Number(value ?? 0), currency)
                      }
                    />
                    <Legend />
                    <Bar dataKey="Receitas" fill="#10b981" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="Despesas" fill="#f43f5e" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                  Sem dados mensais para comparar.
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Principais Receitas</CardTitle>
            <CardDescription>
              Maiores origens de entrada no período em {currency}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-64 w-full min-w-0">
              {mounted && summary.topIncomeSources.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={summary.topIncomeSources}
                    layout="vertical"
                    margin={{ left: 8, right: 16 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                    <XAxis type="number" tick={{ fontSize: 11 }} />
                    <YAxis
                      type="category"
                      dataKey="shortName"
                      width={118}
                      tick={{ fontSize: 11 }}
                    />
                    <Tooltip
                      {...RECHARTS_TOOLTIP_STYLE}
                      formatter={(value) =>
                        formatMoney(Number(value ?? 0), currency)
                      }
                    />
                    <Bar
                      dataKey="value"
                      name="Receita"
                      fill="#10b981"
                      radius={[0, 4, 4, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                  Sem receitas neste período.
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Principais Categorias de Despesa
            </CardTitle>
            <CardDescription>
              Maiores saídas agrupadas por categoria em {currency}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-64 w-full min-w-0">
              {mounted && summary.topExpenseCategories.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={summary.topExpenseCategories}
                    layout="vertical"
                    margin={{ left: 8, right: 16 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                    <XAxis type="number" tick={{ fontSize: 11 }} />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={106}
                      tick={{ fontSize: 11 }}
                    />
                    <Tooltip
                      {...RECHARTS_TOOLTIP_STYLE}
                      formatter={(value) =>
                        formatMoney(Number(value ?? 0), currency)
                      }
                    />
                    <Bar
                      dataKey="value"
                      name="Despesa"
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
          </CardContent>
        </Card>
      </section>

      {/* Tabs of transactions */}
      <Tabs defaultValue="all" className="space-y-4">
        <TabsList>
          <TabsTrigger value="all">Todos ({filtered.length})</TabsTrigger>
          <TabsTrigger value="income">
            Receitas (
            {filtered.filter((t) => t.type === TransactionType.INCOME).length})
          </TabsTrigger>
          <TabsTrigger value="expense">
            Despesas (
            {filtered.filter((t) => t.type === TransactionType.EXPENSE).length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="all">{renderTable(filtered)}</TabsContent>
        <TabsContent value="income">
          {renderTable(
            filtered.filter((t) => t.type === TransactionType.INCOME),
          )}
        </TabsContent>
        <TabsContent value="expense">
          {renderTable(
            filtered.filter((t) => t.type === TransactionType.EXPENSE),
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
