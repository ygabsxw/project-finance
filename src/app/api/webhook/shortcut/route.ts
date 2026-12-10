import { AccountType, TransactionType } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyBearerToken } from "@/lib/auth-guard";
import { classifyTransaction } from "@/lib/engines/classifier";
import { upsertDailyNetWorthSnapshot } from "@/lib/engines/snapshot";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/**
 * Parses numeric values or localized currency strings (e.g. "R$ 1.250,90", "45,90", "45.90").
 */
function parseCurrencyAmount(value: unknown): number {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : NaN;
  }
  if (typeof value !== "string") {
    return NaN;
  }

  const cleaned = value
    .trim()
    .replace(/[R$\s\u00A0]/gi, "")
    .replace(/[^\d.,-]/g, "");

  if (!cleaned) {
    return NaN;
  }

  const lastComma = cleaned.lastIndexOf(",");
  const lastDot = cleaned.lastIndexOf(".");

  let normalized = cleaned;
  if (lastComma > lastDot) {
    // Brazilian format: 1.250,90 -> 1250.90
    normalized = cleaned.replace(/\./g, "").replace(",", ".");
  } else if (lastDot > lastComma && lastComma !== -1) {
    // US format with thousands separator: 1,250.90 -> 1250.90
    normalized = cleaned.replace(/,/g, "");
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : NaN;
}

const shortcutWebhookSchema = z
  .object({
    amount: z
      .unknown()
      .transform(parseCurrencyAmount)
      .refine((n) => Number.isFinite(n) && n > 0 && n <= 10_000_000, {
        message: "Valor inválido ou fora dos limites permitidos.",
      }),
    type: z.nativeEnum(TransactionType).default(TransactionType.EXPENSE),
    description: z.string().trim().max(160).optional(),
    merchant: z.string().trim().max(160).optional(),
    cardName: z.string().trim().max(80).optional(),
    paymentMethod: z.string().trim().max(40).optional(),
    institution: z.string().trim().max(60).optional(),
    accountName: z.string().trim().max(80).optional(),
    accountType: z.nativeEnum(AccountType).optional(),
    category: z.string().trim().min(1).max(60).optional(),
    date: z.string().datetime().optional(),
  })
  .strict();

interface ResolvedAccountSpec {
  institution: string;
  accountName: string;
  accountType: AccountType;
  currency: "BRL" | "USD";
  suggestedCategory?: string;
}

function detectCurrencyFromRawAmount(rawAmount: unknown): "BRL" | "USD" | null {
  if (typeof rawAmount !== "string") {
    return null;
  }
  const upper = rawAmount.toUpperCase();
  if (upper.includes("R$")) return "BRL";
  if (upper.includes("US$") || upper.includes("$") || upper.includes("USD")) {
    return "USD";
  }
  return null;
}

