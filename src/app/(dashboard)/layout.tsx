import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { CurrencyProvider } from "@/components/providers/currency-provider";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { availableAiProviders } from "@/lib/ai/provider";
import { currentRate } from "@/lib/ledger";
import { parsePrivacyPreference, PRIVACY_COOKIE } from "@/lib/privacy-preference";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: ReactNode;
}) {
  let userEmail = "";

  try {
    const user = await requireAuthorizedUser();
    userEmail = user.email ?? "";
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      redirect("/login");
    }
    throw error;
  }

  const [cookieJar, usdBrlRate, latestSyncedAccount, accounts] = await Promise.all([
    cookies(),
    currentRate(),
    prisma.account.findFirst({
      where: { lastSyncAt: { not: null } },
      orderBy: { lastSyncAt: "desc" },
      select: { lastSyncAt: true },
    }),
    prisma.account.findMany({
      orderBy: [{ institution: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        institution: true,
        currency: true,
      },
    }),
  ]);

  return (
    <CurrencyProvider usdBrlRate={usdBrlRate} initialPrivacyMode={parsePrivacyPreference(cookieJar.get(PRIVACY_COOKIE)?.value)}>
      <DashboardShell
        userEmail={userEmail}
        lastSyncIso={latestSyncedAccount?.lastSyncAt?.toISOString() ?? null}
        quickAccounts={accounts}
        chatProviders={availableAiProviders("CHAT")}
      >
        {children}
      </DashboardShell>
    </CurrencyProvider>
  );
}
