import { createHmac } from "node:crypto";
import { AccountType, AssetClass, Prisma } from "@prisma/client";
import { z } from "zod";
import { readNumberedPages } from "@/lib/integrations/pagination";
import { prisma } from "@/lib/prisma";

const COINGECKO_TTL_MS = 10 * 60 * 1000;
const cryptoPriceCache = new Map<
  string,
  { usdPrice: number; observedAt: Date; expiresAt: number }
>();

const COINGECKO_IDS: Record<string, string> = {
  BTC: "bitcoin",
  ETH: "ethereum",
  SOL: "solana",
  BNB: "binancecoin",
  ADA: "cardano",
  XRP: "ripple",
  DOT: "polkadot",
  LINK: "chainlink",
  MATIC: "matic-network",
  POL: "polygon-ecosystem-token",
  AVAX: "avalanche-2",
  DOGE: "dogecoin",
  USDT: "tether",
  USDC: "usd-coin",
  FDUSD: "first-digital-usd",
};

const DISPLAY_NAMES: Record<string, string> = {
  BTC: "Bitcoin",
  ETH: "Ethereum",
  SOL: "Solana",
  BNB: "BNB",
  USDT: "Tether USD",
  USDC: "USD Coin",
};

const symbolSchema = z.string().regex(/^[A-Z0-9]{1,30}$/);
const quantitySchema = z.string().regex(/^\d+(?:\.\d+)?$/)
  .transform((value) => new Prisma.Decimal(value))
  .refine((value) => value.lt(10_000_000_000));
const spotBalanceSchema = z.object({
  asset: z.string().min(1).max(64),
  free: quantitySchema,
  locked: quantitySchema,
}).refine(({ asset, free, locked }) =>
  // Spot includes historical assets with zero balances and symbols we cannot price.
  (free.isZero() && locked.isZero()) || symbolSchema.safeParse(asset).success,
{ path: ["asset"] });
const binanceAccountSchema = z.object({
  balances: z.array(spotBalanceSchema),
  updateTime: z.number().positive().optional(),
});
const userAssetPath = "/sapi/v3/asset/getUserAsset";
const walletAssetsSchema = z.array(spotBalanceSchema).min(1);

const flexibleSchema = z.object({ productId: z.string().min(1), asset: symbolSchema, totalAmount: quantitySchema });
const lockedSchema = z.object({ positionId: z.union([z.number().int(), z.string().min(1)]), asset: symbolSchema, amount: quantitySchema });
const earnEnvelope = z.object({ total: z.number().int().nonnegative(), rows: z.unknown().array() });

const coinGeckoPricesSchema = z.record(
  z.string(),
  z.object({ usd: z.number().positive(), last_updated_at: z.number().int().positive() }),
);

function signBinanceQuery(query: string, apiSecret: string): string {
  return createHmac("sha256", apiSecret).update(query).digest("hex");
}

const binanceError = z.object({ code: z.number().int() });

export function binanceFailureCode(status: number, payload: unknown) {
  if (status === 451) return "BINANCE_REGION_RESTRICTED";
  if (status === 418 || status === 429) return "BINANCE_RATE_LIMIT";
  const parsed = binanceError.safeParse(payload);
  if (parsed.success) {
    if (parsed.data.code === -2015) return "BINANCE_KEY_IP_OR_PERMISSION";
    if (parsed.data.code === -2014) return "BINANCE_KEY_FORMAT";
    if (parsed.data.code === -1021) return "BINANCE_CLOCK";
    if (parsed.data.code === -1022) return "BINANCE_SIGNATURE";
  }
  if (status === 403) return "BINANCE_FORBIDDEN";
  if (status >= 500) return "BINANCE_UPSTREAM";
  return "BINANCE_READ_FAILED";
}

class BinanceReadError extends Error {}

