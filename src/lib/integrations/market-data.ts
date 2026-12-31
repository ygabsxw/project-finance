import { AssetClass } from "@prisma/client";
import YahooFinance from "yahoo-finance2";
import { z } from "zod";
import { rateReference } from "@/lib/ledger";
import { deadlineReader } from "@/lib/integrations/pagination";
import { fetchCoinGeckoUsdPrices } from "@/lib/integrations/crypto";
import { fetchPtaxObservation, FX_MAX_AGE_MS, isRecentFxObservation, USD_BRL_CACHE_KEY, type UsdBrlObservation } from "@/lib/integrations/ptax";
import { prisma } from "@/lib/prisma";

const CACHE_TTL_MS = 60 * 1000;

interface QuoteObservation {
  value: number;
  observedAt: Date | null;
}
const quoteCache = new Map<string, QuoteObservation & { expiresAt: number }>();

const yahooFinance = new YahooFinance();

const awesomeApiSchema = z.object({
  USDBRL: z.object({
    bid: z.coerce.number().finite().positive(),
    timestamp: z.coerce.number().int().positive(),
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
        regularMarketTime: z.string().datetime({ offset: true }).nullish(),
      }),
    )
    .optional(),
});

function getCached(key: string): QuoteObservation | null {
  const entry = quoteCache.get(key);
  if (!entry || entry.expiresAt <= Date.now()) {
    quoteCache.delete(key);
    return null;
  }
  return entry;
}

function setCached(key: string, value: number, observedAt: Date | null): QuoteObservation {
  const entry = { value, observedAt, expiresAt: Date.now() + CACHE_TTL_MS };
  quoteCache.set(key, entry);
  return entry;
}

const DAY = 24 * 60 * 60 * 1000;

async function fetchAwesomeUsdBrl(now: Date): Promise<UsdBrlObservation | null> {
  try {
    const response = await fetch(
      "https://economia.awesomeapi.com.br/json/last/USD-BRL",
      { signal: AbortSignal.timeout(8000) },
    );
    if (!response.ok) return null;
    const parsed = awesomeApiSchema.parse(await response.json());
    const observedAt = new Date(parsed.USDBRL.timestamp * 1000);
    if (!isRecentFxObservation(observedAt, now)) return null;
    return { rate: parsed.USDBRL.bid, observedAt: observedAt.toISOString(), source: "AWESOME_API" };
  } catch {
    return null;
  }
}

let recentFx: { observation: UsdBrlObservation; expiresAt: number } | undefined;

export async function fetchObservedUsdBrlRate() {
  const now = new Date();
  const observation = recentFx && recentFx.expiresAt > now.getTime()
    && isRecentFxObservation(new Date(recentFx.observation.observedAt), now)
    ? recentFx.observation
    : await fetchAwesomeUsdBrl(now) ?? await fetchPtaxObservation(now);
  if (!observation) return null;
  if (recentFx?.observation !== observation) {
    recentFx = { observation, expiresAt: now.getTime() + CACHE_TTL_MS };
  }
  return { rate: observation.rate, date: new Date(observation.observedAt), source: observation.source };
}

export async function fetchUsdBrlRate(): Promise<number> {
  const ref = await fetchObservedUsdBrlRate() ?? await rateReference();
  if (!ref || Date.now() - ref.date.getTime() >= 4 * DAY) throw new Error("Cotação USD/BRL indisponível.");
  return ref.rate;
}

async function fetchYahooObservation(symbol: string): Promise<QuoteObservation | null> {
  const cacheKey = `YF:${symbol}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  try {
    const read = deadlineReader(Date.now() + 8000);
    const quote = await read(() => yahooFinance.quote(symbol));
    const price = quote?.regularMarketPrice;
    if (typeof price === "number" && Number.isFinite(price) && price > 0) {
      return setCached(cacheKey, price, quote.regularMarketTime ?? null);
    }
  } catch {
    return null;
  }
  return null;
}

async function fetchYahooQuote(symbol: string) {
  return (await fetchYahooObservation(symbol))?.value ?? null;
}

async function fetchBrObservation(symbol: string): Promise<QuoteObservation | null> {
  const cleanSymbol = symbol.trim().toUpperCase();
  const cacheKey = `BR:${cleanSymbol}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;
  try {
    const url = new URL(`https://brapi.dev/api/quote/${encodeURIComponent(cleanSymbol)}`);
    const token = process.env.BRAPI_TOKEN?.trim();
    if (token) url.searchParams.set("token", token);
    const response = await fetch(url.toString(), { signal: AbortSignal.timeout(8000), redirect: "error" });
    if (response.ok) {
      const parsed = brapiResponseSchema.safeParse(await response.json());
      const quote = parsed.data?.results?.[0];
      if (quote?.regularMarketPrice && quote.symbol.toUpperCase() === cleanSymbol) {
        return setCached(cacheKey, quote.regularMarketPrice, quote.regularMarketTime ? new Date(quote.regularMarketTime) : null);
      }
    }
  } catch {
    // Consult Yahoo Finance below.
  }
  const fallback = await fetchYahooObservation(cleanSymbol.endsWith(".SA") ? cleanSymbol : `${cleanSymbol}.SA`);
  return fallback ? setCached(cacheKey, fallback.value, fallback.observedAt) : null;
}

