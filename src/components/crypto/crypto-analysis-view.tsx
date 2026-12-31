"use client";

import { ArrowDownRight, ArrowUpRight, Loader2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CryptoThermometerPanel } from "@/components/crypto/crypto-thermometer-panel";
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
import type {
  CryptoOpportunityRadarResult,
  PortfolioNewsRadarResult,
} from "@/lib/ai/insights";
import type { CryptoQuantResult, CryptoScoreResult } from "@/lib/engines/quant";
import { formatCurrency } from "@/lib/format";
import type {
  AnalysisAssetId,
  AssetHistoryResponse,
  MarketOverviewCard,
  TimeframeId,
} from "@/lib/integrations/crypto-analysis";
import type { AllMarketIndicators } from "@/lib/integrations/macro-onchain";
import { cn } from "@/lib/utils";

interface CryptoAnalysisViewProps {
  initialCards: MarketOverviewCard[];
  initialHistory: AssetHistoryResponse | null;
  indicators?: AllMarketIndicators | null;
  cryptoQuant?: CryptoQuantResult | null;
  cryptoScores?: CryptoScoreResult[];
  weightedCryptoScore?: number | null;
  cryptoNewsRadar?: PortfolioNewsRadarResult | null;
  cryptoOpportunityRadar?: CryptoOpportunityRadarResult | null;
}

const TIMEFRAMES: Array<{ id: TimeframeId; label: string }> = [
  { id: "1H", label: "1H" },
  { id: "1D", label: "1D" },
  { id: "7D", label: "7D" },
  { id: "1M", label: "1M" },
  { id: "1A", label: "1A" },
  { id: "MAX", label: "Desde sempre" },
];

function formatPointLabel(timestamp: number, timeframe: TimeframeId): string {
  const date = new Date(timestamp);
  if (timeframe === "1H" || timeframe === "1D") {
    return date.toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  if (timeframe === "7D" || timeframe === "1M") {
    return date.toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
    });
  }
  return date.toLocaleDateString("pt-BR", {
    month: "short",
    year: "2-digit",
  });
}

function formatAxisOrTooltipPrice(
  value: number | null,
  currency: "BRL" | "USD",
): string {
  if (value === null || !Number.isFinite(value)) return "Indisponível";
  if (value > 0 && value < 1) {
    return `${currency === "USD" ? "$" : "R$"}${value.toFixed(4)}`;
  }
  return formatCurrency(value, currency);
}

