"use client";

import { AssetClass } from "@prisma/client";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Compass,
  ExternalLink,
  Loader2,
  Newspaper,
  RefreshCw,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  refreshOpportunityRadarAction,
  refreshPortfolioNewsRadarAction,
} from "@/actions/insights";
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
import type {
  NewsSentiment,
  OpportunityRadarResult,
  PortfolioNewsRadarResult,
} from "@/lib/ai/insights";
import type {
  FundamentalTier,
  PortfolioQuantAnalysis,
} from "@/lib/engines/quant";
import { ASSET_CLASS_LABELS } from "@/lib/format";

interface QuantNewsPanelProps {
  quantAnalysis: PortfolioQuantAnalysis | null;
  newsRadar: PortfolioNewsRadarResult | null;
  opportunityRadar?: OpportunityRadarResult | null;
  mode?: "risk_only" | "equities_only" | "all";
}

const TIER_META: Record<
  FundamentalTier,
  { label: string; variant: "default" | "secondary" | "destructive" | "outline" }
> = {
  STRONG: { label: "Forte", variant: "default" },
  NEUTRAL: { label: "Neutro", variant: "secondary" },
  WEAK: { label: "Fraco", variant: "destructive" },
  INSUFFICIENT_DATA: { label: "Parcial", variant: "outline" },
};

const SENTIMENT_META: Record<
  NewsSentiment,
  { label: string; variant: "default" | "secondary" | "destructive" }
> = {
  POSITIVO: { label: "Positivo", variant: "default" },
  NEUTRO: { label: "Neutro", variant: "secondary" },
  ATENCAO: { label: "Atenção", variant: "destructive" },
};

function formatMetric(value: number | null, suffix = "", scale = 1): string {
  if (value === null || !Number.isFinite(value)) {
    return "N/D";
  }
  return `${(value * scale).toFixed(1)}${suffix}`;
}

