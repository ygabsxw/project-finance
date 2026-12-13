import type { Prisma } from "@prisma/client";
import YahooFinance from "yahoo-finance2";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

const yahooFinance = new YahooFinance();
const INDICATOR_TTL_MS = 24 * 60 * 60 * 1000;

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
    const expiresAt = new Date(Date.now() + INDICATOR_TTL_MS);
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

const tesouroApiSchema = z.object({
  response: z.object({
    TrsrBdTradgList: z.array(
      z.object({
        TrsrBd: z
          .object({
            nm: z.string(),
            anulInvstmtRate: z.coerce.number().optional(),
            minInvstmtAmt: z.coerce.number().optional(),
            untrInvstmtVal: z.coerce.number().optional(),
            mtrtyDt: z.string().optional(),
          })
          .passthrough(),
      }),
    ),
  }),
});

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
    const res = await fetch(
      "https://www.tesourodireto.com.br/json/br/com/b3/tesourodireto/service/api/treasurybondsinfo.json",
      {
        signal: AbortSignal.timeout(7000),
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; WealthHubBot/1.0)",
          Accept: "application/json",
        },
        next: { revalidate: 0 },
      },
    );
    if (!res.ok) return unavailable;

    const json: unknown = await res.json();
    const parsed = tesouroApiSchema.safeParse(json);
    if (!parsed.success) return unavailable;

    const allBonds: Array<TesouroBondItem & { hasSemiannual: boolean }> = [];
    for (const entry of parsed.data.response.TrsrBdTradgList) {
      const bond = entry.TrsrBd;
      const name = bond.nm.trim();
      const lower = name.toLowerCase();
      if (lower.includes("renda+") || lower.includes("educa+")) continue;

      const rate = bond.anulInvstmtRate;
      if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
        continue;
      }

      let category: TesouroBondItem["category"] | null = null;
      if (lower.includes("selic")) category = "SELIC";
      else if (lower.includes("ipca")) category = "IPCA";
      else if (lower.includes("prefixado")) category = "PREFIXADO";

      if (!category) continue;

      const minAmt =
        typeof bond.minInvstmtAmt === "number" &&
        Number.isFinite(bond.minInvstmtAmt) &&
        bond.minInvstmtAmt > 0
          ? Number(bond.minInvstmtAmt.toFixed(2))
          : null;
      const unitVal =
        typeof bond.untrInvstmtVal === "number" &&
        Number.isFinite(bond.untrInvstmtVal) &&
        bond.untrInvstmtVal > 0
          ? Number(bond.untrInvstmtVal.toFixed(2))
          : null;

      allBonds.push({
        name,
        category,
        annualRatePct: Number(rate.toFixed(2)),
        minInvestmentBrl: minAmt,
        unitPriceBrl: unitVal,
        maturityDate: bond.mtrtyDt ?? null,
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
    ].map(({ hasSemiannual: _ignored, ...item }) => item);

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

async function fetchBcbMacroLive(): Promise<MacroBcbData> {
  try {
    const [selicRes, ipcaRes] = await Promise.all([
      fetch(
        "https://api.bcb.gov.br/dados/serie/bcdata.sgs.432/dados/ultimos/1?formato=json",
        { signal: AbortSignal.timeout(8000) },
      ),
      fetch(
        "https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados/ultimos/12?formato=json",
        { signal: AbortSignal.timeout(8000) },
      ),
    ]);

    if (!selicRes.ok || !ipcaRes.ok) {
      return {
        available: false,
        selicMetaPct: 0,
        ipca12mPct: 0,
        realInterestRatePct: 0,
        referenceDate: null,
      };
    }

    const selicParsed = bcbEntrySchema.safeParse(await selicRes.json());
    const ipcaParsed = bcbEntrySchema.safeParse(await ipcaRes.json());

    if (
      !selicParsed.success ||
      selicParsed.data.length === 0 ||
      !ipcaParsed.success ||
      ipcaParsed.data.length === 0
    ) {
      return {
        available: false,
        selicMetaPct: 0,
        ipca12mPct: 0,
        realInterestRatePct: 0,
        referenceDate: null,
      };
    }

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
  } catch {
    return {
      available: false,
      selicMetaPct: 0,
      ipca12mPct: 0,
      realInterestRatePct: 0,
      referenceDate: null,
    };
  }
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
      readOrComputeCached("MACRO:BCB", macroSchema, forceRefresh, fetchBcbMacroLive),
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
        "MACRO:TESOURO_DIRETO",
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
