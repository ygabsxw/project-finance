"use client";

import {
  BarChart3,
  Compass,
  ExternalLink,
  Flame,
  Gauge,
  Loader2,
  Newspaper,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  refreshCryptoNewsRadarAction,
  refreshCryptoOpportunityRadarAction,
  refreshMarketIndicatorsAction,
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
  CryptoOpportunityRadarResult,
  NewsSentiment,
  PortfolioNewsRadarResult,
} from "@/lib/ai/insights";
import type {
  CryptoCycleSignal,
  CryptoQuantResult,
  CryptoRebalanceAction,
  CryptoScoreResult,
  FundamentalTier,
} from "@/lib/engines/quant";
import { formatCurrency } from "@/lib/format";
import type { AllMarketIndicators, MayerZone } from "@/lib/integrations/macro-onchain";

interface CryptoThermometerPanelProps {
  indicators: AllMarketIndicators | null;
  cryptoQuant: CryptoQuantResult | null;
  cryptoScores?: CryptoScoreResult[];
  weightedCryptoScore?: number | null;
  cryptoNewsRadar?: PortfolioNewsRadarResult | null;
  cryptoOpportunityRadar?: CryptoOpportunityRadarResult | null;
}

const CRYPTO_TIER_META: Record<
  FundamentalTier,
  { label: string; variant: "default" | "secondary" | "destructive" | "outline" }
> = {
  STRONG: { label: "Forte", variant: "default" },
  NEUTRAL: { label: "Neutro", variant: "secondary" },
  WEAK: { label: "Fraco", variant: "destructive" },
  INSUFFICIENT_DATA: { label: "Parcial", variant: "outline" },
};

const CRYPTO_SENTIMENT_META: Record<
  NewsSentiment,
  { label: string; variant: "default" | "secondary" | "destructive" }
> = {
  POSITIVO: { label: "Positivo", variant: "default" },
  NEUTRO: { label: "Neutro", variant: "secondary" },
  ATENCAO: { label: "Atenção", variant: "destructive" },
};

const MAYER_LABELS: Record<
  MayerZone,
  { label: string; variant: "default" | "secondary" | "destructive" | "outline" }
> = {
  DISCOUNT: { label: "Desconto (< 0,8)", variant: "default" },
  NEUTRAL: { label: "Neutro (0,8 – 1,5)", variant: "secondary" },
  ELEVATED: { label: "Elevado (1,5 – 2,4)", variant: "outline" },
  EUPHORIA: { label: "Euforia (> 2,4)", variant: "destructive" },
};

const CYCLE_SIGNAL_META: Record<
  CryptoCycleSignal,
  { label: string; variant: "default" | "secondary" | "destructive" | "outline" }
> = {
  STRONG_ACCUMULATE: { label: "Acumulação Forte", variant: "default" },
  ACCUMULATE: { label: "Acumulação Gradual", variant: "secondary" },
  NEUTRAL: { label: "Manter / Neutro", variant: "outline" },
  TAKE_PROFIT: { label: "Realizar Lucro → USDC", variant: "destructive" },
};

const BAND_ACTION_META: Record<
  CryptoRebalanceAction,
  { label: string; variant: "default" | "secondary" | "destructive" | "outline" }
> = {
  REDUCE_TO_USDC: { label: "Reduzir → USDC", variant: "destructive" },
  ACCUMULATE_FROM_USDC: { label: "Aportar c/ USDC", variant: "default" },
  HOLD: { label: "Dentro da Banda", variant: "secondary" },
};