export function CryptoAnalysisView({
  initialCards,
  initialHistory,
  indicators = null,
  cryptoQuant = null,
  cryptoScores = [],
  weightedCryptoScore = null,
  cryptoNewsRadar = null,
  cryptoOpportunityRadar = null,
}: CryptoAnalysisViewProps) {
  const { currency: globalCurrency } = useCurrency();
  const [mounted, setMounted] = useState(false);

  const [selectedAssetId, setSelectedAssetId] = useState<AnalysisAssetId>(
    initialHistory?.assetId ?? "BTC",
  );
  const [selectedTimeframe, setSelectedTimeframe] = useState<TimeframeId>(
    initialHistory?.timeframe ?? "1D",
  );
  const [history, setHistory] = useState<AssetHistoryResponse | null>(initialHistory);
  const currentRequest = useRef<AbortController | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
    return () => currentRequest.current?.abort();
  }, []);

  const selectedCard = useMemo(
    () =>
      initialCards.find((c) => c.id === selectedAssetId),
    [initialCards, selectedAssetId],
  );

  const cryptoCards = useMemo(
    () => initialCards.filter((c) => c.kind === "CRYPTO"),
    [initialCards],
  );
  const fiatCards = useMemo(
    () => initialCards.filter((c) => c.kind === "FIAT"),
    [initialCards],
  );

  async function loadChart(assetId: AnalysisAssetId, timeframe: TimeframeId) {
    currentRequest.current?.abort();
    const request = new AbortController();
    currentRequest.current = request;
    setHistory(null);
    setSelectedAssetId(assetId);
    setSelectedTimeframe(timeframe);
    setIsLoading(true);
    setErrorMessage(null);

    try {
      const res = await fetch(
        `/api/market/history?asset=${encodeURIComponent(assetId)}&timeframe=${encodeURIComponent(timeframe)}`,
        { signal: request.signal },
      );
      if (!res.ok) {
        throw new Error("Erro ao carregar histórico.");
      }
      const data = (await res.json()) as AssetHistoryResponse;
      if (data.assetId !== assetId || data.timeframe !== timeframe || data.points.length < 2) throw new Error("Histórico indisponível.");
      if (currentRequest.current === request) setHistory(data);
    } catch {
      if (currentRequest.current === request && !request.signal.aborted) setErrorMessage("Não foi possível carregar os dados desse período.");
    } finally {
      if (currentRequest.current === request && !request.signal.aborted) setIsLoading(false);
    }
  }

  const chartDisplayCurrency = history?.nativeCurrency ?? selectedCard?.nativeCurrency ?? "USD";

  const chartData = useMemo(() => {
    if (!history) return [];
    const firstPrice = history.points[0].price;

    return history.points.map((point) => ({
      label: formatPointLabel(point.timestamp, history.timeframe),
      fullDate: new Date(point.timestamp).toLocaleString("pt-BR", {
        day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
      }),
      value: point.price,
      changeFromStartPct: ((point.price - firstPrice) / firstPrice) * 100,
    }));
  }, [history]);

  const isPositive = (history?.changePct ?? 0) >= 0;
  const strokeColor = isPositive ? "#10b981" : "#f43f5e";

  function renderAssetCard(card: MarketOverviewCard) {
    const isSelected = card.id === selectedAssetId;
    const positive24h = (card.change24hPct ?? 0) >= 0;
    const cardCurrency =
      card.kind === "CRYPTO" ? globalCurrency : card.nativeCurrency;
    const cardPrice =
      card.kind === "CRYPTO" && globalCurrency === "BRL"
        ? card.priceBrl
        : card.price;

    return (
      <button
        key={card.id}
        type="button"
        onClick={() => void loadChart(card.id, selectedTimeframe)}
        className={cn(
          "rounded-xl border bg-card p-3.5 text-left transition-all hover:border-primary/60 hover:shadow-sm",
          isSelected && "border-primary ring-1 ring-primary",
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-sm font-semibold">{card.symbol}</div>
            <div className="text-xs text-muted-foreground">{card.name}</div>
          </div>
          {card.change24hPct !== null && <Badge
            variant={positive24h ? "secondary" : "destructive"}
            className="text-[11px]"
          >
            {positive24h ? "+" : ""}
            {card.change24hPct.toFixed(2)}%
          </Badge>}
        </div>
        <div className="mt-2.5 text-base font-bold">
          {formatAxisOrTooltipPrice(cardPrice, cardCurrency)}
          {cardCurrency === "BRL" && cardPrice !== null && card.source === "Binance (USDT)" ? " aprox." : ""}
        </div>
        {card.kind === "CRYPTO" ? (
          <div className="text-xs font-medium text-muted-foreground">
            {cardCurrency === "USD"
              ? formatAxisOrTooltipPrice(card.priceBrl, "BRL")
              : formatAxisOrTooltipPrice(card.price, "USD")}
            {cardCurrency === "USD" && card.priceBrl !== null && card.source === "Binance (USDT)" ? " aprox." : ""}
          </div>
        ) : null}
        <div className="mt-0.5 text-[11px] text-muted-foreground">
          {card.source ?? "Cotação indisponível"}
        </div>
      </button>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Análise Cripto & Câmbio
        </h1>
        <p className="text-sm text-muted-foreground">
          Clique em qualquer criptomoeda ou moeda para analisar o histórico de
          1 hora até o maior período disponível.
        </p>
      </div>

      {/* Crypto Grid */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-medium text-muted-foreground">
          Principais Criptomoedas
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
          {cryptoCards.map(renderAssetCard)}
        </div>
      </section>

      {/* Fiat Grid */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-medium text-muted-foreground">
          Moedas (Câmbio)
        </h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {fiatCards.map(renderAssetCard)}
        </div>
      </section>

      {/* Interactive Chart Card */}
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-xl">
                {selectedCard ? `${selectedCard.name} (${selectedCard.symbol})` : selectedAssetId}
              </CardTitle>
              {history && <Badge
                variant={isPositive ? "secondary" : "destructive"}
                className="gap-1"
              >
                {isPositive ? (
                  <ArrowUpRight className="h-3.5 w-3.5" />
                ) : (
                  <ArrowDownRight className="h-3.5 w-3.5" />
                )}
                {isPositive ? "+" : ""}
                {history.changePct.toFixed(2)}% ({selectedTimeframe === "MAX" ? "Máximo disponível" : selectedTimeframe})
              </Badge>}
            </div>
            {history && (
              <CardDescription className="space-y-2 text-xs sm:text-sm">
                <span className="flex flex-wrap gap-x-3 gap-y-1">
                  <strong className="text-lg text-foreground">{formatAxisOrTooltipPrice(history.currentPrice, chartDisplayCurrency)}</strong>
                  <span>Máxima {formatAxisOrTooltipPrice(history.high, chartDisplayCurrency)}</span>
                  <span>Mínima {formatAxisOrTooltipPrice(history.low, chartDisplayCurrency)}</span>
                </span>
                <span className="block">
                  {history.source} · {new Date(history.points[history.points.length - 1].timestamp).toLocaleString("pt-BR")}
                  {selectedCard?.kind === "CRYPTO" ? " · Série na moeda da fonte." : ""}
                </span>
              </CardDescription>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {TIMEFRAMES.map((tf) => (
              <Button
                key={tf.id}
                type="button"
                size="sm"
                variant={selectedTimeframe === tf.id ? "default" : "outline"}
                onClick={() => void loadChart(selectedAssetId, tf.id)}
              >
                {tf.label}
              </Button>
            ))}
          </div>
        </CardHeader>

        <CardContent>
          {errorMessage ? (
            <div role="alert" className="mb-3 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {errorMessage}
            </div>
          ) : null}

          <div className="relative h-80 w-full min-w-0">
            {isLoading ? (
              <div className="absolute inset-0 z-10 flex items-center justify-center rounded-md bg-background/60 backdrop-blur-[1px]">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : null}

            {mounted && chartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData}>
                  <defs>
                    <linearGradient id="cryptoAreaFill" x1="0" y1="0" x2="0" y2="1">
                      <stop
                        offset="5%"
                        stopColor={strokeColor}
                        stopOpacity={0.35}
                      />
                      <stop
                        offset="95%"
                        stopColor={strokeColor}
                        stopOpacity={0}
                      />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11 }}
                    minTickGap={28}
                  />
                  <YAxis
                    domain={["auto", "auto"]}
                    tick={{ fontSize: 11 }}
                    width={76}
                    tickFormatter={(v) =>
                      formatAxisOrTooltipPrice(Number(v), chartDisplayCurrency)
                    }
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) {
                        return null;
                      }
                      const point = payload[0]?.payload as
                        | {
                            fullDate?: string;
                            value?: number;
                            changeFromStartPct?: number;
                          }
                        | undefined;
                      if (!point) return null;

                      const delta = point.changeFromStartPct ?? 0;
                      const deltaPositive = delta >= 0;

                      return (
                        <div className="rounded-lg border bg-popover p-3 text-xs text-popover-foreground shadow-lg">
                          <div className="mb-1.5 font-semibold">
                            {point.fullDate}
                          </div>
                          <div className="font-semibold">
                            {formatAxisOrTooltipPrice(point.value ?? null, chartDisplayCurrency)}
                          </div>
                          <div
                            className={cn(
                              "mt-1.5 border-t pt-1 text-[11px] font-medium",
                              deltaPositive
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-rose-600 dark:text-rose-400",
                            )}
                          >
                            No período: {deltaPositive ? "+" : ""}
                            {delta.toFixed(2)}%
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="value"
                    stroke={strokeColor}
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#cryptoAreaFill)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                {isLoading ? "Carregando histórico…" : "Sem dados históricos disponíveis para este ativo."}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <CryptoThermometerPanel
        indicators={indicators}
        cryptoQuant={cryptoQuant}
        cryptoScores={cryptoScores}
        weightedCryptoScore={weightedCryptoScore}
        cryptoNewsRadar={cryptoNewsRadar}
        cryptoOpportunityRadar={cryptoOpportunityRadar}
      />
    </div>
  );
}
