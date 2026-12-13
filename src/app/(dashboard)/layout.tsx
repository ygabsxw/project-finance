import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { CurrencyProvider } from "@/components/providers/currency-provider";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { toNumber } from "@/lib/engines/classifier";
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

  const [latestSnapshot, latestSyncedAccount, accounts] = await Promise.all([
    prisma.netWorthSnapshot.findFirst({
      orderBy: { date: "desc" },
      select: { usdBrlRate: true },
    }),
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

  const usdBrlRate = latestSnapshot
    ? toNumber(latestSnapshot.usdBrlRate)
    : 5.7;

  return (
    <CurrencyProvider usdBrlRate={usdBrlRate}>
      <DashboardShell
        userEmail={userEmail}
        lastSyncIso={latestSyncedAccount?.lastSyncAt?.toISOString() ?? null}
        quickAccounts={accounts}
      >
        {children}
      </DashboardShell>
    </CurrencyProvider>
  );
}
