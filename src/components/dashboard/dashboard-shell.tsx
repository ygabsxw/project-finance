"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowUpDown,
  CheckCircle2,
  CalendarDays,
  ClipboardCheck,
  Eye,
  EyeOff,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  Moon,
  PieChart,
  Plus,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Target,
  X,
} from "lucide-react";
import { signOutAction } from "@/actions/auth";
import { triggerManualSyncAction } from "@/actions/sync";
import { VaultMark, VaultWordmark } from "@/components/brand/vault-logo";
import { PortfolioChatDrawer } from "@/components/chat/portfolio-chat-drawer";
import { PrivateFinancialContent, useCurrency } from "@/components/providers/currency-provider";
import { useTheme } from "@/components/providers/theme-provider";
import {
  QuickTransactionDialog,
  type QuickTransactionAccount,
} from "@/components/transactions/quick-transaction-dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AiProviderId } from "@/lib/ai/purposes";
import packageJson from "../../../package.json";

interface DashboardShellProps {
  userEmail: string;
  lastSyncIso: string | null;
  quickAccounts?: QuickTransactionAccount[];
  chatProviders?: AiProviderId[];
  children: ReactNode;
}

const SIDEBAR_NAV_ITEMS = [
  { href: "/", label: "Início", shortLabel: "Início", icon: LayoutDashboard },
  {
    href: "/gastos",
    label: "Fluxo & Orçamento",
    shortLabel: "Fluxo",
    icon: ArrowUpDown,
  },
  {
    href: "/transacoes",
    label: "Extrato",
    shortLabel: "Extrato",
    icon: ArrowLeftRight,
  },
  {
    href: "/investimentos",
    label: "Carteira",
    shortLabel: "Carteira",
    icon: PieChart,
  },
  {
    href: "/metas",
    label: "Metas & Projetos",
    shortLabel: "Metas",
    icon: Target,
  },
  {
    href: "/revisao",
    label: "Conciliação",
    shortLabel: "Conciliação",
    icon: ListChecks,
  },
  { href:"/fechamento",label:"Fechamento",shortLabel:"Fechamento",icon:ClipboardCheck },
  { href:"/planejamento",label:"Calendário",shortLabel:"Calendário",icon:CalendarDays },
  {
    href: "/seguranca",
    label: "Segurança e IA",
    shortLabel: "Segurança",
    icon: Shield,
  },
  {
    href: "/regras",
    label: "Configurações",
    shortLabel: "Ajustes",
    icon: SlidersHorizontal,
  },
] as const;

const MOBILE_BOTTOM_NAV_ITEMS = SIDEBAR_NAV_ITEMS.filter(
  (item) => ["/", "/gastos", "/transacoes", "/investimentos", "/metas"].includes(item.href),
);

