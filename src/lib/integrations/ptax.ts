import { z } from "zod";

export const FX_MAX_AGE_MS = 4 * 86_400_000;
export const USD_BRL_CACHE_KEY = "FX:USD-BRL:OBSERVED";

export const usdBrlObservationSchema = z.object({
  rate: z.number().positive().finite(),
  observedAt: z.string().datetime(),
  source: z.enum(["AWESOME_API", "BCB_PTAX_SELL"]),
});

export type UsdBrlObservation = z.infer<typeof usdBrlObservationSchema>;

const ptaxResponse = z.object({
  value: z.array(z.object({
    cotacaoVenda: z.number().positive().finite(),
    dataHoraCotacao: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/),
  })).max(20),
});

export function isRecentFxObservation(date: Date, cutoff: Date) {
  const age = cutoff.getTime() - date.getTime();
  return age >= 0 && age < FX_MAX_AGE_MS;
}

export function selectPtaxObservation(payload: unknown, cutoff: Date): UsdBrlObservation | null {
  const response = ptaxResponse.safeParse(payload);
  if (!response.success) return null;
  const eligible = response.data.value
    .map(({ cotacaoVenda, dataHoraCotacao }) => ({
      rate: cotacaoVenda,
      // The PTAX service publishes Brazilian local time. Vault records use dates after 2019.
      date: new Date(dataHoraCotacao.slice(0, 23).replace(" ", "T") + "-03:00"),
    }))
    .filter(({ date }) => isRecentFxObservation(date, cutoff))
    .sort((a, b) => b.date.getTime() - a.date.getTime());
  const latest = eligible[0];
  return latest ? { rate: latest.rate, observedAt: latest.date.toISOString(), source: "BCB_PTAX_SELL" } : null;
}

export async function fetchPtaxObservation(cutoff = new Date()): Promise<UsdBrlObservation | null> {
  function formatDate(date: Date) {
    const [year, month, day] = date.toISOString().slice(0, 10).split("-");
    return `'${month}-${day}-${year}'`;
  }
  const url = new URL("https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoDolarPeriodo(dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)");
  url.searchParams.set("@dataInicial", formatDate(new Date(cutoff.getTime() - FX_MAX_AGE_MS)));
  url.searchParams.set("@dataFinalCotacao", formatDate(cutoff));
  url.searchParams.set("$format", "json");
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(7000), redirect: "error" });
    return response.ok ? selectPtaxObservation(await response.json(), cutoff) : null;
  } catch {
    return null;
  }
}
