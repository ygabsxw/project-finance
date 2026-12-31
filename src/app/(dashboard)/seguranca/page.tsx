import { redirect } from "next/navigation";
import { availableAiProviders } from "@/lib/ai/provider";
import { AI_PURPOSE_LABELS, AI_PROVIDER_LABELS, type AiTaskType } from "@/lib/ai/purposes";
import { isMfaEnforced, isMfaSetupEnabled } from "@/lib/auth-email";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { TotpSetupForm } from "./totp-setup-form";

export default async function SecurityPage() {
  const user = await requireAuthorizedUser().catch((error: unknown) => {
    if (error instanceof UnauthorizedError) redirect("/login");
    throw error;
  });
  const factors = (user.factors ?? []).filter(
    ({ factor_type, status }) => factor_type === "totp" && status === "verified",
  );

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold tracking-tight">Segurança e IA</h1>
      <section className="max-w-2xl space-y-3 rounded-xl border bg-card p-4 sm:p-5">
        <h2 className="text-base font-semibold">Verificação em duas etapas</h2>
        <p className="text-sm text-muted-foreground">
          {factors.length === 0
            ? "Nenhum autenticador configurado."
            : `${factors.length} autenticador(es) ativo(s).`}
          {isMfaEnforced() ? " A instância exige MFA para abrir os dados." : ""}
        </p>
        {isMfaSetupEnabled() ? (
          <TotpSetupForm requirePassword={factors.length === 0} />
        ) : (
          <p className="text-sm text-muted-foreground">
            A inclusão de um autenticador depende da configuração de recuperação do titular.
          </p>
        )}
      </section>

      <section className="max-w-2xl space-y-3 rounded-xl border bg-card p-4 sm:p-5">
        <h2 className="text-base font-semibold">Envio externo por finalidade</h2>
        <p className="text-sm text-muted-foreground">
          Os destinos são autorizados na configuração do servidor. As análises locais continuam disponíveis
          quando o envio está desativado.
        </p>
        <dl className="divide-y">
          {(Object.entries(AI_PURPOSE_LABELS) as Array<[AiTaskType, string]>).map(([purpose, label]) => {
            const providers = availableAiProviders(purpose);
            return (
              <div key={purpose} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2 text-sm">
                <dt>{label}</dt>
                <dd className="text-muted-foreground">
                  {providers.length
                    ? providers.map((provider) => AI_PROVIDER_LABELS[provider]).join(", ")
                    : "Desativado ou indisponível"}
                </dd>
              </div>
            );
          })}
        </dl>
      </section>
    </div>
  );
}