export async function fetchBrQuote(symbol: string): Promise<number | null> {
  return (await fetchBrObservation(symbol))?.value ?? null;
}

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
  usdBrlRate: number | null;
  fxDate: Date | null;
  updatedAssets: number;
  failedSymbols: string[];
  requiresFx: boolean;
}

export async function refreshMarketQuotes(): Promise<MarketRefreshSummary> {
  const started = Date.now();
  const [fx, assets, foreignAccounts, foreignAssets] = await Promise.all([
    fetchObservedUsdBrlRate(),
    prisma.asset.findMany({
      where: {
        assetClass: { in: [AssetClass.BR_STOCK, AssetClass.FII, AssetClass.US_STOCK] },
        closedAt: null,
        quantity: { gt: 0 },
        OR: [{ externalId: null }, { NOT: { externalId: { startsWith: "pluggy-inv-" } } }],
      },
      select: { id: true, currency: true, assetClass: true, symbol: true },
    }),
    prisma.account.count({ where: { currency: "USD", type: { in: ["CHECKING", "CREDIT_CARD"] } } }),
    prisma.asset.count({ where: { currency: "USD", closedAt: null, quantity: { gt: 0 } } }),
  ]);
  // FX remains usable for present-day valuation when another source blocks a net-worth snapshot.
  if (fx) {
    const payloadJson = { rate: fx.rate, observedAt: fx.date.toISOString(), source: fx.source };
    const expiresAt = new Date(fx.date.getTime() + FX_MAX_AGE_MS);
    await prisma.marketIndicatorCache.upsert({
      where: { key: USD_BRL_CACHE_KEY },
      create: { key: USD_BRL_CACHE_KEY, payloadJson, expiresAt },
      update: {},
    });
    await prisma.marketIndicatorCache.updateMany({
      where: { key: USD_BRL_CACHE_KEY, expiresAt: { lte: expiresAt } },
      data: { payloadJson, expiresAt },
    });
  }
  const failed = new Set<string>();
  let updatedAssets = 0;
  const bySymbol = new Map<string, typeof assets>();
  for (const asset of assets) {
    const key = `${asset.assetClass === AssetClass.US_STOCK ? "USD" : "BRL"}:${asset.symbol.toUpperCase()}`;
    const like = bySymbol.get(key) ?? [];
    like.push(asset);
    bySymbol.set(key, like);
  }

  const deadline = deadlineReader(started + 30_000);
  const keys = [...bySymbol];
  for (let i = 0; i < keys.length; i += 6) {
    await Promise.all(keys.slice(i, i + 6).map(async ([key, matching]) => {
      const [currency, symbol] = key.split(":");
      const quote = await deadline(
        () => currency === "USD" ? fetchYahooObservation(symbol) : fetchBrObservation(symbol),
      ).catch(() => null);
      const observedAt = quote?.observedAt;
      if (!quote || !observedAt || observedAt.getTime() > Date.now() ||
          Date.now() - observedAt.getTime() >= 7 * DAY || matching.some((asset) => asset.currency !== currency)) {
        failed.add(symbol);
        return;
      }
      const updated = await prisma.asset.updateMany({
        where: { id: { in: matching.map((asset) => asset.id) }, closedAt: null,
          OR: [{ priceAt: null }, { priceAt: { lt: observedAt } }],
        },
        data: { currentPrice: quote.value.toFixed(4), priceAt: observedAt },
      });
      updatedAssets += updated.count;
    }));
  }

  return {
    usdBrlRate: fx?.rate ?? null,
    fxDate: fx?.date ?? null,
    updatedAssets,
    failedSymbols: [...failed],
    requiresFx: foreignAccounts + foreignAssets > 0,
  };
}
