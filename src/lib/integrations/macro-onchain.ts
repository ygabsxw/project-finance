import type { Prisma } from "@prisma/client";
import YahooFinance from "yahoo-finance2";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

const yahooFinance = new YahooFinance();
const INDICATOR_TTL_MS = 24 * 60 * 60 * 1000;
const UNAVAILABLE_TTL_MS = 15 * 60 * 1000;

export interface MacroBcbData {
  available: boolean;
  selicMetaPct: number;
  ipca12mPct: number;
  realInterestRatePct: number;
  referenceDate: string | null;
}

export type MayerZone = "DISCOUNT" | "NEUTRAL" | "ELEVATED" | "EUPHORIA";

export interface MayerMultipleData {
  available: boolean;
  btcPriceUsd: number;
  sma200Usd: number;
  mayerMultiple: number;
  zone: MayerZone;
  source: "binance" | "yahoo" | "none";
}

export interface FearAndGreedData {
  available: boolean;
  value: number;
  classification: string;
  updatedAt: string | null;
}

export interface OnChainMetricsData {
  available: boolean;
  mvrv: number | null;
  nupl: number | null;
  signal: "UNDERVALUED" | "FAIR" | "OVERHEATED" | "UNAVAILABLE";
}

export interface TesouroBondItem {
  name: string;
  category: "SELIC" | "IPCA" | "PREFIXADO";
  annualRatePct: number;
  minInvestmentBrl: number | null;
  unitPriceBrl: number | null;
  maturityDate: string | null;
}

export interface TesouroDiretoData {
  available: boolean;
  ipcaPlusRatePct: number | null;
  prefixadoRatePct: number | null;
  selicSpreadPct: number | null;
  bonds: TesouroBondItem[];
  source: "tesouro_direto" | "none";
}

export interface UsTreasuryData {
  available: boolean;
  tbill3mPct: number;
  source: "yahoo_irx" | "fallback";
}

export interface AllMarketIndicators {
  macro: MacroBcbData;
  mayer: MayerMultipleData;
  fearAndGreed: FearAndGreedData;
  onChain: OnChainMetricsData;
  tesouroDireto?: TesouroDiretoData;
  usTreasury?: UsTreasuryData;
  updatedAt: string;
}

const bcbEntrySchema = z.array(
  z.object({
    data: z.string(),
    valor: z.coerce.number(),
  }),
);

const binanceKlinesSchema = z.array(
  z.tuple([z.number(), z.string(), z.string(), z.string(), z.string()]).rest(z.unknown()),
);

const fngSchema = z.object({
  data: z.array(
    z.object({
      value: z.coerce.number().min(0).max(100),
      value_classification: z.string(),
      timestamp: z.string().optional(),
    }),
  ),
});

const bgeometricsSchema = z.object({
  mvrv: z.coerce.number().optional(),
  nupl: z.coerce.number().optional(),
  value: z.coerce.number().optional(),
});

async function readOrComputeCached<T>(
  key: string,
  schema: z.ZodType<T>,
  forceRefresh: boolean,
  fetcher: () => Promise<T>,
): Promise<T> {
  const existing = await prisma.marketIndicatorCache.findUnique({
    where: { key },
  });

  if (
    !forceRefresh &&
    existing &&
    existing.expiresAt.getTime() > Date.now()
  ) {
    const parsed = schema.safeParse(existing.payloadJson);
    if (parsed.success) {
      return parsed.data;
    }
  }

  try {
    const fresh = await fetcher();
    const isUnavailable =
      typeof fresh === "object" &&
      fresh !== null &&
      "available" in fresh &&
      (fresh as { available?: unknown }).available === false;
    const ttlMs = isUnavailable ? UNAVAILABLE_TTL_MS : INDICATOR_TTL_MS;
    const expiresAt = new Date(Date.now() + ttlMs);
    await prisma.marketIndicatorCache.upsert({
      where: { key },
      update: {
        payloadJson: fresh as unknown as Prisma.InputJsonValue,
        expiresAt,
      },
      create: {
        key,
        payloadJson: fresh as unknown as Prisma.InputJsonValue,
        expiresAt,
      },
    });
    return fresh;
  } catch {
    if (existing) {
      const stale = schema.safeParse(existing.payloadJson);
      if (stale.success) {
        return stale.data;
      }
    }
    throw new Error(`Failed to fetch indicator ${key}`);
  }
}

