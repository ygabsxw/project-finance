import { AssetClass } from "@prisma/client";
import YahooFinance from "yahoo-finance2";
import { z } from "zod";
import { toNumber } from "@/lib/engines/classifier";
import { fetchCoinGeckoUsdPrices } from "@/lib/integrations/crypto";
import { prisma } from "@/lib/prisma";

const CACHE_TTL_MS = 15 * 60 * 1000;
const DEFAULT_USD_BRL = 5.7;

const quoteCache = new Map<string, { value: number; expiresAt: number }>();

const yahooFinance = new YahooFinance();

const awesomeApiSchema = z.object({
  USDBRL: z.object({
    bid: z.coerce.number().positive(),
  }),
});

const brapiResponseSchema = z.object({
  results: z
    .array(
      z.object({
        symbol: z.string(),
        shortName: z.string().nullable().optional(),
        longName: z.string().nullable().optional(),
        regularMarketPrice: z.number().positive().nullable().optional(),
      }),
    )
    .optional(),
});

function getCached(key: string): number | null {
  const entry = quoteCache.get(key);
  if (!entry || entry.expiresAt <= Date.now()) {
    quoteCache.delete(key);
    return null;
  }
  return entry.value;
}

function setCached(key: string, value: number): void {
  quoteCache.set(key, {
    value,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

/**
 * Fetches current USD/BRL exchange rate from AwesomeAPI with in-memory cache
 * and fallback to the latest persisted NetWorthSnapshot.
 */
export async function fetchUsdBrlRate(): Promise<number> {
  const cached = getCached("FX:USD-BRL");
  if (cached !== null) {
    return cached;
  }

  try {
    const response = await fetch(
      "https://economia.awesomeapi.com.br/json/last/USD-BRL",
      { signal: AbortSignal.timeout(8000) },
    );
    if (response.ok) {
      const json: unknown = await response.json();
      const parsed = awesomeApiSchema.safeParse(json);
      if (parsed.success) {
        setCached("FX:USD-BRL", parsed.data.USDBRL.bid);
        return parsed.data.USDBRL.bid;
      }
    }
  } catch {
    // Fall back to database snapshot below
  }

  const latestSnapshot = await prisma.netWorthSnapshot.findFirst({
    orderBy: { date: "desc" },
    select: { usdBrlRate: true },
  });

  return latestSnapshot
    ? toNumber(latestSnapshot.usdBrlRate)
    : DEFAULT_USD_BRL;
}

async function fetchYahooQuote(yahooSymbol: string): Promise<number | null> {
  const cacheKey = `YF:${yahooSymbol}`;
  const cached = getCached(cacheKey);
  if (cached !== null) {
    return cached;
  }

  try {
    const quote = await yahooFinance.quote(yahooSymbol);
    const price = quote?.regularMarketPrice;
    if (typeof price === "number" && Number.isFinite(price) && price > 0) {
      setCached(cacheKey, price);
      return price;
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Fetches B3 stock/FII quote via brapi.dev (primary) and falls back to Yahoo Finance (.SA).
 */
export async function fetchBrQuote(symbol: string): Promise<number | null> {
  const cleanSymbol = symbol.trim().toUpperCase();
  const cacheKey = `BR:${cleanSymbol}`;
  const cached = getCached(cacheKey);
  if (cached !== null) {
    return cached;
  }

  try {
    const url = new URL(
      `https://brapi.dev/api/quote/${encodeURIComponent(cleanSymbol)}`,
    );
    const token = process.env.BRAPI_TOKEN?.trim();
    if (token) {
      url.searchParams.set("token", token);
    }

    const response = await fetch(url.toString(), {
      signal: AbortSignal.timeout(8000),
    });

    if (response.ok) {
      const json: unknown = await response.json();
      const parsed = brapiResponseSchema.safeParse(json);
      const price = parsed.data?.results?.[0]?.regularMarketPrice;
      if (typeof price === "number" && Number.isFinite(price) && price > 0) {
        setCached(cacheKey, price);
        return price;
      }
    }
  } catch {
    // Fall back to Yahoo Finance
  }

  const yahooTicker = cleanSymbol.endsWith(".SA")
    ? cleanSymbol
    : `${cleanSymbol}.SA`;
  const fallbackPrice = await fetchYahooQuote(yahooTicker);
  if (fallbackPrice !== null) {
    setCached(cacheKey, fallbackPrice);
  }
  return fallbackPrice;
}

/**
 * Fetches US equity/ETF quote via Yahoo Finance.
 */
export async function fetchUsQuote(symbol: string): Promise<number | null> {
  return fetchYahooQuote(symbol.trim().toUpperCase());
}

export interface AssetLookupResult {
  found: boolean;
  symbol: string;
  name?: string;
  assetClass?: AssetClass;
  currency?: "BRL" | "USD";
  currentPrice?: number;
}

const KNOWN_CRYPTO_NAMES: Record<string, string> = {
  BTC: "Bitcoin",
  ETH: "Ethereum",
  SOL: "Solana",
  BNB: "BNB",
  ADA: "Cardano",
  XRP: "XRP",
  DOT: "Polkadot",
  LINK: "Chainlink",
  POL: "Polygon",
  AVAX: "Avalanche",
  DOGE: "Dogecoin",
  USDT: "Tether USD",
  USDC: "USD Coin",
};

function inferBrAssetClass(symbol: string, name: string): AssetClass {
  const upperName = name.toUpperCase();
  if (
    symbol.endsWith("11") &&
    (upperName.includes("FII") ||
      upperName.includes("IMOB") ||
      upperName.includes("FIAGRO") ||
      upperName.includes("REAL ESTATE"))
  ) {
    return AssetClass.FII;
  }
  return AssetClass.BR_STOCK;
}

/**
 * Looks up live asset metadata (name, assetClass, currency, currentPrice) from
 * CoinGecko (crypto), Brapi/Yahoo (.SA for B3), or Yahoo Finance (US stocks/ETFs).
 */
export async function lookupAssetQuote(
  rawSymbol: string,
): Promise<AssetLookupResult> {
  const symbol = rawSymbol.trim().toUpperCase();
  if (!symbol) {
    return { found: false, symbol };
  }

  if (KNOWN_CRYPTO_NAMES[symbol]) {
    const prices = await fetchCoinGeckoUsdPrices([symbol]);
    const usdPrice = prices.get(symbol);
    if (typeof usdPrice === "number" && usdPrice > 0) {
      return {
        found: true,
        symbol,
        name: KNOWN_CRYPTO_NAMES[symbol],
        assetClass: AssetClass.CRYPTO,
        currency: "USD",
        currentPrice: usdPrice,
      };
    }
  }

  const looksBrazilian = /\d$/.test(symbol) || symbol.endsWith(".SA");
  const cleanBr = symbol.replace(/\.SA$/, "");

  if (looksBrazilian) {
    try {
      const url = new URL(
        `https://brapi.dev/api/quote/${encodeURIComponent(cleanBr)}`,
      );
      const token = process.env.BRAPI_TOKEN?.trim();
      if (token) {
        url.searchParams.set("token", token);
      }
      const response = await fetch(url.toString(), {
        signal: AbortSignal.timeout(8000),
      });
      if (response.ok) {
        const json: unknown = await response.json();
        const parsed = brapiResponseSchema.safeParse(json);
        const item = parsed.data?.results?.[0];
        if (
          item?.regularMarketPrice &&
          Number.isFinite(item.regularMarketPrice)
        ) {
          const resolvedName =
            item.longName?.trim() || item.shortName?.trim() || cleanBr;
          return {
            found: true,
            symbol: cleanBr,
            name: resolvedName,
            assetClass: inferBrAssetClass(cleanBr, resolvedName),
            currency: "BRL",
            currentPrice: item.regularMarketPrice,
          };
        }
      }
    } catch {
      // Fall back to Yahoo Finance .SA
    }

    try {
      const quote = await yahooFinance.quote(`${cleanBr}.SA`);
      if (
        quote &&
        typeof quote.regularMarketPrice === "number" &&
        quote.regularMarketPrice > 0
      ) {
        const resolvedName =
          quote.longName?.trim() || quote.shortName?.trim() || cleanBr;
        return {
          found: true,
          symbol: cleanBr,
          name: resolvedName,
          assetClass: inferBrAssetClass(cleanBr, resolvedName),
          currency: "BRL",
          currentPrice: quote.regularMarketPrice,
        };
      }
    } catch {
      // Not found on B3
    }
  }

  try {
    const quote = await yahooFinance.quote(symbol);
    if (
      quote &&
      typeof quote.regularMarketPrice === "number" &&
      quote.regularMarketPrice > 0
    ) {
      const resolvedName =
        quote.longName?.trim() || quote.shortName?.trim() || symbol;
      const isBrl = quote.currency?.toUpperCase() === "BRL";
      return {
        found: true,
        symbol,
        name: resolvedName,
        assetClass: isBrl
          ? inferBrAssetClass(symbol, resolvedName)
          : AssetClass.US_STOCK,
        currency: isBrl ? "BRL" : "USD",
        currentPrice: quote.regularMarketPrice,
      };
    }
  } catch {
    // Not found
  }

  return { found: false, symbol };
}

export interface MarketRefreshSummary {
  usdBrlRate: number;
  updatedAssets: number;
  failedSymbols: string[];
}

/**
 * Updates currentPrice for BR_STOCK, FII, and US_STOCK assets in Prisma and returns USD/BRL rate.
 */
export async function refreshMarketQuotes(): Promise<MarketRefreshSummary> {
  const usdBrlRate = await fetchUsdBrlRate();

  const assets = await prisma.asset.findMany({
    where: {
      assetClass: {
        in: [AssetClass.BR_STOCK, AssetClass.FII, AssetClass.US_STOCK],
      },
    },
  });

  let updatedAssets = 0;
  const failedSymbols: string[] = [];

  for (const asset of assets) {
    const price =
      asset.assetClass === AssetClass.US_STOCK
        ? await fetchUsQuote(asset.symbol)
        : await fetchBrQuote(asset.symbol);

    if (price === null) {
      failedSymbols.push(asset.symbol);
      continue;
    }

    await prisma.asset.update({
      where: { id: asset.id },
      data: {
        currentPrice: price.toFixed(4),
      },
    });
    updatedAssets += 1;
  }

  return {
    usdBrlRate,
    updatedAssets,
    failedSymbols,
  };
}
