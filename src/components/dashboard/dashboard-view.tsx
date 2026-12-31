"use client";

import { snapshotWindow } from "@/lib/money";

import { AccountType } from "@prisma/client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition, type ReactNode } from "react";
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Landmark,
  Pencil,
  PiggyBank,
  Plus,
  Target,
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
} from "@/lib/engines/advisor";
import type { SilentLeakAuditResult } from "@/lib/ai/insights";
import type { AllMarketIndicators } from "@/lib/integrations/macro-onchain";
import { RECHARTS_TOOLTIP_STYLE } from "@/lib/chart-theme";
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
  totalUsd: number | null;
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
  balance: number | null;
  currency: "BRL" | "USD";
  observedAt: string | null;
  sourceLabel: "Open Finance" | "Binance" | "Atalhos" | "Manual";
}

export interface DashboardGoalPreview {
  totalCount: number;
  totalSavedBrl: number;
  totalTargetBrl: number;
  overallProgressPct: number;
  items: Array<{
    id: string;
    name: string;
    monthsRemaining: number;
    progressPct: number;
    currentSavedBrl: number;
    effectiveTargetBrl: number;
    requiredMonthlyBrl: number;
    status: "OVERDUE" | "COMPLETED" | "ON_TRACK" | "ATTENTION" | "BEHIND";
  }>;
}

export interface DashboardViewProps {
  kpis: {
    month: string;
    complete: boolean;
    grossBrl: number;
    liabilitiesBrl: number;
    totalNetWorthBrl: number;
    showSubtotal: boolean;
    unpriced: string[];
    checkingBalanceBrl: number | null;
    investedTotalBrl: number | null;
    monthlyIncomeBrl: number | null;
    monthlyExpenseBrl: number | null;
    savingsRatePct: number | null;
  };
  accounts: DashboardAccountItem[];
  emergencyFund: EmergencyFundSummary;
  allocationByClass: AllocationSlice[];
  allocationByInstitution: AllocationSlice[];
  allocationByCurrency: AllocationSlice[];
  snapshots: SnapshotPoint[];
  grossHistory: SnapshotPoint[];
  children?: ReactNode;
  monthlyCashflow: MonthlyCashflowPoint[];
  recommendations: Recommendation[];
  cfoInsight?: CfoInsightCardData | null;
  silentLeakAudit?: SilentLeakAuditResult | null;
  indicators?: AllMarketIndicators | null;
  goalsPreview?: DashboardGoalPreview | null;
}

const CHART_COLORS = [
  "#d8b66b",
  "#10b981",
  "#60a5fa",
  "#a78bfa",
  "#f59e0b",
  "#f472b6",
];

