"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import {
  ArrowLeftRight,
  ArrowUpDown,
  CheckCircle2,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PieChart,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  X,
} from "lucide-react";
import { signOutAction } from "@/actions/auth";
import { triggerManualSyncAction } from "@/actions/sync";
import { PortfolioChatDrawer } from "@/components/chat/portfolio-chat-drawer";
import { useCurrency } from "@/components/providers/currency-provider";
import { useTheme } from "@/components/providers/theme-provider";
import {
  QuickTransactionDialog,
  type QuickTransactionAccount,
} from "@/components/transactions/quick-transaction-dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import packageJson from "../../../package.json";

interface DashboardShellProps {
  userEmail: string;
  lastSyncIso: string | null;
  quickAccounts?: QuickTransactionAccount[];
  children: ReactNode;
}

const NAV_ITEMS = [
  { href: "/", label: "Visão Geral", icon: LayoutDashboard },
  { href: "/gastos", label: "Fluxo & Gastos", icon: ArrowUpDown },
  { href: "/transacoes", label: "Transações", icon: ArrowLeftRight },
  { href: "/investimentos", label: "Investimentos", icon: PieChart },
  { href: "/regras", label: "Regras & Ajustes", icon: SlidersHorizontal },
] as const;

const MOBILE_BOTTOM_NAV = [
  { href: "/", label: "Início", icon: LayoutDashboard },
  { href: "/gastos", label: "Fluxo", icon: ArrowUpDown },
  { href: "/transacoes", label: "Extrato", icon: ArrowLeftRight },
  { href: "/investimentos", label: "Carteira", icon: PieChart },
  { href: "/regras", label: "Ajustes", icon: SlidersHorizontal },
] as const;

export function DashboardShell({
  userEmail,
  lastSyncIso,
  quickAccounts = [],
  children,
}: DashboardShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { currency, setCurrency, usdBrlRate } = useCurrency();
  const { theme, toggleTheme } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [quickTxOpen, setQuickTxOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<{
    text: string;
    isError?: boolean;
  } | null>(null);
  const [isSyncing, startSyncTransition] = useTransition();

  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => setToastMessage(null), 4000);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  function handleSync() {
    setToastMessage(null);
    startSyncTransition(async () => {
      try {
        const result = await triggerManualSyncAction();
        setToastMessage({
          text:
            result.updated > 0
              ? `Sincronizado (${result.updated} atualizações)`
              : "Sincronizado com sucesso",
        });
        router.refresh();
      } catch {
        setToastMessage({
          text: "Falha ao sincronizar",
          isError: true,
        });
      }
    });
  }

  const formattedLastSync = lastSyncIso
    ? new Date(lastSyncIso).toLocaleString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "Não sincronizado";

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="space-y-6">
        <div className="flex items-center justify-between px-2">
          <Link
            href="/"
            className="flex items-center gap-2.5 font-semibold tracking-tight"
            onClick={() => setMobileOpen(false)}
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-white">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div className="leading-tight">
              <div className="text-sm font-semibold">Wealth Hub</div>
              <div className="text-[11px] font-normal text-muted-foreground">
                Personal Finance
              </div>
            </div>
          </Link>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="lg:hidden"
            onClick={() => setMobileOpen(false)}
            aria-label="Fechar menu"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <nav className="space-y-1" aria-label="Navegação principal">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);

            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                  isActive
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="space-y-3 border-t pt-4">
        <div className="px-2 text-xs text-muted-foreground">
          <div className="truncate font-medium text-foreground">{userEmail}</div>
          <div className="mt-0.5">USD/BRL ref.: R$ {usdBrlRate.toFixed(2)}</div>
          <div className="mt-0.5">Último sync: {formattedLastSync}</div>
          <div className="mt-0.5">Versão: v{packageJson.version}</div>
        </div>

        <form action={signOutAction}>
          <Button
            type="submit"
            variant="outline"
            size="sm"
            className="w-full justify-start"
          >
            <LogOut className="mr-2 h-4 w-4" />
            Sair
          </Button>
        </form>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-muted/20">
      {/* Desktop Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r bg-background lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="fixed inset-y-0 left-0 z-50 w-72 border-r bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] shadow-xl">
            {sidebarContent}
          </aside>
        </div>
      ) : null}

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 border-b bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur supports-[backdrop-filter]:bg-background/80">
          <div className="flex h-14 items-center justify-between gap-2 px-3 sm:h-16 sm:gap-3 sm:px-6">
            <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Abrir menu"
            >
              <Menu className="h-4 w-4" />
            </Button>
            <span className="text-sm font-medium text-muted-foreground hidden sm:inline">
              Consolidação Financeira Privada
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5">
            <div
              className="inline-flex rounded-lg border bg-muted p-0.5"
              role="group"
              aria-label="Moeda de exibição"
            >
              <button
                type="button"
                onClick={() => setCurrency("BRL")}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  currency === "BRL"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                BRL
              </button>
              <button
                type="button"
                onClick={() => setCurrency("USD")}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  currency === "USD"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                USD
              </button>
            </div>

            <Button
              type="button"
              size="icon"
              variant="outline"
              className="h-8 w-8"
              onClick={toggleTheme}
              title={theme === "dark" ? "Modo claro" : "Modo escuro"}
              aria-label="Alternar tema claro/escuro"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </Button>

            <Button
              type="button"
              size="sm"
              variant="default"
              onClick={() => setQuickTxOpen(true)}
            >
              <Plus className="h-4 w-4 sm:mr-1.5" />
              <span className="hidden sm:inline">Lançamento</span>
            </Button>

            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleSync}
              disabled={isSyncing}
            >
              <RefreshCw
                className={cn("h-4 w-4 sm:mr-2", isSyncing && "animate-spin")}
              />
              <span className="hidden sm:inline">
                {isSyncing ? "Sincronizando..." : "Sincronizar"}
              </span>
            </Button>
          </div>
          </div>
        </header>

        <main className="mx-auto max-w-7xl p-3.5 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:p-6 lg:pb-6">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Navegação rápida mobile"
        className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t bg-background/95 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur supports-[backdrop-filter]:bg-background/85 lg:hidden"
      >
        {MOBILE_BOTTOM_NAV.map((item) => {
          const Icon = item.icon;
          const isActive =
            item.href === "/"
              ? pathname === "/"
              : pathname.startsWith(item.href);

          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex min-w-[56px] flex-col items-center gap-0.5 rounded-md px-2 py-1 text-[10px] font-medium transition-transform active:scale-95",
                isActive
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="h-4 w-4" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* Toast Feedback Banner */}
      {toastMessage ? (
        <div
          role="status"
          className={cn(
            "fixed top-[calc(4.5rem+env(safe-area-inset-top))] right-4 z-50 flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium shadow-lg",
            toastMessage.isError
              ? "border-destructive/40 bg-destructive text-destructive-foreground"
              : "border-emerald-500/40 bg-background text-foreground",
          )}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
          <span>{toastMessage.text}</span>
        </div>
      ) : null}

      <QuickTransactionDialog
        open={quickTxOpen}
        onOpenChange={setQuickTxOpen}
        accounts={quickAccounts}
        onSuccess={(text) => setToastMessage({ text })}
      />

      <PortfolioChatDrawer />
    </div>
  );
}
