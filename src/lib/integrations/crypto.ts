import { createHmac } from "node:crypto";
import { AccountType, AssetClass } from "@prisma/client";
import { z } from "zod";
import { toNumber } from "@/lib/engines/classifier";
import { prisma } from "@/lib/prisma";

const COINGECKO_TTL_MS = 10 * 60 * 1000;
const cryptoPriceCache = new Map<
  string,
  { usdPrice: number; expiresAt: number }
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

const binanceAccountSchema = z.object({
  balances: z.array(
    z.object({
      asset: z.string(),
      free: z.coerce.number(),
      locked: z.coerce.number(),
    }),
  ),
});

const binanceEarnSchema = z.object({
  rows: z
    .array(
      z.object({
        asset: z.string(),
        totalAmount: z.coerce.number(),
      }),
    )
    .optional(),
});

const coinGeckoPricesSchema = z.record(
  z.string(),
  z.object({
    usd: z.number().nonnegative().optional(),
  }),
);

function signBinanceQuery(query: string, apiSecret: string): string {
  return createHmac("sha256", apiSecret).update(query).digest("hex");
}

async function fetchBinanceSigned<T>(
  path: string,
  apiKey: string,
  apiSecret: string,
  schema: z.ZodType<T>,
): Promise<T | null> {
  const timestamp = Date.now();
  const baseQuery = `timestamp=${timestamp}&recvWindow=10000`;
  const signature = signBinanceQuery(baseQuery, apiSecret);
  const url = `https://api.binance.com${path}?${baseQuery}&signature=${signature}`;

  const response = await fetch(url, {
    headers: {
      "X-MBX-APIKEY": apiKey,
    },
    signal: AbortSignal.timeout(8000),
  });

  if (!response.ok) {
    return null;
  }

  const json: unknown = await response.json();
  const parsed = schema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

/**
 * Fetches USD prices for crypto tickers via CoinGecko Public API with 10-min cache.
 */
export async function fetchCoinGeckoUsdPrices(
  symbols: string[],
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  const missingIds = new Set<string>();
  const symbolToId = new Map<string, string>();

  for (const rawSym of symbols) {
    const sym = rawSym.trim().toUpperCase();
    if (sym === "USDT" || sym === "USDC" || sym === "FDUSD") {
      result.set(sym, 1);
      continue;
    }

    const cached = cryptoPriceCache.get(sym);
    if (cached && cached.expiresAt > Date.now()) {
      result.set(sym, cached.usdPrice);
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
    const url = `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(idsParam)}&vs_currencies=usd`;
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });

    if (response.ok) {
      const json: unknown = await response.json();
      const parsed = coinGeckoPricesSchema.safeParse(json);
      if (parsed.success) {
        const expiresAt = Date.now() + COINGECKO_TTL_MS;
        for (const [sym, geckoId] of symbolToId.entries()) {
          const usd = parsed.data[geckoId]?.usd;
          if (typeof usd === "number" && Number.isFinite(usd) && usd > 0) {
            cryptoPriceCache.set(sym, { usdPrice: usd, expiresAt });
            result.set(sym, usd);
          }
        }
      }
    }
  } catch {
    // Preserve any existing prices when CoinGecko rate-limits or is unreachable
  }

  return result;
}

export interface CryptoSyncSummary {
  binanceSkipped: boolean;
  assetsSynced: number;
  pricesUpdated: number;
}

/**
 * Syncs Binance Spot & Simple Earn balances (when Read-Only API keys are configured)
 * and updates CoinGecko USD prices for all AssetClass.CRYPTO records.
 */
