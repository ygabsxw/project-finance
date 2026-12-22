import { AccountType, AssetClass, TransactionType } from "@prisma/client";
import { PluggyClient, type Investment } from "pluggy-sdk";
import { classifyTransaction } from "@/lib/engines/classifier";
import { prisma } from "@/lib/prisma";

export interface PluggySyncSummary {
  skipped: boolean;
  itemsSynced: number;
  accountsUpserted: number;
  transactionsUpserted: number;
  assetsUpserted: number;
}

const SHORTCUT_RECONCILE_WINDOW_MS = 72 * 60 * 60 * 1000;

const GENERIC_SHORTCUT_DESC_REGEX =
  /^(compra n[aã]o especificada|sua conta final\b.*|pix (enviado|recebido)|ita[uú]|inter|flash|caixa|revolut|nomad)$/i;

function isShortcutRawDescription(raw: string): boolean {
  return raw.startsWith("[") && raw.includes(" • ");
}

function isGenericShortcutDescription(desc: string): boolean {
  const normalized = desc.trim();
  if (!normalized) return true;
  return GENERIC_SHORTCUT_DESC_REGEX.test(normalized);
}

function mapPluggyAccountType(type: string): AccountType {
  return type === "CREDIT" ? AccountType.CREDIT_CARD : AccountType.CHECKING;
}

