import { redirect } from "next/navigation";
import { getVaultSession } from "@/lib/auth-session";
import { createClient } from "@/lib/supabase/server";
import { SecondFactorForm } from "./second-factor-form";

export const dynamic = "force-dynamic";

export default async function SecondFactorPage() {
  const supabase = await createClient();
  const session = await getVaultSession(supabase);
  if (session.status === "AUTHORIZED") redirect("/");
  if (session.status !== "MFA_REQUIRED") redirect("/login");

  const options = (session.user.factors ?? [])
    .filter((factor) => factor.factor_type === "totp" && factor.status === "verified")
    .map((factor, index) => ({ id: factor.id, label: factor.friendly_name || `Autenticador ${index + 1}` }));

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-8">
      <SecondFactorForm options={options} />
    </main>
  );
}
