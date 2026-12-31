import YahooFinance from "yahoo-finance2";
import { z } from "zod";

const yahooFinance = new YahooFinance();

export type AnalysisAssetId =
  | "BTC"
  | "ETH"
  | "SOL"
  | "BNB"
  | "XRP"
  | "ADA"
  | "USD"
  | "EUR"
  | "BRL";

export type TimeframeId = "1H" | "1D" | "7D" | "1M" | "1A" | "MAX";

export interface AnalysisAssetMeta {
  id: AnalysisAssetId;
  symbol: string;
  name: string;
  subtitle: string;
  kind: "CRYPTO" | "FIAT";
  nativeCurrency: "USD" | "BRL";
  binanceSymbol?: string;
  coinGeckoId?: string;
  yahooSymbol: string;
  invertYahoo?: boolean;
}

export const MARKET_ASSETS: AnalysisAssetMeta[] = [
  {
    id: "BTC",
    symbol: "BTC",
    name: "Bitcoin",
    subtitle: "BTC / USD",
    kind: "CRYPTO",
    nativeCurrency: "USD",
    binanceSymbol: "BTCUSDT",
    coinGeckoId: "bitcoin",
    yahooSymbol: "BTC-USD",
  },
  {
    id: "ETH",
    symbol: "ETH",
    name: "Ethereum",
    subtitle: "ETH / USD",
    kind: "CRYPTO",
    nativeCurrency: "USD",
    binanceSymbol: "ETHUSDT",
    coinGeckoId: "ethereum",
    yahooSymbol: "ETH-USD",
  },
  {
    id: "SOL",
    symbol: "SOL",
    name: "Solana",
    subtitle: "SOL / USD",
    kind: "CRYPTO",
    nativeCurrency: "USD",
    binanceSymbol: "SOLUSDT",
    coinGeckoId: "solana",
    yahooSymbol: "SOL-USD",
  },
  {
    id: "BNB",
    symbol: "BNB",
    name: "BNB",
    subtitle: "BNB / USD",
    kind: "CRYPTO",
    nativeCurrency: "USD",
    binanceSymbol: "BNBUSDT",
    coinGeckoId: "binancecoin",
    yahooSymbol: "BNB-USD",
  },
  {
    id: "XRP",
    symbol: "XRP",
    name: "XRP",
    subtitle: "XRP / USD",
    kind: "CRYPTO",
    nativeCurrency: "USD",
    binanceSymbol: "XRPUSDT",
    coinGeckoId: "ripple",
    yahooSymbol: "XRP-USD",
  },
  {
    id: "ADA",
    symbol: "ADA",
    name: "Cardano",
    subtitle: "ADA / USD",
    kind: "CRYPTO",
    nativeCurrency: "USD",
    binanceSymbol: "ADAUSDT",
    coinGeckoId: "cardano",
    yahooSymbol: "ADA-USD",
  },
  {
    id: "USD",
    symbol: "USD",
    name: "Dólar Americano",
    subtitle: "USD → BRL",
    kind: "FIAT",
    nativeCurrency: "BRL",
    yahooSymbol: "USDBRL=X",
  },
  {
    id: "EUR",
    symbol: "EUR",
    name: "Euro",
    subtitle: "EUR → BRL",
    kind: "FIAT",
    nativeCurrency: "BRL",
    yahooSymbol: "EURBRL=X",
  },
  {
    id: "BRL",
    symbol: "BRL",
    name: "Real Brasileiro",
    subtitle: "BRL → USD",
    kind: "FIAT",
    nativeCurrency: "USD",
    yahooSymbol: "USDBRL=X",
    invertYahoo: true,
  },
];

export const ASSET_BY_ID = new Map<AnalysisAssetId, AnalysisAssetMeta>(
  MARKET_ASSETS.map((a) => [a.id, a]),
);

export interface MarketOverviewCard {
  id: AnalysisAssetId;
  symbol: string;
  name: string;
  subtitle: string;
  kind: "CRYPTO" | "FIAT";
  nativeCurrency: "USD" | "BRL";
  price: number | null;
  priceBrl: number | null;
  change24hPct: number | null;
  source: string | null;
}

