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
  Loader2,
  RefreshCw,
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
import type {
  MonthlyCfoMetrics,
  SilentLeakAuditResult,
} from "@/lib/ai/insights";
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
}

const MAYER_ZONE_LABELS = {
  DISCOUNT: { label: "Desconto", variant: "secondary" as const },
  NEUTRAL: { label: "Neutro", variant: "outline" as const },
  ELEVATED: { label: "Elevado", variant: "secondary" as const },
  EUPHORIA: { label: "Euforia", variant: "destructive" as const },
};

export function CfoInsightsSection({
  cfoInsight,
  silentLeakAudit,
  indicators,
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
        setActionError("Não foi possível atualizar os indicadores macro/cripto.");
      }
    });
  }

  const macro = indicators?.macro;
  const mayer = indicators?.mayer;
  const fg = indicators?.fearAndGreed;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">
            CFO Pessoal, Vazamentos & Contexto Macro
          </h2>
          <p className="text-xs text-muted-foreground">
            Síntese determinística + IA com dados anonimizados e cache inteligente.
          </p>
        </div>

        {actionError ? (
          <span className="text-xs text-destructive">{actionError}</span>
        ) : null}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Card 1: Monthly CFO Insight */}
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Bot className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                Diagnóstico Mensal — CFO Pessoal
                {cfoInsight ? (
                  <Badge variant="secondary">{cfoInsight.monthKey}</Badge>
                ) : null}
              </CardTitle>
              <CardDescription>
                {cfoInsight
                  ? `Gerado via ${cfoInsight.modelUsed} em ${new Date(
                      cfoInsight.updatedAtIso,
                    ).toLocaleDateString("pt-BR")}`
                  : "Resumo automático do fechamento mensal com foco em taxa de poupança e plano de ação."}
              </CardDescription>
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
          </CardHeader>

          <CardContent>
            {cfoInsight ? (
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
            ) : (
              <div className="rounded-lg border border-dashed p-5 text-center text-xs text-muted-foreground">
                Nenhum fechamento mensal salvo ainda. Clique em{" "}
                <strong className="text-foreground">
                  Gerar / Atualizar Análise
                </strong>{" "}
                para consolidar o último mês fechado.
              </div>
            )}
          </CardContent>
        </Card>

        {/* Card 3: Macro & Cycle Context */}
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Activity className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                Macro & Ciclo
              </CardTitle>
              <CardDescription>
                Selic, IPCA 12m e Termômetro BTC
              </CardDescription>
            </div>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              onClick={handleRefreshMacro}
              disabled={macroPending}
              title="Atualizar indicadores"
              aria-label="Atualizar indicadores"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${macroPending ? "animate-spin" : ""}`}
              />
            </Button>
          </CardHeader>

          <CardContent className="space-y-3 text-xs">
            <div className="grid grid-cols-3 gap-2 rounded-lg border bg-muted/40 p-2.5">
              <div>
                <div className="text-[11px] text-muted-foreground">Selic</div>
                <div className="font-semibold">
                  {macro?.available
                    ? `${macro.selicMetaPct.toFixed(2)}%`
                    : "N/D"}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">IPCA 12m</div>
                <div className="font-semibold">
                  {macro?.available ? `${macro.ipca12mPct.toFixed(2)}%` : "N/D"}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">
                  Juro Real
                </div>
                <div className="font-semibold text-emerald-600 dark:text-emerald-400">
                  {macro?.available
                    ? `${macro.realInterestRatePct.toFixed(2)}%`
                    : "N/D"}
                </div>
              </div>
            </div>

            <div className="space-y-1.5 rounded-lg border p-2.5">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Múltiplo de Mayer</span>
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
                <span className="text-muted-foreground">Fear & Greed</span>
                <span className="font-medium">
                  {fg?.available
                    ? `${fg.value}/100 (${fg.classification})`
                    : "N/D"}
                </span>
              </div>
            </div>

            <Button asChild size="sm" variant="outline" className="w-full">
              <Link href="/analise-cripto">
                Abrir Termômetro & Bandas Cripto
                <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Card 2: Silent Leak Audit */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Droplets className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              Caçador de Vazamentos Silenciosos (90 dias)
              {silentLeakAudit &&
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
            </CardTitle>
            <CardDescription>
              {silentLeakAudit
                ? silentLeakAudit.headline
                : "Audita assinaturas com reajuste silencioso, microgastos frequentes e sobreposições."}
            </CardDescription>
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
        </CardHeader>

        <CardContent>
          {silentLeakAudit ? (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                {silentLeakAudit.summary}
              </p>

              {silentLeakAudit.findings.length > 0 ? (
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
                            {formatCurrency(item.estimatedAnnualImpactBrl, "BRL")}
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
            <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
              Nenhuma auditoria em cache. Clique em{" "}
              <strong className="text-foreground">Auditar 90 dias</strong> para
              escanear seus gastos recorrentes e microdespesas.
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