async function fetchBinanceSigned(
  path: string,
  apiKey: string,
  apiSecret: string,
  signal: AbortSignal,
  params: Record<string, string> = {},
): Promise<unknown> {
  const serialized = new URLSearchParams({ ...params, timestamp: String(Date.now()), recvWindow: "10000" });
  const signature = signBinanceQuery(serialized.toString(), apiSecret);
  serialized.set("signature", signature);
  const response = await fetch(`https://api.binance.com${path}?${serialized.toString()}`, {
    // Binance exposes this signed, read-only wallet query via POST.
    method: path === userAssetPath ? "POST" : "GET",
    headers: { "X-MBX-APIKEY": apiKey },
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    redirect: "error",
  });
  if (!response.ok) throw new BinanceReadError(binanceFailureCode(response.status, await response.json().catch(() => null)));
  return response.json();
}

/**
 * Fetches USD prices for crypto tickers via CoinGecko Public API with 10-min cache.
 */
async function fetchCoinGeckoQuotes(symbols: string[]) {
  const result = new Map<string, { usdPrice: number; observedAt: Date }>();
  const missingIds = new Set<string>();
  const symbolToId = new Map<string, string>();

  for (const rawSym of symbols) {
    const sym = rawSym.trim().toUpperCase();
    const cached = cryptoPriceCache.get(sym);
    if (cached && cached.expiresAt > Date.now()) {
      result.set(sym, cached);
      continue;
    }

    const geckoId = COINGECKO_IDS[sym];
    if (geckoId) {
      symbolToId.set(sym, geckoId);
      missingIds.add(geckoId);
    }
  }

  if (missingIds.size === 0) {
    return result;
  }

  try {
    const idsParam = Array.from(missingIds).join(",");
    const url = `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(idsParam)}&vs_currencies=usd&include_last_updated_at=true`;
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });

    if (response.ok) {
      const json: unknown = await response.json();
      const parsed = coinGeckoPricesSchema.safeParse(json);
      if (parsed.success) {
        const expiresAt = Date.now() + COINGECKO_TTL_MS;
        for (const [sym, geckoId] of symbolToId.entries()) {
          const quote = parsed.data[geckoId];
          if (quote && quote.last_updated_at * 1000 <= Date.now() + 60_000) {
            const observed = {
              usdPrice: quote.usd,
              observedAt: new Date(quote.last_updated_at * 1000),
              expiresAt,
            };
            cryptoPriceCache.set(sym, observed);
            result.set(sym, observed);
          }
        }
      }
    }
  } catch {
    // Preserve any existing prices when CoinGecko rate-limits or is unreachable
  }

  return result;
}

export async function fetchCoinGeckoUsdPrices(symbols: string[]): Promise<Map<string, number>> {
  const quotes = await fetchCoinGeckoQuotes(symbols);
  return new Map([...quotes].map(([symbol, quote]) => [symbol, quote.usdPrice]));
}

export interface CryptoSyncSummary {
  binanceSkipped: boolean;
  binanceState: "DISABLED" | "SUCCESS" | "PARTIAL" | "FAILED";
  observedAt?: string;
  pages: number;
  assetsSynced: number;
  pricesUpdated: number;
  missingPrices: number;
  durationMs: number;
  inventoryErrors?: string[];
}

