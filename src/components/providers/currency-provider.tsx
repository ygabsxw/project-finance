"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { formatCurrency, type DisplayCurrency } from "@/lib/format";

const PRIVACY_STORAGE_KEY = "vault:privacy-mode";

interface CurrencyContextValue {
  currency: DisplayCurrency;
  setCurrency: (next: DisplayCurrency) => void;
  privacyMode: boolean;
  togglePrivacyMode: () => void;
  usdBrlRate: number;
  convertFromBrl: (valueBrl: number) => number;
  convertToDisplay: (value: number, sourceCurrency?: string) => number;
  formatMoney: (value: number, sourceCurrency?: string) => string;
}

const CurrencyContext = createContext<CurrencyContextValue | null>(null);

interface CurrencyProviderProps {
  usdBrlRate: number;
  children: ReactNode;
}

export function CurrencyProvider({
  usdBrlRate,
  children,
}: CurrencyProviderProps) {
  const [currency, setCurrency] = useState<DisplayCurrency>("BRL");
  const [privacyMode, setPrivacyMode] = useState(false);
  const safeRate = usdBrlRate > 0 ? usdBrlRate : 5.7;

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(PRIVACY_STORAGE_KEY);
      if (saved === "1") {
        setPrivacyMode(true);
      }
    } catch {
      // Ignore storage access failures
    }
  }, []);

  const togglePrivacyMode = useCallback(() => {
    setPrivacyMode((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(PRIVACY_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Ignore storage write failures
      }
      return next;
    });
  }, []);

  const convertFromBrl = useCallback(
    (valueBrl: number) => {
      return currency === "USD" ? valueBrl / safeRate : valueBrl;
    },
    [currency, safeRate],
  );

  const convertToDisplay = useCallback(
    (value: number, sourceCurrency = "BRL") => {
      const sourceUpper = sourceCurrency.toUpperCase();
      const valueInBrl = sourceUpper === "USD" ? value * safeRate : value;
      return currency === "USD" ? valueInBrl / safeRate : valueInBrl;
    },
    [currency, safeRate],
  );

  const formatMoney = useCallback(
    (value: number, sourceCurrency = "BRL") => {
      if (privacyMode) {
        return currency === "USD" ? "$ •••••" : "R$ •••••";
      }
      return formatCurrency(convertToDisplay(value, sourceCurrency), currency);
    },
    [convertToDisplay, currency, privacyMode],
  );

  const contextValue = useMemo<CurrencyContextValue>(
    () => ({
      currency,
      setCurrency,
      privacyMode,
      togglePrivacyMode,
      usdBrlRate: safeRate,
      convertFromBrl,
      convertToDisplay,
      formatMoney,
    }),
    [
      currency,
      privacyMode,
      togglePrivacyMode,
      safeRate,
      convertFromBrl,
      convertToDisplay,
      formatMoney,
    ],
  );

  return (
    <CurrencyContext.Provider value={contextValue}>
      {children}
    </CurrencyContext.Provider>
  );
}

export function useCurrency(): CurrencyContextValue {
  const ctx = useContext(CurrencyContext);
  if (!ctx) {
    throw new Error("useCurrency must be used within a CurrencyProvider.");
  }
  return ctx;
}