export interface HistoryPoint {
  timestamp: number;
  price: number;
  priceBrl: number | null;
}

export interface AssetHistoryResponse {
  assetId: AnalysisAssetId;
  timeframe: TimeframeId;
  nativeCurrency: "USD" | "BRL";
  currentPrice: number;
  currentPriceBrl: number | null;
  source: "Binance (USDT)" | "Yahoo Finance";
  changePct: number;
  high: number;
  low: number;
  points: HistoryPoint[];
}

const OVERVIEW_TTL_MS = 30 * 1000;
const HISTORY_TTL_MS = 60 * 1000;

let overviewCache: {
  data: { cards: MarketOverviewCard[]; usdBrlRate: number | null };
  expiresAt: number;
} | null = null;

const historyCache = new Map<
  string,
  { data: AssetHistoryResponse; expiresAt: number }
>();

const binanceTickerSchema = z.array(
  z.object({
    symbol: z.string(),
    lastPrice: z.coerce.number().positive(),
    priceChangePercent: z.coerce.number(),
  }),
);

const awesomeFxSchema = z.object({
  USDBRL: z.object({
    bid: z.coerce.number().positive(),
    pctChange: z.coerce.number(),
  }),
  EURBRL: z.object({
    bid: z.coerce.number().positive(),
    pctChange: z.coerce.number(),
  }),
});

const coinGeckoOverviewSchema = z.record(
  z.string(),
  z.object({
    usd: z.number().positive().optional(),
    usd_24h_change: z.number().optional(),
  }),
);

const binanceKlineSchema = z.array(
  z.tuple([
    z.number(), // openTime
    z.string(),
    z.string(),
    z.string(),
    z.string(), // close
  ]).rest(z.unknown()),
);

/**
 * Fetches current prices and 24h changes for main cryptocurrencies and fiat pairs.
 */
