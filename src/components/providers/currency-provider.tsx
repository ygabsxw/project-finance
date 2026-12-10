"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { formatCurrency, type DisplayCurrency } from "@/lib/format";

interface CurrencyContextValue {
  currency: DisplayCurrency;
  setCurrency: (next: DisplayCurrency) => void;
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
  const safeRate = usdBrlRate > 0 ? usdBrlRate : 5.7;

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
      return formatCurrency(convertToDisplay(value, sourceCurrency), currency);
    },
    [convertToDisplay, currency],
  );

  const contextValue = useMemo<CurrencyContextValue>(
    () => ({
      currency,
      setCurrency,
      usdBrlRate: safeRate,
      convertFromBrl,
      convertToDisplay,
      formatMoney,
    }),
    [currency, safeRate, convertFromBrl, convertToDisplay, formatMoney],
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