function resolveAccountSpec(
  data: {
    cardName?: string;
    institution?: string;
    accountName?: string;
    accountType?: AccountType;
    category?: string;
  },
  detectedCurrency: "BRL" | "USD" | null,
): ResolvedAccountSpec {
  const hint = `${data.cardName ?? ""} ${data.institution ?? ""} ${data.accountName ?? ""}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  if (
    hint.includes("flash") ||
    hint.includes("benefits") ||
    hint.includes("meal") ||
    hint.includes("voucher")
  ) {
    return {
      institution: "Flash",
      accountName: data.accountName || "Cartão Flash (VA)",
      accountType: data.accountType ?? AccountType.CHECKING,
      currency: "BRL",
      suggestedCategory: data.category ?? "Alimentação",
    };
  }

  if (hint.includes("caixa")) {
    return {
      institution: "Caixa",
      accountName: data.accountName || "Cartão Caixa (Adicional)",
      accountType: data.accountType ?? AccountType.CREDIT_CARD,
      currency: "BRL",
      suggestedCategory: data.category,
    };
  }

  if (hint.includes("nomad")) {
    const currency = detectedCurrency ?? "USD";
    return {
      institution: "Nomad",
      accountName: data.accountName || `Cartão Nomad (${currency})`,
      accountType: data.accountType ?? AccountType.CHECKING,
      currency,
      suggestedCategory: data.category,
    };
  }

  if (hint.includes("revolut")) {
    const currency = detectedCurrency ?? "BRL";
    return {
      institution: "Revolut",
      accountName: data.accountName || `Cartão Revolut (${currency})`,
      accountType: data.accountType ?? AccountType.CHECKING,
      currency,
      suggestedCategory: data.category,
    };
  }

  if (hint.includes("global") || (hint.includes("inter") && detectedCurrency === "USD")) {
    const currency = detectedCurrency ?? "USD";
    return {
      institution: "Inter Global",
      accountName: data.accountName || `Cartão Inter Global (${currency})`,
      accountType: data.accountType ?? AccountType.CHECKING,
      currency,
      suggestedCategory: data.category,
    };
  }

  const institution =
    data.institution?.trim() || data.cardName?.trim() || "Itaú";
  const accountName =
    data.accountName?.trim() ||
    data.cardName?.trim() ||
    `${institution} (Atalho)`;
  const accountType =
    data.accountType ??
    (data.cardName ? AccountType.CREDIT_CARD : AccountType.CHECKING);

  return {
    institution,
    accountName,
    accountType,
    currency: detectedCurrency ?? "BRL",
    suggestedCategory: data.category,
  };
}

export async function POST(request: Request) {
  const authHeader = request.headers.get("authorization");
  const isValid = verifyBearerToken(authHeader, process.env.WEBHOOK_SECRET);

  if (!isValid) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON payload" },
      { status: 400 },
    );
  }

  const parsed = shortcutWebhookSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid payload",
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 400 },
    );
  }

  try {
    const payload = parsed.data;
    const txDate = payload.date ? new Date(payload.date) : new Date();
    const rawAmountField =
      typeof body === "object" && body !== null && "amount" in body
        ? (body as { amount?: unknown }).amount
        : undefined;
    const spec = resolveAccountSpec(
      payload,
      detectCurrencyFromRawAmount(rawAmountField),
    );

    let account = await prisma.account.findFirst({
      where: {
        institution: {
          equals: spec.institution,
          mode: "insensitive",
        },
        name: {
          equals: spec.accountName,
          mode: "insensitive",
        },
      },
    });

    if (!account) {
      account = await prisma.account.create({
        data: {
          name: spec.accountName,
          institution: spec.institution,
          type: spec.accountType,
          balance: "0.00",
          currency: spec.currency,
          lastSyncAt: new Date(),
        },
      });
    }

    const activeRules = await prisma.classificationRule.findMany({
      where: { isActive: true },
      orderBy: { priority: "desc" },
    });

    const windowStart = new Date(txDate.getTime() - 24 * 60 * 60 * 1000);
    const windowEnd = new Date(txDate.getTime() + 24 * 60 * 60 * 1000);

    const counterparts = await prisma.transaction.findMany({
      where: {
        accountId: { not: account.id },
        date: { gte: windowStart, lte: windowEnd },
      },
      select: {
        accountId: true,
        date: true,
        amount: true,
        type: true,
      },
    });

    const rawMerchant =
      payload.description?.trim() || payload.merchant?.trim() || "";
    const isUnspecified = !rawMerchant;
    const cleanDescription = isUnspecified
      ? "Compra não especificada"
      : rawMerchant;

    const methodTag =
      payload.paymentMethod?.trim() ||
      (payload.cardName ? "Apple Pay" : "Atalho");
    const taggedRawDescription = `[${methodTag} • ${spec.accountName}] ${cleanDescription}`;

    const classified = classifyTransaction(
      {
        accountId: account.id,
        institution: account.institution,
        date: txDate,
        amount: payload.amount,
        type: payload.type,
        description: cleanDescription,
        rawDescription: taggedRawDescription,
        suggestedCategory: spec.suggestedCategory,
      },
      activeRules,
      counterparts,
    );

    const finalExplanation = isUnspecified
      ? `Compra via ${methodTag} (${spec.accountName}) — clique em Especificar para detalhar o que foi`
      : payload.cardName && !classified.ruleId
        ? `Compra via ${methodTag} no ${spec.accountName}`
        : classified.explanation;

    const created = await prisma.transaction.create({
      data: {
        accountId: account.id,
        date: txDate,
        amount: payload.amount.toFixed(2),
        type: payload.type,
        category: payload.category || classified.category,
        description: cleanDescription,
        rawDescription: taggedRawDescription,
        explanation: finalExplanation,
        isRecurring: classified.isRecurring,
        recurrenceType: classified.recurrenceType,
        isInternalTransfer: classified.isInternalTransfer,
        ruleId: classified.ruleId,
      },
      select: {
        id: true,
        category: true,
        description: true,
        explanation: true,
        isInternalTransfer: true,
      },
    });

    await upsertDailyNetWorthSnapshot();

    return NextResponse.json(
      {
        ok: true,
        account: {
          institution: account.institution,
          name: account.name,
        },
        transaction: created,
      },
      { status: 201 },
    );
  } catch {
    return NextResponse.json(
      { error: "Failed to persist transaction" },
      { status: 500 },
    );
  }
}
