import { redirect } from "next/navigation";
import { GoalsView } from "@/components/goals/goals-view";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { loadGoalsOverview } from "@/lib/goals-query";
import { getMacroMarketIndicators } from "@/lib/integrations/macro-onchain";

export const dynamic = "force-dynamic";

export default async function MetasPage() {
  try {
    await requireAuthorizedUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) redirect("/login");
    throw error;
  }

  const indicators = await getMacroMarketIndicators().catch(() => null);
  const props = await loadGoalsOverview(indicators);
  return <GoalsView {...props} />;
}
