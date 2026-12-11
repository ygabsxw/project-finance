"use client";

import { AccountType } from "@prisma/client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Info,
  Landmark,
  Pencil,
  PiggyBank,
  Plus,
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
import { upsertManualAccountAction } from "@/actions/accounts";
import {
  CfoInsightsSection,
  type CfoInsightCardData,
} from "@/components/dashboard/cfo-insights-section";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type {
  EmergencyFundSummary,
  Recommendation,
  RecommendationSeverity,
} from "@/lib/engines/advisor";
import type { SilentLeakAuditResult } from "@/lib/ai/insights";
import type { AllMarketIndicators } from "@/lib/integrations/macro-onchain";
import {
  ACCOUNT_TYPE_LABELS,
  formatDateShortBr,
  formatPercent,
} from "@/lib/format";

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

export interface DashboardAccountItem {
  id: string;
  name: string;
  institution: string;
  type: AccountType;
  balance: number;
  currency: "BRL" | "USD";
  sourceLabel: "Open Finance" | "Binance" | "Manual";
}

export interface DashboardViewProps {
  kpis: {
    totalNetWorthBrl: number;
    checkingBalanceBrl: number;
    investedTotalBrl: number;
    monthlyIncomeBrl: number;
    monthlyExpenseBrl: number;
    savingsRatePct: number;
  };
  accounts: DashboardAccountItem[];
  emergencyFund: EmergencyFundSummary;
  allocationByClass: AllocationSlice[];
  allocationByInstitution: AllocationSlice[];
  allocationByCurrency: AllocationSlice[];
  snapshots: SnapshotPoint[];
  monthlyCashflow: MonthlyCashflowPoint[];
  recommendations: Recommendation[];
  cfoInsight?: CfoInsightCardData | null;
  silentLeakAudit?: SilentLeakAuditResult | null;
  indicators?: AllMarketIndicators | null;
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
  accounts,
  emergencyFund,
  allocationByClass,
  allocationByInstitution,
  allocationByCurrency,
  snapshots,
  monthlyCashflow,
  recommendations,
  cfoInsight = null,
  silentLeakAudit = null,
  indicators = null,
}: DashboardViewProps) {
  const router = useRouter();
  const { currency, convertFromBrl, formatMoney } = useCurrency();
  const [mounted, setMounted] = useState(false);
  const [isPending, startTransition] = useTransition();

  // Manual account balance modal state
  const [accDialogOpen, setAccDialogOpen] = useState(false);
  const [editingAccId, setEditingAccId] = useState<string | undefined>();
  const [accName, setAccName] = useState("");
  const [accInstitution, setAccInstitution] = useState("");
  const [accType, setAccType] = useState<AccountType>(AccountType.CHECKING);
  const [accBalance, setAccBalance] = useState("");
  const [accCurrency, setAccCurrency] = useState<"BRL" | "USD">("BRL");
  const [accError, setAccError] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  function openNewAccountModal() {
    setEditingAccId(undefined);
    setAccName("");
    setAccInstitution("");
    setAccType(AccountType.CHECKING);
    setAccBalance("");
    setAccCurrency("BRL");
    setAccError(null);
    setAccDialogOpen(true);
  }

  function openEditAccountModal(acc: DashboardAccountItem) {
    setEditingAccId(acc.id);
    setAccName(acc.name);
    setAccInstitution(acc.institution);
    setAccType(acc.type);
    setAccBalance(String(acc.balance));
    setAccCurrency(acc.currency);
    setAccError(null);
    setAccDialogOpen(true);
  }

  function handleSaveAccount(e: React.FormEvent) {
    e.preventDefault();
    setAccError(null);
    startTransition(async () => {
      try {
        await upsertManualAccountAction({
          id: editingAccId,
          name: accName,
          institution: accInstitution,
          type: accType,
          balance: Number(accBalance),
          currency: accCurrency,
        });
        setAccDialogOpen(false);
        router.refresh();
      } catch (err) {
        setAccError(
          err instanceof Error ? err.message : "Erro ao salvar conta.",
        );
      }
    });
  }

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

      {/* Accounts & Balances Section (supports manual balance updates for Flash/Nomad/Revolut) */}
      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Contas & Saldos</CardTitle>
            <CardDescription>
              Saldos sincronizados via Open Finance/Binance ou atualizados
              manualmente (Flash VA, Nomad, Revolut, Inter Global).
            </CardDescription>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={openNewAccountModal}
          >
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            Conta Manual
          </Button>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {accounts.map((acc) => (
              <div
                key={acc.id}
                className="flex items-center justify-between gap-3 rounded-lg border p-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-medium">
                      {acc.institution}
                    </span>
                    <Badge variant="outline" className="text-[10px]">
                      {acc.sourceLabel}
                    </Badge>
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    {acc.name} • {ACCOUNT_TYPE_LABELS[acc.type]}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="text-sm font-semibold">
                    {formatMoney(acc.balance, acc.currency)}
                  </span>
                  {acc.sourceLabel === "Manual" ? (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7"
                      onClick={() => openEditAccountModal(acc)}
                      title="Atualizar saldo"
                      aria-label="Atualizar saldo"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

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

      <CfoInsightsSection
        cfoInsight={cfoInsight}
        silentLeakAudit={silentLeakAudit}
        indicators={indicators}
      />

      {/* Manual Account Balance Dialog */}
      <Dialog open={accDialogOpen} onOpenChange={setAccDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingAccId ? "Atualizar Saldo da Conta" : "Adicionar Conta Manual"}
            </DialogTitle>
            <DialogDescription>
              Mantenha o saldo atualizado de contas sem Open Finance (Flash VA,
              Nomad, Revolut, Inter Global).
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveAccount} className="space-y-3">
            {accError ? (
              <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {accError}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium">Instituição</label>
                <Input
                  value={accInstitution}
                  onChange={(e) => setAccInstitution(e.target.value)}
                  placeholder="Ex: Flash, Nomad, Revolut"
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Nome da conta</label>
                <Input
                  value={accName}
                  onChange={(e) => setAccName(e.target.value)}
                  placeholder="Ex: Cartão Flash (VA)"
                  required
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <label className="text-xs font-medium">Tipo</label>
                <Select
                  value={accType}
                  onValueChange={(v) => setAccType(v as AccountType)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.values(AccountType).map((t) => (
                      <SelectItem key={t} value={t}>
                        {ACCOUNT_TYPE_LABELS[t]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium">Moeda</label>
                <Select
                  value={accCurrency}
                  onValueChange={(v) => setAccCurrency(v as "BRL" | "USD")}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="BRL">BRL (R$)</SelectItem>
                    <SelectItem value="USD">USD ($)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium">Saldo atual</label>
                <Input
                  type="number"
                  step="0.01"
                  value={accBalance}
                  onChange={(e) => setAccBalance(e.target.value)}
                  placeholder="0.00"
                  required
                />
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAccDialogOpen(false)}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "Salvando..." : "Salvar Saldo"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
