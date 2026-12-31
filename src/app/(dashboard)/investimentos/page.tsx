import { AccountOwnership, AccountType } from "@prisma/client";
import { redirect } from "next/navigation";
import { InvestmentsView } from "@/components/investments/investments-view";
import {
  fetchCryptoNewsRadar,
  fetchCryptoOpportunityRadar,
  fetchOpportunityRadar,
  fetchPortfolioNewsRadar,
} from "@/lib/ai/insights";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { hasKnownBalance, inBrl, toNumber } from "@/lib/money";
import { currentRate } from "@/lib/ledger";
import { isAssetCostCurrency } from "@/lib/engines/asset-valuation";
import { analyzePortfolioQuant } from "@/lib/engines/quant";
import {
  fetchAssetHistory,
  fetchMarketOverview,
} from "@/lib/integrations/crypto-analysis";
import { getMacroMarketIndicators } from "@/lib/integrations/macro-onchain";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

type InvestmentsTabKey = "visao" | "renda-fixa" | "acoes" | "cripto";

function normalizeTab(tab?: string): InvestmentsTabKey {
  if (
    tab === "visao" ||
    tab === "renda-fixa" ||
    tab === "acoes" ||
    tab === "cripto"
  ) {
    return tab;
  }
  if (tab === "carteira" || tab === "alocacao") {
    return "visao";
  }
  if (tab === "quant") {
    return "acoes";
  }
  return "visao";
}

export default async function InvestmentsPage({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string; analise?: string }>;
}) {
  try {
    await requireAuthorizedUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      redirect("/login");
    }
    throw error;
  }

  const resolvedSearchParams = searchParams ? await searchParams : {};
  const initialTab = normalizeTab(resolvedSearchParams.tab);

  const [
    assets,
    checkingAccounts,
    targets,
    usdBrlRate,
    fixedIncomeIndicators,
    quantAnalysis,
    newsRadar,
    opportunityRadar,
    cryptoNewsRadar,
    cryptoOpportunityRadar,
    cryptoOverview,
    btcInitialHistory,
    goalAssetLinks,
  ] = await Promise.all([
    prisma.asset.findMany({
      where: { closedAt: null },
      orderBy: [{ assetClass: "asc" }, { symbol: "asc" }],
    }),
    prisma.account.findMany({
      where: { type: AccountType.CHECKING, ownership: AccountOwnership.PERSONAL },
      select: { balance: true, currency: true, externalId:true,balanceObservedAt:true },
    }),
    prisma.allocationTarget.findMany(),
    currentRate(),
    initialTab === "renda-fixa" ? getMacroMarketIndicators().catch(() => null) : null,
    initialTab === "acoes" || initialTab === "cripto" || (initialTab === "visao" && resolvedSearchParams.analise === "risco")
      ? analyzePortfolioQuant(initialTab === "acoes" ? "equities" : initialTab === "cripto" ? "crypto" : "all").catch(() => null) : null,
    initialTab === "acoes" ? fetchPortfolioNewsRadar().catch(() => null) : null,
    initialTab === "acoes" ? fetchOpportunityRadar().catch(() => null) : null,
    initialTab === "cripto" ? fetchCryptoNewsRadar().catch(() => null) : null,
    initialTab === "cripto" ? fetchCryptoOpportunityRadar().catch(() => null) : null,
    initialTab === "cripto" ? fetchMarketOverview().catch(() => null) : null,
    initialTab === "cripto" ? fetchAssetHistory("BTC", "1D").catch(() => null) : null,
    prisma.goalAssetLink
      .findMany({
        include: { goal: { select: { name: true } } },
      })
      .catch(() => []),
  ]);

  const usdt = assets.find((asset) => asset.externalId === "binance-asset-USDT" && asset.currency === "USD");
  const quoteAge = usdt?.priceAt ? Date.now() - usdt.priceAt.getTime() : Infinity;
  const usdtUsdPrice = usdt && usdt.currentPrice.gt(0) && quoteAge >= 0 && quoteAge < 24 * 60 * 60 * 1000
    ? toNumber(usdt.currentPrice)
    : null;

  const goalLinksByAssetId: Record<
    string,
    Array<{ goalName: string; allocationPct: number }>
  > = {};
  for (const link of goalAssetLinks) {
    if (!goalLinksByAssetId[link.assetId]) {
      goalLinksByAssetId[link.assetId] = [];
    }
    goalLinksByAssetId[link.assetId].push({
      goalName: link.goal.name,
      allocationPct: toNumber(link.allocationPct),
    });
  }

  let checkingCashBrl: number | null = 0;
  for (const account of checkingAccounts) {
    if (!hasKnownBalance(account)) {checkingCashBrl=null;break;}
    const amount = Math.max(0, toNumber(account.balance));
    if (amount === 0) continue;
    const converted = inBrl(amount, account.currency, usdBrlRate);
    if (converted === null) {
      checkingCashBrl = null;
      break;
    }
    checkingCashBrl += converted;
  }

  return (
    <InvestmentsView
      initialTab={initialTab}
      assets={assets.map((asset) => ({
        id: asset.id,
        symbol: asset.symbol,
        name: asset.name,
        assetClass: asset.assetClass,
        institution: asset.institution,
        quantity: toNumber(asset.quantity),
        averagePrice: toNumber(asset.averagePrice),
        costCurrency: isAssetCostCurrency(asset.costCurrency) ? asset.costCurrency : null,
        costKnown: asset.costKnown,
        priceAtIso: asset.priceAt?.toISOString() ?? null,
        currentPrice: toNumber(asset.currentPrice),
        currency: asset.currency,
        isLiquid: asset.isLiquid,
      }))}
      checkingCashBrl={checkingCashBrl}
      valuationRate={usdBrlRate}
      usdtUsdPrice={usdtUsdPrice}
      fixedIncomeIndicators={fixedIncomeIndicators}
      targets={targets.map((t) => ({
        assetClass: t.assetClass,
        targetPercentage: toNumber(t.targetPercentage),
      }))}
      quantAnalysis={quantAnalysis}
      newsRadar={newsRadar}
      opportunityRadar={opportunityRadar}
      cryptoNewsRadar={cryptoNewsRadar}
      cryptoOpportunityRadar={cryptoOpportunityRadar}
      cryptoCards={cryptoOverview?.cards ?? []}
      cryptoInitialHistory={btcInitialHistory}
      goalLinksByAssetId={goalLinksByAssetId}
    />
  );
}
