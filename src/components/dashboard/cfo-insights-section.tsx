"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  Compass,
  Droplets,
  Info,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import {
  generateMonthlyInsightAction,
  refreshMarketIndicatorsAction,
  runSilentLeakAuditAction,
} from "@/actions/insights";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type {
  MonthlyCfoMetrics,
  SilentLeakAuditResult,
} from "@/lib/ai/insights";
import type {
  Recommendation,
  RecommendationSeverity,
} from "@/lib/engines/advisor";
import { formatCurrency } from "@/lib/format";
import type { AllMarketIndicators } from "@/lib/integrations/macro-onchain";

export interface CfoInsightCardData {
  id: string;
  monthKey: string;
  wentWell: string;
  watchOut: string;
  actionPlan: string;
  modelUsed: string;
  updatedAtIso: string;
  summary: MonthlyCfoMetrics | null;
}

interface CfoInsightsSectionProps {
  cfoInsight: CfoInsightCardData | null;
  silentLeakAudit: SilentLeakAuditResult | null;
  indicators: AllMarketIndicators | null;
  recommendations: Recommendation[];
}

const MAYER_ZONE_LABELS = {
  DISCOUNT: { label: "Desconto", variant: "secondary" as const },
  NEUTRAL: { label: "Neutro", variant: "outline" as const },
  ELEVATED: { label: "Elevado", variant: "secondary" as const },
  EUPHORIA: { label: "Euforia", variant: "destructive" as const },
};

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