export function DashboardView({
  kpis,
  accounts,
  emergencyFund,
  allocationByClass,
  allocationByInstitution,
  allocationByCurrency,
  snapshots,
  grossHistory,
  children,
  monthlyCashflow,
  recommendations,
  cfoInsight = null,
  silentLeakAudit = null,
  indicators = null,
  goalsPreview = null,
}: DashboardViewProps) {
  const router = useRouter();
  const { currency, convertFromBrl, formatMoney, privacyMode } = useCurrency();
  const [mounted, setMounted] = useState(false);
  const [evolutionRange, setEvolutionRange] = useState<"7D" | "30D" | "90D">(
    "90D",
  );
  const [isPending, startTransition] = useTransition();

  // Manual account balance modal state
  const [accDialogOpen, setAccDialogOpen] = useState(false);
  const [editingAccId, setEditingAccId] = useState<string | undefined>();
  const [accName, setAccName] = useState("");
  const [accInstitution, setAccInstitution] = useState("");
  const [accType, setAccType] = useState<AccountType>(AccountType.CHECKING);
  const [accBalance, setAccBalance] = useState("");
  const [accCurrency, setAccCurrency] = useState<"BRL" | "USD">("BRL");
  const [snapshotPending,setSnapshotPending] = useState(false);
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
        const result = await upsertManualAccountAction({
          id: editingAccId,
          name: accName,
          institution: accInstitution,
          type: accType,
          balance: Number(accBalance),
          currency: accCurrency,
        });
        setSnapshotPending(result.snapshotPending);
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
      snapshots.filter(item => currency !== "USD" || item.totalUsd !== null).map((item) => ({
        dateIso: item.dateIso,
        label: formatDateShortBr(item.dateIso),
        value: Number(
          (currency === "USD" ? item.totalUsd! : item.totalBrl).toFixed(2),
        ),
      })),
    [snapshots, currency],
  );

  const grossHistoryData = useMemo(
    () =>
      grossHistory.filter(item => currency !== "USD" || item.totalUsd !== null).map((item) => ({
        dateIso: item.dateIso,
        label: formatDateShortBr(item.dateIso),
        value: Number(
          (currency === "USD" ? item.totalUsd! : item.totalBrl).toFixed(2),
        ),
      })),
    [grossHistory, currency],
  );

  const filteredEvolutionData = useMemo(() => {
    const limit = evolutionRange === "7D" ? 7 : evolutionRange === "30D" ? 30 : 90;
    return snapshotWindow(evolutionData, limit, new Date());
  }, [evolutionData, evolutionRange]);

  const evolutionDelta = useMemo(() => {
    if (filteredEvolutionData.length < 2) return null;
    const first = filteredEvolutionData[0];
    const last = filteredEvolutionData[filteredEvolutionData.length - 1];
    const diff = last.value - first.value;
    const pct = first.value > 0 ? (diff / first.value) * 100 : 0;
    return {
      diff,
      pct,
      isUp: diff >= 0,
      firstLabel: first.label,
    };
  }, [filteredEvolutionData]);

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
    Math.max(0, ((emergencyFund.monthsCovered ?? 0) / 6) * 100),
  );

  const emergencyLabel =
    emergencyFund.status === "INSUFFICIENT" ? "Histórico insuficiente" : emergencyFund.status === "CRITICAL"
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
                  {...RECHARTS_TOOLTIP_STYLE}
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

  function renderPatrimonyChart(points: typeof evolutionData, label: string, fillId: string) {
    return (
      <div className="h-52 w-full min-w-0 pt-1 sm:h-64">
        {mounted && points.length > 0 ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={points}
              margin={{ left: 0, right: 6, top: 6, bottom: 0 }}
            >
              <defs>
                <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#D8B66B" stopOpacity={0.34} />
                  <stop offset="95%" stopColor="#D8B66B" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" opacity={0.08} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 10 }}
                minTickGap={24}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                domain={["auto", "auto"]}
                tick={{ fontSize: 10 }}
                width={52}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => {
                  if (privacyMode) return "•••";
                  const num = Number(v);
                  const prefix = currency === "USD" ? "$" : "R$";
                  return Math.abs(num) >= 1000
                    ? `${prefix}${(num / 1000).toFixed(1)}k`
                    : `${prefix}${num.toFixed(0)}`;
                }}
              />
              <Tooltip
                {...RECHARTS_TOOLTIP_STYLE}
                formatter={(value) =>
                  formatMoney(Number(value ?? 0), currency)
                }
              />
              <Area
                type="monotone"
                dataKey="value"
                name={label}
                stroke="#D8B66B"
                strokeWidth={2}
                fillOpacity={1}
                fill={`url(#${fillId})`}
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
            Sem registros no período.
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {snapshotPending && <p role="status">Saldo salvo. Sincronize novamente para atualizar o histórico.</p>}
      {/* Executive Hero Net Worth & Evolution Card */}
      <Card className="min-w-0 overflow-hidden border-gold/25 bg-card bg-[radial-gradient(ellipse_at_top_right,rgba(216,182,107,0.10),transparent_60%)]">
        <CardContent className="space-y-5 p-4 sm:p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-gold/90">
                {kpis.showSubtotal ? "Patrimônio líquido parcial" : "Patrimônio líquido pessoal"} ({currency})
              </div>
              <div className="flex flex-wrap items-baseline gap-3">
                <h1 className="text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl">
                  {kpis.complete || kpis.showSubtotal ? formatMoney(kpis.totalNetWorthBrl) : "Avaliação pendente"}
                </h1>
                {kpis.complete && evolutionDelta ? (
                  <span
                    className={
                      evolutionDelta.isUp
                        ? "inline-flex items-center rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium tabular-nums text-emerald-500"
                        : "inline-flex items-center rounded-full bg-rose-500/10 px-2.5 py-0.5 text-xs font-medium tabular-nums text-rose-500"
                    }
                  >
                    {evolutionDelta.isUp ? "+" : ""}
                    {formatMoney(evolutionDelta.diff, currency)} (
                    {evolutionDelta.isUp ? "+" : ""}
                    {evolutionDelta.pct.toFixed(2)}%)
                  </span>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">
                {!kpis.complete
                  ? kpis.unpriced.length
                    ? `Falta cotação ou câmbio para ${kpis.unpriced.join(", ")}.`
                    : "Falta saldo ou câmbio de uma conta pessoal."
                  : evolutionDelta
                  ? `Evolução desde ${evolutionDelta.firstLabel}`
                  : "Sem série comparável"}
              </p>
              {kpis.complete && <p className="text-xs">Ativos {formatMoney(kpis.grossBrl)} · Passivos {formatMoney(kpis.liabilitiesBrl)}</p>}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border bg-secondary/60 p-0.5">
                {(["7D", "30D", "90D"] as const).map((range) => (
                  <button
                    key={range}
                    type="button"
                    onClick={() => setEvolutionRange(range)}
                    className={
                      evolutionRange === range
                        ? "rounded-md bg-card px-2.5 py-1 text-xs font-medium text-gold shadow-xs transition-colors duration-150"
                        : "rounded-md px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground"
                    }
                  >
                    {range}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid min-[360px]:grid-cols-2 gap-2.5 sm:gap-3">
            <Link
              href="/transacoes"
              className="group flex min-w-0 items-center justify-between gap-2 rounded-xl border bg-secondary/35 px-3.5 py-2.5 transition-colors duration-150 hover:border-gold/30 hover:bg-secondary/60"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Wallet className="h-3.5 w-3.5 shrink-0 text-gold/80" />
                  <span className="truncate">Em conta</span>
                </div>
                <div className="mt-0.5 break-words text-sm font-semibold tabular-nums sm:text-base">
                  {kpis.checkingBalanceBrl !== null ? formatMoney(kpis.checkingBalanceBrl) : "Indisponível"}
                </div>
              </div>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-gold" />
            </Link>

            <Link
              href="/investimentos"
              className="group flex min-w-0 items-center justify-between gap-2 rounded-xl border bg-secondary/35 px-3.5 py-2.5 transition-colors duration-150 hover:border-gold/30 hover:bg-secondary/60"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Landmark className="h-3.5 w-3.5 shrink-0 text-gold" />
                  <span className="truncate">Investido</span>
                </div>
                <div className="mt-0.5 break-words text-sm font-semibold tabular-nums sm:text-base">
                  {kpis.investedTotalBrl !== null ? formatMoney(kpis.investedTotalBrl) : "Indisponível"}
                </div>
              </div>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-gold" />
            </Link>
          </div>

          {renderPatrimonyChart(filteredEvolutionData, "Patrimônio líquido", "netWorthFill")}
        </CardContent>
      </Card>

      {grossHistoryData.length > 0 && (
        <Card>
          <CardHeader>
            <h2 className="text-base font-semibold">Histórico bruto</h2>
            <CardDescription>
              Valores registrados pelo cálculo anterior, antes do desconto de dívidas.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {renderPatrimonyChart(grossHistoryData, "Patrimônio bruto", "grossHistoryFill")}
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">
                Ver {grossHistoryData.length} registros
              </summary>
              <ul className="mt-2 max-h-56 space-y-1 overflow-auto tabular-nums">
                {grossHistoryData.map((point) => (
                  <li key={point.dateIso} className="flex justify-between gap-4">
                    <time dateTime={point.dateIso.slice(0, 10)}>{point.label}</time>
                    <span>{formatMoney(point.value, currency)}</span>
                  </li>
                ))}
              </ul>
            </details>
          </CardContent>
        </Card>
      )}

      {/* Monthly Pulse (3 concise metrics) */}
      <section className="grid min-[360px]:grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
        <Link href={`/transacoes?personal=1&month=${kpis.month}&type=INCOME`} className="block group">
          <Card className="h-full transition-colors duration-150 group-hover:border-gold/30">
            <CardHeader className="flex flex-row items-center justify-between px-3.5 pb-1.5 sm:px-5">
              <CardDescription className="text-xs">Receitas do Mês</CardDescription>
              <ArrowUpRight className="h-4 w-4 shrink-0 text-emerald-500" />
            </CardHeader>
            <CardContent className="px-3.5 sm:px-5">
              <div className="text-lg font-semibold tabular-nums text-emerald-500 sm:text-2xl">
                {kpis.monthlyIncomeBrl===null?"Sem registros":formatMoney(kpis.monthlyIncomeBrl)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Explicar este total →
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href={`/transacoes?personal=1&month=${kpis.month}&type=EXPENSE`} className="block group">
          <Card className="h-full transition-colors duration-150 group-hover:border-gold/30">
            <CardHeader className="flex flex-row items-center justify-between px-3.5 pb-1.5 sm:px-5">
              <CardDescription className="text-xs">Despesas do Mês</CardDescription>
              <ArrowDownRight className="h-4 w-4 shrink-0 text-rose-500" />
            </CardHeader>
            <CardContent className="px-3.5 sm:px-5">
              <div className="text-lg font-semibold tabular-nums text-rose-500 sm:text-2xl">
                {kpis.monthlyExpenseBrl===null?"Sem registros":formatMoney(kpis.monthlyExpenseBrl)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Explicar este total →
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href="/gastos" className="group min-[360px]:col-span-2 block sm:col-span-1">
          <Card className="h-full transition-colors duration-150 group-hover:border-gold/30">
            <CardHeader className="flex flex-row items-center justify-between px-4 pb-1.5 sm:px-5">
              <CardDescription className="text-xs">Taxa de Poupança</CardDescription>
              <PiggyBank className="h-4 w-4 shrink-0 text-gold" />
            </CardHeader>
            <CardContent className="px-4 sm:px-5">
              <div className="text-xl font-semibold tabular-nums sm:text-2xl">
                {kpis.savingsRatePct === null ? "—" : formatPercent(kpis.savingsRatePct)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Saldo retido no mês →
              </p>
            </CardContent>
          </Card>
        </Link>
      </section>

      {goalsPreview ? (
        <Card className="border-gold/25 bg-card">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Target className="h-4 w-4 text-gold" />
                Metas &amp; Projetos
              </CardTitle>
              <CardDescription className="text-xs tabular-nums">
                {goalsPreview.totalCount > 0
                  ? `${formatMoney(goalsPreview.totalSavedBrl)} acumulados de ${formatMoney(goalsPreview.totalTargetBrl)} (${goalsPreview.overallProgressPct.toFixed(0)}%)`
                  : "Planeje viagem, carro ou imóvel com aporte líquido por prazo"}
              </CardDescription>
            </div>
            <Link
              href="/metas"
              className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-gold hover:underline"
            >
              <span>Gerenciar</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <CardContent>
            {goalsPreview.items.length > 0 ? (
              <div className="grid gap-3 sm:grid-cols-3">
                {goalsPreview.items.map((goal) => (
                  <Link
                    key={goal.id}
                    href="/metas"
                    className="block space-y-2 rounded-xl border border-border/70 bg-secondary/30 p-3 transition-colors duration-150 hover:border-gold/35 hover:bg-secondary/50"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium">
                        {goal.name}
                      </span>
                      <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                        {goal.status === "OVERDUE" ? "Vencida" : goal.monthsRemaining + "m"}
                      </span>
                    </div>
                    <Progress value={goal.progressPct} className="h-1.5" />
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                      <span>{formatMoney(goal.currentSavedBrl)}</span>
                      <span className="text-gold">
                        {goal.status === "OVERDUE" ? "Replanejar" : goal.status === "COMPLETED"
                          ? "100%"
                          : `${formatMoney(goal.requiredMonthlyBrl)}/mês`}
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <Link
                href="/metas"
                className="flex items-center justify-between rounded-xl border border-dashed border-gold/35 bg-gold/5 px-4 py-3 text-xs transition-colors hover:bg-gold/10"
              >
                <span className="text-muted-foreground">
                  Nenhuma meta criada ainda. Toque para simular viagem, carro ou entrada de imóvel.
                </span>
                <span className="shrink-0 font-semibold text-gold">
                  Criar Meta →
                </span>
              </Link>
            )}
          </CardContent>
        </Card>
      ) : null}

      {children}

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
          {emergencyFund.monthsCovered === null ? <p className="text-sm text-muted-foreground">Confira despesas, cotações e pendências para calcular a cobertura.</p> : <>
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
          </div></>}
        </CardContent>
      </Card>

      {/* Charts Grid */}
      <section className="grid gap-5 lg:grid-cols-2">
        <Card className="min-w-0 overflow-hidden">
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

        <Card className="min-w-0 overflow-hidden">
          <CardHeader className="flex flex-row items-start justify-between gap-2">
            <div>
              <CardTitle className="text-base">Receitas vs. Despesas</CardTitle>
              <CardDescription>
                Comparativo mensal real em {currency} (sem transferências internas).
              </CardDescription>
            </div>
            <Button asChild size="sm" variant="ghost">
              <Link href="/gastos">
                Detalhar
                <ArrowRight className="ml-1 h-3.5 w-3.5" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="px-2 sm:px-6">
            <div className="h-72 w-full min-w-0">
              {mounted && cashflowData.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={cashflowData}
                    margin={{ left: 0, right: 8, top: 8, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" opacity={0.08} />
                    <XAxis
                      dataKey="monthLabel"
                      tick={{ fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 10 }}
                      width={44}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v) =>
                        Number(v) >= 1000
                          ? `${(Number(v) / 1000).toFixed(0)}k`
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
        <CardContent className="space-y-5">
          {[
            {
              title: "Contas & Corretoras (BRL)",
              items: accounts.filter(
                (acc) =>
                  acc.type !== AccountType.CREDIT_CARD &&
                  acc.currency !== "USD",
              ),
            },
            {
              title: "Contas Globais & Cripto (USD)",
              items: accounts.filter(
                (acc) =>
                  acc.type !== AccountType.CREDIT_CARD &&
                  acc.currency === "USD",
              ),
            },
            {
              title: "Cartões de Crédito",
              items: accounts.filter(
                (acc) => acc.type === AccountType.CREDIT_CARD,
              ),
            },
          ]
            .filter((group) => group.items.length > 0)
            .map((group) => (
              <div key={group.title} className="space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {group.title}
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {group.items.map((acc) => (
                    <div
                      key={acc.id}
                      className="flex min-w-0 flex-wrap items-center justify-between gap-2.5 rounded-lg border p-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium">
                            {acc.institution}
                          </span>
                          <Badge variant="outline" className="shrink-0 text-[10px]">
                            {acc.sourceLabel}
                          </Badge>
                        </div>
                        <div className="truncate text-xs text-muted-foreground">
                          {acc.name} • {ACCOUNT_TYPE_LABELS[acc.type]}
                          <p>{acc.observedAt ? "Saldo em " + formatDateShortBr(acc.observedAt) : "Saldo sem data"}</p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="text-sm font-semibold">
                          {acc.balance===null ? "Não informado" :formatMoney(acc.balance, acc.currency)}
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
              </div>
            ))}
        </CardContent>
      </Card>

      {/* Metas & Projetos Preview */}
      <CfoInsightsSection
        cfoInsight={cfoInsight}
        silentLeakAudit={silentLeakAudit}
        indicators={indicators}
        recommendations={recommendations}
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
                  disabled={!!editingAccId} value={accType}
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
                  disabled={!!editingAccId} value={accCurrency}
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
