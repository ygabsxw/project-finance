"use client";

import {
  Award,
  Calculator,
  Landmark,
  Percent,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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

type ComparatorInstrumentKind =
  | "CDI_TAXED"
  | "CDI_EXEMPT"
  | "IPCA_TAXED"
  | "IPCA_EXEMPT"
  | "PRE_TAXED"
  | "PRE_EXEMPT";

interface ComparatorSlot {
  id: string;
  label: string;
  kind: ComparatorInstrumentKind;
  rateInput: string;
}

const COMPARATOR_KIND_OPTIONS: Array<{
  value: ComparatorInstrumentKind;
  label: string;
  rateSuffix: string;
  taxExempt: boolean;
  step: number;
}> = [
  {
    value: "CDI_TAXED",
    label: "CDB / Tesouro (% CDI)",
    rateSuffix: "% CDI",
    taxExempt: false,
    step: 1,
  },
  {
    value: "CDI_EXEMPT",
    label: "LCI / LCA (% CDI)",
    rateSuffix: "% CDI",
    taxExempt: true,
    step: 1,
  },
  {
    value: "IPCA_TAXED",
    label: "Tesouro / CDB IPCA+",
    rateSuffix: "IPCA + %",
    taxExempt: false,
    step: 0.1,
  },
  {
    value: "IPCA_EXEMPT",
    label: "CRI / CRA / Debênture IPCA+",
    rateSuffix: "IPCA + %",
    taxExempt: true,
    step: 0.1,
  },
  {
    value: "PRE_TAXED",
    label: "CDB / Tesouro Prefixado",
    rateSuffix: "% a.a.",
    taxExempt: false,
    step: 0.1,
  },
  {
    value: "PRE_EXEMPT",
    label: "LCI / LCA Prefixada",
    rateSuffix: "% a.a.",
    taxExempt: true,
    step: 0.1,
  },
];

function getDefaultRateForKind(
  kind: ComparatorInstrumentKind,
  tesouroIpca?: number | null,
  tesouroPre?: number | null,
): string {
  switch (kind) {
    case "CDI_TAXED":
      return "102";
    case "CDI_EXEMPT":
      return "90";
    case "IPCA_TAXED":
      return tesouroIpca ? tesouroIpca.toFixed(2) : "6.50";
    case "IPCA_EXEMPT":
      return tesouroIpca ? Math.max(5, tesouroIpca - 0.3).toFixed(2) : "6.20";
    case "PRE_TAXED":
      return tesouroPre ? tesouroPre.toFixed(2) : "13.80";
    case "PRE_EXEMPT":
      return "12.00";
  }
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
  const [slots, setSlots] = useState<ComparatorSlot[]>(() => [
    { id: "slot-1", label: "Opção 1", kind: "CDI_TAXED", rateInput: "102" },
    { id: "slot-2", label: "Opção 2", kind: "CDI_EXEMPT", rateInput: "90" },
    {
      id: "slot-3",
      label: "Opção 3",
      kind: "IPCA_TAXED",
      rateInput: tesouro?.ipcaPlusRatePct
        ? tesouro.ipcaPlusRatePct.toFixed(2)
        : "6.50",
    },
  ]);

  function handleSlotKindChange(slotId: string, kind: ComparatorInstrumentKind) {
    setSlots((prev) =>
      prev.map((slot) =>
        slot.id === slotId
          ? {
              ...slot,
              kind,
              rateInput: getDefaultRateForKind(
                kind,
                tesouro?.ipcaPlusRatePct,
                tesouro?.prefixadoRatePct,
              ),
            }
          : slot,
      ),
    );
  }

  function handleSlotRateChange(slotId: string, rateInput: string) {
    setSlots((prev) =>
      prev.map((slot) => (slot.id === slotId ? { ...slot, rateInput } : slot)),
    );
  }

  const comparison = useMemo(() => {
    const principal = Math.max(100, Number(principalInput) || 10000);
    const irRate = getRegressiveIrRate(days);

    const rows = slots.map((slot) => {
      const meta =
        COMPARATOR_KIND_OPTIONS.find((opt) => opt.value === slot.kind) ??
        COMPARATOR_KIND_OPTIONS[0];
      const numericRate = Math.max(0, Number(slot.rateInput) || 0);

      let grossAnnualPct = 0;
      let displayName = meta.label;

      if (slot.kind === "CDI_TAXED" || slot.kind === "CDI_EXEMPT") {
        grossAnnualPct = cdiPct * (numericRate / 100);
        displayName = `${slot.kind === "CDI_EXEMPT" ? "LCI / LCA" : "CDB / Tesouro"} (${numericRate.toFixed(0)}% CDI)`;
      } else if (slot.kind === "IPCA_TAXED" || slot.kind === "IPCA_EXEMPT") {
        grossAnnualPct =
          ((1 + ipcaPct / 100) * (1 + numericRate / 100) - 1) * 100;
        displayName = `${slot.kind === "IPCA_EXEMPT" ? "CRI/CRA/Deb." : "Tesouro/CDB"} IPCA+ ${numericRate.toFixed(2)}%`;
      } else {
        grossAnnualPct = numericRate;
        displayName = `${slot.kind === "PRE_EXEMPT" ? "LCI/LCA Pré" : "Prefixado"} ${numericRate.toFixed(2)}% a.a.`;
      }

      const result = simulateFixedIncomeInstrument({
        id: slot.id,
        name: displayName,
        taxLabel: meta.taxExempt
          ? "Isento de IR"
          : `IR ${(irRate * 100).toFixed(1).replace(".", ",")}%`,
        grossAnnualPct,
        principal,
        days,
        taxExempt: meta.taxExempt,
        ipcaPct,
      });

      return {
        slot,
        meta,
        result,
      };
    });

    const bestNet = rows.reduce((best, item) =>
      item.result.netProfitBrl > best.result.netProfitBrl ? item : best,
    );

    const exemptCdiSlot = slots.find((s) => s.kind === "CDI_EXEMPT");
    const refLciPct = exemptCdiSlot
      ? Math.max(1, Number(exemptCdiSlot.rateInput) || 90)
      : 90;
    const equivalentCdbForLci = refLciPct / (1 - irRate);

    return {
      principal,
      irRate,
      rows,
      bestId: bestNet.result.id,
      refLciPct,
      equivalentCdbForLci,
    };
  }, [cdiPct, days, ipcaPct, principalInput, slots]);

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
                        ) : bond.unitPriceBrl !== null ? (
                          <div className="text-[11px] text-muted-foreground">
                            PU: {formatCurrency(bond.unitPriceBrl, "BRL")}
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
            Comparador Líquido de Renda Fixa
          </CardTitle>
          <CardDescription>
            Escolha livremente os 3 tipos de título (Pós % CDI, IPCA+ ou Prefixado — tributados ou isentos) e compare o retorno líquido com a tabela regressiva do IR.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="w-full space-y-1 sm:w-48">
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
          </div>

          <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 px-3 py-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">
              Regra de Equivalência no prazo ({days} dias • IR {(comparison.irRate * 100).toFixed(1).replace(".", ",")}%):
            </span>{" "}
            uma LCI/LCA isenta de{" "}
            <span className="font-semibold text-foreground">
              {comparison.refLciPct.toFixed(0)}% CDI
            </span>{" "}
            rende o mesmo no bolso que um CDB de{" "}
            <span className="font-semibold text-emerald-600 dark:text-emerald-400">
              {comparison.equivalentCdbForLci.toFixed(1)}% do CDI
            </span>
            .
          </div>

          <div className="grid gap-3 lg:grid-cols-3">
            {comparison.rows.map(({ slot, meta, result: row }) => {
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
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-muted-foreground">
                        {slot.label}
                      </span>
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

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-5">
                      <div className="sm:col-span-3">
                        <Select
                          value={slot.kind}
                          onValueChange={(value) =>
                            handleSlotKindChange(
                              slot.id,
                              value as ComparatorInstrumentKind,
                            )
                          }
                        >
                          <SelectTrigger className="h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {COMPARATOR_KIND_OPTIONS.map((option) => (
                              <SelectItem
                                key={option.value}
                                value={option.value}
                                className="text-xs"
                              >
                                {option.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="relative sm:col-span-2">
                        <Input
                          type="number"
                          min={0}
                          max={250}
                          step={meta.step}
                          value={slot.rateInput}
                          onChange={(e) =>
                            handleSlotRateChange(slot.id, e.target.value)
                          }
                          aria-label={`Taxa ${slot.label}`}
                          className="h-8 text-right text-xs"
                        />
                        <div className="mt-0.5 text-right text-[10px] text-muted-foreground">
                          {meta.rateSuffix}
                        </div>
                      </div>
                    </div>

                    <div className="pt-0.5">
                      <div className="text-sm font-semibold">{row.name}</div>
                      <p className="text-xs text-muted-foreground">
                        Bruto: {row.grossAnnualPct.toFixed(2)}% a.a. •{" "}
                        {row.taxLabel}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 border-t pt-2.5 text-xs">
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
