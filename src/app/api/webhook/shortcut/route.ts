import { AccountType, TransactionType } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyBearerToken } from "@/lib/auth-guard";
import { classifyTransaction } from "@/lib/engines/classifier";
import { upsertDailyNetWorthSnapshot } from "@/lib/engines/snapshot";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const DEDUP_WINDOW_MS = 3 * 60 * 1000;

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
    amount: z.unknown().optional(),
    type: z.nativeEnum(TransactionType).optional(),
    description: z.string().trim().max(160).optional(),
    merchant: z.string().trim().max(160).optional(),
    cardName: z.string().trim().max(80).optional(),
    paymentMethod: z.string().trim().max(40).optional(),
    institution: z.string().trim().max(60).optional(),
    accountName: z.string().trim().max(80).optional(),
    accountType: z.nativeEnum(AccountType).optional(),
    category: z.string().trim().min(1).max(60).optional(),
    date: z.string().datetime().optional(),
    notificationTitle: z.string().trim().max(200).optional(),
    notificationBody: z.string().trim().max(1000).optional(),
    notificationText: z.string().trim().max(1200).optional(),
    appName: z.string().trim().max(80).optional(),
  })
  .strict();

interface ResolvedAccountSpec {
  institution: string;
  accountName: string;
  accountType: AccountType;
  currency: "BRL" | "USD";
  suggestedCategory?: string;
}

interface ParsedNotificationDetails {
  amount: number | null;
  currency: "BRL" | "USD" | null;
  merchant: string | null;
  remainingBalance: number | null;
  detectedType: TransactionType | null;
  hintText: string;
}

const GENERIC_TITLE_REGEX =
  /^(flash|carteira|wallet|nomad|revolut|inter|caixa|cart[oõ]es\s+caixa|compra\s+aprovada|pagamento\s+aprovado|transa[cç][aã]o\s+aprovada|notifica[cç][aã]o|alerta)$/i;