export async function readBinanceInventory(
  read: (path: string, params?: Record<string, string>) => Promise<unknown>,
) {
  const size = 100;
  function pageRead(path: string) {
    return async (page: number) => {
      const response = earnEnvelope.parse(await read(path, { current: String(page), size: String(size) }));
      return { page, total: response.total, totalPages: Math.ceil(response.total / size), results: response.rows };
    };
  }

  const [spot, flexible, locked] = await Promise.allSettled([
    read("/api/v3/account").then((record) => binanceAccountSchema.parse(record)),
    readNumberedPages(pageRead("/sapi/v1/simple-earn/flexible/position"), flexibleSchema, (row) => row.productId),
    readNumberedPages(pageRead("/sapi/v1/simple-earn/locked/position"), lockedSchema, (row) => String(row.positionId)),
  ]);
  const pages = Number(spot.status === "fulfilled") +
    (flexible.status === "fulfilled" ? flexible.value.pages : 0) +
    (locked.status === "fulfilled" ? locked.value.pages : 0);

  if (spot.status !== "fulfilled" || flexible.status !== "fulfilled" || locked.status !== "fulfilled") {
    // A partial sum is not a replacement for an existing combined position.
    const errors = Object.entries({ spot, flexible, locked }).flatMap(([stage, result]) => {
      if (result.status === "fulfilled") return [];
      const reason = result.reason;
      const code = reason instanceof BinanceReadError ? reason.message
        : reason instanceof z.ZodError ? "BINANCE_RESPONSE_INVALID"
        : reason instanceof Error && ["TimeoutError", "AbortError"].includes(reason.name) ? "BINANCE_TIMEOUT"
        : "BINANCE_READ_FAILED";
      return [`${stage}:${code}`];
    });
    return { complete: false as const, pages, errors };
  }

  const balances = new Map<string, Prisma.Decimal>();
  const add = (symbol: string, quantity: Prisma.Decimal) => {
    if (quantity.gt(0)) balances.set(symbol, (balances.get(symbol) ?? new Prisma.Decimal(0)).plus(quantity));
  };
  const positiveSpot = spot.value.balances.filter((row) => row.free.gt(0) || row.locked.gt(0));
  const ld = positiveSpot.filter((row) => row.asset === "LDUSDT");
  const earnUsdt = flexible.value.records.filter((row) => row.asset === "USDT");
  let mirrored = false;
  // An account line can mirror Flexible Earn. Never infer this from the LD
  // prefix, a small amount, or equality alone. Require a second wallet view.
  if (ld.length === 1 && ld[0].locked.isZero() && earnUsdt.length === 1 &&
      ld[0].free.eq(earnUsdt[0].totalAmount)) {
    const wallet = await read(userAssetPath).then((data) => walletAssetsSchema.parse(data)).catch(() => null);
    if (wallet) {
      const bySymbol = new Map(wallet.map((row) => [row.asset, row]));
      const others = positiveSpot.filter((row) => row.asset !== "LDUSDT");
      mirrored = !bySymbol.has("LDUSDT") && bySymbol.size === wallet.length &&
        new Set(others.map((row) => row.asset)).size === others.length &&
        others.length === wallet.length && others.every((row) => {
          const match = bySymbol.get(row.asset);
          return match && match.free.eq(row.free) && match.locked.eq(row.locked);
        });
    }
  }
  for (const row of positiveSpot) {
    if (mirrored && row.asset === "LDUSDT") continue;
    add(row.asset, row.free.plus(row.locked));
  }
  for (const row of flexible.value.records) add(row.asset, row.totalAmount);
  for (const row of locked.value.records) add(row.asset, row.amount);
  return { complete: true as const, pages, balances };
}

export async function closeMissingBinancePositions(
  db: Prisma.TransactionClient,
  inventory: Awaited<ReturnType<typeof readBinanceInventory>>,
  observedAt: Date,
) {
  if (!inventory.complete) return 0;
  const closed = await db.asset.updateMany({
    where: {
      externalId: {
        startsWith: "binance-asset-",
        notIn: [...inventory.balances.keys()].map((symbol) => `binance-asset-${symbol}`),
      },
      closedAt: null,
    },
    data: { quantity: 0, closedAt: observedAt },
  });
  return closed.count;
}