export function QuantNewsPanel({
  quantAnalysis,
  newsRadar,
  opportunityRadar = null,
  mode = "all",
}: QuantNewsPanelProps) {
  const router = useRouter();
  const { formatMoney } = useCurrency();
  const [newsPending, startNewsTransition] = useTransition();
  const [oppPending, startOppTransition] = useTransition();
  const [newsError, setNewsError] = useState<string | null>(null);
  const [oppError, setOppError] = useState<string | null>(null);
  const [oppClassFilter, setOppClassFilter] = useState<"ALL" | AssetClass>("ALL");

  const showRisk = mode === "all" || mode === "risk_only";
  const showEquities = mode === "all" || mode === "equities_only";

  const filteredOpportunities =
    opportunityRadar?.items.filter(
      (item) => oppClassFilter === "ALL" || item.assetClass === oppClassFilter,
    ) ?? [];

  function handleRefreshNews() {
    setNewsError(null);
    startNewsTransition(async () => {
      try {
        await refreshPortfolioNewsRadarAction({ forceRefresh: true });
        router.refresh();
      } catch {
        setNewsError("Não foi possível atualizar o radar de notícias.");
      }
    });
  }

  function handleRefreshOpportunities() {
    setOppError(null);
    startOppTransition(async () => {
      try {
        await refreshOpportunityRadarAction({ forceRefresh: true });
        router.refresh();
      } catch {
        setOppError("Não foi possível atualizar o radar de oportunidades.");
      }
    });
  }

  return (
    <div className="space-y-6">
      {showRisk ? (
        <Card className="min-w-0 overflow-hidden">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Activity className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            Motor Quantitativo — Volatilidade & Índice de Sharpe
          </CardTitle>
          <CardDescription>
            Séries ajustadas do Yahoo Finance em BRL, alinhadas por data, com pesos atuais constantes e 252 pregões por ano. A métrica consolidada exige cobertura integral e ao menos 30 retornos comuns.

          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {quantAnalysis ? (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg border bg-muted/40 p-3">
                  <div className="text-xs text-muted-foreground">
                    Volatilidade da Carteira
                  </div>
                  <div className="mt-1 text-xl font-bold">
                    {quantAnalysis.portfolioVolatilityPct !== null
                      ? `${quantAnalysis.portfolioVolatilityPct.toFixed(1)}% a.a.`
                      : "N/D"}
                  </div>
                </div>

                <div className="rounded-lg border bg-muted/40 p-3">
                  <div className="text-xs text-muted-foreground">
                    Índice de Sharpe Consolidado
                  </div>
                  <div className="mt-1 text-xl font-bold">
                    {quantAnalysis.portfolioSharpeRatio !== null
                      ? quantAnalysis.portfolioSharpeRatio.toFixed(2)
                      : "N/D"}
                  </div>
                </div>

                <div className="rounded-lg border bg-muted/40 p-3">
                  <div className="text-xs text-muted-foreground">
                    Taxa Livre de Risco (Selic)
                  </div>
                  <div className="mt-1 text-xl font-bold">
                    {quantAnalysis.riskFreeRateAnnualPct === null ? "N/D" : `${quantAnalysis.riskFreeRateAnnualPct.toFixed(2)}% a.a.`}
                  </div>
                </div>
              </div>

              <p className="text-xs text-muted-foreground">
                Cobertura de posições: {quantAnalysis.riskCoveragePct === null ? "indeterminada" : formatMetric(quantAnalysis.riskCoveragePct, "%")}.
                {" "}{quantAnalysis.riskObservationCount} retornos em comum
                {quantAnalysis.riskPeriod ? ` de ${quantAnalysis.riskPeriod.first} a ${quantAnalysis.riskPeriod.last}` : ""}.
                {quantAnalysis.indicators?.macro.referenceDate ? ` Referência Selic: ${quantAnalysis.indicators.macro.referenceDate}.` : ""}
              </p>
              {quantAnalysis.assetRiskMetrics.length > 0 ? (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Ativo</TableHead>
                        <TableHead>Classe</TableHead>
                        <TableHead className="text-right">Posição</TableHead>
                        <TableHead className="text-right">Peso</TableHead>
                        <TableHead className="text-right">
                          Volatilidade
                        </TableHead>
                        <TableHead className="text-right">
                          Retorno Anual
                        </TableHead>
                        <TableHead className="text-right">Sharpe</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {quantAnalysis.assetRiskMetrics.slice(0, 12).map((row) => (
                        <TableRow key={`${row.symbol}-${row.assetClass}`}>
                          <TableCell className="font-medium">
                            {row.symbol}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {ASSET_CLASS_LABELS[row.assetClass]}
                          </TableCell>
                          <TableCell className="text-right">
                            {formatMoney(row.valueBrl)}
                          </TableCell>
                          <TableCell className="text-right">
                            {row.weightPct.toFixed(1)}%
                          </TableCell>
                          <TableCell className="text-right">
                            {row.annualizedVolatilityPct !== null
                              ? `${row.annualizedVolatilityPct.toFixed(1)}%`
                              : "N/D"}
                          </TableCell>
                          <TableCell className="text-right">
                            {row.annualizedReturnPct !== null
                              ? `${row.annualizedReturnPct.toFixed(1)}%`
                              : "N/D"}
                          </TableCell>
                          <TableCell className="text-right font-medium">
                            {row.sharpeRatio !== null
                              ? row.sharpeRatio.toFixed(2)
                              : "N/D"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : null}
            </>
          ) : (
            <div className="text-xs text-muted-foreground">
              Não foi possível calcular métricas de risco nesta requisição.
            </div>
          )}
        </CardContent>
      </Card>
      ) : null}

      {showEquities ? (
        <>
          {/* Fundamental Scoring */}
          <Card className="min-w-0 overflow-hidden">
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              Scoring Fundamentalista (Fórmula Mágica & Qualidade)
            </CardTitle>
            <CardDescription>
              Combina EV/EBITDA + ROE/ROIC, Dividend Yield e alavancagem com
              peso do capital investido na carteira.
            </CardDescription>
          </div>
          {quantAnalysis?.weightedFundamentalScore !== null &&
          quantAnalysis?.weightedFundamentalScore !== undefined ? (
            <Badge variant="secondary" className="w-fit">
              Nota ponderada das posições avaliadas:{" "}
              {quantAnalysis.weightedFundamentalScore.toFixed(1)}/100 • {quantAnalysis.fundamentalCoveragePct?.toFixed(1)}% coberto
            </Badge>
          ) : null}
        </CardHeader>

        <CardContent className="min-w-0 space-y-4">
          {quantAnalysis && quantAnalysis.concentrationAlerts.length > 0 ? (
            <div className="space-y-1.5 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-400">
                <AlertTriangle className="h-3.5 w-3.5" />
                Alertas de Concentração & Qualidade
              </div>
              {quantAnalysis.concentrationAlerts.map((alertText) => (
                <p key={alertText} className="text-muted-foreground">
                  • {alertText}
                </p>
              ))}
            </div>
          ) : null}

          {quantAnalysis && quantAnalysis.fundamentalScores.length > 0 ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Ticker</TableHead>
                    <TableHead className="text-right">Capital (Peso)</TableHead>
                    <TableHead>Nota</TableHead>
                    <TableHead>Fórmula Mágica</TableHead>
                    <TableHead>Qualidade / DY</TableHead>
                    <TableHead className="text-right">EV/EBITDA</TableHead>
                    <TableHead className="text-right">ROE/ROIC</TableHead>
                    <TableHead className="text-right">DY</TableHead>
                    <TableHead className="text-right">Dív./EBITDA</TableHead>
                    <TableHead>Destaques</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {quantAnalysis.fundamentalScores.map((score) => {
                    const tier = TIER_META[score.tier];
                    return (
                      <TableRow key={score.symbol}>
                        <TableCell className="font-semibold">
                          <span>{score.symbol}</span>
                          {score.scoringModel === "ETF_QUANT" ? (
                            <Badge
                              variant="outline"
                              className="ml-1.5 text-[10px]"
                            >
                              ETF
                            </Badge>
                          ) : null}
                        </TableCell>
                        <TableCell className="text-right text-xs">
                          <div className="font-medium">
                            {score.valueBrl !== undefined
                              ? formatMoney(score.valueBrl)
                              : "N/D"}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {score.weightPct !== undefined
                              ? `${score.weightPct.toFixed(1)}%`
                              : "—"}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold">
                              {score.totalScore !== null
                                ? score.totalScore.toFixed(0)
                                : "N/D"}
                            </span>
                            <Badge variant={tier.variant} className="text-[10px]">
                              {tier.label}
                            </Badge>
                          </div>
                        </TableCell>
                        <TableCell>
                          {score.magicFormulaScore !== null
                            ? `${score.magicFormulaScore.toFixed(0)}/100`
                            : "N/D"}
                        </TableCell>
                        <TableCell>
                          {score.qualityDividendScore !== null
                            ? `${score.qualityDividendScore.toFixed(0)}/100`
                            : "N/D"}
                        </TableCell>
                        <TableCell className="text-right">
                          {formatMetric(score.metrics.evToEbitda, "x")}
                        </TableCell>
                        <TableCell className="text-right">
                          {formatMetric(score.metrics.roicOrRoe, "%", 100)}
                        </TableCell>
                        <TableCell className="text-right">
                          {formatMetric(score.metrics.dividendYield, "%", 100)}
                        </TableCell>
                        <TableCell className="text-right">
                          {formatMetric(score.metrics.netDebtToEbitda, "x")}
                        </TableCell>
                        <TableCell className="min-w-[180px] max-w-[260px] whitespace-normal text-xs leading-relaxed text-muted-foreground">
                          {score.highlights.length > 0
                            ? score.highlights.join(" • ")
                            : "Sem destaque"}
                          <p>Cobertura: {score.availableMetricsCount}/{score.expectedMetricsCount} métricas</p>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
              Cadastre ou sincronize Ações BR, FIIs ou Stocks para visualizar o
              ranking fundamentalista automático.
            </div>
          )}
        </CardContent>
      </Card>

      {/* Portfolio News Radar */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Newspaper className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              Radar de Notícias da Carteira (Tradicional)
            </CardTitle>
            <CardDescription>
              Manchetes filtradas exclusivamente pelos seus ativos tradicionais
              (Ações BR, FIIs e Exterior)
              {newsRadar?.tickersSearched.length
                ? ` (${newsRadar.tickersSearched.join(", ")})`
                : ""}
              .
            </CardDescription>
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleRefreshNews}
            disabled={newsPending}
          >
            {newsPending ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            )}
            {newsPending ? "Buscando..." : "Atualizar Notícias"}
          </Button>
        </CardHeader>

        <CardContent className="space-y-3">
          {newsError ? (
            <div className="text-xs text-destructive">{newsError}</div>
          ) : null}

          {newsRadar && newsRadar.items.length > 0 ? (
            <div className="grid gap-3 md:grid-cols-2">
              {newsRadar.items.map((item) => {
                const badge = SENTIMENT_META[item.sentiment];
                return (
                  <a
                    key={item.id}
                    href={item.link}
                    target="_blank"
                    rel="noreferrer"
                    className="flex flex-col justify-between gap-2 rounded-lg border p-3 transition-colors hover:bg-muted/50"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Badge variant="outline">{item.matchedSymbol}</Badge>
                          <Badge variant={badge.variant} className="text-[10px]">
                            {badge.label}
                          </Badge>
                        </div>
                        <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" />
                      </div>
                      <h3 className="text-sm font-medium leading-snug">
                        {item.title}
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        {item.note}
                      </p>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>{item.publisher}</span>
                      <span>
                        {new Date(item.publishedAt).toLocaleDateString("pt-BR")}
                      </span>
                    </div>
                  </a>
                );
              })}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
              Nenhuma manchete recente encontrada para os ativos da carteira.
            </div>
          )}
        </CardContent>
      </Card>

      {/* Out-of-Portfolio Opportunity Radar */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Compass className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              Radar de Oportunidades Tradicional (Fora da Carteira)
            </CardTitle>
            <CardDescription>
              Ações BR, FIIs e ETFs/Stocks líquidos fora da carteira ranqueados por múltiplos fundamentalistas (cache 24h).
            </CardDescription>
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleRefreshOpportunities}
            disabled={oppPending}
          >
            {oppPending ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            )}
            {oppPending ? "Analisando..." : "Atualizar Radar"}
          </Button>
        </CardHeader>

        <CardContent className="space-y-3">
          {oppError ? (
            <div className="text-xs text-destructive">{oppError}</div>
          ) : null}

          {opportunityRadar && opportunityRadar.items.length > 0 ? (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { key: "ALL", label: "Todos" },
                    { key: AssetClass.BR_STOCK, label: "Ações BR" },
                    { key: AssetClass.FII, label: "FIIs" },
                    { key: AssetClass.US_STOCK, label: "Exterior" },
                  ] as const
                ).map((option) => (
                  <Button
                    key={option.key}
                    type="button"
                    size="sm"
                    variant={
                      oppClassFilter === option.key ? "default" : "outline"
                    }
                    onClick={() => setOppClassFilter(option.key)}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>

              {filteredOpportunities.length > 0 ? (
                <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                  {filteredOpportunities.map((opp) => (
                    <div
                      key={opp.symbol}
                      className="flex flex-col justify-between gap-2.5 rounded-lg border p-3.5"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <span className="font-semibold text-sm">
                              {opp.symbol}
                            </span>
                            <span className="ml-1.5 text-xs text-muted-foreground">
                              {opp.name}
                            </span>
                          </div>
                          {opp.totalScore !== null ? (
                            <Badge variant="default" className="text-[10px]">
                              Score {opp.totalScore.toFixed(0)}
                            </Badge>
                          ) : null}
                        </div>

                        <div className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                          {ASSET_CLASS_LABELS[opp.assetClass]} • {opp.reason}
                        </div>

                        {opp.positiveHeadline ? (
                          <a
                            href={opp.headlineLink ?? "#"}
                            target="_blank"
                            rel="noreferrer"
                            className="block rounded bg-muted/50 p-2 text-xs hover:bg-muted"
                          >
                            <div className="flex items-start justify-between gap-1.5">
                              <span className="line-clamp-2 font-medium">
                                {opp.positiveHeadline}
                              </span>
                              <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-muted-foreground" />
                            </div>
                            {opp.headlinePublisher ? (
                              <span className="mt-1 block text-[10px] text-muted-foreground">
                                {opp.headlinePublisher}
                              </span>
                            ) : null}
                          </a>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                  Nenhuma oportunidade listada para esta classe no momento.
                </div>
              )}
              <p className="text-[11px] text-muted-foreground">
                {opportunityRadar.disclaimer}
              </p>
            </>
          ) : (
            <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
              Clique em <strong className="text-foreground">Atualizar Radar</strong>{" "}
              para escanear ativos fora da sua carteira.
            </div>
          )}
        </CardContent>
      </Card>
        </>
      ) : null}
    </div>
  );
}