function parseNotificationDetails(params: {
  title?: string;
  body?: string;
  text?: string;
  appName?: string;
}): ParsedNotificationDetails {
  const title = params.title?.trim() ?? "";
  const body = params.body?.trim() ?? "";
  const combined =
    params.text?.trim() || [title, body].filter(Boolean).join(" — ");

  if (!combined) {
    return {
      amount: null,
      currency: null,
      merchant: null,
      remainingBalance: null,
      detectedType: null,
      hintText: params.appName ?? "",
    };
  }

  // Match currency occurrences like "R$ 45,90", "US$ 12.50", "$10.00"
  const currencyRegex =
    /(R\$|US\$|USD|\$)\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+(?:[.,]\d{1,2})?)/gi;
  const matches = Array.from(combined.matchAll(currencyRegex));

  let amount: number | null = null;
  let currency: "BRL" | "USD" | null = null;
  let remainingBalance: number | null = null;

  for (const match of matches) {
    const prefix = (match[1] ?? "").toUpperCase();
    const numeric = parseCurrencyAmount(match[2]);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      continue;
    }

    const matchIndex = match.index ?? 0;
    const contextBefore = combined
      .slice(Math.max(0, matchIndex - 65), matchIndex)
      .toLowerCase();

    if (/(saldo|dispon[ií]vel|restante)/.test(contextBefore)) {
      remainingBalance = numeric;
      continue;
    }

    if (amount === null) {
      amount = numeric;
      currency = prefix.includes("R$") ? "BRL" : "USD";
    }
  }

  // Fallback: match plain decimal number only for explicit manual/Apple Pay payloads,
  // never for raw notification text (prevents health/fitness/promo numbers like "6,00 km" becoming R$ 6,00)
  const isRawNotification = Boolean(
    params.title || params.body || params.text || params.appName,
  );
  if (amount === null && !isRawNotification) {
    const plainMatch = combined.match(/\b(\d{1,5}[.,]\d{2})\b/);
    if (plainMatch) {
      const numeric = parseCurrencyAmount(plainMatch[1]);
      if (Number.isFinite(numeric) && numeric > 0) {
        amount = numeric;
      }
    }
  }

  // Extract merchant from common Portuguese/English purchase notification patterns
  let merchant: string | null = null;
  const merchantPatterns = [
    /\bem\s+([A-Za-zÀ-ÿ0-9*._&'/\-\s]{2,50}?)(?:\s+(?:realizada|aprovad[ao]|efetuad[ao]|conclu[ií]d[ao]|no\s+valor|com\s+(?:o\s+|seu\s+)?cart|saldo|às|as|\d{2}:\d{2})|[.,;!?]|$)/i,
    /\b(?:na|no)\s+(?:loja\s+|estabelecimento\s+)?([A-Za-zÀ-ÿ0-9*._&'/\-\s]{2,50}?)(?:\s+(?:realizada|aprovad[ao]|efetuad[ao]|no\s+valor|com|saldo)|[.,;!?]|$)/i,
    /\bat\s+([A-Za-z0-9*._&'/\-\s]{2,50}?)(?:\s+(?:on|with|for)|[.,;!?]|$)/i,
  ];

  for (const pattern of merchantPatterns) {
    const m = combined.match(pattern);
    const candidate = m?.[1]?.trim();
    if (candidate && candidate.length >= 2 && !/^\d+$/.test(candidate)) {
      merchant = candidate;
      break;
    }
  }

  // Apple Wallet notifications often put the merchant directly in the notification Title
  if (!merchant && title && !GENERIC_TITLE_REGEX.test(title) && !/\d+[.,]\d{2}/.test(title)) {
    merchant = title.slice(0, 80);
  }

  const normalizedForType = combined
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  const isLikelyIncome =
    /(pix recebido|transferencia recebida|voce recebeu|recebido de|estorno|reembolso|cashback|deposito|credito em conta|rendimento|recarga|creditad[oa]|disponibilizad[oa])/.test(
      normalizedForType,
    ) && !/(compra|pagamento efetuado|pix enviado|transferencia enviada|enviado para)/.test(normalizedForType);

  return {
    amount,
    currency,
    merchant,
    remainingBalance,
    detectedType: isLikelyIncome ? TransactionType.INCOME : TransactionType.EXPENSE,
    hintText: `${params.appName ?? ""} ${combined}`.trim(),
  };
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
  extraHint: string,
  detectedCurrency: "BRL" | "USD" | null,
): ResolvedAccountSpec | null {
  const hint =
    `${data.cardName ?? ""} ${data.institution ?? ""} ${data.accountName ?? ""} ${extraHint}`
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

  if (
    hint.includes("global") ||
    (hint.includes("inter") && detectedCurrency === "USD")
  ) {
    const currency = detectedCurrency ?? "USD";
    return {
      institution: "Inter Global",
      accountName: data.accountName || `Cartão Inter Global (${currency})`,
      accountType: data.accountType ?? AccountType.CHECKING,
      currency,
      suggestedCategory: data.category,
    };
  }

  if (hint.includes("inter")) {
    const currency = detectedCurrency ?? "BRL";
    return {
      institution: "Inter",
      accountName: data.accountName || "BANCO INTER",
      accountType: data.accountType ?? AccountType.CHECKING,
      currency,
      suggestedCategory: data.category,
    };
  }

  if (hint.includes("itau")) {
    const currency = detectedCurrency ?? "BRL";
    return {
      institution: "Itaú",
      accountName: data.accountName || (data.cardName ? data.cardName : "Itaú (Atalho)"),
      accountType:
        data.accountType ??
        (data.cardName ? AccountType.CREDIT_CARD : AccountType.CHECKING),
      currency,
      suggestedCategory: data.category,
    };
  }

  const explicitInstitution =
    data.institution?.trim() || data.cardName?.trim() || null;

  if (!explicitInstitution) {
    return null;
  }

  const accountName =
    data.accountName?.trim() ||
    data.cardName?.trim() ||
    `${explicitInstitution} (Atalho)`;
  const accountType =
    data.accountType ??
    (data.cardName ? AccountType.CREDIT_CARD : AccountType.CHECKING);

  return {
    institution: explicitInstitution,
    accountName,
    accountType,
    currency: detectedCurrency ?? "BRL",
    suggestedCategory: data.category,
  };
}

const NON_TRANSACTION_NOTIFICATION_REGEX =
  /(cumprir sua meta|sua meta|fatura fechada|fecha em|vencimento|codigo de verificacao|token|otp|promocao|desconto|ganhe|convide|novidade|atualizacao disponivel)/i;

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
    const rawNotificationCombined = [
      payload.notificationTitle,
      payload.notificationBody,
      payload.notificationText,
    ]
      .filter(Boolean)
      .join(" ")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");

    if (
      rawNotificationCombined &&
      NON_TRANSACTION_NOTIFICATION_REGEX.test(rawNotificationCombined)
    ) {
      return NextResponse.json(
        {
          ok: true,
          ignored: true,
          reason: "Notification appears to be a reminder/goal/promo, not a transaction.",
        },
        { status: 200 },
      );
    }

    const notifDetails = parseNotificationDetails({
      title: payload.notificationTitle,
      body: payload.notificationBody,
      text: payload.notificationText,
      appName: payload.appName,
    });

    const explicitAmount =
      payload.amount !== undefined
        ? parseCurrencyAmount(payload.amount)
        : NaN;
    const resolvedAmount = Number.isFinite(explicitAmount)
      ? explicitAmount
      : notifDetails.amount ?? NaN;

    if (
      !Number.isFinite(resolvedAmount) ||
      resolvedAmount <= 0 ||
      resolvedAmount > 10_000_000
    ) {
      return NextResponse.json(
        {
          error: "Invalid payload",
          issues: [
            {
              path: "amount",
              message:
                "Valor inválido ou não encontrado no payload/notificação.",
            },
          ],
        },
        { status: 400 },
      );
    }

    const txDate = payload.date ? new Date(payload.date) : new Date();
    const resolvedType: TransactionType =
      payload.type ?? notifDetails.detectedType ?? TransactionType.EXPENSE;
    const detectedCurrency =
      detectCurrencyFromRawAmount(payload.amount) ?? notifDetails.currency;

    const spec = resolveAccountSpec(
      payload,
      notifDetails.hintText,
      detectedCurrency,
    );

    if (!spec) {
      return NextResponse.json(
        {
          ok: true,
          ignored: true,
          reason:
            "Unrecognized institution in notification/payload; skipped to avoid false Itaú fallback.",
        },
        { status: 200 },
      );
    }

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
          balance:
            notifDetails.remainingBalance !== null
              ? notifDetails.remainingBalance.toFixed(2)
              : "0.00",
          currency: spec.currency,
          lastSyncAt: new Date(),
        },
      });
    } else if (notifDetails.remainingBalance !== null) {
      await prisma.account.update({
        where: { id: account.id },
        data: {
          balance: notifDetails.remainingBalance.toFixed(2),
          lastSyncAt: new Date(),
        },
      });
    }

    // Anti-duplication guard:
    // 1) Prevents double logging when NFC + Notification fire together (same institution, ±3 min)
    // 2) Prevents creating a duplicate when Pluggy already synced the official tx (same institution, ±24h)
    const duplicate = await prisma.transaction.findFirst({
      where: {
        account: {
          institution: {
            equals: account.institution,
            mode: "insensitive",
          },
        },
        type: resolvedType,
        amount: resolvedAmount.toFixed(2),
        OR: [
          {
            date: {
              gte: new Date(txDate.getTime() - DEDUP_WINDOW_MS),
              lte: new Date(txDate.getTime() + DEDUP_WINDOW_MS),
            },
          },
          {
            externalId: { startsWith: "pluggy-tx-" },
            date: {
              gte: new Date(txDate.getTime() - 24 * 60 * 60 * 1000),
              lte: new Date(txDate.getTime() + 24 * 60 * 60 * 1000),
            },
          },
        ],
      },
      select: {
        id: true,
        category: true,
        description: true,
        explanation: true,
        isInternalTransfer: true,
      },
    });

    if (duplicate) {
      return NextResponse.json(
        {
          ok: true,
          deduplicated: true,
          account: {
            institution: account.institution,
            name: account.name,
          },
          transaction: duplicate,
        },
        { status: 200 },
      );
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
      payload.description?.trim() ||
      payload.merchant?.trim() ||
      notifDetails.merchant ||
      "";
    const isUnspecified = !rawMerchant;
    const cleanDescription = isUnspecified
      ? "Compra não especificada"
      : rawMerchant;

    const methodTag =
      payload.paymentMethod?.trim() ||
      (payload.notificationText || payload.notificationBody
        ? "Notificação"
        : payload.cardName
          ? "Apple Pay"
          : "Atalho");
    const taggedRawDescription = `[${methodTag} • ${spec.accountName}] ${cleanDescription}`;

    const classified = classifyTransaction(
      {
        accountId: account.id,
        institution: account.institution,
        date: txDate,
        amount: resolvedAmount,
        type: resolvedType,
        description: cleanDescription,
        rawDescription: taggedRawDescription,
        suggestedCategory: spec.suggestedCategory,
      },
      activeRules,
      counterparts,
    );

    const finalExplanation = isUnspecified
      ? `Compra via ${methodTag} (${spec.accountName}) — clique em Especificar para detalhar o que foi`
      : (payload.cardName || payload.appName) && !classified.ruleId
        ? `Compra via ${methodTag} no ${spec.accountName}`
        : classified.explanation;

    const created = await prisma.transaction.create({
      data: {
        accountId: account.id,
        date: txDate,
        amount: resolvedAmount.toFixed(2),
        type: resolvedType,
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
        deduplicated: false,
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