export function CfoInsightsSection({
  cfoInsight,
  silentLeakAudit,
  indicators,
  recommendations,
}: CfoInsightsSectionProps) {
  const router = useRouter();
  const [cfoPending, startCfoTransition] = useTransition();
  const [leakPending, startLeakTransition] = useTransition();
  const [macroPending, startMacroTransition] = useTransition();
  const [actionError, setActionError] = useState<string | null>(null);

  function handleGenerateCfo() {
    setActionError(null);
    startCfoTransition(async () => {
      try {
        await generateMonthlyInsightAction({ forceRefresh: true });
        router.refresh();
      } catch {
        setActionError("Não foi possível atualizar o diagnóstico do CFO.");
      }
    });
  }

  function handleRunLeakAudit() {
    setActionError(null);
    startLeakTransition(async () => {
      try {
        await runSilentLeakAuditAction();
        router.refresh();
      } catch {
        setActionError("Não foi possível executar a auditoria de vazamentos.");
      }
    });
  }

  function handleRefreshMacro() {
    setActionError(null);
    startMacroTransition(async () => {
      try {
        await refreshMarketIndicatorsAction();
        router.refresh();
      } catch {
        setActionError(
          "Não foi possível atualizar os indicadores macro/cripto.",
        );
      }
    });
  }

  const macro = indicators?.macro;
  const mayer = indicators?.mayer;
  const fg = indicators?.fearAndGreed;
  const alertsCount = recommendations.filter(
    (r) => r.severity === "critical" || r.severity === "warning",
  ).length;
  const auditIsPartial = Boolean(silentLeakAudit?.pendingTransactions);
  const leaksCount = auditIsPartial ? 0 : silentLeakAudit?.findings.length ?? 0;
  const cfoLink = cfoInsight
    ? `/transacoes?month=${encodeURIComponent(cfoInsight.monthKey)}&personal=1`
    : null;

  return (
    <Card>
      <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Sparkles className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            Central de Inteligência & Recomendações
          </CardTitle>
          <CardDescription>
            CFO Pessoal, auditoria de vazamentos, contexto macro e plano de
            ação consolidados em um único painel.
          </CardDescription>
        </div>

        {actionError ? (
          <span className="text-xs text-destructive">{actionError}</span>
        ) : null}
      </CardHeader>

      <CardContent>
        <Tabs defaultValue="recommendations" className="space-y-4">
          <TabsList className="flex h-auto flex-wrap justify-start">
            <TabsTrigger value="recommendations" className="gap-1.5">
              <span>Recomendações</span>
              <Badge
                variant={alertsCount > 0 ? "destructive" : "secondary"}
                className="h-4 px-1.5 text-[10px]"
              >
                {recommendations.length}
              </Badge>
            </TabsTrigger>
            <TabsTrigger value="cfo" className="gap-1.5">
              <span>CFO do Mês</span>
              {cfoInsight ? (
                <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                  {cfoInsight.monthKey}
                </Badge>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="leaks" className="gap-1.5">
              <span>Vazamentos (90d)</span>
              {leaksCount > 0 ? (
                <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                  {leaksCount}
                </Badge>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="macro">Macro & Ciclo</TabsTrigger>
          </TabsList>

          {/* Tab 1: Recommendations */}
          <TabsContent value="recommendations">
            {recommendations.length > 0 ? (
              <div className="grid gap-3 md:grid-cols-2">
                {recommendations.map((rec) => {
                  const meta = getSeverityMeta(rec.severity);
                  const Icon = meta.icon;

                  return (
                    <div
                      key={rec.id}
                      className={`flex flex-col justify-between gap-3 rounded-lg border p-3.5 ${meta.borderClass}`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Icon className="h-4 w-4 shrink-0" />
                            <h3 className="text-sm font-semibold">
                              {rec.title}
                            </h3>
                          </div>
                          <Badge variant={meta.variant} className="text-[10px]">
                            {meta.label}
                          </Badge>
                        </div>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {rec.description}
                        </p>
                      </div>
                      <div>
                        <Button asChild size="sm" variant="outline">
                          <Link href={rec.actionHref}>
                            {rec.actionLabel}
                            <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                          </Link>
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed p-5 text-center text-xs text-muted-foreground">
                Nenhuma recomendação disponível para a base atual.
              </div>
            )}
          </TabsContent>

          {/* Tab 2: CFO Pessoal */}
          <TabsContent value="cfo" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Bot className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span>
                  {cfoInsight
                    ? `Diagnóstico ${cfoInsight.monthKey} (${cfoInsight.modelUsed}) em ${new Date(
                        cfoInsight.updatedAtIso,
                      ).toLocaleDateString("pt-BR")}`
                    : "Diagnóstico mensal dos lançamentos pessoais."}
                </span>
              </div>

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleGenerateCfo}
                disabled={cfoPending}
              >
                {cfoPending ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                )}
                {cfoPending ? "Gerando..." : "Gerar / Atualizar Análise"}
              </Button>
            </div>

            {cfoInsight ? (
              <>
              <div className="grid gap-3 md:grid-cols-3">
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
                  <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    O que foi bem
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {cfoInsight.wentWell}
                  </p>
                </div>

                <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
                  <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Pontos de atenção
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {cfoInsight.watchOut}
                  </p>
                </div>

                <div className="rounded-lg border border-blue-500/30 bg-blue-500/5 p-3">
                  <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-blue-400">
                    <Compass className="h-3.5 w-3.5" />
                    Plano de ação
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {cfoInsight.actionPlan}
                  </p>
                </div>
              </div>
              {cfoLink && (
                <Button asChild size="sm" variant="outline">
                  <Link href={cfoLink}>
                    Conferir lançamentos da competência
                    <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                  </Link>
                </Button>
              )}
              </>
            ) : (
              <div className="rounded-lg border border-dashed p-5 text-center text-xs text-muted-foreground">
                Gere um diagnóstico com a base atual para conferir a última competência concluída no calendário.
              </div>
            )}
          </TabsContent>

          {/* Tab 3: Silent Leaks */}
          <TabsContent value="leaks" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Droplets className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                <span>
                  {silentLeakAudit
                    ? silentLeakAudit.headline
                    : "Audita reajustes silenciosos em assinaturas e microgastos frequentes."}
                </span>
                {silentLeakAudit && !auditIsPartial &&
                silentLeakAudit.totalEstimatedAnnualImpactBrl > 0 ? (
                  <Badge variant="secondary">
                    Impacto est.:{" "}
                    {formatCurrency(
                      silentLeakAudit.totalEstimatedAnnualImpactBrl,
                      "BRL",
                    )}
                    /ano
                  </Badge>
                ) : null}
              </div>

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleRunLeakAudit}
                disabled={leakPending}
              >
                {leakPending ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                )}
                {leakPending ? "Auditando..." : "Auditar 90 dias"}
              </Button>
            </div>

            {silentLeakAudit ? (
              <div className="space-y-3">
                <p className="text-xs text-muted-foreground">
                  {silentLeakAudit.summary}
                </p>

                {!auditIsPartial && silentLeakAudit.findings.length > 0 ? (
                  <div className="grid gap-2.5 md:grid-cols-2 lg:grid-cols-3">
                    {silentLeakAudit.findings.slice(0, 6).map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-col justify-between gap-2 rounded-lg border p-3 text-xs"
                      >
                        <div className="space-y-1">
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-semibold">{item.title}</span>
                            <Badge
                              variant={
                                item.severity === "warning"
                                  ? "secondary"
                                  : "outline"
                              }
                              className="shrink-0 text-[10px]"
                            >
                              {formatCurrency(
                                item.estimatedAnnualImpactBrl,
                                "BRL",
                              )}
                              /ano
                            </Badge>
                          </div>
                          <p className="text-muted-foreground">
                            {item.description}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed p-5 text-center text-xs text-muted-foreground">
                Nenhuma auditoria em cache. Clique em{" "}
                <strong className="text-foreground">Auditar 90 dias</strong>{" "}
                para escanear seus gastos recorrentes.
              </div>
            )}
          </TabsContent>

          {/* Tab 4: Macro & Cycle */}
          <TabsContent value="macro" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Activity className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <span>
                  Dados oficiais do Banco Central (Selic/IPCA) e ciclo Bitcoin.
                </span>
              </div>

              <div className="flex items-center gap-2">
                <Button asChild size="sm" variant="ghost">
                  <Link href="/analise-cripto">
                    Abrir Termômetro Cripto
                    <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                  </Link>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleRefreshMacro}
                  disabled={macroPending}
                >
                  <RefreshCw
                    className={`mr-1.5 h-3.5 w-3.5 ${macroPending ? "animate-spin" : ""}`}
                  />
                  Atualizar
                </Button>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <div className="grid grid-cols-3 gap-2 rounded-lg border bg-muted/40 p-3 text-xs">
                <div>
                  <div className="text-[11px] text-muted-foreground">Selic</div>
                  <div className="mt-1 text-base font-bold">
                    {macro?.available
                      ? `${macro.selicMetaPct.toFixed(2)}%`
                      : "N/D"}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">
                    IPCA 12m
                  </div>
                  <div className="mt-1 text-base font-bold">
                    {macro?.available
                      ? `${macro.ipca12mPct.toFixed(2)}%`
                      : "N/D"}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">
                    Juro Real
                  </div>
                  <div className="mt-1 text-base font-bold text-emerald-600 dark:text-emerald-400">
                    {macro?.available
                      ? `${macro.realInterestRatePct.toFixed(2)}%`
                      : "N/D"}
                  </div>
                </div>
              </div>

              <div className="space-y-2 rounded-lg border p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">
                    Múltiplo de Mayer (BTC)
                  </span>
                  {mayer?.available ? (
                    <Badge variant={MAYER_ZONE_LABELS[mayer.zone].variant}>
                      {mayer.mayerMultiple.toFixed(2)} •{" "}
                      {MAYER_ZONE_LABELS[mayer.zone].label}
                    </Badge>
                  ) : (
                    <span className="text-muted-foreground">N/D</span>
                  )}
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">
                    Crypto Fear & Greed
                  </span>
                  <span className="font-medium">
                    {fg?.available
                      ? `${fg.value}/100 (${fg.classification})`
                      : "N/D"}
                  </span>
                </div>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
