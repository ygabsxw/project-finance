import { redirect } from "next/navigation";
import { CryptoAnalysisView } from "@/components/crypto/crypto-analysis-view";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import {
  fetchAssetHistory,
  fetchMarketOverview,
} from "@/lib/integrations/crypto-analysis";

export const dynamic = "force-dynamic";

export default async function CryptoAnalysisPage() {
  try {
    await requireAuthorizedUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      redirect("/login");
    }
    throw error;
  }

  const [overview, initialHistory] = await Promise.all([
    fetchMarketOverview(),
    fetchAssetHistory("BTC", "1D"),
  ]);

  return (
    <CryptoAnalysisView
      initialCards={overview.cards}
      initialHistory={initialHistory}
    />
  );
}