const macroSchema = z.object({
  available: z.boolean(),
  selicMetaPct: z.number(),
  ipca12mPct: z.number(),
  realInterestRatePct: z.number(),
  referenceDate: z.string().nullable(),
});

const mayerSchema = z.object({
  available: z.boolean(),
  btcPriceUsd: z.number(),
  sma200Usd: z.number(),
  mayerMultiple: z.number(),
  zone: z.enum(["DISCOUNT", "NEUTRAL", "ELEVATED", "EUPHORIA"]),
  source: z.enum(["binance", "yahoo", "none"]),
});

const fngCacheSchema = z.object({
  available: z.boolean(),
  value: z.number(),
  classification: z.string(),
  updatedAt: z.string().nullable(),
});

const onChainSchema = z.object({
  available: z.boolean(),
  mvrv: z.number().nullable(),
  nupl: z.number().nullable(),
  signal: z.enum(["UNDERVALUED", "FAIR", "OVERHEATED", "UNAVAILABLE"]),
});

const brasilApiTaxasSchema = z.array(
  z.object({
    nome: z.string(),
    valor: z.coerce.number(),
  }),
);

const tesouroCacheSchema = z.object({
  available: z.boolean(),
  ipcaPlusRatePct: z.number().nullable(),
  prefixadoRatePct: z.number().nullable(),
  selicSpreadPct: z.number().nullable(),
  bonds: z.array(
    z.object({
      name: z.string(),
      category: z.enum(["SELIC", "IPCA", "PREFIXADO"]),
      annualRatePct: z.number(),
      minInvestmentBrl: z.number().nullable(),
      unitPriceBrl: z.number().nullable(),
      maturityDate: z.string().nullable(),
    }),
  ),
  source: z.enum(["tesouro_direto", "none"]),
});

const usTreasuryCacheSchema = z.object({
  available: z.boolean(),
  tbill3mPct: z.number(),
  source: z.enum(["yahoo_irx", "fallback"]),
});

function parsePtBrNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const normalized = raw.trim().replace(/\./g, "").replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function toIsoDateFromBr(raw: string | undefined): {
  iso: string | null;
  year: string | null;
} {
  if (!raw) return { iso: null, year: null };
  const match = raw.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return { iso: null, year: null };
  return {
    iso: `${match[3]}-${match[2]}-${match[1]}`,
    year: match[3],
  };
}

async function fetchFirstBytes(
  url: string,
  maxBytes = 8192,
): Promise<string | null> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(8000),
    headers: {
      Range: `bytes=0-${maxBytes - 1}`,
      "User-Agent": "Mozilla/5.0 (compatible; WealthHubBot/1.0)",
      Accept: "text/csv,text/plain,*/*",
    },
    next: { revalidate: 0 },
  });

  if (!res.ok && res.status !== 206) {
    return null;
  }

  if (!res.body) {
    const text = await res.text();
    return text.slice(0, maxBytes);
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (totalBytes < maxBytes) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    const remaining = maxBytes - totalBytes;
    const slice =
      value.byteLength > remaining ? value.subarray(0, remaining) : value;
    chunks.push(slice);
    totalBytes += slice.byteLength;
    if (totalBytes >= maxBytes) {
      await reader.cancel().catch(() => undefined);
      break;
    }
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder("utf-8").decode(combined);
}

