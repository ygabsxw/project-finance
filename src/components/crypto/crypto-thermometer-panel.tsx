"use client";

import { Flame, Gauge, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { refreshMarketIndicatorsAction } from "@/actions/insights";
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
  CryptoCycleSignal,
  CryptoQuantResult,
  CryptoRebalanceAction,
} from "@/lib/engines/quant";
import { formatCurrency } from "@/lib/format";
import type { AllMarketIndicators, MayerZone } from "@/lib/integrations/macro-onchain";

interface CryptoThermometerPanelProps {
  indicators: AllMarketIndicators | null;
  cryptoQuant: CryptoQuantResult | null;
}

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
}: CryptoThermometerPanelProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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
              {cryptoQuant ? (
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
      <Card>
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
            {cryptoQuant
              ? `${cryptoQuant.currentStablecoinPct.toFixed(1)}%`
              : "0,0%"}
            ).
          </CardDescription>
        </CardHeader>

        <CardContent>
          {cryptoQuant && cryptoQuant.allocations.length > 0 ? (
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
              Nenhuma posição cripto cadastrada/sincronizada ainda para calcular
              as bandas ±5% e reserva em USDC.
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