function resolveInstitutionName(
  connectorName: string | undefined,
  accountNames: string[],
): string {
  const base = connectorName?.trim() || "Open Finance";
  if (base.toLowerCase() !== "meupluggy") {
    return base;
  }

  const combined = accountNames
    .join(" ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  if (combined.includes("itau")) return "Itaú";
  if (combined.includes("inter")) return "Inter";
  if (combined.includes("xp")) return "XP";
  if (combined.includes("nubank")) return "Nubank";
  if (combined.includes("bradesco")) return "Bradesco";
  if (combined.includes("santander")) return "Santander";
  if (combined.includes("banco do brasil") || combined.includes("bb ")) {
    return "Banco do Brasil";
  }
  if (combined.includes("caixa")) return "Caixa";
  if (combined.includes("btg")) return "BTG Pactual";

  return base;
}

function mapPluggyAssetClass(investment: Investment): AssetClass {
  if (investment.subtype === "REAL_ESTATE_FUND") {
    return AssetClass.FII;
  }
  if (investment.subtype === "BDR" || investment.subtype === "OFFSHORE_FUND") {
    return AssetClass.US_STOCK;
  }
  if (investment.type === "EQUITY" || investment.type === "ETF") {
    return AssetClass.BR_STOCK;
  }
  return AssetClass.FIXED_INCOME;
}

function isLiquidPluggyInvestment(investment: Investment): boolean {
  if (investment.type !== "FIXED_INCOME") {
    return false;
  }
  return (
    investment.amountWithdrawal !== null &&
    investment.amountWithdrawal > 0
  );
}

/**
 * Synchronizes bank accounts, credit cards, 90-day transactions (classified via classifier.ts),
 * and BR investments from Meu Pluggy using upsert by externalId.
 */
export async function syncPluggy(): Promise<PluggySyncSummary> {
  const clientId = process.env.PLUGGY_CLIENT_ID?.trim();
  const clientSecret = process.env.PLUGGY_CLIENT_SECRET?.trim();
  const itemIdsRaw = process.env.PLUGGY_ITEM_IDS?.trim();

  if (!clientId || !clientSecret || !itemIdsRaw) {
    return {
      skipped: true,
      itemsSynced: 0,
      accountsUpserted: 0,
      transactionsUpserted: 0,
      assetsUpserted: 0,
    };
  }

  const itemIds = itemIdsRaw
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);

  if (itemIds.length === 0) {
    return {
      skipped: true,
      itemsSynced: 0,
      accountsUpserted: 0,
      transactionsUpserted: 0,
      assetsUpserted: 0,
    };
  }

  const client = new PluggyClient({ clientId, clientSecret });
  const activeRules = await prisma.classificationRule.findMany({
    where: { isActive: true },
    orderBy: { priority: "desc" },
  });

  const dateFrom = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  let itemsSynced = 0;
  let accountsUpserted = 0;
  let transactionsUpserted = 0;
  let assetsUpserted = 0;

  for (const itemId of itemIds) {
    const item = await client.fetchItem(itemId);
    const accountsPage = await client.fetchAccounts(itemId);
    const institution = resolveInstitutionName(
      item.connector?.name,
      accountsPage.results.map((a) => `${a.name} ${a.marketingName ?? ""}`),
    );
    const now = new Date();

    for (const acc of accountsPage.results) {
      const creditLimitValue =
        typeof acc.creditData?.creditLimit === "number" &&
        Number.isFinite(acc.creditData.creditLimit)
          ? acc.creditData.creditLimit.toFixed(2)
          : undefined;
      const closingDayValue = acc.creditData?.balanceCloseDate
        ? new Date(acc.creditData.balanceCloseDate).getUTCDate()
        : undefined;
      const dueDayValue = acc.creditData?.balanceDueDate
        ? new Date(acc.creditData.balanceDueDate).getUTCDate()
        : undefined;

      const accountRecord = await prisma.account.upsert({
        where: { externalId: `pluggy-acc-${acc.id}` },
        update: {
          name: acc.marketingName?.trim() || acc.name,
          institution,
          type: mapPluggyAccountType(acc.type),
          balance: Number(acc.balance ?? 0).toFixed(2),
          ...(creditLimitValue !== undefined ? { creditLimit: creditLimitValue } : {}),
          ...(closingDayValue !== undefined ? { closingDay: closingDayValue } : {}),
          ...(dueDayValue !== undefined ? { dueDay: dueDayValue } : {}),
          currency: acc.currencyCode || "BRL",
          lastSyncAt: now,
        },
        create: {
          externalId: `pluggy-acc-${acc.id}`,
          name: acc.marketingName?.trim() || acc.name,
          institution,
          type: mapPluggyAccountType(acc.type),
          balance: Number(acc.balance ?? 0).toFixed(2),
          creditLimit: creditLimitValue ?? null,
          closingDay: closingDayValue ?? null,
          dueDay: dueDayValue ?? null,
          currency: acc.currencyCode || "BRL",
          lastSyncAt: now,
        },
      });
      accountsUpserted += 1;

      const txs = await client.fetchAllTransactions(acc.id, { dateFrom });

      for (const tx of txs) {
        const txDate = new Date(tx.date);
        const absAmount = Math.abs(Number(tx.amount ?? 0));
        const txType =
          tx.type === "CREDIT"
            ? TransactionType.INCOME
            : TransactionType.EXPENSE;

        const windowStart = new Date(txDate.getTime() - 24 * 60 * 60 * 1000);
        const windowEnd = new Date(txDate.getTime() + 24 * 60 * 60 * 1000);

        const counterparts = await prisma.transaction.findMany({
          where: {
            accountId: { not: accountRecord.id },
            date: { gte: windowStart, lte: windowEnd },
          },
          select: {
            accountId: true,
            date: true,
            amount: true,
            type: true,
          },
        });

        const rawDesc = tx.descriptionRaw?.trim() || tx.description;
        const cleanDesc = tx.merchant?.name?.trim() || tx.description;

        const classified = classifyTransaction(
          {
            accountId: accountRecord.id,
            institution,
            date: txDate,
            amount: absAmount,
            type: txType,
            description: cleanDesc,
            rawDescription: rawDesc,
            suggestedCategory: tx.category,
          },
          activeRules,
          counterparts,
        );

        const pluggyExternalId = `pluggy-tx-${tx.id}`;
        const existingByExternalId = await prisma.transaction.findUnique({
          where: { externalId: pluggyExternalId },
          select: { id: true },
        });

        if (existingByExternalId) {
          await prisma.transaction.update({
            where: { id: existingByExternalId.id },
            data: {
              accountId: accountRecord.id,
              date: txDate,
              amount: absAmount.toFixed(2),
              type: txType,
              rawDescription: rawDesc,
            },
          });
        } else {
          const reconcileStart = new Date(
            txDate.getTime() - SHORTCUT_RECONCILE_WINDOW_MS,
          );
          const reconcileEnd = new Date(
            txDate.getTime() + SHORTCUT_RECONCILE_WINDOW_MS,
          );

          const shortcutCandidates = await prisma.transaction.findMany({
            where: {
              externalId: null,
              type: txType,
              amount: absAmount.toFixed(2),
              account: {
                institution: {
                  equals: institution,
                  mode: "insensitive",
                },
              },
              date: { gte: reconcileStart, lte: reconcileEnd },
              rawDescription: { startsWith: "[" },
            },
            select: {
              id: true,
              date: true,
              category: true,
              description: true,
              rawDescription: true,
            },
          });

          const matchingCandidate = shortcutCandidates
            .filter((c) => isShortcutRawDescription(c.rawDescription))
            .sort(
              (a, b) =>
                Math.abs(a.date.getTime() - txDate.getTime()) -
                Math.abs(b.date.getTime() - txDate.getTime()),
            )[0];

          if (matchingCandidate) {
            const hasGenericDesc = isGenericShortcutDescription(
              matchingCandidate.description,
            );
            const shouldUpgradeMetadata =
              hasGenericDesc ||
              matchingCandidate.category === "Outros" ||
              matchingCandidate.category === "Transferência";

            await prisma.transaction.update({
              where: { id: matchingCandidate.id },
              data: {
                externalId: pluggyExternalId,
                accountId: accountRecord.id,
                date: txDate,
                amount: absAmount.toFixed(2),
                type: txType,
                rawDescription: rawDesc,
                ...(hasGenericDesc ? { description: cleanDesc } : {}),
                ...(shouldUpgradeMetadata
                  ? {
                      category: classified.category,
                      explanation: classified.explanation,
                      isRecurring: classified.isRecurring,
                      recurrenceType: classified.recurrenceType,
                      isInternalTransfer: classified.isInternalTransfer,
                      ruleId: classified.ruleId,
                    }
                  : {}),
              },
            });
          } else {
            await prisma.transaction.create({
              data: {
                externalId: pluggyExternalId,
                accountId: accountRecord.id,
                date: txDate,
                amount: absAmount.toFixed(2),
                type: txType,
                category: classified.category,
                description: cleanDesc,
                rawDescription: rawDesc,
                explanation: classified.explanation,
                isRecurring: classified.isRecurring,
                recurrenceType: classified.recurrenceType,
                isInternalTransfer: classified.isInternalTransfer,
                ruleId: classified.ruleId,
              },
            });
          }
        }
        transactionsUpserted += 1;
      }
    }

    const investmentsPage = await client.fetchInvestments(itemId);
    for (const inv of investmentsPage.results) {
      if (inv.status === "TOTAL_WITHDRAWAL") {
        continue;
      }

      const quantity = Number(inv.quantity ?? 1) > 0 ? Number(inv.quantity) : 1;
      const balance = Number(inv.balance ?? inv.amount ?? 0);
      const currentPrice =
        Number(inv.value ?? 0) > 0
          ? Number(inv.value)
          : quantity > 0
            ? balance / quantity
            : balance;
      const originalTotal = Number(inv.amountOriginal ?? balance);
      const averagePrice =
        quantity > 0 ? originalTotal / quantity : currentPrice;

      await prisma.asset.upsert({
        where: { externalId: `pluggy-inv-${inv.id}` },
        update: {
          symbol: (inv.code || inv.number || inv.name).slice(0, 32).toUpperCase(),
          name: inv.name,
          assetClass: mapPluggyAssetClass(inv),
          institution,
          quantity: quantity.toFixed(8),
          averagePrice: Math.max(0, averagePrice).toFixed(4),
          currentPrice: Math.max(0, currentPrice).toFixed(4),
          currency: inv.currencyCode || "BRL",
          isLiquid: isLiquidPluggyInvestment(inv),
        },
        create: {
          externalId: `pluggy-inv-${inv.id}`,
          symbol: (inv.code || inv.number || inv.name).slice(0, 32).toUpperCase(),
          name: inv.name,
          assetClass: mapPluggyAssetClass(inv),
          institution,
          quantity: quantity.toFixed(8),
          averagePrice: Math.max(0, averagePrice).toFixed(4),
          currentPrice: Math.max(0, currentPrice).toFixed(4),
          currency: inv.currencyCode || "BRL",
          isLiquid: isLiquidPluggyInvestment(inv),
        },
      });
      assetsUpserted += 1;
    }

    itemsSynced += 1;
  }

  return {
    skipped: false,
    itemsSynced,
    accountsUpserted,
    transactionsUpserted,
    assetsUpserted,
  };
}