export async function syncBinanceAndCryptoPrices(): Promise<CryptoSyncSummary> {
  const start = Date.now();
  const apiKey = process.env.BINANCE_API_KEY?.trim();
  const apiSecret = process.env.BINANCE_API_SECRET?.trim();
  const deadline = AbortSignal.timeout(28_000);
  const inventory = apiKey && apiSecret
    ? await readBinanceInventory((path, params) => fetchBinanceSigned(path, apiKey, apiSecret, deadline, params))
    : null;
  const observedAt = new Date();

  const existing = await prisma.asset.findMany({
    where: { assetClass: AssetClass.CRYPTO, closedAt: null, quantity: { gt: 0 } },
    select: { id: true, symbol: true, externalId: true },
  });
  const quoteSymbols = new Set(existing
    .filter((asset) => !inventory?.complete || !asset.externalId?.startsWith("binance-asset-"))
    .map((asset) => asset.symbol));
  if (inventory?.complete) {
    for (const symbol of inventory.balances.keys()) {
      if (symbol !== "BRL" && symbol !== "USD") quoteSymbols.add(symbol);
    }
  }

  const quotes = await fetchCoinGeckoQuotes([...quoteSymbols]);
  let binanceMissingPrices = 0;
  let assetsSynced = 0;
  if (inventory?.complete) {
    assetsSynced = await prisma.$transaction(async (db) => {
      let totalWalletUsd = new Prisma.Decimal(0);
      let classified = 0;
      for (const [symbol, quantity] of inventory.balances) {
        const externalId = `binance-asset-${symbol}`;
        const fiat = symbol === "BRL" || symbol === "USD";
        const quote = fiat ? { usdPrice: 1, observedAt } : quotes.get(symbol);
        const currentQuote = quote && observedAt.getTime() - quote.observedAt.getTime() < 24 * 60 * 60 * 1000 ? quote : null;
        if (!currentQuote) binanceMissingPrices++;
        if (currentQuote && symbol !== "BRL") totalWalletUsd = totalWalletUsd.plus(quantity.mul(currentQuote.usdPrice));
        const data = {
          symbol, name: DISPLAY_NAMES[symbol] ?? symbol,
          assetClass: fiat ? AssetClass.CASH : AssetClass.CRYPTO,
          institution: "Binance",
          quantity: quantity.toFixed(8, Prisma.Decimal.ROUND_DOWN),
          closedAt: null,
          isLiquid: fiat,
        };
        await db.asset.upsert({
          where: { externalId },
          update: {
            ...data,
            ...(currentQuote ? {
              currentPrice: currentQuote.usdPrice.toFixed(4),
              currency: symbol === "BRL" ? "BRL" : "USD",
              priceAt: currentQuote.observedAt,
            } : {}),
          },
          create: {
            ...data,
            externalId,
            averagePrice: "0.0000",
            costKnown: false,
            currentPrice: (currentQuote?.usdPrice ?? 0).toFixed(4),
            currency: symbol === "BRL" ? "BRL" : "USD",
            priceAt: currentQuote?.observedAt ?? null,
          },
        });
        classified++;
      }

      const closed = await closeMissingBinancePositions(db, inventory, observedAt);

      // The wallet row is a convenience observation, never added to position
      // totals. Keep its prior amount if any valuation is missing or in BRL.
      const wallet = {
        name: "Binance Spot & Earn",
        institution: "Binance",
        type: AccountType.CRYPTO_WALLET,
        currency: "USD",
        lastSyncAt: observedAt,
      };
      const canValueWallet = binanceMissingPrices === 0 && !inventory.balances.has("BRL");
      await db.account.upsert({
        where: { externalId: "binance-wallet-main" },
        update: { ...wallet, ...(canValueWallet ? { balance: totalWalletUsd.toFixed(2), balanceObservedAt: observedAt } : {}) },
        create: {
          ...wallet,
          externalId: "binance-wallet-main",
          balance: canValueWallet ? totalWalletUsd.toFixed(2) : "0.00",
          balanceObservedAt: canValueWallet ? observedAt : null,
        },
      });

      return classified + closed;
    }, { timeout: 20_000 });
  }

  let pricesUpdated = 0;
  let missingPrices = binanceMissingPrices;
  for (const asset of existing) {
    if (inventory?.complete && asset.externalId?.startsWith("binance-asset-")) continue;
    const quote = quotes.get(asset.symbol.toUpperCase());
    if (!quote || observedAt.getTime() - quote.observedAt.getTime() >= 24 * 60 * 60 * 1000) {
      missingPrices++;
      continue;
    }
    const updated = await prisma.asset.updateMany({
      where: { id: asset.id, closedAt: null, OR: [{ priceAt: null }, { priceAt: { lt: quote.observedAt } }] },
      data: { currentPrice: quote.usdPrice.toFixed(4), currency: "USD", priceAt: quote.observedAt },
    });
    pricesUpdated += updated.count;
  }

  return {
    binanceSkipped: inventory === null,
    binanceState: inventory === null ? "DISABLED" : inventory.complete ? "SUCCESS" : inventory.pages ? "PARTIAL" : "FAILED",
    observedAt: inventory?.complete ? observedAt.toISOString() : undefined,
    pages: inventory?.pages ?? 0,
    inventoryErrors: inventory && !inventory.complete ? inventory.errors : undefined,
    assetsSynced,
    pricesUpdated,
    missingPrices,
    durationMs: Date.now() - start,
  };
}
