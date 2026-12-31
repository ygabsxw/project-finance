"use client";

import { AssetClass, GoalCategory } from "@prisma/client";
import {
  AlertTriangle,
  Building2,
  Calendar,
  Car,
  CheckCircle2,
  ChevronRight,
  Coins,
  Link2,
  Pencil,
  Plane,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  addGoalContributionAction,
  deleteFinancialGoalAction,
  upsertFinancialGoalAction,
} from "@/actions/goals";
import { useCurrency } from "@/components/providers/currency-provider";
import { Badge } from "@/components/ui/badge";
import { DetailDrawer } from "@/components/ui/detail-drawer";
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
import { Slider } from "@/components/ui/slider";
import { ASSET_CLASS_LABELS, formatCurrency } from "@/lib/format";
import {
  compareGoalPriorities,
  GOAL_CATEGORY_LABELS,
  simulateGoalWhatIf,
  type EvaluatedGoal,
  type GoalsOverviewResult,
} from "@/lib/engines/goals";
import { cn } from "@/lib/utils";

export interface AvailableGoalAsset {
  id: string;
  symbol: string;
  name: string;
  assetClass: AssetClass;
  institution: string;
  currency: "BRL" | "USD";
  totalNative: number;
  totalBrl: number | null;
  linkedByGoalId: Array<{ goalId: string; allocationPct: number }>;
  totalLinkedPct: number;
}

interface GoalsViewProps {
  overview: GoalsOverviewResult;
  availableAssets: AvailableGoalAsset[];
}

interface GoalTemplatePreset {
  id: string;
  label: string;
  name: string;
  category: GoalCategory;
  targetAmount: number;
  downPaymentPct: number | null;
  monthsAhead: number;
  currency: "BRL" | "USD";
  adjustForInflation: boolean;
}

const GOAL_TEMPLATES: GoalTemplatePreset[] = [
  {
    id: "travel",
    label: "Viagem (R$ 10k / 6m)",
    name: "Viagem",
    category: GoalCategory.TRAVEL,
    targetAmount: 10000,
    downPaymentPct: null,
    monthsAhead: 6,
    currency: "BRL",
    adjustForInflation: false,
  },
  {
    id: "car",
    label: "Carro (R$ 80k / 36m)",
    name: "Troca de Carro",
    category: GoalCategory.VEHICLE,
    targetAmount: 80000,
    downPaymentPct: null,
    monthsAhead: 36,
    currency: "BRL",
    adjustForInflation: true,
  },
  {
    id: "apartment",
    label: "Apê 500k (Entrada 20%)",
    name: "Entrada Apartamento",
    category: GoalCategory.REAL_ESTATE,
    targetAmount: 500000,
    downPaymentPct: 20,
    monthsAhead: 60,
    currency: "BRL",
    adjustForInflation: true,
  },
  {
    id: "emergency",
    label: "Reserva 6 Meses",
    name: "Reserva de Segurança",
    category: GoalCategory.EMERGENCY,
    targetAmount: 18000,
    downPaymentPct: null,
    monthsAhead: 12,
    currency: "BRL",
    adjustForInflation: false,
  },
  {
    id: "intl",
    label: "Viagem Exterior (USD)",
    name: "Viagem Internacional",
    category: GoalCategory.TRAVEL,
    targetAmount: 3000,
    downPaymentPct: null,
    monthsAhead: 12,
    currency: "USD",
    adjustForInflation: false,
  },
];

function GoalCategoryIcon({
  category,
  className,
}: {
  category: GoalCategory;
  className?: string;
}) {
  switch (category) {
    case GoalCategory.TRAVEL:
      return <Plane className={className} />;
    case GoalCategory.VEHICLE:
      return <Car className={className} />;
    case GoalCategory.REAL_ESTATE:
      return <Building2 className={className} />;
    case GoalCategory.EMERGENCY:
      return <ShieldCheck className={className} />;
    case GoalCategory.PURCHASE:
      return <ShoppingBag className={className} />;
    default:
      return <Target className={className} />;
  }
}

function getFutureMonthString(monthsAhead: number): string {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() + monthsAhead);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

