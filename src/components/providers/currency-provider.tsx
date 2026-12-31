"use client";

import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { formatCurrency, type DisplayCurrency } from "@/lib/format";

import { LEGACY_PRIVACY_STORAGE_KEY, parsePrivacyPreference, PRIVACY_COOKIE } from "@/lib/privacy-preference";

function savePrivacyPreference(privateMode: boolean) {
  const value = privateMode ? "1" : "0";
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${PRIVACY_COOKIE}=${value}; path=/; max-age=31536000; SameSite=Lax${secure}`;
  try {
    window.localStorage.setItem(LEGACY_PRIVACY_STORAGE_KEY, value);
  } catch {
    // Storage can be unavailable in private browsing.
  }
}

interface CurrencyContextValue {
  currency: DisplayCurrency;
  setCurrency: (next: DisplayCurrency) => void;
  privacyMode: boolean;
  togglePrivacyMode: () => void;
  usdBrlRate: number;
  rateAvailable: boolean;
  convertFromBrl: (valueBrl: number) => number;
  convertToDisplay: (value: number, sourceCurrency?: string) => number;
  formatMoney: (value: number, sourceCurrency?: string) => string;
}

const CurrencyContext = createContext<CurrencyContextValue | null>(null);

interface CurrencyProviderProps {
  usdBrlRate: number | null;
  initialPrivacyMode?: boolean | null;
  children: ReactNode;
}

export function CurrencyProvider({
  usdBrlRate,
  initialPrivacyMode = null,
  children,
}: CurrencyProviderProps) {
  const [currency, updateCurrency] = useState<DisplayCurrency>("BRL");
  const [preference, setPreference] = useState(initialPrivacyMode);
  const privacyMode = preference ?? true;
  const rateAvailable = usdBrlRate !== null && Number.isFinite(usdBrlRate) && usdBrlRate > 0;
  const rate = rateAvailable ? usdBrlRate : Number.NaN;
  const displayCurrency = rateAvailable ? currency : "BRL";

  useEffect(() => {
    if (initialPrivacyMode !== null) return;
    let legacy: boolean | null = null;
    try {
      legacy = parsePrivacyPreference(window.localStorage.getItem(LEGACY_PRIVACY_STORAGE_KEY));
    } catch {
      // When browser storage is blocked, the current document can still be used.
    }
    const value = legacy ?? false;
    savePrivacyPreference(value);
    setPreference(value);
  }, [initialPrivacyMode]);

  useEffect(() => {
    function handleStorage(event: StorageEvent) {
      if (event.key !== LEGACY_PRIVACY_STORAGE_KEY) return;
      const next = parsePrivacyPreference(event.newValue);
      if (next !== null) setPreference(next);
    }
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const togglePrivacyMode = useCallback(() => {
    const next = !privacyMode;
    savePrivacyPreference(next);
    setPreference(next);
  }, [privacyMode]);

  const setCurrency = useCallback((next: DisplayCurrency) => {
    if (next === "BRL" || rateAvailable) updateCurrency(next);
  }, [rateAvailable]);

  const convertFromBrl = useCallback(
    (valueBrl: number) => {
      return displayCurrency === "USD" ? valueBrl / rate : valueBrl;
    },
    [displayCurrency, rate],
  );

  const convertToDisplay = useCallback(
    (value: number, sourceCurrency = "BRL") => {
      const source = sourceCurrency.toUpperCase();
      if (source !== "BRL" && source !== "USD") return Number.NaN;
      if (source === displayCurrency) return value;
      return source === "USD" ? value * rate : value / rate;
    },
    [displayCurrency, rate],
  );

  const formatMoney = useCallback(
    (value: number, sourceCurrency = "BRL") => {
      if (privacyMode) {
        return displayCurrency === "USD" ? "$ •••••" : "R$ •••••";
      }
      const converted = convertToDisplay(value, sourceCurrency);
      return Number.isFinite(converted) ? formatCurrency(converted, displayCurrency) : "Indisponível";
    },
    [convertToDisplay, displayCurrency, privacyMode],
  );

  const contextValue = useMemo<CurrencyContextValue>(
    () => ({
      currency: displayCurrency,
      setCurrency,
      privacyMode,
      togglePrivacyMode,
      usdBrlRate: rate,
      rateAvailable,
      convertFromBrl,
      convertToDisplay,
      formatMoney,
    }),
    [
      displayCurrency,
      setCurrency,
      privacyMode,
      togglePrivacyMode,
      rate,
      rateAvailable,
      convertFromBrl,
      convertToDisplay,
      formatMoney,
    ],
  );

  return createElement(CurrencyContext.Provider, { value: contextValue }, children);
}

export function useCurrency(): CurrencyContextValue {
  const ctx = useContext(CurrencyContext);
  if (!ctx) {
    throw new Error("useCurrency must be used within a CurrencyProvider.");
  }
  return ctx;
}

export function PrivateFinancialContent({ children, fallback }: {
  children: ReactNode;
  fallback: ReactNode;
}) {
  return useCurrency().privacyMode ? fallback : children;
}
