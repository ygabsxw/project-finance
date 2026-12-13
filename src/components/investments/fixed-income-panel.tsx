"use client";

import {
  Award,
  Calculator,
  Landmark,
  Percent,
  ShieldCheck,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { formatCurrency } from "@/lib/format";
import type { AllMarketIndicators } from "@/lib/integrations/macro-onchain";

interface FixedIncomePanelProps {
  indicators: AllMarketIndicators | null;
}

const TERM_OPTIONS = [
  { days: 90, label: "90d (IR 22,5%)", irRate: 0.225 },
  { days: 240, label: "240d (IR 20,0%)", irRate: 0.2 },
  { days: 480, label: "480d (IR 17,5%)", irRate: 0.175 },
  { days: 730, label: "730+d (IR 15,0%)", irRate: 0.15 },
] as const;

function getRegressiveIrRate(days: number): number {
  if (days <= 180) return 0.225;
  if (days <= 360) return 0.2;
  if (days <= 720) return 0.175;
  return 0.15;
}

interface SimulatedInstrument {
  id: string;
  name: string;
  taxLabel: string;
  grossAnnualPct: number;
  grossProfitBrl: number;
  irPaidBrl: number;
  netProfitBrl: number;
  netTotalBrl: number;
  netAnnualPct: number;
  realAnnualPct: number;
}

function simulateFixedIncomeInstrument(params: {
  id: string;
  name: string;
  taxLabel: string;
  grossAnnualPct: number;
  principal: number;
  days: number;
  taxExempt: boolean;
  ipcaPct: number;
}): SimulatedInstrument {
  const years = Math.max(1 / 365, params.days / 365);
  const safeGrossPct = Math.max(0, params.grossAnnualPct);
  const grossFactor = Math.pow(1 + safeGrossPct / 100, years) - 1;
  const grossProfitBrl = params.principal * grossFactor;
  const irRate = params.taxExempt ? 0 : getRegressiveIrRate(params.days);
  const irPaidBrl = grossProfitBrl * irRate;
  const netProfitBrl = grossProfitBrl - irPaidBrl;
  const netTotalBrl = params.principal + netProfitBrl;
  const netAnnualPct =
    params.principal > 0
      ? (Math.pow(netTotalBrl / params.principal, 1 / years) - 1) * 100
      : 0;
  const realAnnualPct =
    ((1 + netAnnualPct / 100) / (1 + params.ipcaPct / 100) - 1) * 100;

  return {
    id: params.id,
    name: params.name,
    taxLabel: params.taxLabel,
    grossAnnualPct: safeGrossPct,
    grossProfitBrl,
    irPaidBrl,
    netProfitBrl,
    netTotalBrl,
    netAnnualPct,
    realAnnualPct,
  };
}

interface FixedIncomeOpportunityCard {
  id: string;
  title: string;
  category: string;
  taxBadge: string;
  taxExempt: boolean;
  headlineRate: string;
  netEstimatePct: number;
  realReturnPct: number;
  equivalentCdbPct: number | null;
  rationale: string;
}

export function FixedIncomePanel({ indicators }: FixedIncomePanelProps) {
  const macro = indicators?.macro;
  const tesouro = indicators?.tesouroDireto;
  const usTreasury = indicators?.usTreasury;
  const selicPct = macro?.available ? macro.selicMetaPct : 14.25;
  const cdiPct = Math.max(0, Number((selicPct - 0.1).toFixed(2)));
  const ipcaPct = macro?.available ? macro.ipca12mPct : 4.5;
  const realSelicPct = macro?.available
    ? macro.realInterestRatePct
    : Number((((1 + selicPct / 100) / (1 + ipcaPct / 100) - 1) * 100).toFixed(2));
  const usTbillPct = usTreasury?.available ? usTreasury.tbill3mPct : 4.5;

  const [days, setDays] = useState<number>(730);
  const [principalInput, setPrincipalInput] = useState<string>("10000");
  const [cdbPctCdiInput, setCdbPctCdiInput] = useState<string>("102");
  const [lciPctCdiInput, setLciPctCdiInput] = useState<string>("90");
  const [ipcaSpreadInput, setIpcaSpreadInput] = useState<string>(() =>
    tesouro?.ipcaPlusRatePct ? tesouro.ipcaPlusRatePct.toFixed(2) : "6.5",
  );
  const [ipcaTaxExempt, setIpcaTaxExempt] = useState<boolean>(false);

  const comparison = useMemo(() => {
    const principal = Math.max(100, Number(principalInput) || 10000);
    const cdbPctCdi = Math.max(0, Number(cdbPctCdiInput) || 100);
    const lciPctCdi = Math.max(0, Number(lciPctCdiInput) || 90);
    const ipcaSpread = Math.max(0, Number(ipcaSpreadInput) || 6.5);

    const irRate = getRegressiveIrRate(days);
    const cdbGrossPct = cdiPct * (cdbPctCdi / 100);
    const lciGrossPct = cdiPct * (lciPctCdi / 100);
    const ipcaCombinedPct =
      ((1 + ipcaPct / 100) * (1 + ipcaSpread / 100) - 1) * 100;

    const cdbResult = simulateFixedIncomeInstrument({
      id: "cdb",
      name: `CDB / Tesouro (${cdbPctCdi.toFixed(0)}% CDI)`,
      taxLabel: `IR ${(irRate * 100).toFixed(1).replace(".", ",")}%`,
      grossAnnualPct: cdbGrossPct,
      principal,
      days,
      taxExempt: false,
      ipcaPct,
    });

    const lciResult = simulateFixedIncomeInstrument({
      id: "lci",
      name: `LCI / LCA (${lciPctCdi.toFixed(0)}% CDI)`,
      taxLabel: "Isento de IR",
      grossAnnualPct: lciGrossPct,
      principal,
      days,
      taxExempt: true,
      ipcaPct,
    });

    const ipcaResult = simulateFixedIncomeInstrument({
      id: "ipca",
      name: `${ipcaTaxExempt ? "CRI/CRA/Debênture" : "Tesouro"} IPCA+ ${ipcaSpread.toFixed(1)}%`,
      taxLabel: ipcaTaxExempt
        ? "Isento de IR"
        : `IR ${(irRate * 100).toFixed(1).replace(".", ",")}%`,
      grossAnnualPct: ipcaCombinedPct,
      principal,
      days,
      taxExempt: ipcaTaxExempt,
      ipcaPct,
    });

    const rows = [cdbResult, lciResult, ipcaResult];
    const bestNet = rows.reduce((best, item) =>
      item.netProfitBrl > best.netProfitBrl ? item : best,
    );

    const equivalentCdbForLci = lciPctCdi / (1 - irRate);

    return {
      principal,
      irRate,
      rows,
      bestId: bestNet.id,
      equivalentCdbForLci,
    };
  }, [
    cdiPct,
    cdbPctCdiInput,
    days,
    ipcaPct,
    ipcaSpreadInput,
    ipcaTaxExempt,
    lciPctCdiInput,
    principalInput,
  ]);

  const macroRecommendations = useMemo<FixedIncomeOpportunityCard[]>(() => {
    const irLong = 0.15;
    const irMed = 0.2;

    const tesouroIpcaSpread = tesouro?.ipcaPlusRatePct ?? 6.4;
    const tesouroPreRate =
      tesouro?.prefixadoRatePct ??
      Number(Math.max(cdiPct - 0.35, 11.5).toFixed(2));
    const selicSpread = tesouro?.selicSpreadPct;

    const cdb100Net = cdiPct * (1 - irLong);
    const lci91Gross = cdiPct * 0.91;
    const lci91EqCdbLong = 91 / (1 - irLong);
    const lci91EqCdbMed = 91 / (1 - irMed);
    const tesouroIpcaGross =
      ((1 + ipcaPct / 100) * (1 + tesouroIpcaSpread / 100) - 1) * 100;
    const tesouroIpcaNet = tesouroIpcaGross * (1 - irLong);
    const criIpcaSpread = Number(Math.max(5.5, tesouroIpcaSpread - 0.2).toFixed(2));
    const criIpcaNet =
      ((1 + ipcaPct / 100) * (1 + criIpcaSpread / 100) - 1) * 100;
    const preNet = tesouroPreRate * (1 - irLong);
    const tbillNetUsd = Number((usTbillPct * 0.85).toFixed(2));

    const calcReal = (netPct: number) =>
      ((1 + netPct / 100) / (1 + ipcaPct / 100) - 1) * 100;

    return [
      {
        id: "lci-91",
        title: "LCI / LCA Pós-Fixada (~90%–92% CDI)",
        category: "Pós-Fixado Isento",
        taxBadge: "Isento de IR",
        taxExempt: true,
        headlineRate: `~91% CDI (${lci91Gross.toFixed(2)}% a.a. líq.)`,
        netEstimatePct: lci91Gross,
        realReturnPct: calcReal(lci91Gross),
        equivalentCdbPct: lci91EqCdbLong,
        rationale: `Para 1 ano (IR 20%) equivale a ${lci91EqCdbMed.toFixed(0)}% do CDI; acima de 2 anos (IR 15%) equivale a ${lci91EqCdbLong.toFixed(0)}% do CDI sem pagar imposto na fonte.`,
      },
      {
        id: "reserva-cdi",
        title: "Tesouro Selic / CDB 100%–105% CDI Liquidez Diária",
        category: "Caixa & Reserva",
        taxBadge: "IR Regressivo",
        taxExempt: false,
        headlineRate:
          selicSpread !== null && selicSpread !== undefined
            ? `SELIC + ${selicSpread.toFixed(2)}% (${cdiPct.toFixed(2)}% CDI)`
            : `100% CDI (${cdiPct.toFixed(2)}% bruto)`,
        netEstimatePct: cdb100Net,
        realReturnPct: calcReal(cdb100Net),
        equivalentCdbPct: null,
        rationale: `Com Selic em ${selicPct.toFixed(2)}% e IPCA em ${ipcaPct.toFixed(2)}%, o pós-fixado líquido (>720d) entrega ~${calcReal(cdb100Net).toFixed(2)}% ao ano acima da inflação com liquidez imediata.`,
      },
      {
        id: "tesouro-ipca",
        title: "Tesouro IPCA+ Médio/Longo Prazo",
        category: "Inflação Soberana",
        taxBadge: tesouro?.ipcaPlusRatePct ? "Taxa Real Hoje" : "IR Regressivo",
        taxExempt: false,
        headlineRate: `IPCA + ${tesouroIpcaSpread.toFixed(2)}% (~${tesouroIpcaGross.toFixed(2)}% bruto)`,
        netEstimatePct: tesouroIpcaNet,
        realReturnPct: calcReal(tesouroIpcaNet),
        equivalentCdbPct: null,
        rationale:
          "Protege o poder de compra no longo prazo travando juro real elevado líquido mesmo após a alíquota mínima de 15% de IR.",
      },
      {
        id: "cri-cra-deb",
        title: "Debênture Incentivada / CRI / CRA (AAA)",
        category: "Crédito Privado Isento",
        taxBadge: "Isento de IR",
        taxExempt: true,
        headlineRate: `IPCA + ${criIpcaSpread.toFixed(2)}% (~${criIpcaNet.toFixed(2)}% a.a. líq.)`,
        netEstimatePct: criIpcaNet,
        realReturnPct: calcReal(criIpcaNet),
        equivalentCdbPct: null,
        rationale:
          "Sem IR sobre o ganho nominal (inclusive sobre a correção da inflação), supera um Tesouro IPCA+ de mesma taxa bruta em eficiência fiscal.",
      },
      {
        id: "cdb-pre",
        title: tesouro?.prefixadoRatePct
          ? "Tesouro Prefixado / CDB Pré (FGC)"
          : "CDB Prefixado 2–3 Anos (FGC)",
        category: "Prefixado",
        taxBadge: tesouro?.prefixadoRatePct ? "Taxa Real Hoje" : "IR Regressivo",
        taxExempt: false,
        headlineRate: `${tesouroPreRate.toFixed(2)}% a.a. bruto`,
        netEstimatePct: preNet,
        realReturnPct: calcReal(preNet),
        equivalentCdbPct: null,
        rationale:
          "Faz sentido para parcela tática se você acredita que a Selic cairá ao longo dos próximos 24 meses abaixo do juro implícito travado.",
      },
      {
        id: "tbill-usd",
        title: "Caixa em Dólar / Treasury Curta (ex.: SGOV / T-Bills)",
        category: "Dolarizado",
        taxBadge: usTreasury?.available ? "US T-Bill 3m Hoje" : "Câmbio + 15% Ext.",
        taxExempt: false,
        headlineRate: `${usTbillPct.toFixed(2)}% a.a. em USD`,
        netEstimatePct: tbillNetUsd,
        realReturnPct: Number((tbillNetUsd - 2.5).toFixed(2)),
        equivalentCdbPct: null,
        rationale:
          "Diversifica risco Brasil mantendo reserva remunerada em moeda forte (referência Treasury 3m) para futuros aportes em Stocks ou proteção cambial.",
      },
    ].slice(0, 6);
  }, [cdiPct, ipcaPct, selicPct, tesouro, usTreasury, usTbillPct]);

  return (
    <div className="space-y-4">
      {/* Macro Snapshot Bar */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Landmark className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                Painel Macro de Renda Fixa (BCB &amp; Tesouro Direto)
              </CardTitle>
              <CardDescription>
                Parâmetros oficiais usados nos cálculos líquidos, taxas reais do Tesouro e ganho acima da inflação.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant={macro?.available ? "secondary" : "outline"}>
                {macro?.available ? "BCB Online" : "Ref. Macro"}
              </Badge>
              <Badge variant={tesouro?.available ? "default" : "outline"}>
                {tesouro?.available
                  ? "Tesouro Direto Online"
                  : "Tesouro Indisponível"}
              </Badge>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-lg border p-3">
              <div className="text-xs text-muted-foreground">Selic Meta</div>
              <div className="mt-1 text-lg font-semibold">
                {selicPct.toFixed(2)}% a.a.
              </div>
            </div>
            <div className="rounded-lg border p-3">
              <div className="text-xs text-muted-foreground">CDI Estimado</div>
              <div className="mt-1 text-lg font-semibold">
                {cdiPct.toFixed(2)}% a.a.
              </div>
            </div>
            <div className="rounded-lg border p-3">
              <div className="text-xs text-muted-foreground">IPCA 12 meses</div>
              <div className="mt-1 text-lg font-semibold">
                {ipcaPct.toFixed(2)}% a.a.
              </div>
            </div>
            <div className="rounded-lg border p-3">
              <div className="text-xs text-muted-foreground">Juro Real Selic</div>
              <div className="mt-1 text-lg font-semibold text-emerald-600 dark:text-emerald-400">
                {realSelicPct.toFixed(2)}% a.a.
              </div>
            </div>
            <div className="rounded-lg border p-3">
              <div className="text-xs text-muted-foreground">US T-Bill 3m</div>
              <div className="mt-1 text-lg font-semibold">
                {usTbillPct.toFixed(2)}% USD
              </div>
            </div>
          </div>

          {tesouro?.available && tesouro.bonds.length > 0 ? (
            <div className="space-y-2 border-t pt-3">
              <div className="text-xs font-medium text-muted-foreground">
                Taxas Oficiais do Tesouro Direto (Hoje)
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {tesouro.bonds.map((bond) => {
                  const rateLabel =
                    bond.category === "SELIC"
                      ? `SELIC + ${bond.annualRatePct.toFixed(2)}%`
                      : bond.category === "IPCA"
                        ? `IPCA + ${bond.annualRatePct.toFixed(2)}%`
                        : `${bond.annualRatePct.toFixed(2)}% a.a.`;

                  return (
                    <div
                      key={bond.name}
                      className="flex items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium">{bond.name}</div>
                        {bond.minInvestmentBrl !== null ? (
                          <div className="text-[11px] text-muted-foreground">
                            Mín.: {formatCurrency(bond.minInvestmentBrl, "BRL")}
                          </div>
                        ) : null}
                      </div>
                      <Badge
                        variant="secondary"
                        className="shrink-0 font-semibold text-emerald-700 dark:text-emerald-300"
                      >
                        {rateLabel}
                      </Badge>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Interactive Tax Comparator */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Calculator className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            Comparador Líquido: CDB / Tesouro vs LCI/LCA vs IPCA+
          </CardTitle>
          <CardDescription>
            Simula a tabela regressiva do IR (22,5% até 180d • 20,0% 181–360d • 17,5% 361–720d • 15,0% &gt;720d) e calcula a equivalência líquida real.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                Valor Aplicado (BRL)
              </label>
              <Input
                type="number"
                min={100}
                step={500}
                value={principalInput}
                onChange={(e) => setPrincipalInput(e.target.value)}
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                CDB / Tesouro (% do CDI)
              </label>
              <Input
                type="number"
                min={50}
                max={200}
                step={1}
                value={cdbPctCdiInput}
                onChange={(e) => setCdbPctCdiInput(e.target.value)}
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                LCI / LCA Isenta (% do CDI)
              </label>
              <Input
                type="number"
                min={50}
                max={150}
                step={1}
                value={lciPctCdiInput}
                onChange={(e) => setLciPctCdiInput(e.target.value)}
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                IPCA+ (Spread % a.a.)
              </label>
              <Input
                type="number"
                min={0}
                max={20}
                step={0.1}
                value={ipcaSpreadInput}
                onChange={(e) => setIpcaSpreadInput(e.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs font-medium text-muted-foreground">
                Prazo:
              </span>
              {TERM_OPTIONS.map((opt) => (
                <Button
                  key={opt.days}
                  type="button"
                  size="sm"
                  variant={days === opt.days ? "default" : "outline"}
                  onClick={() => setDays(opt.days)}
                >
                  {opt.label}
                </Button>
              ))}
            </div>

            <Button
              type="button"
              size="sm"
              variant={ipcaTaxExempt ? "default" : "outline"}
              onClick={() => setIpcaTaxExempt((prev) => !prev)}
            >
              <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />
              {ipcaTaxExempt
                ? "IPCA+: Isento (CRI/CRA/Debênture)"
                : "IPCA+: Tributado (Tesouro IPCA+)"}
            </Button>
          </div>

          <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 px-3 py-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">
              Regra de Equivalência no prazo ({days} dias • IR {(comparison.irRate * 100).toFixed(1).replace(".", ",")}%):
            </span>{" "}
            uma LCI/LCA de <span className="font-semibold text-foreground">{lciPctCdiInput || 90}% CDI</span> rende o mesmo no bolso que um CDB de{" "}
            <span className="font-semibold text-emerald-600 dark:text-emerald-400">
              {comparison.equivalentCdbForLci.toFixed(1)}% do CDI
            </span>
            .
          </div>

          <div className="grid gap-3 lg:grid-cols-3">
            {comparison.rows.map((row) => {
              const isWinner = row.id === comparison.bestId;
              return (
                <div
                  key={row.id}
                  className={`flex flex-col justify-between gap-3 rounded-xl border p-4 ${
                    isWinner
                      ? "border-emerald-500/50 bg-emerald-500/5"
                      : "bg-card"
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold">{row.name}</span>
                      <Badge variant={isWinner ? "default" : "outline"}>
                        {isWinner ? (
                          <span className="inline-flex items-center gap-1">
                            <Award className="h-3 w-3" />
                            Melhor Líquido
                          </span>
                        ) : (
                          row.taxLabel
                        )}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Bruto: {row.grossAnnualPct.toFixed(2)}% a.a. • {row.taxLabel}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <div className="text-muted-foreground">Lucro Líquido</div>
                      <div className="font-semibold text-emerald-600 dark:text-emerald-400">
                        {formatCurrency(row.netProfitBrl, "BRL")}
                      </div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">IR Descontado</div>
                      <div className="font-medium text-muted-foreground">
                        {formatCurrency(row.irPaidBrl, "BRL")}
                      </div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">Taxa Líquida</div>
                      <div className="font-semibold">
                        {row.netAnnualPct.toFixed(2)}% a.a.
                      </div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">Ganho Real (vs IPCA)</div>
                      <div className="font-semibold">
                        {row.realAnnualPct >= 0 ? "+" : ""}
                        {row.realAnnualPct.toFixed(2)}% a.a.
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Up to 6 Macro Fixed Income Recommendations */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Percent className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            Radar de Oportunidades em Renda Fixa (Máx. 6 Cenários)
          </CardTitle>
          <CardDescription>
            Benchmarks calculados deterministicamente com Selic ({selicPct.toFixed(2)}%) e IPCA ({ipcaPct.toFixed(2)}%) considerando IR de longo prazo (&gt;720d) ou isenção fiscal.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {macroRecommendations.map((item) => (
              <div
                key={item.id}
                className="flex flex-col justify-between gap-2 rounded-lg border p-3.5"
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-semibold leading-snug">
                      {item.title}
                    </span>
                    <Badge
                      variant={item.taxExempt ? "default" : "secondary"}
                      className="shrink-0 text-[10px]"
                    >
                      {item.taxBadge}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Badge variant="outline">{item.category}</Badge>
                    <span className="font-medium text-emerald-600 dark:text-emerald-400">
                      {item.headlineRate}
                    </span>
                  </div>

                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {item.rationale}
                  </p>
                </div>

                <div className="flex items-center justify-between border-t pt-2 text-[11px] text-muted-foreground">
                  <span>Líq. est.: {item.netEstimatePct.toFixed(2)}% a.a.</span>
                  <span>
                    Real est.: {item.realReturnPct >= 0 ? "+" : ""}
                    {item.realReturnPct.toFixed(2)}% a.a.
                  </span>
                </div>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] text-muted-foreground">
            Análise educativa baseada nos indexadores macroeconômicos públicos e regras tributárias vigentes — verifique o emissor, prazo de carência e cobertura do FGC antes de aplicar.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