async function fetchTesouroDiretoLive(): Promise<TesouroDiretoData> {
  const unavailable: TesouroDiretoData = {
    available: false,
    ipcaPlusRatePct: null,
    prefixadoRatePct: null,
    selicSpreadPct: null,
    bonds: [],
    source: "none",
  };

  try {
    const csvChunk = await fetchFirstBytes(
      "https://www.tesourotransparente.gov.br/ckan/dataset/df56aa42-484a-4a59-8184-7676580c81e3/resource/796d2059-14e9-44e3-80c9-2d9e30b405c1/download/precotaxatesourodireto.csv",
      8192,
    );
    if (!csvChunk) return unavailable;

    const rawLines = csvChunk.split(/\r?\n/);
    // Drop the last potentially truncated line unless the chunk ended on a newline
    if (!csvChunk.endsWith("\n") && rawLines.length > 1) {
      rawLines.pop();
    }

    let latestBaseDate: string | null = null;
    const allBonds: Array<TesouroBondItem & { hasSemiannual: boolean }> = [];

    for (const rawLine of rawLines) {
      const line = rawLine.trim();
      if (!line || line.startsWith("Tipo Titulo")) continue;

      const cols = line.split(";");
      if (cols.length < 6) continue;

      const tipoTitulo = cols[0].trim();
      const dataVencimento = cols[1].trim();
      const dataBase = cols[2].trim();
      const taxaCompra = parsePtBrNumber(cols[3]);
      const puCompra = parsePtBrNumber(cols[5]);

      if (!dataBase || taxaCompra === null || taxaCompra <= 0) continue;

      if (latestBaseDate === null) {
        latestBaseDate = dataBase;
      } else if (dataBase !== latestBaseDate) {
        // CSV is sorted newest-first; once Data Base changes, the latest day is complete
        break;
      }

      const lower = tipoTitulo.toLowerCase();
      if (
        lower.includes("renda+") ||
        lower.includes("educa+") ||
        lower.includes("igpm+")
      ) {
        continue;
      }

      let category: TesouroBondItem["category"] | null = null;
      if (lower.includes("selic")) category = "SELIC";
      else if (lower.includes("ipca")) category = "IPCA";
      else if (lower.includes("prefixado")) category = "PREFIXADO";

      if (!category) continue;

      const { iso: maturityIso, year: maturityYear } =
        toIsoDateFromBr(dataVencimento);
      const displayName = maturityYear
        ? `${tipoTitulo} ${maturityYear}`
        : tipoTitulo;

      allBonds.push({
        name: displayName,
        category,
        annualRatePct: Number(taxaCompra.toFixed(2)),
        minInvestmentBrl: null,
        unitPriceBrl:
          puCompra !== null && puCompra > 0
            ? Number(puCompra.toFixed(2))
            : null,
        maturityDate: maturityIso,
        hasSemiannual: lower.includes("semestrais"),
      });
    }

    if (allBonds.length === 0) return unavailable;

    const sortCoreFirst = (
      a: TesouroBondItem & { hasSemiannual: boolean },
      b: TesouroBondItem & { hasSemiannual: boolean },
    ) => {
      if (a.hasSemiannual !== b.hasSemiannual) {
        return a.hasSemiannual ? 1 : -1;
      }
      return (a.maturityDate ?? "").localeCompare(b.maturityDate ?? "");
    };

    const selicBonds = allBonds
      .filter((b) => b.category === "SELIC")
      .sort(sortCoreFirst)
      .slice(0, 1);
    const ipcaBonds = allBonds
      .filter((b) => b.category === "IPCA")
      .sort(sortCoreFirst)
      .slice(0, 3);
    const preBonds = allBonds
      .filter((b) => b.category === "PREFIXADO")
      .sort(sortCoreFirst)
      .slice(0, 2);

    const selected: TesouroBondItem[] = [
      ...selicBonds,
      ...ipcaBonds,
      ...preBonds,
    ].map(({name,category,annualRatePct,minInvestmentBrl,unitPriceBrl,maturityDate}) => ({name,category,annualRatePct,minInvestmentBrl,unitPriceBrl,maturityDate}));

    return {
      available: selected.length > 0,
      ipcaPlusRatePct: ipcaBonds[0]?.annualRatePct ?? null,
      prefixadoRatePct: preBonds[0]?.annualRatePct ?? null,
      selicSpreadPct: selicBonds[0]?.annualRatePct ?? null,
      bonds: selected,
      source: "tesouro_direto",
    };
  } catch {
    return unavailable;
  }
}

