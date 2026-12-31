export function getRegressiveIrRate(days: number): number {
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

export function simulateFixedIncomeInstrument(params: {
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

/** Same annualized tax model as the simulator. Rates are displayed to four decimals of % CDI. */
export function cdbEquivalentPctOfCdi(exemptPctOfCdi: number, cdiPct: number, days: number): number | null {
  if (!(cdiPct > 0)) return null;
  const years = Math.max(1 / 365, days / 365);
  const exemptGain = Math.expm1(years * Math.log1p(exemptPctOfCdi / 100 * cdiPct / 100));
  const taxedGrossGain = exemptGain / (1 - getRegressiveIrRate(days));
  const taxedAnnualPct = Math.expm1(Math.log1p(taxedGrossGain) / years) * 100;
  return taxedAnnualPct / cdiPct * 100;
}

export function netFixedIncomeAnnualPct(grossAnnualPct: number, days: number) {
  return simulateFixedIncomeInstrument({
    id: "net", name: "", taxLabel: "", principal: 1,
    days, grossAnnualPct, taxExempt: false, ipcaPct: 0,
  }).netAnnualPct;
}