export function CryptoThermometerPanel({
  indicators,
  cryptoQuant,
  cryptoScores = [],
  weightedCryptoScore = null,
  cryptoNewsRadar = null,
  cryptoOpportunityRadar = null,
}: CryptoThermometerPanelProps) {
  const router = useRouter();
  const { formatMoney } = useCurrency();
  const [isPending, startTransition] = useTransition();
  const [newsPending, startNewsTransition] = useTransition();
  const [oppPending, startOppTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [newsError, setNewsError] = useState<string | null>(null);
  const [oppError, setOppError] = useState<string | null>(null);

  function handleRefreshIndicators() {
    setErrorMsg(null);
    startTransition(async () => {
      try {
        await refreshMarketIndicatorsAction();
        router.refresh();
      } catch {
        setErrorMsg("Não foi possível atualizar os indicadores de ciclo.");
      }
    });
  }

  function handleRefreshCryptoNews() {
    setNewsError(null);
    startNewsTransition(async () => {
      try {
        await refreshCryptoNewsRadarAction({ forceRefresh: true });
        router.refresh();
      } catch {
        setNewsError("Não foi possível atualizar as notícias cripto.");
      }
    });
  }

  function handleRefreshCryptoOpportunities() {
    setOppError(null);
    startOppTransition(async () => {
      try {
        await refreshCryptoOpportunityRadarAction({ forceRefresh: true });
        router.refresh();
      } catch {
        setOppError("Não foi possível atualizar o radar de oportunidades cripto.");
      }
    });
  }

  const mayer = indicators?.mayer;
  const fg = indicators?.fearAndGreed;
  const onChain = indicators?.onChain;
  const cycleMeta = cryptoQuant
    ? CYCLE_SIGNAL_META[cryptoQuant.cycleSignal]
    : CYCLE_SIGNAL_META.NEUTRAL;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Gauge className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              Termômetro do Bitcoin & Indicadores On-Chain
              {cryptoQuant && cryptoQuant.cycleSourceCount >= 2 ? (
                <Badge variant={cycleMeta.variant}>{cycleMeta.label}</Badge>
              ) : null}
            </CardTitle>
            <CardDescription>
              Múltiplo de Mayer (200d), MVRV/NUPL e Fear & Greed Index com
              cache de 24h.
            </CardDescription>
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleRefreshIndicators}
            disabled={isPending}
          >
            {isPending ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            )}
            {isPending ? "Atualizando..." : "Atualizar Termômetro"}
          </Button>
        </CardHeader>

        <CardContent className="space-y-4">
          {errorMsg ? (
            <div className="text-xs text-destructive">{errorMsg}</div>
          ) : null}

          <div className="grid gap-3 md:grid-cols-3">
            {/* Mayer Multiple */}
            <div className="rounded-lg border bg-muted/30 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">
                  Múltiplo de Mayer (BTC)
                </span>
                {mayer?.available ? (
                  <Badge variant={MAYER_LABELS[mayer.zone].variant}>
                    {MAYER_LABELS[mayer.zone].label}
                  </Badge>
                ) : null}
              </div>
              <div className="mt-1.5 text-2xl font-bold">
                {mayer?.available ? mayer.mayerMultiple.toFixed(2) : "N/D"}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {mayer?.available
                  ? `BTC ${formatCurrency(mayer.btcPriceUsd, "USD")} vs MM200 ${formatCurrency(mayer.sma200Usd, "USD")}`
                  : "Histórico de 200d indisponível no momento."}
              </p>
            </div>

            {/* MVRV & NUPL */}
            <div className="rounded-lg border bg-muted/30 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">
                  On-Chain (MVRV / NUPL)
                </span>
                <Badge variant="outline">
                  {onChain?.available ? onChain.signal : "UNAVAILABLE"}
                </Badge>
              </div>
              <div className="mt-1.5 text-2xl font-bold">
                {onChain?.available && onChain.mvrv !== null
                  ? `MVRV ${onChain.mvrv.toFixed(2)}`
                  : "N/D"}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {onChain?.available && onChain.nupl !== null
                  ? `NUPL atual: ${onChain.nupl.toFixed(2)} (BGeometrics)`
                  : "Métricas on-chain indisponíveis nesta coleta."}
              </p>
            </div>

            {/* Fear & Greed */}
            <div className="rounded-lg border bg-muted/30 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">
                  Crypto Fear & Greed
                </span>
                <Flame className="h-4 w-4 text-amber-500" />
              </div>
              <div className="mt-1.5 text-2xl font-bold">
                {fg?.available ? `${fg.value}/100` : "N/D"}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {fg?.available
                  ? `Sentimento: ${fg.classification}`
                  : "Sentimento diário indisponível."}
              </p>
            </div>
          </div>

          {cryptoQuant ? (
            <div className="rounded-lg border bg-muted/20 px-3.5 py-2.5 text-xs text-muted-foreground">
              <strong className="text-foreground">Leitura do ciclo:</strong>{" "}
              {cryptoQuant.cycleSummary}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* +/-5% Bands & USDC Reserve */}
      <Card className="min-w-0 overflow-hidden">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            Bandas de Rebalanceamento (±
            {cryptoQuant?.bandThresholdPct ?? 5}%) & Reserva USDC
          </CardTitle>
          <CardDescription>
            Pesos-alvo por paridade de volatilidade inversa mantendo{" "}
            {cryptoQuant?.targetStablecoinPct ?? 20}% de reserva em stablecoins
            (USDC atual:{" "}
            {cryptoQuant?.allocationReady
              ? `${cryptoQuant.currentStablecoinPct.toFixed(1)}%`
              : "indisponível"}
            ).
          </CardDescription>
        </CardHeader>

        <CardContent>
          {cryptoQuant?.allocationReady ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Ativo</TableHead>
                    <TableHead className="text-right">Saldo (USD)</TableHead>
                    <TableHead className="text-right">Atual</TableHead>
                    <TableHead className="text-right">Meta Inv. Vol</TableHead>
                    <TableHead className="text-right">Desvio</TableHead>
                    <TableHead className="text-right">Ação Banda ±5%</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {cryptoQuant.allocations.map((row) => {
                    const action = row.isStablecoin
                      ? row.bandAction === "REDUCE_TO_USDC"
                        ? {
                            label: "Aumentar Reserva",
                            variant: "outline" as const,
                          }
                        : row.bandAction === "ACCUMULATE_FROM_USDC"
                          ? {
                              label: "Usar p/ Aportes",
                              variant: "default" as const,
                            }
                          : BAND_ACTION_META.HOLD
                      : BAND_ACTION_META[row.bandAction];
                    return (
                      <TableRow key={row.symbol}>
                        <TableCell className="font-semibold">
                          {row.symbol}
                          {row.isStablecoin ? (
                            <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">
                              (Caixa)
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell className="text-right">
                          {formatCurrency(row.currentValueUsd, "USD")}
                        </TableCell>
                        <TableCell className="text-right">
                          {row.currentPct.toFixed(1)}%
                        </TableCell>
                        <TableCell className="text-right">
                          {row.targetPct.toFixed(1)}%
                        </TableCell>
                        <TableCell className="text-right">
                          {row.deltaPct >= 0 ? "+" : ""}
                          {row.deltaPct.toFixed(1)} p.p.
                        </TableCell>
                        <TableCell className="text-right">
                          <Badge variant={action.variant}>{action.label}</Badge>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
              Bandas indisponíveis. O cálculo exige cotações e séries suficientes para todas as posições voláteis.
            </div>
          )}
        </CardContent>
      </Card>

      {/* Crypto Quantitative Scoring */}
      <Card className="min-w-0 overflow-hidden">
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              Scoring Quantitativo Cripto
            </CardTitle>
            <CardDescription>
              Avalia cada criptoativo da carteira por tendência (Mayer MM200),
              Sharpe/Volatilidade 365d, liquidez (Market Cap) e drawdown da
              máxima de 52 semanas.
            </CardDescription>
          </div>

          {weightedCryptoScore !== null ? (
            <Badge variant="secondary" className="w-fit">
              Nota Ponderada Cripto: {weightedCryptoScore.toFixed(1)}/100
            </Badge>
          ) : null}
        </CardHeader>

        <CardContent className="min-w-0">
          {cryptoScores.length > 0 ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Cripto</TableHead>
                    <TableHead className="text-right">Capital (Peso)</TableHead>
                    <TableHead>Nota</TableHead>
                    <TableHead className="text-right">Mayer</TableHead>
                    <TableHead className="text-right">Vol. 365d</TableHead>
                    <TableHead className="text-right">Sharpe</TableHead>
                    <TableHead className="text-right">Queda Máx 52s</TableHead>
                    <TableHead>Destaques</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {cryptoScores.map((score) => {
                    const tier = CRYPTO_TIER_META[score.tier];
                    return (
                      <TableRow key={score.symbol}>
                        <TableCell className="font-semibold">
                          <div>{score.symbol}</div>
                          <div className="text-[11px] font-normal text-muted-foreground">
                            {score.name}
                          </div>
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
                          <p className="text-xs text-muted-foreground">{score.availableMetricsCount}/5 métricas</p>
                        </TableCell>
                        <TableCell className="text-right">
                          {score.mayerMultiple !== null
                            ? `${score.mayerMultiple.toFixed(2)}x`
                            : "N/D"}
                        </TableCell>
                        <TableCell className="text-right">
                          {score.annualizedVolatilityPct !== null
                            ? `${score.annualizedVolatilityPct.toFixed(1)}%`
                            : "N/D"}
                        </TableCell>
                        <TableCell className="text-right">
                          {score.sharpeRatio !== null
                            ? score.sharpeRatio.toFixed(2)
                            : "N/D"}
                        </TableCell>
                        <TableCell className="text-right">
                          {score.drawdownFromHighPct !== null
                            ? `${score.drawdownFromHighPct.toFixed(1)}%`
                            : "N/D"}
                        </TableCell>
                        <TableCell className="min-w-[180px] max-w-[260px] whitespace-normal text-xs leading-relaxed text-muted-foreground">
                          {score.highlights.length > 0
                            ? score.highlights.join(" • ")
                            : "Sem destaques"}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
              Cadastre ou sincronize criptomoedas voláteis (ex.: BTC, ETH, SOL)
              para calcular o scoring quantitativo cripto.
            </div>
          )}
        </CardContent>
      </Card>

      {/* Crypto News Radar */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Newspaper className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              Radar de Notícias Cripto (Carteira)
            </CardTitle>
            <CardDescription>
              Manchetes recentes filtradas pelos criptoativos em carteira
              {cryptoNewsRadar?.tickersSearched.length
                ? ` (${cryptoNewsRadar.tickersSearched.join(", ")})`
                : ""}
              .
            </CardDescription>
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleRefreshCryptoNews}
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

          {cryptoNewsRadar && cryptoNewsRadar.items.length > 0 ? (
            <div className="grid gap-3 md:grid-cols-2">
              {cryptoNewsRadar.items.map((item) => {
                const badge = CRYPTO_SENTIMENT_META[item.sentiment];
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
              Nenhuma manchete cripto recente encontrada para os ativos da
              carteira.
            </div>
          )}
        </CardContent>
      </Card>

      {/* Crypto Opportunity Radar */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Compass className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              Radar de Oportunidades Cripto (Fora da Carteira)
            </CardTitle>
            <CardDescription>
              Criptoativos líquidos que você ainda não possui avaliados por
              Mayer, Sharpe, liquidez e notícias positivas.
            </CardDescription>
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleRefreshCryptoOpportunities}
            disabled={oppPending}
          >
            {oppPending ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            )}
            {oppPending ? "Analisando..." : "Atualizar Radar Cripto"}
          </Button>
        </CardHeader>

        <CardContent className="space-y-3">
          {oppError ? (
            <div className="text-xs text-destructive">{oppError}</div>
          ) : null}

          {cryptoOpportunityRadar && cryptoOpportunityRadar.items.length > 0 ? (
            <>
              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                {cryptoOpportunityRadar.items.map((opp) => (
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
                        {opp.reason}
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
              <p className="text-[11px] text-muted-foreground">
                {cryptoOpportunityRadar.disclaimer}
              </p>
            </>
          ) : (
            <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
              Clique em{" "}
              <strong className="text-foreground">Atualizar Radar Cripto</strong>{" "}
              para escanear criptomoedas fora da carteira.
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