async function fetchUsTreasuryLive(): Promise<UsTreasuryData> {
  try {
    const quote = await yahooFinance.quote("^IRX");
    const rate = quote?.regularMarketPrice;
    if (
      typeof rate === "number" &&
      Number.isFinite(rate) &&
      rate > 0 &&
      rate < 20
    ) {
      return {
        available: true,
        tbill3mPct: Number(rate.toFixed(2)),
        source: "yahoo_irx",
      };
    }
  } catch {
    // Fall back below
  }

  return {
    available: false,
    tbill3mPct: 4.5,
    source: "fallback",
  };
}

async function fetchBrasilApiMacroFallback(): Promise<MacroBcbData | null> {
  try {
    const res = await fetch("https://brasilapi.com.br/api/taxas/v1", {
      signal: AbortSignal.timeout(7000),
      next: { revalidate: 0 },
    });
    if (!res.ok) return null;

    const parsed = brasilApiTaxasSchema.safeParse(await res.json());
    if (!parsed.success) return null;

    const selicEntry = parsed.data.find(
      (item) => item.nome.trim().toLowerCase() === "selic",
    );
    const ipcaEntry = parsed.data.find(
      (item) => item.nome.trim().toLowerCase() === "ipca",
    );

    if (
      !selicEntry ||
      !ipcaEntry ||
      !Number.isFinite(selicEntry.valor) ||
      !Number.isFinite(ipcaEntry.valor)
    ) {
      return null;
    }

    const selicMetaPct = Number(selicEntry.valor.toFixed(2));
    const ipca12mPct = Number(ipcaEntry.valor.toFixed(2));
    const realInterestRatePct = Number(
      (((1 + selicMetaPct / 100) / (1 + ipca12mPct / 100) - 1) * 100).toFixed(2),
    );

    return {
      available: true,
      selicMetaPct,
      ipca12mPct,
      realInterestRatePct,
      referenceDate: "BrasilAPI",
    };
  } catch {
    return null;
  }
}

async function fetchBcbMacroLive(): Promise<MacroBcbData> {
  try {
    const [selicRes, ipcaRes] = await Promise.all([
      fetch(
        "https://api.bcb.gov.br/dados/serie/bcdata.sgs.432/dados/ultimos/1?formato=json",
        { signal: AbortSignal.timeout(6000) },
      ),
      fetch(
        "https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados/ultimos/12?formato=json",
        { signal: AbortSignal.timeout(6000) },
      ),
    ]);

    if (selicRes.ok && ipcaRes.ok) {
      const selicParsed = bcbEntrySchema.safeParse(await selicRes.json());
      const ipcaParsed = bcbEntrySchema.safeParse(await ipcaRes.json());

      if (
        selicParsed.success &&
        selicParsed.data.length > 0 &&
        ipcaParsed.success &&
        ipcaParsed.data.length > 0
      ) {
        const selicMetaPct = selicParsed.data[selicParsed.data.length - 1].valor;
        const referenceDate = selicParsed.data[selicParsed.data.length - 1].data;

        // Compound last 12 monthly IPCA variations (%)
        const compounded = ipcaParsed.data.reduce(
          (acc, entry) => acc * (1 + entry.valor / 100),
          1,
        );
        const ipca12mPct = Number(((compounded - 1) * 100).toFixed(2));
        const realInterestRatePct = Number(
          (((1 + selicMetaPct / 100) / (1 + ipca12mPct / 100) - 1) * 100).toFixed(2),
        );

        return {
          available: true,
          selicMetaPct: Number(selicMetaPct.toFixed(2)),
          ipca12mPct,
          realInterestRatePct,
          referenceDate,
        };
      }
    }
  } catch {
    // Try BrasilAPI fallback below
  }

  const brasilApiFallback = await fetchBrasilApiMacroFallback();
  if (brasilApiFallback) {
    return brasilApiFallback;
  }

  return {
    available: false,
    selicMetaPct: 0,
    ipca12mPct: 0,
    realInterestRatePct: 0,
    referenceDate: null,
  };
}

