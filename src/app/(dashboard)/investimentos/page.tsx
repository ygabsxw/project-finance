import { AccountType } from "@prisma/client";
import { redirect } from "next/navigation";
import { InvestmentsView } from "@/components/investments/investments-view";
import {
  fetchCryptoNewsRadar,
  fetchCryptoOpportunityRadar,
  fetchOpportunityRadar,
  fetchPortfolioNewsRadar,
} from "@/lib/ai/insights";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { toNumber } from "@/lib/engines/classifier";
import { analyzePortfolioQuant } from "@/lib/engines/quant";
import {
  fetchAssetHistory,
  fetchMarketOverview,
} from "@/lib/integrations/crypto-analysis";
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
  searchParams?: Promise<{ tab?: string }>;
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
    latestSnapshot,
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
      orderBy: [{ assetClass: "asc" }, { symbol: "asc" }],
    }),
    prisma.account.findMany({
      where: { type: AccountType.CHECKING },
      select: { balance: true, currency: true },
    }),
    prisma.allocationTarget.findMany(),
    prisma.netWorthSnapshot.findFirst({
      orderBy: { date: "desc" },
      select: { usdBrlRate: true },
    }),
    analyzePortfolioQuant().catch(() => null),
    fetchPortfolioNewsRadar().catch(() => null),
    fetchOpportunityRadar().catch(() => null),
    fetchCryptoNewsRadar().catch(() => null),
    fetchCryptoOpportunityRadar().catch(() => null),
    fetchMarketOverview().catch(() => ({ cards: [], usdBrlRate: 5.7 })),
    fetchAssetHistory("BTC", "1D").catch(() => null),
    prisma.goalAssetLink
      .findMany({
        include: { goal: { select: { name: true } } },
      })
      .catch(() => []),
  ]);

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

  const usdBrlRate = latestSnapshot
    ? toNumber(latestSnapshot.usdBrlRate)
    : 5.7;

  const checkingCashBrl = checkingAccounts.reduce((sum, acc) => {
    const bal = Math.max(0, toNumber(acc.balance));
    return sum + (acc.currency.toUpperCase() === "USD" ? bal * usdBrlRate : bal);
  }, 0);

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
        currentPrice: toNumber(asset.currentPrice),
        currency: asset.currency.toUpperCase() === "USD" ? "USD" : "BRL",
        isLiquid: asset.isLiquid,
      }))}
      checkingCashBrl={checkingCashBrl}
      targets={targets.map((t) => ({
        assetClass: t.assetClass,
        targetPercentage: toNumber(t.targetPercentage),
      }))}
      quantAnalysis={quantAnalysis}
      newsRadar={newsRadar}
      opportunityRadar={opportunityRadar}
      cryptoNewsRadar={cryptoNewsRadar}
      cryptoOpportunityRadar={cryptoOpportunityRadar}
      cryptoCards={cryptoOverview.cards}
      cryptoInitialHistory={btcInitialHistory}
      goalLinksByAssetId={goalLinksByAssetId}
    />
  );
}