export function DashboardShell({
  userEmail,
  lastSyncIso,
  quickAccounts = [],
  chatProviders = [],
  children,
}: DashboardShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { currency, setCurrency, privacyMode, togglePrivacyMode, usdBrlRate, rateAvailable } =
    useCurrency();
  const { theme, toggleTheme } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [quickTxOpen, setQuickTxOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<{
    text: string;
    isError?: boolean;
    warnings?: string[];
  } | null>(null);
  const [isSyncing, startSyncTransition] = useTransition();

  useEffect(() => {
    if (!toastMessage || toastMessage.isError || toastMessage.warnings?.length) return;
    const timer = setTimeout(() => setToastMessage(null), 5000);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  function handleSync() {
    setToastMessage(null);
    startSyncTransition(async () => {
      try {
        const result = await triggerManualSyncAction();
        const state = result.state;
        const warnings = result.warnings ?? [];
        const text =
          state === "BUSY" ? "Sincronização em andamento" :
          state === "FAILED" ? "Falha na sincronização" :
          !result.ok || warnings.length ? "Sincronização com pendências" :
          result.updated > 0 ? `Sincronização concluída (${result.updated} atualizações)` :
          "Sincronização concluída";
        setToastMessage({ text, isError: !result.ok || warnings.length > 0, warnings });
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

  const activeNav =
    SIDEBAR_NAV_ITEMS.find((item) =>
      item.href === "/" ? pathname === "/" : pathname.startsWith(item.href),
    ) ?? SIDEBAR_NAV_ITEMS[0];

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between overflow-y-auto p-4">
      <div className="space-y-7">
        <div className="flex items-center justify-between px-1.5">
          <Link
            href="/"
            className="transition-opacity duration-150 hover:opacity-90"
            onClick={() => setMobileOpen(false)}
          >
            <VaultWordmark />
          </Link>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 lg:hidden"
            onClick={() => setMobileOpen(false)}
            aria-label="Fechar menu"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <nav className="space-y-1" aria-label="Navegação principal">
          {SIDEBAR_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);

            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  "group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors duration-150",
                  isActive
                    ? "border border-gold/20 bg-gold/10 text-foreground"
                    : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
                )}
              >
                {isActive ? (
                  <span
                    className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-gold"
                    aria-hidden="true"
                  />
                ) : null}
                <Icon
                  className={cn(
                    "h-4 w-4 shrink-0 transition-colors",
                    isActive
                      ? "text-gold"
                      : "text-muted-foreground group-hover:text-foreground",
                  )}
                />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="space-y-3 border-t pt-4">
        <div className="space-y-2 lg:hidden">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full justify-start"
            onClick={() => {
              toggleTheme();
            }}
          >
            {theme === "dark" ? (
              <Sun className="mr-2 h-4 w-4 text-gold" />
            ) : (
              <Moon className="mr-2 h-4 w-4 text-gold" />
            )}
            {theme === "dark" ? "Alternar para Claro" : "Alternar para Escuro"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full justify-start"
            onClick={() => {
              setMobileOpen(false);
              handleSync();
            }}
            disabled={isSyncing}
          >
            <RefreshCw
              className={cn("mr-2 h-4 w-4", isSyncing && "animate-spin")}
            />
            {isSyncing ? "Sincronizando..." : "Sincronizar Agora"}
          </Button>
        </div>

        <div className="space-y-0.5 px-1.5 text-[11px] text-muted-foreground">
          {privacyMode ? (
            <div>Modo discreto</div>
          ) : (
            <>
              <div className="truncate font-medium text-foreground">{userEmail}</div>
              <div className="tabular-nums">
                Referência USD/BRL {rateAvailable ? `R$ ${usdBrlRate.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "indisponível"}
              </div>
              <div className="tabular-nums">Último sucesso de conta {formattedLastSync}</div>
            </>
          )}
          <div className="tabular-nums">Vault v{packageJson.version}</div>
        </div>

        <form action={signOutAction}>
          <Button
            type="submit"
            variant="ghost"
            size="sm"
            className="w-full justify-start text-muted-foreground hover:text-foreground"
          >
            <LogOut className="mr-2 h-4 w-4" />
            Sair
          </Button>
        </form>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen overflow-x-clip bg-background">
      {/* Desktop Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 border-r bg-card lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="fixed inset-y-0 left-0 z-50 w-72 border-r bg-card pt-[env(safe-area-inset-top)] pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      ) : null}

      <div className="lg:pl-60">
        <header className="sticky top-0 z-20 border-b bg-background pt-[env(safe-area-inset-top)]">
          <div className="flex h-14 items-center justify-between gap-2 px-3.5 sm:h-16 sm:gap-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-2.5">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0 lg:hidden"
                onClick={() => setMobileOpen(true)}
                aria-label="Abrir menu"
              >
                <Menu className="h-4 w-4" />
              </Button>
              <Link
                href="/"
                className="flex min-w-0 items-center gap-2 lg:hidden"
              >
                <VaultMark className="h-7 w-7" />
                <span className="truncate text-sm font-semibold tracking-tight">
                  {activeNav.shortLabel}
                </span>
              </Link>
              <div className="hidden items-center gap-2 lg:flex">
                <span className="text-sm font-medium text-foreground">
                  {activeNav.label}
                </span>
                <span className="text-xs text-muted-foreground">•</span>
                <span className="text-xs font-medium text-gold/80">
                  Private Wealth
                </span>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-8 w-8 text-muted-foreground hover:text-foreground"
                onClick={() => {
                  setChatOpen(false);
                  setQuickTxOpen(false);
                  setToastMessage(null);
                  togglePrivacyMode();
                }}
                title={privacyMode ? "Mostrar dados financeiros" : "Ativar modo discreto"}
                aria-label={privacyMode ? "Mostrar dados financeiros" : "Ativar modo discreto"}
                aria-pressed={privacyMode}
              >
                {privacyMode ? (
                  <EyeOff className="h-4 w-4 text-gold" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </Button>

              <div
                className="inline-flex rounded-lg border bg-secondary/70 p-0.5"
                role="group"
                aria-label="Moeda de exibição"
              >
                <button
                  type="button"
                  onClick={() => setCurrency("BRL")}
                  aria-pressed={currency === "BRL"}
                  className={cn(
                    "rounded-md px-2 py-1 text-[11px] font-medium transition-colors duration-150 sm:px-2.5 sm:text-xs",
                    currency === "BRL"
                      ? "border border-gold/25 bg-card text-gold shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  BRL
                </button>
                <button
                  type="button"
                  onClick={() => setCurrency("USD")}
                  disabled={!rateAvailable}
                  title={rateAvailable ? undefined : "Câmbio observado indisponível"}
                  aria-pressed={currency === "USD"}
                  className={cn(
                    "disabled:opacity-45 rounded-md px-2 py-1 text-[11px] font-medium transition-colors duration-150 sm:px-2.5 sm:text-xs",
                    currency === "USD"
                      ? "border border-gold/25 bg-card text-gold shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  USD
                </button>
              </div>

              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="hidden h-8 w-8 text-muted-foreground hover:text-foreground lg:inline-flex"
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
                variant="outline"
                className="hidden h-8 lg:inline-flex"
                onClick={handleSync}
                disabled={isSyncing}
              >
                <RefreshCw
                  className={cn("mr-1.5 h-3.5 w-3.5", isSyncing && "animate-spin")}
                />
                {isSyncing ? "Sincronizando..." : "Sincronizar"}
              </Button>

              <Button
                type="button"
                size="sm"
                variant="default"
                className="h-8 px-2.5 sm:px-3"
                onClick={() => setQuickTxOpen(true)}
                disabled={privacyMode}
                aria-label="Novo lançamento"
              >
                <Plus className="h-4 w-4 sm:mr-1" />
                <span className="hidden sm:inline">Lançar</span>
              </Button>

              <Button
                type="button"
                size="sm"
                variant="outline"
                className={cn(
                  "h-8 border-gold/45 bg-gold/12 px-2.5 text-gold hover:bg-gold/20 hover:text-gold",
                  chatOpen && "border-gold bg-gold/25",
                )}
                onClick={() => setChatOpen((prev) => !prev)}
                disabled={privacyMode}
                title="Vault AI"
                aria-label="Abrir Vault AI"
              >
                <Sparkles className="h-3.5 w-3.5 sm:mr-1.5" />
                <span className="hidden sm:inline text-xs font-medium">
                  Vault AI
                </span>
              </Button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl overflow-x-clip px-3.5 py-4 pb-[calc(6.75rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-6 lg:pb-8">
          {/* Mobile Subtle Sync Strip on Home */}
          {pathname === "/" && !privacyMode ? (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-[11px] text-muted-foreground lg:hidden">
              <span className="text-balance tabular-nums">
                Última conta <strong className="text-foreground">{formattedLastSync}</strong>
              </span>
              <div className="flex shrink-0 items-center gap-3">
                <Link
                  href="/regras"
                  className="inline-flex items-center gap-1 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <SlidersHorizontal className="h-3 w-3 text-gold" />
                  <span>Ajustes</span>
                </Link>
                <button
                  type="button"
                  onClick={handleSync}
                  disabled={isSyncing}
                  className="inline-flex items-center gap-1 font-medium text-gold transition-opacity active:opacity-70 disabled:opacity-50"
                >
                  <RefreshCw
                    className={cn("h-3 w-3", isSyncing && "animate-spin")}
                  />
                  {isSyncing ? "Sincronizando..." : "Sincronizar"}
                </button>
              </div>
            </div>
          ) : null}

          <PrivateFinancialContent fallback={(
            <section aria-label="Modo discreto" className="mx-auto mt-6 max-w-md space-y-3 rounded-xl border bg-card px-5 py-6">
              <EyeOff aria-hidden="true" className="h-5 w-5 text-gold" />
              <h1 className="text-base font-semibold">Modo discreto</h1>
              <p className="text-sm text-muted-foreground">Os dados financeiros estão ocultos nesta tela.</p>
              <Button type="button" variant="outline" onClick={togglePrivacyMode}>Mostrar dados</Button>
            </section>
          )}>
            {children}
          </PrivateFinancialContent>
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Navegação rápida mobile"
        className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t bg-card px-2 pt-2 pb-[max(1.375rem,env(safe-area-inset-bottom))] lg:hidden"
      >
        {MOBILE_BOTTOM_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive =
            item.href === "/"
              ? pathname === "/"
              : pathname.startsWith(item.href);

          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "flex min-w-[56px] flex-col items-center gap-0.5 rounded-md px-2 py-1 text-[10px] font-medium transition-all duration-150 active:scale-95",
                isActive
                  ? "text-gold"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="h-4 w-4" strokeWidth={isActive ? 2.1 : 1.75} />
              <span>{item.shortLabel}</span>
            </Link>
          );
        })}
      </nav>

      {toastMessage ? (
        <div
          role="status"
          className={cn(
            "fixed top-[calc(4.5rem+env(safe-area-inset-top))] right-3 left-3 z-50 flex max-h-[60dvh] items-start gap-2 overflow-y-auto rounded-lg border bg-card px-3 py-2 text-xs shadow-lg sm:left-auto sm:w-96",
            toastMessage.isError ? "border-destructive/40 text-foreground" : "border-gold/30 text-foreground",
          )}
        >
          {toastMessage.isError ? (
            <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          ) : <CheckCircle2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-gold" />}
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-semibold">{privacyMode ? "Atualização da sincronização" : toastMessage.text}</p>
            {!privacyMode && toastMessage.warnings?.length ? (
              <ul className="space-y-1 text-muted-foreground">
                {toastMessage.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
              </ul>
            ) : null}
          </div>
          <Button variant="ghost" size="icon" aria-label="Dispensar aviso" onClick={() => setToastMessage(null)} className="h-6 w-6 shrink-0">
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      ) : null}

      {!privacyMode && (
        <QuickTransactionDialog
          open={quickTxOpen}
          onOpenChange={setQuickTxOpen}
          accounts={quickAccounts}
          onSuccess={(text) => setToastMessage({ text })}
        />
      )}

      <PortfolioChatDrawer
        open={!privacyMode && chatOpen}
        onOpenChange={setChatOpen}
        hideFloatingButton
        providers={chatProviders}
      />
    </div>
  );
}