export async function syncBinanceAndCryptoPrices(): Promise<CryptoSyncSummary> {
  const apiKey = process.env.BINANCE_API_KEY?.trim();
  const apiSecret = process.env.BINANCE_API_SECRET?.trim();

  let binanceSkipped = true;
  let assetsSynced = 0;

  if (apiKey && apiSecret) {
    const balancesMap = new Map<string, number>();

    const spot = await fetchBinanceSigned(
      "/api/v3/account",
      apiKey,
      apiSecret,
      binanceAccountSchema,
    );

    if (spot) {
      binanceSkipped = false;
      for (const item of spot.balances) {
        const total = item.free + item.locked;
        if (total > 0.000001) {
          const sym = item.asset.toUpperCase();
          balancesMap.set(sym, (balancesMap.get(sym) ?? 0) + total);
        }
      }

      const earn = await fetchBinanceSigned(
        "/sapi/v1/simple-earn/flexible/position",
        apiKey,
        apiSecret,
        binanceEarnSchema,
      );

      if (earn?.rows) {
        for (const row of earn.rows) {
          if (row.totalAmount > 0.000001) {
            const sym = row.asset.toUpperCase();
            balancesMap.set(sym, (balancesMap.get(sym) ?? 0) + row.totalAmount);
          }
        }
      }

      const symbols = Array.from(balancesMap.keys());
      const prices = await fetchCoinGeckoUsdPrices(symbols);

      let totalWalletUsd = 0;

      for (const [sym, qty] of balancesMap.entries()) {
        const usdPrice = prices.get(sym);
        const existing = await prisma.asset.findUnique({
          where: { externalId: `binance-asset-${sym}` },
          select: { averagePrice: true, currentPrice: true },
        });

        const effectivePrice =
          usdPrice ?? (existing ? toNumber(existing.currentPrice) : 0);
        if (effectivePrice <= 0) {
          continue;
        }

        totalWalletUsd += qty * effectivePrice;

        await prisma.asset.upsert({
          where: { externalId: `binance-asset-${sym}` },
          update: {
            symbol: sym,
            name: DISPLAY_NAMES[sym] ?? sym,
            assetClass: AssetClass.CRYPTO,
            institution: "Binance",
            quantity: qty.toFixed(8),
            currentPrice: effectivePrice.toFixed(4),
            currency: "USD",
            isLiquid: false,
          },
          create: {
            externalId: `binance-asset-${sym}`,
            symbol: sym,
            name: DISPLAY_NAMES[sym] ?? sym,
            assetClass: AssetClass.CRYPTO,
            institution: "Binance",
            quantity: qty.toFixed(8),
            averagePrice: effectivePrice.toFixed(4),
            currentPrice: effectivePrice.toFixed(4),
            currency: "USD",
            isLiquid: false,
          },
        });
        assetsSynced += 1;
      }

      await prisma.account.upsert({
        where: { externalId: "binance-wallet-main" },
        update: {
          name: "Binance Spot & Earn",
          institution: "Binance",
          type: AccountType.CRYPTO_WALLET,
          balance: totalWalletUsd.toFixed(2),
          currency: "USD",
          lastSyncAt: new Date(),
        },
        create: {
          externalId: "binance-wallet-main",
          name: "Binance Spot & Earn",
          institution: "Binance",
          type: AccountType.CRYPTO_WALLET,
          balance: totalWalletUsd.toFixed(2),
          currency: "USD",
          lastSyncAt: new Date(),
        },
      });
    }
  }

  // Refresh CoinGecko USD prices for all existing CRYPTO assets (including seeded/manual)
  const allCryptoAssets = await prisma.asset.findMany({
    where: { assetClass: AssetClass.CRYPTO },
    select: { id: true, symbol: true },
  });

  const coinPrices = await fetchCoinGeckoUsdPrices(
    allCryptoAssets.map((a) => a.symbol),
  );

  let pricesUpdated = 0;
  for (const asset of allCryptoAssets) {
    const usdPrice = coinPrices.get(asset.symbol.toUpperCase());
    if (usdPrice === undefined) {
      continue;
    }

    await prisma.asset.update({
      where: { id: asset.id },
      data: {
        currentPrice: usdPrice.toFixed(4),
        currency: "USD",
      },
    });
    pricesUpdated += 1;
  }

  return {
    binanceSkipped,
    assetsSynced,
    pricesUpdated,
  };
}