function formatMonthYearBr(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString("pt-BR", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function getGoalStatusBadge(status: EvaluatedGoal["status"]) {
  switch (status) {
    case "COMPLETED":
      return (
        <Badge className="border-emerald-500/40 bg-emerald-500/15 text-emerald-500">
          Concluída
        </Badge>
      );
    case "ON_TRACK":
      return (
        <Badge
          variant="outline"
          className="border-gold/40 bg-gold/10 text-gold"
        >
          No Ritmo
        </Badge>
      );
    case "ATTENTION":
      return (
        <Badge
          variant="outline"
          className="border-amber-500/40 bg-amber-500/10 text-amber-500"
        >
          Atenção
        </Badge>
      );
    case "OVERDUE":
      return <Badge variant="destructive">Vencida</Badge>;
    case "BEHIND":
      return (
        <Badge
          variant="outline"
          className="border-rose-500/40 bg-rose-500/10 text-rose-500"
        >
          Abaixo do Ritmo
        </Badge>
      );
  }
}

export function GoalsView({ overview, availableAssets }: GoalsViewProps) {
  const router = useRouter();
  const { privacyMode, formatMoney } = useCurrency();
  const [isPending, startTransition] = useTransition();

  // Detail Drawer State
  const goalDetailTrigger = useRef<HTMLElement | null>(null);
  const [selectedGoalId, setSelectedGoalId] = useState<string | null>(null);
  const selectedGoal = useMemo(
    () => overview.goals.find((g) => g.id === selectedGoalId) ?? null,
    [overview.goals, selectedGoalId],
  );

  // What-if simulator state (reset whenever selectedGoal changes)
  const [priorityId, setPriorityId] = useState<string>("");
  const [budgetInput, setBudgetInput] = useState<string>("");
  const [simMonthly, setSimMonthly] = useState<number>(1000);
  const [simMonths, setSimMonths] = useState<number>(12);
  const contributionRequest = useRef<{ goalId: string; amount: number; id: string } | null>(null);
  const [quickContributionInput, setQuickContributionInput] = useState("");
  const [drawerError, setDrawerError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedGoal) return;
    setSimMonthly(
      Math.max(
        50,
        Math.round(
          selectedGoal.monthlyContributionPlan ??
            selectedGoal.requiredMonthlyContribution ??
            500,
        ),
      ),
    );
    setSimMonths(Math.max(1, selectedGoal.monthsRemaining));
    setQuickContributionInput("");
    setDrawerError(null);
  }, [selectedGoal]);

  // Create / Edit Dialog State
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingGoalId, setEditingGoalId] = useState<string | undefined>();
  const [name, setName] = useState("");
  const [category, setCategory] = useState<GoalCategory>(GoalCategory.CUSTOM);
  const [targetAmount, setTargetAmount] = useState("");
  const [useDownPayment, setUseDownPayment] = useState(false);
  const [downPaymentPct, setDownPaymentPct] = useState("20");
  const [priorManualSavedAmount, setPriorManualSavedAmount] = useState<number>();
  const [manualSavedAmount, setManualSavedAmount] = useState("0");
  const [monthlyPlan, setMonthlyPlan] = useState("");
  const [goalCurrency, setGoalCurrency] = useState<"BRL" | "USD">("BRL");
  const [targetMonth, setTargetMonth] = useState(getFutureMonthString(12));
  const [adjustForInflation, setAdjustForInflation] = useState(false);
  const [notes, setNotes] = useState("");
  const [selectedLinks, setSelectedLinks] = useState<Record<string, number>>({});
  const [formError, setFormError] = useState<string | null>(null);

  function formatGoalNative(amount: number, curr: "BRL" | "USD"): string {
    if (privacyMode) {
      return curr === "USD" ? "$ •••••" : "R$ •••••";
    }
    return formatCurrency(amount, curr);
  }

  function applyPreset(preset: GoalTemplatePreset) {
    setName(preset.name);
    setCategory(preset.category);
    setTargetAmount(String(preset.targetAmount));
    if (preset.downPaymentPct !== null) {
      setUseDownPayment(true);
      setDownPaymentPct(String(preset.downPaymentPct));
    } else {
      setUseDownPayment(false);
      setDownPaymentPct("20");
    }
    setGoalCurrency(preset.currency);
    setTargetMonth(getFutureMonthString(preset.monthsAhead));
    setAdjustForInflation(preset.adjustForInflation);
  }

  function openNewGoalModal(preset?: GoalTemplatePreset) {
    setEditingGoalId(undefined);
    setManualSavedAmount("0");
    setMonthlyPlan("");
    setNotes("");
    setSelectedLinks({});
    setFormError(null);
    if (preset) {
      applyPreset(preset);
    } else {
      setName("");
      setCategory(GoalCategory.CUSTOM);
      setTargetAmount("");
      setUseDownPayment(false);
      setDownPaymentPct("20");
      setGoalCurrency("BRL");
      setTargetMonth(getFutureMonthString(12));
      setAdjustForInflation(false);
    }
    setDialogOpen(true);
  }

  function openEditGoalModal(goal: EvaluatedGoal) {
    setEditingGoalId(goal.id);
    setName(goal.name);
    setCategory(goal.category);
    setTargetAmount(String(goal.fullAssetTargetAmount));
    if (goal.downPaymentPct !== null) {
      setUseDownPayment(true);
      setDownPaymentPct(String(goal.downPaymentPct));
    } else {
      setUseDownPayment(false);
      setDownPaymentPct("20");
    }
    setManualSavedAmount(String(goal.manualSavedAmount));
    setPriorManualSavedAmount(goal.manualSavedAmount);
    setMonthlyPlan(
      goal.monthlyContributionPlan !== null
        ? String(goal.monthlyContributionPlan)
        : "",
    );
    setGoalCurrency(goal.currency);
    setTargetMonth(goal.targetDateIso.slice(0, 7));
    setAdjustForInflation(goal.adjustForInflation);
    setNotes(goal.notes ?? "");
    const linksMap: Record<string, number> = {};
    for (const link of goal.assetLinks) {
      linksMap[link.assetId] = link.allocationPct;
    }
    setSelectedLinks(linksMap);
    setFormError(null);
    setDialogOpen(true);
  }

  function toggleAssetLink(assetId: string, freePct: number) {
    setSelectedLinks((prev) => {
      const next = { ...prev };
      if (next[assetId] !== undefined) {
        delete next[assetId];
      } else {
        next[assetId] = Math.max(1, Math.min(100, Math.round(freePct)));
      }
      return next;
    });
  }

  function handleSaveGoal(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    const linksPayload = Object.entries(selectedLinks).map(
      ([assetId, allocationPct]) => ({
        assetId,
        allocationPct,
      }),
    );

    startTransition(async () => {
      try {
        await upsertFinancialGoalAction({
          id: editingGoalId,
          name,
          category,
          targetAmount: Number(targetAmount),
          downPaymentPct: useDownPayment ? Number(downPaymentPct) : null,
          manualSavedAmount: Number(manualSavedAmount || 0),
          priorManualSavedAmount: editingGoalId ? priorManualSavedAmount : undefined,
          monthlyContributionPlan: monthlyPlan ? Number(monthlyPlan) : null,
          currency: goalCurrency,
          targetDate: targetMonth,
          adjustForInflation,
          notes: notes.trim() || null,
          assetLinks: linksPayload,
        });
        setDialogOpen(false);
        router.refresh();
      } catch (err) {
        setFormError(
          err instanceof Error ? err.message : "Erro ao salvar meta.",
        );
      }
    });
  }

  function handleQuickContribution(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedGoal) return;
    const numeric = Number(quickContributionInput);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      setDrawerError("Informe um valor maior que zero.");
      return;
    }
    setDrawerError(null);
    const previous = contributionRequest.current;
    const requestId = previous?.goalId === selectedGoal.id && previous.amount === numeric
      ? previous.id : crypto.randomUUID();
    contributionRequest.current = { goalId: selectedGoal.id, amount: numeric, id: requestId };
    startTransition(async () => {
      try {
        await addGoalContributionAction({
          requestId,
          id: selectedGoal.id,
          amount: numeric,
        });
        contributionRequest.current = null;
        setQuickContributionInput("");
        router.refresh();
      } catch (err) {
        setDrawerError(
          err instanceof Error ? err.message : "Erro ao registrar aporte.",
        );
      }
    });
  }

  function handleDeleteGoal(id: string) {
    startTransition(async () => {
      await deleteFinancialGoalAction({ id });
      setSelectedGoalId(null);
      router.refresh();
    });
  }

  const whatIf = useMemo(() => {
    if (!selectedGoal || selectedGoal.valuationMissing) return null;
    return simulateGoalWhatIf({
      currentSaved: selectedGoal.currentSavedAmount,
      effectiveTarget: selectedGoal.effectiveTargetAmount,
      netAnnualReturnPct: selectedGoal.recommendation.netAnnualReturnPct,
      monthlyContribution: simMonthly,
      monthsForContributionCalc: simMonths,
    });
  }, [selectedGoal, simMonthly, simMonths]);

  const sliderMaxMonthly = useMemo(() => {
    if (!selectedGoal) return 10000;
    const base = Math.max(
      selectedGoal.requiredMonthlyContribution * 2.5,
      selectedGoal.effectiveTargetAmount / 4,
      2000,
    );
    return Math.ceil(base / 100) * 100;
  }, [selectedGoal]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Metas &amp; Projetos
          </h1>
          <p className="text-sm text-muted-foreground">
            Planejamento por objetivo com cálculo líquido de IR, prazo e fluxo
            mensal real.
          </p>
        </div>

        <Button type="button" onClick={() => openNewGoalModal()}>
          <Plus className="mr-2 h-4 w-4" />
          Nova Meta
        </Button>
      </div>

      {overview.ratesMissing && (
        <p role="status" className="rounded-lg border border-border p-3 text-sm text-muted-foreground">
          Os totais em reais precisam das cotações dos ativos e das moedas da carteira.
        </p>
      )}

      {/* Top Feasibility Bento */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 lg:gap-4">
        <Card className="sm:col-span-2 border-gold/25 bg-card lg:col-span-1">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs text-gold/90">
              Acumulado nas Metas
            </CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {overview.ratesMissing ? "Indisponível" : formatMoney(overview.totalSavedBrl)}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {!overview.ratesMissing && <Progress value={overview.overallProgressPct} className="h-2" />}
            <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground tabular-nums">
              {!overview.ratesMissing && <span>{overview.overallProgressPct.toFixed(1)}% concluído</span>}
              <span>Alvo: {overview.ratesMissing ? "Indisponível" : formatMoney(overview.totalTargetBrl)}</span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">
              Aportes no prazo e sobra estimada
            </CardDescription>
            <CardTitle className="text-lg tabular-nums sm:text-2xl">
              {overview.ratesMissing ? "Indisponível" : formatMoney(overview.totalRequiredMonthlyBrl)}
              <span className="text-xs font-normal text-muted-foreground">
                /mês
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {overview.cashflowFeasible === null ? (
                <Badge variant="outline">Histórico insuficiente</Badge>
              ) : overview.cashflowFeasible ? (
                <Badge className="border-emerald-500/40 bg-emerald-500/15 text-[10px] text-emerald-500">
                  <CheckCircle2 className="mr-1 h-3 w-3" />
                  Cabe na sobra estimada
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="border-amber-500/40 bg-amber-500/10 text-[10px] text-amber-500"
                >
                  <AlertTriangle className="mr-1 h-3 w-3" />
                  Acima da sobra estimada
                </Badge>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground tabular-nums">
              {overview.estimatedMonthlySurplusBrl === null
                ? "A estimativa usa três competências completas, com receitas e despesas."
                : `Sobra média (3 meses): ${formatMoney(overview.estimatedMonthlySurplusBrl)}/mês`}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">
              Carteira Carimbada vs. Livre
            </CardDescription>
            <CardTitle className="text-lg tabular-nums sm:text-2xl">
              {overview.ratesMissing ? "Indisponível" : formatMoney(overview.freePortfolioBrl)}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            <p className="text-xs text-muted-foreground">
              Livre para longo prazo
            </p>
            <p className="text-[11px] text-muted-foreground tabular-nums">
              Carimbado em projetos: {overview.ratesMissing ? "Indisponível" : formatMoney(overview.earmarkedPortfolioBrl)}
            </p>
          </CardContent>
        </Card>
      </section>

      {/* Goals Grid or Inspiring Empty State */}
      {overview.goals.length > 0 ? (
        <section className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {overview.goals.map((goal) => (
            <Card
              key={goal.id}
              onClick={(event) => {
                goalDetailTrigger.current = event.currentTarget;
                setSelectedGoalId(goal.id);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  goalDetailTrigger.current = event.currentTarget;
                  setSelectedGoalId(goal.id);
                }
              }}
              tabIndex={0}
              role="button"
              aria-label={`Detalhes de ${goal.name}`}
              className="group cursor-pointer focus-visible:outline-2 focus-visible:outline-ring transition-colors duration-150 hover:border-gold/40 hover:bg-card/90"
            >
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gold/30 bg-gold/10 text-gold">
                      <GoalCategoryIcon category={goal.category} className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <CardTitle className="break-words text-base">
                        {goal.name}
                      </CardTitle>
                      <CardDescription className="flex items-center gap-1.5 text-xs tabular-nums">
                        <Calendar className="h-3 w-3 shrink-0" />
                        <span>
                          {formatMonthYearBr(goal.targetDateIso)} •{" "}
                          {goal.status === "OVERDUE" ? "prazo vencido" : `${goal.monthsRemaining}m`}
                        </span>
                      </CardDescription>
                    </div>
                  </div>
                  <div className="shrink-0">
                    {goal.valuationMissing ? <Badge variant="outline">Saldo parcial</Badge> : getGoalStatusBadge(goal.status)}
                  </div>
                </div>

                {(goal.downPaymentPct !== null ||
                  goal.adjustForInflation ||
                  goal.currency === "USD") && (
                  <div className="flex flex-wrap gap-1 pt-2">
                    {goal.downPaymentPct !== null ? (
                      <Badge variant="secondary" className="text-[10px]">
                        Entrada {goal.downPaymentPct}%
                      </Badge>
                    ) : null}
                    {goal.adjustForInflation ? (
                      <Badge variant="secondary" className="text-[10px]">
                        Corrigido IPCA
                      </Badge>
                    ) : null}
                    {goal.currency === "USD" ? (
                      <Badge
                        variant="outline"
                        className="border-gold/30 text-[10px] text-gold"
                      >
                        USD
                      </Badge>
                    ) : null}
                  </div>
                )}
              </CardHeader>

              <CardContent className="space-y-3">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-1 text-xs tabular-nums">
                    <span className="font-semibold text-foreground">
                      {goal.valuationMissing ? "Cotação pendente" : formatGoalNative(goal.currentSavedAmount, goal.currency)}
                    </span>
                    <span className="text-muted-foreground">
                      de{" "}
                      {formatGoalNative(goal.effectiveTargetAmount, goal.currency)}
                    </span>
                  </div>
                  {!goal.valuationMissing && <Progress value={goal.progressPct} className="h-2" />}
                </div>

                <div className="flex items-center justify-between border-t border-border/60 pt-2.5 text-xs">
                  <div>
                    <div className="text-[11px] text-muted-foreground">
                      Aporte sugerido
                    </div>
                    <div className="font-semibold text-gold tabular-nums">
                      {goal.valuationMissing ? "Indisponível" : goal.status === "COMPLETED"
                        ? "Meta atingida!"
                        : goal.status === "OVERDUE"
                          ? "Revisar prazo"
                          : `${formatGoalNative(goal.requiredMonthlyContribution, goal.currency)}/mês`}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 text-right text-[11px] text-muted-foreground">
                    <span className="hidden max-w-[130px] truncate sm:inline">
                      {goal.recommendation.horizonLabel.split(" ")[0]} Prazo
                    </span>
                    <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-gold" />
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </section>
      ) : (
        <Card className="border-gold/25 bg-card">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="h-4 w-4 text-gold" />
              Comece seu primeiro projeto financeiro
            </CardTitle>
            <CardDescription>
              Escolha um modelo abaixo ou crie uma meta personalizada para
              descobrir quanto aportar por mês e onde investir conforme o prazo.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {GOAL_TEMPLATES.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => openNewGoalModal(preset)}
                className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-secondary/40 p-3.5 text-left transition-colors duration-150 hover:border-gold/40 hover:bg-secondary/70"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gold/30 bg-gold/10 text-gold">
                    <GoalCategoryIcon
                      category={preset.category}
                      className="h-4 w-4"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold">
                      {preset.name}
                    </div>
                    <div className="text-xs text-muted-foreground tabular-nums">
                      {preset.label}
                    </div>
                  </div>
                </div>
                <Plus className="h-4 w-4 shrink-0 text-gold" />
              </button>
            ))}
          </CardContent>
        </Card>
      )}

      {!overview.ratesMissing && overview.goals.length >= 2 && (() => {
        const budget = budgetInput === "" ? overview.estimatedMonthlySurplusBrl ?? 0 : Number(budgetInput);
        const ordered = [
          ...overview.goals.filter((goal) => goal.id === priorityId),
          ...overview.goals.filter((goal) => goal.id !== priorityId),
        ];
        const baseline = compareGoalPriorities(overview.goals, budget);
        const scenario = compareGoalPriorities(ordered, budget);
        return (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Compare prioridades</CardTitle>
              <CardDescription>Simule um único orçamento mensal em reais. A projeção usa os saldos atuais, sem rendimento futuro, e destina a sobra de cada mês à meta seguinte.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-sm">
                  <span>Orçamento mensal (R$)</span>
                  <Input type="number" min={0} max={1_000_000_000} step={0.01} placeholder={String(overview.estimatedMonthlySurplusBrl ?? "")} value={budgetInput} onChange={(event) => setBudgetInput(event.target.value)} />
                </label>
                <label className="space-y-1 text-sm">
                  <span>Prioridade</span>
                  <select className="h-9 w-full rounded-md border border-input bg-background px-2" value={priorityId} onChange={(event) => setPriorityId(event.target.value)}>
                    <option value="">Ordem de vencimento</option>
                    {overview.goals.map((goal) => <option key={goal.id} value={goal.id}>{goal.name}</option>)}
                  </select>
                </label>
              </div>
              <ul className="divide-y text-sm">
                {ordered.map((goal, i) => {
                  const baseMonth = baseline.find((item) => item.id === goal.id)?.completionMonth;
                  const nextMonth = scenario[i].completionMonth;
                  return (
                    <li key={goal.id} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2">
                      <span className="break-words">{goal.name}</span>
                      <span className="text-muted-foreground">
                        {nextMonth === 0 ? "Atingida" : nextMonth === null ? "Sem aporte previsto" : `${nextMonth} mês(es)`}
                        {baseMonth != null && nextMonth != null && baseMonth !== nextMonth ? ` (antes: ${baseMonth} mês(es))` : ""}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>
        );
      })()}

      {/* Goal Detail Drawer — Mobile Bottom Sheet / Desktop Side Sheet */}
      {selectedGoal ? (
        <DetailDrawer title={`Detalhes da meta ${selectedGoal.name}`} onClose={() => setSelectedGoalId(null)}
          restoreFocus={() => goalDetailTrigger.current?.focus()}>
            {/* Drawer Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-gold/35 bg-gold/10 text-gold">
                  <GoalCategoryIcon
                    category={selectedGoal.category}
                    className="h-5 w-5"
                  />
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xl font-semibold tracking-tight">
                      {selectedGoal.name}
                    </h2>
                    {selectedGoal.valuationMissing ? <Badge variant="outline">Saldo parcial</Badge> : getGoalStatusBadge(selectedGoal.status)}
                  </div>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {selectedGoal.categoryLabel} • Alvo em{" "}
                    {formatMonthYearBr(selectedGoal.targetDateIso)} (
                    {selectedGoal.monthsRemaining} meses /{" "}
                    {selectedGoal.daysRemaining} dias)
                  </p>
                </div>
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                onClick={() => setSelectedGoalId(null)}
                aria-label="Fechar detalhes da meta"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            {/* Progress Summary */}
            <div className="mt-5 rounded-xl border border-gold/25 bg-secondary/40 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <p className="text-[11px] font-medium uppercase tracking-wider text-gold/90">
                    Acumulado no Projeto
                  </p>
                  <div className="mt-0.5 text-2xl font-semibold tracking-tight tabular-nums">
                    {selectedGoal.valuationMissing ? "Cotação pendente" : formatGoalNative(
                      selectedGoal.currentSavedAmount,
                      selectedGoal.currency,
                    )}
                  </div>
                </div>
                <div className="text-right text-xs text-muted-foreground tabular-nums">
                  <div>Meta efetiva</div>
                  <div className="font-semibold text-foreground">
                    {formatGoalNative(
                      selectedGoal.effectiveTargetAmount,
                      selectedGoal.currency,
                    )}
                  </div>
                </div>
              </div>

              {!selectedGoal.valuationMissing && <Progress value={selectedGoal.progressPct} className="mt-3 h-2" />}

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                {!selectedGoal.valuationMissing && <span>
                  {selectedGoal.progressPct.toFixed(1)}% • Faltam{" "}
                  {formatGoalNative(
                    selectedGoal.remainingAmount,
                    selectedGoal.currency,
                  )}
                </span>}
                {selectedGoal.downPaymentPct !== null ? (
                  <span>
                    Entrada {selectedGoal.downPaymentPct}% de{" "}
                    {formatGoalNative(
                      selectedGoal.fullAssetTargetAmount,
                      selectedGoal.currency,
                    )}
                  </span>
                ) : null}
              </div>

              {selectedGoal.adjustForInflation ? (
                <p className="mt-2 text-[11px] text-muted-foreground tabular-nums">
                  Inclui correção projetada de{" "}
                  {selectedGoal.inflationAnnualPct.toFixed(2)}% a.a. (base hoje:{" "}
                  {formatGoalNative(
                    selectedGoal.baseTargetAmount,
                    selectedGoal.currency,
                  )}
                  ).
                </p>
              ) : null}
            </div>

            {selectedGoal.status === "OVERDUE" && <p className="mt-4 text-sm text-muted-foreground">A data alvo passou. Defina um novo prazo ou simule um horizonte abaixo.</p>}
            {selectedGoal.status !== "OVERDUE" && !selectedGoal.valuationMissing && (
            <div className="mt-4 space-y-3 rounded-xl border border-border/80 bg-background/60 p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-gold">
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>{selectedGoal.recommendation.strategyTitle}</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {selectedGoal.recommendation.horizonLabel} •{" "}
                    {selectedGoal.recommendation.benchmarkLabel}
                  </p>
                </div>
                <Badge variant="outline" className="shrink-0 text-[10px] tabular-nums">
                  ~{selectedGoal.recommendation.netAnnualReturnPct.toFixed(2)}%
                  líq. a.a.
                </Badge>
              </div>

              <div className="rounded-lg border border-gold/20 bg-gold/5 px-3 py-2 text-xs font-medium text-foreground">
                Onde alocar: {selectedGoal.recommendation.recommendedMix}
              </div>

              <p className="text-xs leading-relaxed text-muted-foreground">
                Cenário de retorno e inflação constantes, com aportes ao fim de cada mês. {selectedGoal.recommendation.rationale}
              </p>

              <p className="text-[11px] text-muted-foreground">
                <strong className="text-foreground">Eficiência fiscal:</strong>{" "}
                {selectedGoal.recommendation.taxNote}
              </p>

              {selectedGoal.recommendation.glidePathWarning ? (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-500">
                  {selectedGoal.recommendation.glidePathWarning}
                </div>
              ) : null}

              <div className="flex items-center justify-between border-t border-border/60 pt-2.5 text-xs tabular-nums">
                <span className="text-muted-foreground">
                  Aporte mensal calculado (c/ juros):
                </span>
                <span className="font-semibold text-gold">
                  {formatGoalNative(
                    selectedGoal.requiredMonthlyContribution,
                    selectedGoal.currency,
                  )}
                  /mês
                </span>
              </div>
              {selectedGoal.monthlyYieldSavings > 1 ? (
                <p className="text-[11px] text-emerald-500 tabular-nums">
                  Os juros líquidos reduzem seu esforço em{" "}
                  {formatGoalNative(
                    selectedGoal.monthlyYieldSavings,
                    selectedGoal.currency,
                  )}
                  /mês frente a guardar sem rendimento.
                </p>
              ) : null}
            </div>

            )}

            {/* Interactive What-If Simulator */}
            {whatIf && <div className="mt-4 space-y-4 rounded-xl border border-border/80 bg-background/60 p-4">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <TrendingUp className="h-3.5 w-3.5 text-gold" />
                <span>Simulador Interativo &ldquo;E se?&rdquo;</span>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs tabular-nums">
                  <span className="text-muted-foreground">
                    Se eu aportar por mês:
                  </span>
                  <span className="font-semibold text-foreground">
                    {formatGoalNative(simMonthly, selectedGoal.currency)}/mês
                  </span>
                </div>
                <Slider
                  min={50}
                  max={sliderMaxMonthly}
                  step={50}
                  value={[Math.min(sliderMaxMonthly, simMonthly)]}
                  onValueChange={([v]) => setSimMonthly(v ?? 50)}
                />
                <div className="text-[11px] text-gold tabular-nums">
                  {whatIf?.estimatedMonths === 0
                    ? "Meta já atingida com o saldo atual!"
                    : whatIf?.estimatedMonths !== null &&
                        whatIf?.estimatedMonths !== undefined
                      ? `Você atinge o alvo em ~${whatIf.estimatedMonths} ${whatIf.estimatedMonths === 1 ? "mês" : "meses"}.`
                      : "Aumente o aporte para projetar a conclusão."}
                </div>
              </div>

              <div className="space-y-2 border-t border-border/60 pt-3">
                <div className="flex items-center justify-between text-xs tabular-nums">
                  <span className="text-muted-foreground">
                    Se eu ajustar o prazo para:
                  </span>
                  <span className="font-semibold text-foreground">
                    {simMonths} {simMonths === 1 ? "mês" : "meses"}
                  </span>
                </div>
                <Slider
                  min={1}
                  max={120}
                  step={1}
                  value={[Math.min(120, simMonths)]}
                  onValueChange={([v]) => setSimMonths(v ?? 1)}
                />
                <div className="text-[11px] text-muted-foreground tabular-nums">
                  Aporte necessário nesse prazo:{" "}
                  <strong className="text-foreground">
                    {formatGoalNative(
                      whatIf?.requiredMonthlyForHorizon ?? 0,
                      selectedGoal.currency,
                    )}
                    /mês
                  </strong>
                </div>
              </div>
            </div>

            }

            {/* Balance Breakdown, Linked Assets & Quick Manual Contribution */}
            <div className="mt-4 space-y-3 rounded-xl border border-border/80 bg-background/60 p-4">
              <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <Coins className="h-3.5 w-3.5 text-gold" />
                  Composição do Saldo
                </span>
              </div>

              <div className="space-y-1.5 text-xs tabular-nums">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">
                    Saldo dedicado manualmente
                  </span>
                  <span className="font-medium">
                    {formatGoalNative(
                      selectedGoal.manualSavedAmount,
                      selectedGoal.currency,
                    )}
                  </span>
                </div>
                {selectedGoal.assetLinks.map((link) => (
                  <div
                    key={link.id}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                      <Link2 className="h-3 w-3 shrink-0 text-gold" />
                      <span className="truncate">
                        {link.symbol} ({link.allocationPct}% • {link.institution})
                      </span>
                    </span>
                    <span className="shrink-0 font-medium">
                      {selectedGoal.valuationMissing ? "Cotação pendente" : formatGoalNative(
                        link.allocatedValueInGoalCurrency,
                        selectedGoal.currency,
                      )}
                    </span>
                  </div>
                ))}
              </div>

              <form
                onSubmit={handleQuickContribution}
                className="flex gap-2 border-t border-border/60 pt-3"
              >
                <Input
                  type="number"
                  min="0.01"
                  step="0.01"
                  aria-label={`Aporte externo em ${selectedGoal.currency}`}
                  placeholder={`Somar aporte (${selectedGoal.currency})`}
                  value={quickContributionInput}
                  onChange={(e) => setQuickContributionInput(e.target.value)}
                  className="text-base sm:text-sm"
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  disabled={isPending}
                  className="shrink-0 border-gold/40 text-gold hover:bg-gold/10"
                >
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  Aportar
                </Button>
              </form>
              {drawerError ? (
                <p role="alert" className="text-xs text-destructive">{drawerError}</p>
              ) : null}
            </div>

            {selectedGoal.notes ? (
              <p className="mt-3 text-xs italic text-muted-foreground">
                Nota: {selectedGoal.notes}
              </p>
            ) : null}

            {/* Drawer Footer Actions */}
            <div className="mt-6 flex flex-col gap-2 sm:flex-row">
              <Button
                type="button"
                className="flex-1"
                onClick={() => {
                  setSelectedGoalId(null);
                  openEditGoalModal(selectedGoal);
                }}
              >
                <Pencil className="mr-2 h-4 w-4" />
                Editar Meta
              </Button>
              <Button
                type="button"
                variant="outline"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                disabled={isPending}
                onClick={() => handleDeleteGoal(selectedGoal.id)}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Excluir
              </Button>
            </div>
        </DetailDrawer>
      ) : null}

      {/* Create / Edit Goal Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {editingGoalId ? "Editar Meta Financeira" : "Nova Meta / Projeto"}
            </DialogTitle>
            <DialogDescription>
              Defina valor, prazo e vincule ativos da sua carteira ou saldo
              dedicado.
            </DialogDescription>
          </DialogHeader>

          {!editingGoalId ? (
            <div className="flex flex-wrap gap-1.5">
              {GOAL_TEMPLATES.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className="rounded-full border border-border bg-secondary/50 px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-gold/40 hover:text-gold"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          ) : null}

          <form onSubmit={handleSaveGoal} className="space-y-3.5">
            {formError ? (
              <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {formError}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium">Nome do Objetivo</label>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex.: Viagem Europa, Carro, Apê"
                  className="text-base sm:text-sm"
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Categoria</label>
                <Select
                  value={category}
                  onValueChange={(v) => setCategory(v as GoalCategory)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(GOAL_CATEGORY_LABELS).map(([key, label]) => (
                      <SelectItem key={key} value={key}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1 sm:col-span-2">
                <label className="text-xs font-medium">
                  Valor Total do Objetivo
                </label>
                <Input
                  type="number"
                  min="1"
                  step="0.01"
                  value={targetAmount}
                  onChange={(e) => setTargetAmount(e.target.value)}
                  placeholder="Ex.: 10000 ou 500000"
                  className="text-base sm:text-sm"
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Moeda</label>
                <Select
                  value={goalCurrency}
                  onValueChange={(v) => setGoalCurrency(v as "BRL" | "USD")}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="BRL">BRL (R$)</SelectItem>
                    <SelectItem value="USD">USD (US$)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Down-Payment Toggle + Inflation Toggle */}
            <div className="space-y-2 rounded-lg border border-border/70 bg-secondary/30 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={useDownPayment}
                    onChange={(e) => setUseDownPayment(e.target.checked)}
                    className="h-4 w-4 rounded border-input"
                  />
                  Calcular apenas a Entrada (%) (ex.: financiamento de imóvel/carro)
                </label>
                {useDownPayment ? (
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="number"
                      min="1"
                      max="99"
                      step="1"
                      value={downPaymentPct}
                      onChange={(e) => setDownPaymentPct(e.target.value)}
                      className="h-8 w-20 text-base sm:text-xs"
                    />
                    <span className="text-xs text-muted-foreground">%</span>
                  </div>
                ) : null}
              </div>

              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={adjustForInflation}
                  onChange={(e) => setAdjustForInflation(e.target.checked)}
                  className="h-4 w-4 rounded border-input"
                />
                Corrigir valor alvo pela inflação projetada (IPCA / USD CPI)
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <label htmlFor="goal-target-month" className="text-xs font-medium">Mês/Ano Alvo</label>
                <Input
                  type="month"
                  id="goal-target-month"
                  value={targetMonth}
                  onChange={(e) => setTargetMonth(e.target.value)}
                  className="text-base sm:text-sm"
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">
                  Reserva fora da carteira ({goalCurrency})
                </label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={manualSavedAmount}
                  onChange={(e) => setManualSavedAmount(e.target.value)}
                  className="text-base sm:text-sm"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">
                  Aporte Planejado/mês (opc.)
                </label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={monthlyPlan}
                  onChange={(e) => setMonthlyPlan(e.target.value)}
                  placeholder="Opcional"
                  className="text-base sm:text-sm"
                />
              </div>
            </div>

            <p className="text-xs text-muted-foreground">Use a reserva manual para recursos fora das contas e ativos registrados. Para reservar um ativo da carteira, vincule-o abaixo.</p>

            {/* Hybrid Asset Earmarking */}
            {availableAssets.length > 0 ? (
              <div className="space-y-2 rounded-lg border border-border/70 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium">
                    Vincular Ativos da Carteira (Opcional)
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    Carimba o ativo para este projeto
                  </span>
                </div>
                <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                  {availableAssets.map((asset) => {
                    const usedByOther = asset.linkedByGoalId
                      .filter((l) => l.goalId !== editingGoalId)
                      .reduce((sum, l) => sum + l.allocationPct, 0);
                    const freePct = Math.max(0, 100 - usedByOther);
                    const isChecked = selectedLinks[asset.id] !== undefined;
                    const currentPct = selectedLinks[asset.id] ?? freePct;

                    return (
                      <div
                        key={asset.id}
                        className="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-secondary/20 px-2.5 py-1.5 text-xs"
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            disabled={!isChecked && freePct < 1}
                            onChange={() => toggleAssetLink(asset.id, freePct)}
                            className="h-4 w-4 shrink-0 rounded border-input"
                          />
                          <div className="min-w-0">
                            <div className="truncate font-medium">
                              {asset.symbol} •{" "}
                              <span className="text-muted-foreground">
                                {ASSET_CLASS_LABELS[asset.assetClass]}
                              </span>
                            </div>
                            <div className="truncate text-[10px] text-muted-foreground tabular-nums">
                              {asset.totalBrl === null ? "Sem cotação" : formatMoney(asset.totalBrl, "BRL")} •{" "}
                              {freePct.toFixed(0)}% livre
                            </div>
                          </div>
                        </label>

                        {isChecked ? (
                          <div className="flex shrink-0 items-center gap-1">
                            <Input
                              type="number"
                              min="1"
                              max={Math.max(1, Math.round(freePct))}
                              value={currentPct}
                              onChange={(e) =>
                                setSelectedLinks((prev) => ({
                                  ...prev,
                                  [asset.id]: Math.max(
                                    1,
                                    Math.min(
                                      Math.round(freePct),
                                      Number(e.target.value) || 1,
                                    ),
                                  ),
                                }))
                              }
                              className="h-7 w-16 text-right text-xs tabular-nums"
                            />
                            <span className="text-[11px] text-muted-foreground">
                              %
                            </span>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="space-y-1">
              <label className="text-xs font-medium">Observações (opc.)</label>
              <Input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Ex.: Passagens + hospedagem de 10 dias"
                maxLength={240}
                className="text-base sm:text-sm"
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "Salvando..." : "Salvar Meta"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