export async function fetchMarketOverview(): Promise<{
  cards: MarketOverviewCard[];
  usdBrlRate: number | null;
}> {
  if (overviewCache && overviewCache.expiresAt > Date.now()) {
    return overviewCache.data;
  }

  let usdBrlRate: number | null = null;
  let usdChange24h: number | null = null;
  let eurBrlRate: number | null = null;
  let eurChange24h: number | null = null;

  try {
    const fxRes = await fetch(
      "https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL",
      { signal: AbortSignal.timeout(8000) },
    );
    if (fxRes.ok) {
      const parsed = awesomeFxSchema.safeParse(await fxRes.json());
      if (parsed.success) {
        usdBrlRate = parsed.data.USDBRL.bid;
        usdChange24h = parsed.data.USDBRL.pctChange;
        eurBrlRate = parsed.data.EURBRL.bid;
        eurChange24h = parsed.data.EURBRL.pctChange;
      }
    }
  } catch {
    // Missing FX remains unavailable.
  }

  const cryptoPrices = new Map<string, { price: number; change24h: number | null; source: string }>();
  const cryptoAssets = MARKET_ASSETS.filter((a) => a.kind === "CRYPTO");

  // Primary: Binance Public Ticker (no API key required)
  try {
    const symbolsJson = JSON.stringify(
      cryptoAssets.map((a) => a.binanceSymbol),
    );
    const binanceRes = await fetch(
      `https://api.binance.com/api/v3/ticker/24hr?symbols=${encodeURIComponent(symbolsJson)}`,
      { signal: AbortSignal.timeout(8000) },
    );
    if (binanceRes.ok) {
      const parsed = binanceTickerSchema.safeParse(await binanceRes.json());
      if (parsed.success) {
        for (const item of parsed.data) {
          cryptoPrices.set(item.symbol, {
            price: item.lastPrice,
            change24h: item.priceChangePercent,
            source: "Binance (USDT)",
          });
        }
      }
    }
  } catch {
    // Fallback to CoinGecko below
  }

  // Fallback: CoinGecko if Binance was unreachable/geo-restricted
  if (cryptoPrices.size < cryptoAssets.length) {
    try {
      const ids = cryptoAssets
        .map((a) => a.coinGeckoId)
        .filter(Boolean)
        .join(",");
      const cgRes = await fetch(
        `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=usd&include_24hr_change=true`,
        { signal: AbortSignal.timeout(8000) },
      );
      if (cgRes.ok) {
        const parsed = coinGeckoOverviewSchema.safeParse(await cgRes.json());
        if (parsed.success) {
          for (const asset of cryptoAssets) {
            const entry = asset.coinGeckoId
              ? parsed.data[asset.coinGeckoId]
              : undefined;
            if (entry?.usd && asset.binanceSymbol && !cryptoPrices.has(asset.binanceSymbol)) {
              cryptoPrices.set(asset.binanceSymbol, {
                price: entry.usd,
                change24h: entry.usd_24h_change ?? null,
                source: "CoinGecko (USD)",
              });
            }
          }
        }
      }
    } catch {
      // Handled gracefully below
    }
  }

  const cards: MarketOverviewCard[] = MARKET_ASSETS.map((asset) => {
    if (asset.kind === "CRYPTO") {
      const ticker = asset.binanceSymbol
        ? cryptoPrices.get(asset.binanceSymbol)
        : undefined;
      const priceUsd = ticker?.price ?? null;
      return {
        id: asset.id,
        symbol: asset.symbol,
        name: asset.name,
        subtitle: asset.subtitle,
        kind: asset.kind,
        nativeCurrency: asset.nativeCurrency,
        price: priceUsd,
        priceBrl: priceUsd !== null && usdBrlRate !== null ? priceUsd * usdBrlRate : null,
        change24hPct: ticker?.change24h ?? null,
        source: ticker?.source ?? null,
      };
    }

    if (asset.id === "USD") {
      return {
        id: asset.id,
        symbol: asset.symbol,
        name: asset.name,
        subtitle: asset.subtitle,
        kind: asset.kind,
        nativeCurrency: asset.nativeCurrency,
        price: usdBrlRate,
        priceBrl: usdBrlRate,
        change24hPct: usdChange24h,
        source: usdBrlRate === null ? null : "AwesomeAPI",
      };
    }

    if (asset.id === "EUR") {
      return {
        id: asset.id,
        symbol: asset.symbol,
        name: asset.name,
        subtitle: asset.subtitle,
        kind: asset.kind,
        nativeCurrency: asset.nativeCurrency,
        price: eurBrlRate,
        priceBrl: eurBrlRate,
        change24hPct: eurChange24h,
        source: eurBrlRate === null ? null : "AwesomeAPI",
      };
    }

    // BRL -> USD
    const brlUsd = usdBrlRate !== null ? 1 / usdBrlRate : null;
    return {
      id: asset.id,
      symbol: asset.symbol,
      name: asset.name,
      subtitle: asset.subtitle,
      kind: asset.kind,
      nativeCurrency: asset.nativeCurrency,
      price: brlUsd,
      priceBrl: 1,
      change24hPct: usdChange24h === null || usdChange24h <= -100 ? null : (1 / (1 + usdChange24h / 100) - 1) * 100,
      source: brlUsd === null ? null : "AwesomeAPI",
    };
  });

  const data = { cards, usdBrlRate };
  overviewCache = { data, expiresAt: Date.now() + OVERVIEW_TTL_MS };
  return data;
}

function getBinanceKlineParams(timeframe: TimeframeId): {
  interval: string;
  limit: number;
} {
  switch (timeframe) {
    case "1H":
      return { interval: "1m", limit: 60 };
    case "1D":
      return { interval: "15m", limit: 96 };
    case "7D":
      return { interval: "1h", limit: 168 };
    case "1M":
      return { interval: "4h", limit: 180 };
    case "1A":
      return { interval: "1d", limit: 365 };
    case "MAX":
      return { interval: "1w", limit: 1000 };
  }
}