function classifyMayerZone(mayer: number): MayerZone {
  if (mayer < 0.8) return "DISCOUNT";
  if (mayer <= 1.5) return "NEUTRAL";
  if (mayer <= 2.4) return "ELEVATED";
  return "EUPHORIA";
}

async function fetchMayerMultipleLive(): Promise<MayerMultipleData> {
  let closes: number[] = [];
  let source: "binance" | "yahoo" | "none" = "none";

  // Primary: Binance 200d daily klines
  try {
    const res = await fetch(
      "https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=200",
      { signal: AbortSignal.timeout(8000) },
    );
    if (res.ok) {
      const parsed = binanceKlinesSchema.safeParse(await res.json());
      if (parsed.success && parsed.data.length >= 100) {
        closes = parsed.data
          .map((k) => Number(k[4]))
          .filter((n) => Number.isFinite(n) && n > 0);
        if (closes.length >= 100) {
          source = "binance";
        }
      }
    }
  } catch {
    // Fallback to Yahoo Finance below
  }

  // Fallback: Yahoo Finance BTC-USD (works from US Vercel servers when Binance returns 451)
  if (closes.length < 100) {
    try {
      const period1 = new Date(Date.now() - 220 * 24 * 60 * 60 * 1000);
      const chart = await yahooFinance.chart("BTC-USD", {
        period1,
        interval: "1d",
      });
      const yahooCloses = chart.quotes
        .map((q) => q.close)
        .filter(
          (c): c is number =>
            typeof c === "number" && Number.isFinite(c) && c > 0,
        );
      if (yahooCloses.length >= 100) {
        closes = yahooCloses.slice(-200);
        source = "yahoo";
      }
    } catch {
      // Handled below
    }
  }

  if (closes.length === 0) {
    return {
      available: false,
      btcPriceUsd: 0,
      sma200Usd: 0,
      mayerMultiple: 0,
      zone: "NEUTRAL",
      source: "none",
    };
  }

  const btcPriceUsd = closes[closes.length - 1];
  const sma200Usd =
    closes.reduce((sum, val) => sum + val, 0) / closes.length;
  const mayerMultiple = sma200Usd > 0 ? btcPriceUsd / sma200Usd : 0;

  return {
    available: true,
    btcPriceUsd: Number(btcPriceUsd.toFixed(2)),
    sma200Usd: Number(sma200Usd.toFixed(2)),
    mayerMultiple: Number(mayerMultiple.toFixed(3)),
    zone: classifyMayerZone(mayerMultiple),
    source,
  };
}

