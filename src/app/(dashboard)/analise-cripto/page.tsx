import { redirect } from "next/navigation";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";

export const dynamic = "force-dynamic";

export default async function CryptoAnalysisRedirectPage() {
  try {
    await requireAuthorizedUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      redirect("/login");
    }
    throw error;
  }

  redirect("/investimentos?tab=cripto");
}
