import { AccountType, AssetClass } from "@prisma/client";
import { currentRate } from "@/lib/ledger";
import { decimal, hasKnownBalance, inBrl, toNumber } from "@/lib/money";
import { prisma } from "@/lib/prisma";

export async function loadCurrentAllocation() {
  const [assets, accounts, rate] = await Promise.all([
    prisma.asset.findMany({
      where: { closedAt: null, quantity: { gt: 0 } },
      select: { assetClass: true, quantity: true, currentPrice: true, currency: true },
    }),
    prisma.account.findMany({
      where: { type: AccountType.CHECKING, ownership: "PERSONAL" },
      select: { balance: true, currency: true, externalId:true,balanceObservedAt:true },
    }),
    currentRate(),
  ]);

  const totals = new Map<AssetClass, number>();
  let complete = true;
  function collect(cls: AssetClass, value: number | null) {
    if (value === null) {
      complete = false;
      return;
    }
    totals.set(cls, (totals.get(cls) ?? 0) + Math.round(value * 100));
  }

  for (const asset of assets) {
    collect(
      asset.assetClass,
      toNumber(asset.currentPrice) > 0
        ? inBrl(decimal(asset.quantity).mul(asset.currentPrice), asset.currency, rate)
        : null,
    );
  }
  for (const account of accounts) {
    if (!hasKnownBalance(account)) return null;
    if (account.balance.lte(0)) continue;
    collect(AssetClass.CASH, inBrl(account.balance, account.currency, rate));
  }

  const totalCents = Array.from(totals.values()).reduce((sum, amount) => sum + amount, 0);
  if (!complete || totalCents <= 0) return null;
  return Object.fromEntries(
    Object.values(AssetClass).map((cls) => [
      cls,
      Number(((totals.get(cls) ?? 0) * 100 / totalCents).toFixed(1)),
    ]),
  ) as Record<AssetClass, number>;
}