async function fetchFearAndGreedLive(): Promise<FearAndGreedData> {
  try {
    const res = await fetch("https://api.alternative.me/fng/?limit=1", {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      return {
        available: false,
        value: 50,
        classification: "Unavailable",
        updatedAt: null,
      };
    }

    const parsed = fngSchema.safeParse(await res.json());
    const entry = parsed.success ? parsed.data.data[0] : undefined;
    if (!entry) {
      return {
        available: false,
        value: 50,
        classification: "Unavailable",
        updatedAt: null,
      };
    }

    const updatedAt = entry.timestamp
      ? new Date(Number(entry.timestamp) * 1000).toISOString()
      : new Date().toISOString();

    return {
      available: true,
      value: entry.value,
      classification: entry.value_classification,
      updatedAt,
    };
  } catch {
    return {
      available: false,
      value: 50,
      classification: "Unavailable",
      updatedAt: null,
    };
  }
}

async function fetchBGeometricsMetric(
  endpoint: string,
  field: "mvrv" | "nupl",
): Promise<number | null> {
  try {
    const res = await fetch(endpoint, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const json: unknown = await res.json();
    const parsed = bgeometricsSchema.safeParse(json);
    if (!parsed.success) return null;
    const val = parsed.data[field] ?? parsed.data.value;
    return typeof val === "number" && Number.isFinite(val)
      ? Number(val.toFixed(3))
      : null;
  } catch {
    return null;
  }
}

async function fetchOnChainLive(): Promise<OnChainMetricsData> {
  const [mvrv, nupl] = await Promise.all([
    fetchBGeometricsMetric("https://bitcoin-data.com/v1/mvrv/last", "mvrv"),
    fetchBGeometricsMetric("https://bitcoin-data.com/v1/nupl/last", "nupl"),
  ]);

  if (mvrv === null && nupl === null) {
    return {
      available: false,
      mvrv: null,
      nupl: null,
      signal: "UNAVAILABLE",
    };
  }

  let signal: OnChainMetricsData["signal"] = "FAIR";
  if ((mvrv !== null && mvrv <= 1.0) || (nupl !== null && nupl < 0)) {
    signal = "UNDERVALUED";
  } else if ((mvrv !== null && mvrv >= 3.0) || (nupl !== null && nupl >= 0.7)) {
    signal = "OVERHEATED";
  }

  return {
    available: true,
    mvrv,
    nupl,
    signal,
  };
}

/**
 * Returns consolidated BCB macro, BTC Mayer Multiple, Fear & Greed, and BGeometrics
 * on-chain indicators backed by a 24h MarketIndicatorCache in PostgreSQL.
 */
export async function getAllMarketIndicators(options?: {
  forceRefresh?: boolean;
}): Promise<AllMarketIndicators> {
  const forceRefresh = Boolean(options?.forceRefresh);

  const [macro, mayer, fearAndGreed, onChain, tesouroDireto, usTreasury] =
    await Promise.all([
      readOrComputeCached(
        "MACRO:BCB:V2",
        macroSchema,
        forceRefresh,
        fetchBcbMacroLive,
      ),
      readOrComputeCached(
        "CRYPTO:MAYER_200D",
        mayerSchema,
        forceRefresh,
        fetchMayerMultipleLive,
      ),
      readOrComputeCached(
        "CRYPTO:FNG",
        fngCacheSchema,
        forceRefresh,
        fetchFearAndGreedLive,
      ),
      readOrComputeCached(
        "CRYPTO:ONCHAIN",
        onChainSchema,
        forceRefresh,
        fetchOnChainLive,
      ),
      readOrComputeCached(
        "MACRO:TESOURO_DIRETO:V2",
        tesouroCacheSchema,
        forceRefresh,
        fetchTesouroDiretoLive,
      ),
      readOrComputeCached(
        "MACRO:US_TREASURY",
        usTreasuryCacheSchema,
        forceRefresh,
        fetchUsTreasuryLive,
      ),
    ]);

  return {
    macro,
    mayer,
    fearAndGreed,
    onChain,
    tesouroDireto,
    usTreasury,
    updatedAt: new Date().toISOString(),
  };
}

/** Loads only data used by the fixed-income simulator and goal scenarios. */
export async function getMacroMarketIndicators(): Promise<AllMarketIndicators> {
  const [macro, tesouroDireto, usTreasury] = await Promise.all([
    readOrComputeCached("MACRO:BCB:V2", macroSchema, false, fetchBcbMacroLive),
    readOrComputeCached("MACRO:TESOURO_DIRETO:V2", tesouroCacheSchema, false, fetchTesouroDiretoLive),
    readOrComputeCached("MACRO:US_TREASURY", usTreasuryCacheSchema, false, fetchUsTreasuryLive),
  ]);
  return {
    macro, tesouroDireto, usTreasury,
    mayer: { available: false, btcPriceUsd: 0, sma200Usd: 0, mayerMultiple: 0, zone: "NEUTRAL", source: "none" },
    fearAndGreed: { available: false, value: 0, classification: "", updatedAt: null },
    onChain: { available: false, mvrv: null, nupl: null, signal: "UNAVAILABLE" },
    updatedAt: new Date().toISOString(),
  };
}