function getYahooChartParams(
  timeframe: TimeframeId,
  isCrypto: boolean,
): {
  period1: Date;
  interval: "5m" | "15m" | "1h" | "1d" | "1wk";
} {
  const now = Date.now();
  switch (timeframe) {
    case "1H":
      return {
        period1: new Date(now - 24 * 60 * 60 * 1000),
        interval: "5m",
      };
    case "1D":
      return {
        period1: new Date(now - 2 * 24 * 60 * 60 * 1000),
        interval: "15m",
      };
    case "7D":
      return {
        period1: new Date(now - 7 * 24 * 60 * 60 * 1000),
        interval: "1h",
      };
    case "1M":
      return {
        period1: new Date(now - 31 * 24 * 60 * 60 * 1000),
        interval: "1d",
      };
    case "1A":
      return {
        period1: new Date(now - 365 * 24 * 60 * 60 * 1000),
        interval: "1d",
      };
    case "MAX":
      return {
        period1: new Date(isCrypto ? "2014-01-01" : "2004-01-01"),
        interval: "1wk",
      };
  }
}

/**
 * Fetches historical price points for any supported crypto or fiat asset across timeframes.
 */
export async function fetchAssetHistory(
  assetId: AnalysisAssetId,
  timeframe: TimeframeId,
): Promise<AssetHistoryResponse> {
  const cacheKey = `${assetId}:${timeframe}`;
  const cached = historyCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const asset = ASSET_BY_ID.get(assetId);
  if (!asset) {
    throw new Error("Ativo não suportado.");
  }

  let source: AssetHistoryResponse["source"] = "Yahoo Finance";
  let points: HistoryPoint[] = [];

  if (asset.kind === "CRYPTO" && asset.binanceSymbol) {
    const { interval, limit } = getBinanceKlineParams(timeframe);
    try {
      const res = await fetch(
        `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(asset.binanceSymbol)}&interval=${interval}&limit=${limit}`,
        { signal: AbortSignal.timeout(8000) },
      );
      if (res.ok) {
        const parsed = binanceKlineSchema.safeParse(await res.json());
        if (parsed.success) {
          source = "Binance (USDT)";
          points = parsed.data
            .map((k) => {
              const price = Number(k[4]);
              return {
                timestamp: k[0],
                price,
                priceBrl: null,
              };
            })
            .filter((p) => Number.isFinite(p.price) && p.price > 0);
        }
      }
    } catch {
      // Fallback to Yahoo Finance below
    }
  }

  // Fiat currencies or Crypto fallback via Yahoo Finance chart()
  if (points.length === 0) {
    source = "Yahoo Finance";
    const { period1, interval } = getYahooChartParams(
      timeframe,
      asset.kind === "CRYPTO",
    );
    const chart = await yahooFinance.chart(asset.yahooSymbol, {
      period1,
      interval,
    }, { fetchOptions: { signal: AbortSignal.timeout(8000) } });

    const cutoff =
      timeframe === "1H"
        ? Date.now() - 60 * 60 * 1000
        : timeframe === "1D"
          ? Date.now() - 24 * 60 * 60 * 1000
          : 0;

    const rawPoints = chart.quotes
      .map((q) => {
        const close = q.close;
        if (typeof close !== "number" || !Number.isFinite(close) || close <= 0) {
          return null;
        }
        const price = asset.invertYahoo ? 1 / close : close;
        const priceBrl =
          asset.nativeCurrency === "BRL"
            ? price
            : asset.id === "BRL"
              ? 1
              : null;

        return {
          timestamp: q.date.getTime(),
          price,
          priceBrl,
        };
      })
      .filter((item): item is HistoryPoint => item !== null);

    const filtered =
      cutoff > 0 ? rawPoints.filter((p) => p.timestamp >= cutoff) : rawPoints;
    points = filtered;
  }

  points.sort((a, b) => a.timestamp - b.timestamp);
  if (points.length < 2) throw new Error("Histórico indisponível para o período.");
  const first = points[0].price;
  const lastPoint = points[points.length - 1];
  const prices = points.map((point) => point.price);
  const changePct = ((lastPoint.price - first) / first) * 100;

  const result: AssetHistoryResponse = {
    assetId,
    timeframe,
    nativeCurrency: asset.nativeCurrency,
    currentPrice: lastPoint.price,
    currentPriceBrl: lastPoint.priceBrl,
    source,
    changePct,
    high: Math.max(...prices),
    low: Math.min(...prices),
    points,
  };

  historyCache.set(cacheKey, {
    data: result,
    expiresAt: Date.now() + HISTORY_TTL_MS,
  });

  return result;
}
