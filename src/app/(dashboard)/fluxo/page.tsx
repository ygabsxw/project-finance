import { redirect } from "next/navigation";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";

export const dynamic = "force-dynamic";

export default async function CashflowRedirectPage() {
  try {
    await requireAuthorizedUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      redirect("/login");
    }
    throw error;
  }

  redirect("/gastos");
}
