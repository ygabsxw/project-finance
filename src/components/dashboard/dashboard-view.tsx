"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Info,
  Landmark,
  PiggyBank,
  ShieldAlert,
  TrendingUp,
  Wallet,
} from "lucide-react";
import {
  Area,
  AreaChart,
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
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type {
  EmergencyFundSummary,
  Recommendation,
  RecommendationSeverity,
} from "@/lib/engines/advisor";
import { formatDateShortBr, formatPercent } from "@/lib/format";

export interface AllocationSlice {
  name: string;
  valueBrl: number;
}

export interface SnapshotPoint {
  dateIso: string;
  totalBrl: number;
  totalUsd: number;
}

export interface MonthlyCashflowPoint {
  monthLabel: string;
  incomeBrl: number;
  expenseBrl: number;
}

export interface ExpenseTransactionItem {
  dateIso: string;
  amountBrl: number;
  category: string;
  description: string;
}

type ExpensePeriod = "CURRENT_MONTH" | "LAST_30" | "LAST_90";

export interface DashboardViewProps {
  kpis: {
    totalNetWorthBrl: number;
    checkingBalanceBrl: number;
    investedTotalBrl: number;
    monthlyIncomeBrl: number;
    monthlyExpenseBrl: number;
    savingsRatePct: number;
  };
  emergencyFund: EmergencyFundSummary;
  allocationByClass: AllocationSlice[];
  allocationByInstitution: AllocationSlice[];
  allocationByCurrency: AllocationSlice[];
  snapshots: SnapshotPoint[];
  monthlyCashflow: MonthlyCashflowPoint[];
  expenseTransactions: ExpenseTransactionItem[];
  recommendations: Recommendation[];
}

const CHART_COLORS = [
  "#10b981",
  "#3b82f6",
  "#8b5cf6",
  "#f59e0b",
  "#ec4899",
  "#06b6d4",
];

function getSeverityMeta(severity: RecommendationSeverity) {
  switch (severity) {
    case "critical":
      return {
        label: "Crítico",
        variant: "destructive" as const,
        icon: ShieldAlert,
        borderClass: "border-destructive/40 bg-destructive/5",
      };
    case "warning":
      return {
        label: "Atenção",
        variant: "secondary" as const,
        icon: AlertTriangle,
        borderClass: "border-amber-500/40 bg-amber-500/5",
      };
    case "success":
      return {
        label: "Saudável",
        variant: "secondary" as const,
        icon: CheckCircle2,
        borderClass: "border-emerald-500/40 bg-emerald-500/5",
      };
    default:
      return {
        label: "Sugestão",
        variant: "outline" as const,
        icon: Info,
        borderClass: "border-blue-500/30 bg-blue-500/5",
      };
  }
}

export function DashboardView({
  kpis,
  emergencyFund,
  allocationByClass,
  allocationByInstitution,
  allocationByCurrency,
  snapshots,
  monthlyCashflow,
  expenseTransactions,
  recommendations,
}: DashboardViewProps) {
  const { currency, convertFromBrl, formatMoney } = useCurrency();
  const [mounted, setMounted] = useState(false);
  const [expensePeriod, setExpensePeriod] =
    useState<ExpensePeriod>("CURRENT_MONTH");

  useEffect(() => {
    setMounted(true);
  }, []);

  const evolutionData = useMemo(
    () =>
      snapshots.map((item) => ({
        label: formatDateShortBr(item.dateIso),
        value: Number(
          (currency === "USD" ? item.totalUsd : item.totalBrl).toFixed(2),
        ),
      })),
    [snapshots, currency],
  );

  const cashflowData = useMemo(
    () =>
      monthlyCashflow.map((item) => ({
        monthLabel: item.monthLabel,
        Receitas: Number(convertFromBrl(item.incomeBrl).toFixed(2)),
        Despesas: Number(convertFromBrl(item.expenseBrl).toFixed(2)),
      })),
    [monthlyCashflow, convertFromBrl],
  );

  const expenseBreakdown = useMemo(() => {
    const now = new Date();
    const currentYear = now.getUTCFullYear();
    const currentMonth = now.getUTCMonth();

    const filtered = expenseTransactions.filter((item) => {
      const d = new Date(item.dateIso);
      if (expensePeriod === "CURRENT_MONTH") {
        return (
          d.getUTCFullYear() === currentYear &&
          d.getUTCMonth() === currentMonth
        );
      }
      const diffDays = (now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24);
      return expensePeriod === "LAST_30" ? diffDays <= 30 : diffDays <= 90;
    });

    const totalBrl = filtered.reduce((sum, item) => sum + item.amountBrl, 0);

    const byCategoryMap = new Map<string, number>();
    const byMerchantMap = new Map<
      string,
      { valueBrl: number; category: string; count: number }
    >();

    for (const item of filtered) {
      byCategoryMap.set(
        item.category,
        (byCategoryMap.get(item.category) ?? 0) + item.amountBrl,
      );

      const merchantName = item.description.trim() || item.category;
      const existing = byMerchantMap.get(merchantName) ?? {
        valueBrl: 0,
        category: item.category,
        count: 0,
      };
      existing.valueBrl += item.amountBrl;
      existing.count += 1;
      byMerchantMap.set(merchantName, existing);
    }

    const byCategory = Array.from(byCategoryMap.entries())
      .map(([name, valueBrl]) => ({
        name,
        valueBrl,
        value: Number(convertFromBrl(valueBrl).toFixed(2)),
        percentage: totalBrl > 0 ? (valueBrl / totalBrl) * 100 : 0,
      }))
      .sort((a, b) => b.valueBrl - a.valueBrl);

    const topMerchants = Array.from(byMerchantMap.entries())
      .map(([name, info]) => ({
        name,
        shortName: name.length > 22 ? `${name.slice(0, 20)}…` : name,
        valueBrl: info.valueBrl,
        value: Number(convertFromBrl(info.valueBrl).toFixed(2)),
        category: info.category,
        count: info.count,
        percentage: totalBrl > 0 ? (info.valueBrl / totalBrl) * 100 : 0,
      }))
      .sort((a, b) => b.valueBrl - a.valueBrl)
      .slice(0, 8);

    return {
      totalBrl,
      byCategory,
      topMerchants,
    };
  }, [expenseTransactions, expensePeriod, convertFromBrl]);

  const emergencyPct = Math.min(
    100,
    Math.max(0, (emergencyFund.monthsCovered / 6) * 100),
  );

  const emergencyLabel =
    emergencyFund.status === "CRITICAL"
      ? "Crítico (< 3 meses)"
      : emergencyFund.status === "BUILDING"
        ? "Em construção (3–6 meses)"
        : "Adequado (>= 6 meses)";

  function renderAllocationTab(slices: AllocationSlice[]) {
    const total = slices.reduce((sum, s) => sum + s.valueBrl, 0);
    const chartData = slices
      .filter((s) => s.valueBrl > 0)
      .map((s) => ({
        name: s.name,
        value: Number(convertFromBrl(s.valueBrl).toFixed(2)),
        percentage: total > 0 ? (s.valueBrl / total) * 100 : 0,
      }));

    if (chartData.length === 0) {
      return (
        <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">
          Sem posições registradas para exibir.
        </div>
      );
    }

    return (
      <div className="grid items-center gap-4 md:grid-cols-2">
        <div className="h-60 w-full min-w-0">
          {mounted ? (
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={chartData}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={52}
                  outerRadius={84}
                  paddingAngle={2}
                >
                  {chartData.map((entry, idx) => (
                    <Cell
                      key={entry.name}
                      fill={CHART_COLORS[idx % CHART_COLORS.length]}
                    />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value) =>
                    formatMoney(Number(value ?? 0), currency)
                  }
                />
              </PieChart>
            </ResponsiveContainer>
          ) : null}
        </div>

        <div className="space-y-2.5">
          {chartData.map((item, idx) => (
            <div
              key={item.name}
              className="flex items-center justify-between gap-2 text-sm"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{
                    backgroundColor: CHART_COLORS[idx % CHART_COLORS.length],
                  }}
                />
                <span className="truncate font-medium">{item.name}</span>
              </div>
              <div className="shrink-0 text-right">
                <span className="font-medium">
                  {formatMoney(item.value, currency)}
                </span>
                <span className="ml-2 text-xs text-muted-foreground">
                  {formatPercent(item.percentage)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          Visão Geral do Patrimônio
        </h1>
        <p className="text-sm text-muted-foreground">
          Saldos consolidados, fluxo mensal real e recomendações práticas em{" "}
          {currency}.
        </p>
      </div>

      {/* KPI Cards */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Link href="/investimentos" className="block group">
          <Card className="h-full transition-all group-hover:border-primary/60 group-hover:shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardDescription>Patrimônio Total Consolidado</CardDescription>
              <TrendingUp className="h-4 w-4 text-emerald-600" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">
                {formatMoney(kpis.totalNetWorthBrl)}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Contas correntes + investimentos • Ver carteira →
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href="/transacoes" className="block group">
          <Card className="h-full transition-all group-hover:border-primary/60 group-hover:shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardDescription>Saldo em Conta Corrente</CardDescription>
              <Wallet className="h-4 w-4 text-blue-600" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">
                {formatMoney(kpis.checkingBalanceBrl)}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Disponível imediato • Ver extrato →
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href="/investimentos" className="block group">
          <Card className="h-full transition-all group-hover:border-primary/60 group-hover:shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardDescription>Total Investido</CardDescription>
              <Landmark className="h-4 w-4 text-violet-600" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">
                {formatMoney(kpis.investedTotalBrl)}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Renda Fixa, Ações, FIIs, Exterior e Cripto →
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href="/fluxo" className="block group">
          <Card className="h-full transition-all group-hover:border-primary/60 group-hover:shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardDescription>Receitas do Mês</CardDescription>
              <ArrowUpRight className="h-4 w-4 text-emerald-600" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-emerald-600">
                {formatMoney(kpis.monthlyIncomeBrl)}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Ver Fluxo de Caixa completo →
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href="/gastos" className="block group">
          <Card className="h-full transition-all group-hover:border-primary/60 group-hover:shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardDescription>Despesas do Mês</CardDescription>
              <ArrowDownRight className="h-4 w-4 text-rose-600" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-rose-600">
                {formatMoney(kpis.monthlyExpenseBrl)}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Ver Gastos & Cartões completos →
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href="/fluxo" className="block group">
          <Card className="h-full transition-all group-hover:border-primary/60 group-hover:shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardDescription>Taxa de Poupança</CardDescription>
              <PiggyBank className="h-4 w-4 text-amber-600" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">
                {formatPercent(kpis.savingsRatePct)}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Saldo retido • Ver Fluxo de Caixa →
              </p>
            </CardContent>
          </Card>
        </Link>
      </section>

      {/* Emergency Fund Thermometer */}
      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">
              Termômetro da Reserva de Emergência
            </CardTitle>
            <CardDescription>
              Cobertura calculada com ativos de liquidez diária + contas
              correntes sobre a média de despesas dos últimos 3 meses.
            </CardDescription>
          </div>
          <Badge
            variant={
              emergencyFund.status === "CRITICAL" ? "destructive" : "secondary"
            }
          >
            {emergencyLabel}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-3">
          <Progress value={emergencyPct} className="h-3" />
          <div className="grid gap-2 text-sm sm:grid-cols-3">
            <div>
              <span className="text-muted-foreground">Liquidez disponível: </span>
              <span className="font-semibold">
                {formatMoney(emergencyFund.liquidReserveBrl)}
              </span>
            </div>
            <div>
              <span className="text-muted-foreground">Despesa média mensal: </span>
              <span className="font-semibold">
                {formatMoney(emergencyFund.monthlyAverageExpensesBrl)}
              </span>
            </div>
            <div className="sm:text-right">
              <span className="text-muted-foreground">Cobertura atual: </span>
              <span className="font-semibold">
                {emergencyFund.monthsCovered.toFixed(1)} meses (meta: 6,0)
              </span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Charts Grid */}
      <section className="grid gap-6 lg:grid-cols-2">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Alocação de Capital</CardTitle>
            <CardDescription>
              Distribuição atual por classe de ativo, instituição e moeda.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Tabs defaultValue="class">
              <TabsList className="mb-4">
                <TabsTrigger value="class">Por Classe</TabsTrigger>
                <TabsTrigger value="institution">Por Instituição</TabsTrigger>
                <TabsTrigger value="currency">Por Moeda</TabsTrigger>
              </TabsList>
              <TabsContent value="class">
                {renderAllocationTab(allocationByClass)}
              </TabsContent>
              <TabsContent value="institution">
                {renderAllocationTab(allocationByInstitution)}
              </TabsContent>
              <TabsContent value="currency">
                {renderAllocationTab(allocationByCurrency)}
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Evolução Patrimonial (90 dias)
            </CardTitle>
            <CardDescription>
              Série histórica diária em {currency}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-72 w-full min-w-0">
              {mounted && evolutionData.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={evolutionData}>
                    <defs>
                      <linearGradient id="netWorthFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} minTickGap={24} />
                    <YAxis
                      tick={{ fontSize: 11 }}
                      width={68}
                      tickFormatter={(v) =>
                        currency === "USD"
                          ? `$${Math.round(Number(v) / 1000)}k`
                          : `R$${Math.round(Number(v) / 1000)}k`
                      }
                    />
                    <Tooltip
                      formatter={(value) =>
                        formatMoney(Number(value ?? 0), currency)
                      }
                    />
                    <Area
                      type="monotone"
                      dataKey="value"
                      name="Patrimônio"
                      stroke="#10b981"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#netWorthFill)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                  Sem snapshots disponíveis.
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-2">
            <div>
              <CardTitle className="text-base">Receitas vs. Despesas</CardTitle>
              <CardDescription>
                Comparativo mensal real em {currency} (sem transferências internas).
              </CardDescription>
            </div>
            <Button asChild size="sm" variant="ghost">
              <Link href="/fluxo">
                Detalhar
                <ArrowRight className="ml-1 h-3.5 w-3.5" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent>
            <div className="h-72 w-full min-w-0">
              {mounted && cashflowData.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={cashflowData}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                    <XAxis dataKey="monthLabel" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} width={64} />
                    <Tooltip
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
                  Sem movimentações mensais para comparar.
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </section>

      {/* Expense Breakdown Section */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">
              Análise de Gastos
            </h2>
            <p className="text-sm text-muted-foreground">
              Total gasto no período:{" "}
              <span className="font-semibold text-foreground">
                {formatMoney(expenseBreakdown.totalBrl)}
              </span>{" "}
              (desconsiderando transferências internas).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button asChild size="sm" variant="outline">
              <Link href="/gastos">
                Ver Gastos & Cartões
                <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
              </Link>
            </Button>

            <Tabs
              value={expensePeriod}
              onValueChange={(v) => setExpensePeriod(v as ExpensePeriod)}
            >
              <TabsList>
                <TabsTrigger value="CURRENT_MONTH">Mês atual</TabsTrigger>
                <TabsTrigger value="LAST_30">30 dias</TabsTrigger>
                <TabsTrigger value="LAST_90">90 dias</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Gastos por Categoria</CardTitle>
              <CardDescription>
                Distribuição das despesas reais por categoria em {currency}.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="h-64 w-full min-w-0">
                {mounted && expenseBreakdown.byCategory.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={expenseBreakdown.byCategory}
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
                        {expenseBreakdown.byCategory.map((item, idx) => (
                          <Cell
                            key={item.name}
                            fill={CHART_COLORS[idx % CHART_COLORS.length]}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                    Sem despesas registradas neste período.
                  </div>
                )}
              </div>

              {expenseBreakdown.byCategory.length > 0 ? (
                <div className="space-y-1.5 border-t pt-3">
                  {expenseBreakdown.byCategory.map((item, idx) => (
                    <div
                      key={item.name}
                      className="flex items-center justify-between text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{
                            backgroundColor:
                              CHART_COLORS[idx % CHART_COLORS.length],
                          }}
                        />
                        <span className="font-medium">{item.name}</span>
                      </div>
                      <div>
                        <span className="font-semibold">
                          {formatMoney(item.valueBrl)}
                        </span>
                        <span className="ml-2 text-muted-foreground">
                          ({formatPercent(item.percentage)})
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Onde Você Mais Gasta (Top Estabelecimentos)
              </CardTitle>
              <CardDescription>
                Maiores despesas agrupadas por descrição (ex.: iFood, Uber,
                mercado).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="h-64 w-full min-w-0">
                {mounted && expenseBreakdown.topMerchants.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={expenseBreakdown.topMerchants}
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
                    Sem despesas registradas neste período.
                  </div>
                )}
              </div>

              {expenseBreakdown.topMerchants.length > 0 ? (
                <div className="space-y-1.5 border-t pt-3">
                  {expenseBreakdown.topMerchants.map((item) => (
                    <div
                      key={item.name}
                      className="flex items-center justify-between gap-2 text-xs"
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
                      <span className="shrink-0 font-semibold">
                        {formatMoney(item.valueBrl)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </section>

      {/* Recommendations ("O que fazer agora") */}
      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">
            O que fazer agora
          </h2>
          <p className="text-sm text-muted-foreground">
            Recomendações determinísticas baseadas nas suas metas, reserva de
            emergência e tetos de orçamento.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {recommendations.map((rec) => {
            const meta = getSeverityMeta(rec.severity);
            const Icon = meta.icon;

            return (
              <Card key={rec.id} className={meta.borderClass}>
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Icon className="h-4 w-4 shrink-0" />
                      <CardTitle className="text-base">{rec.title}</CardTitle>
                    </div>
                    <Badge variant={meta.variant}>{meta.label}</Badge>
                  </div>
                </CardHeader>
                <CardContent className="flex flex-col justify-between gap-4">
                  <p className="text-sm text-muted-foreground">
                    {rec.description}
                  </p>
                  <div>
                    <Button asChild size="sm" variant="outline">
                      <Link href={rec.actionHref}>
                        {rec.actionLabel}
                        <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                      </Link>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>
    </div>
  );
}
