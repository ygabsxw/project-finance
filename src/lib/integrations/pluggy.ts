import { AccountType, AssetClass, Prisma, TransactionType } from "@prisma/client";
import { PluggyClient } from "pluggy-sdk";
import { z } from "zod";
import { classifyTransaction, type ClassificationRuleInput, normalizeText } from "@/lib/engines/classifier";
import { deadlineReader, readCursorPages, readNumberedPages } from "@/lib/integrations/pagination";
import { prisma } from "@/lib/prisma";

const DAY = 24 * 60 * 60 * 1000;
const amount = z.number().finite().min(-99_999_999_999).max(99_999_999_999);
const currency = z.string().regex(/^[A-Z]{3}$/);
const date = z.union([z.date(), z.string().date(), z.string().datetime({ offset: true })])
  .transform((value) => new Date(value));
const itemSchema = z.object({
  status: z.string(),
  lastUpdatedAt: date.nullish(),
  connector: z.object({ name: z.string().nullish() }).nullish(),
});
const accountSchema = z.object({
  id: z.string().min(1),
  itemId: z.string().min(1),
  name: z.string().min(1),
  marketingName: z.string().nullish(),
  type: z.enum(["BANK", "CREDIT"]),
  balance: amount,
  currencyCode: currency,
  updatedAt: date.nullish(),
  creditData: z.object({
    creditLimit: amount.nonnegative().nullish(),
    balanceCloseDate: date.nullish(),
    balanceDueDate: date.nullish(),
  }).nullish(),
});
const transactionSchema = z.object({
  id: z.string().min(1),
  accountId: z.string().min(1),
  date,
  type: z.enum(["CREDIT", "DEBIT"]),
  amount,
  amountInAccountCurrency: amount.nullish(),
  currencyCode: currency.nullish(),
  description: z.string(),
  descriptionRaw: z.string().nullish(),
  category: z.string().nullish(),
  status: z.enum(["PENDING", "POSTED"]).optional(),
  operationType: z.string().nullish(),
  providerCode: z.string().nullish(),
  merchant: z.object({ name: z.string().nullish() }).nullish(),
});
const investmentSchema = z.object({
  id: z.string().min(1),
  itemId: z.string().min(1),
  type: z.string(),
  subtype: z.string().nullish(),
  status: z.string().nullish(),
  name: z.string().min(1),
  code: z.string().nullish(),
  number: z.string().nullish(),
  amountWithdrawal: amount.nullish(),
  currencyCode: currency.nullish(),
  date: date.nullish(),
  balance: amount.nonnegative().nullish(),
  quantity: z.number().finite().nonnegative().max(9_999_999_999).nullish(),
  amountOriginal: amount.nonnegative().nullish(),
});
type Investment = z.infer<typeof investmentSchema>;
type PluggyTransaction = z.infer<typeof transactionSchema>;

export interface PluggyAccountAttempt {
  accountId: string;
  state: "SUCCESS" | "FAILED";
  observedAt?: string;
  pages?: number;
}

export interface PluggySyncSummary {
  skipped: boolean;
  itemsSynced: number;
  accountsUpserted: number;
  transactionsUpserted: number;
  assetsUpserted: number;
  failureCount: number;
  pages: number;
  missingPrices: number;
  staleItems: number;
  observedAt?: string;
  accounts: PluggyAccountAttempt[];
  pendingRechecked?: number;
  pendingConfirmed?: number;
  pendingLookupFailed?: boolean;
}

// SDK v0.98 wraps the first account page. The same authenticated client can
// call the documented page and pageSize query parameters on /accounts.
class PagedPluggyClient extends PluggyClient {
  fetchAccountsPage(itemId: string, page: number) {
    return this.createGetRequest<unknown>("accounts", { itemId, page, pageSize: 500 });
  }
}

function resolveInstitutionName(connector: string | null | undefined, names: string[]): string {
  const fallback = connector?.trim() || "Open Finance";
  if (normalizeText(fallback) !== "meupluggy") return fallback;
  const normalized = normalizeText(names.join(" "));
  const namesByPattern = [
    [/itau/, "Itaú"],
    [/inter/, "Inter"],
    [/\bxp\b/, "XP"],
    [/nubank/, "Nubank"],
    [/bradesco/, "Bradesco"],
    [/santander/, "Santander"],
    [/banco do brasil|\bbb\b/, "Banco do Brasil"],
    [/caixa/, "Caixa"],
    [/\bbtg\b/, "BTG Pactual"],
  ] as const;
  return namesByPattern.find(([pattern]) => pattern.test(normalized))?.[1] ?? fallback;
}

function assetClass(investment: Investment): AssetClass {
  if (investment.subtype === "REAL_ESTATE_FUND") return AssetClass.FII;
  if (investment.subtype === "BDR" || investment.subtype === "OFFSHORE_FUND") return AssetClass.US_STOCK;
  if (investment.type === "EQUITY" || investment.type === "ETF") return AssetClass.BR_STOCK;
  return AssetClass.FIXED_INCOME;
}

export function pluggyMonetaryValues(tx: Pick<PluggyTransaction, "amount" | "amountInAccountCurrency" | "currencyCode">, accountCurrency: string) {
  const originalAmount = new Prisma.Decimal(tx.amount).abs();
  const settledAmount = tx.amountInAccountCurrency != null
    ? new Prisma.Decimal(tx.amountInAccountCurrency).abs()
    : tx.currencyCode === accountCurrency ? originalAmount : null;
  return {
    amount: (settledAmount ?? originalAmount).toFixed(2, Prisma.Decimal.ROUND_HALF_UP),
    originalAmount: originalAmount.toFixed(2, Prisma.Decimal.ROUND_HALF_UP),
    originalCurrency: tx.currencyCode ?? null,
    settledAmount: settledAmount?.toFixed(2, Prisma.Decimal.ROUND_HALF_UP) ?? null,
    accountCurrency,
  };
}

export async function persistPluggyTransactions(
  db: Prisma.TransactionClient,
  records: PluggyTransaction[],
  account: { id: string; currency: string; institution: string },
  rules: ClassificationRuleInput[],
  fxRates: ReadonlyMap<number, { rate: number; date: Date } | null>,
  confirmationOnly = false,
) {
  let changed = 0;
  for (let offset = 0; offset < records.length; offset += 300) {
    const page = records.slice(offset, offset + 300);
    const existing = await db.transaction.findMany({
      where: { externalId: { in: page.map((row) => `pluggy-tx-${row.id}`) } },
    });
    const previousById = new Map(existing.map((row) => [row.externalId, row]));
    const newRows: Prisma.TransactionCreateManyInput[] = [];

    for (const tx of page) {
      const externalId = `pluggy-tx-${tx.id}`;
      const previous = previousById.get(externalId);
      if (confirmationOnly && (tx.status !== "POSTED" ||
          previous?.reconciliation !== "PENDING" || previous.accountId !== account.id)) continue;
      const rawDescription = tx.descriptionRaw?.trim() || tx.description;
      const verifiedInvoice = tx.providerCode === "PAGAMENTO_FATURA" || tx.operationType === "PAGAMENTO_FATURA";
      const description = tx.merchant?.name?.trim() || tx.description;
      const type = tx.type === "CREDIT" ? TransactionType.INCOME : TransactionType.EXPENSE;
      const received = pluggyMonetaryValues(tx, account.currency);
      const preserveSettlement = previous?.manualFields.includes("settledAmount");
      const preserveCurrency = previous?.manualFields.includes("accountCurrency");
      const preserveFx = previous?.manualFields.includes("fxRate");
      const money = {
        ...received,
        ...(preserveSettlement && previous
          ? { amount: (previous.settledAmount ?? previous.amount).toFixed(2), settledAmount: previous.settledAmount?.toFixed(2) ?? null }
          : {}),
        ...(preserveCurrency && previous ? { accountCurrency: previous.accountCurrency } : {}),
      };
      const bankStatus = tx.status === "PENDING" ||
        (tx.status === undefined && previous?.reconciliation === "PENDING") ? "PENDING" : "CONFIRMED";
      const timelessRate = previous?.accountCurrency === money.accountCurrency ? previous.fxRate : null;
      const fx = money.accountCurrency === "USD" && !preserveFx && !timelessRate
        ? fxRates.get(Math.floor(tx.date.getTime() / DAY) * DAY)
        : null;

      const facts = {
        ...money,
        ...(fx ? { fxRate: fx.rate, fxDate: fx.date, fxSource: "HISTORICAL_REFERENCE" } : {}),
        accountId: account.id,
        date: tx.date,
        type,
        rawDescription,
      };

      if (previous) {
        const settlement = money.settledAmount;
        const decimalsChanged =
          !previous.amount.eq(money.amount) ||
          !previous.originalAmount?.eq(money.originalAmount) ||
          (settlement === null ? previous.settledAmount !== null : !previous.settledAmount?.eq(settlement));
        const skipStatusUpdate = previous.reconciliation === "HIDDEN" || previous.reconciliation === "MATCHED";
        if (!fx && !decimalsChanged && previous.accountId === account.id && previous.type === type &&
            previous.source === "PLUGGY" && previous.date.getTime() === tx.date.getTime() &&
            previous.rawDescription === rawDescription && previous.originalCurrency === money.originalCurrency &&
            previous.accountCurrency === money.accountCurrency && (skipStatusUpdate || previous.reconciliation === bankStatus)) continue;

        // A known monetary correction can change the original record. Existing
        // user classification and decisions stay on that same stable event ID.
        const updated = await db.transaction.updateMany({
          where: { id: previous.id, updatedAt: previous.updatedAt },
          data: {
            ...facts,
            source: "PLUGGY",
            ...(skipStatusUpdate ? {} : { reconciliation: bankStatus }),
            ...(previous.source === "LEGACY" ? {
              manualFields: [...new Set([...previous.manualFields, "description", "category", "recurrenceType", "explanation", "isInternalTransfer"])],
            } : {}),
            ...(!preserveFx && previous.accountCurrency && previous.accountCurrency !== money.accountCurrency && !fx
              ? { fxRate: null, fxDate: null, fxSource: null }
              : {}),
          },
        });
        if (!updated.count) throw new Error("CONCURRENT_TRANSACTION_EDIT");
        changed += updated.count;
        continue;
      }

      const classified = classifyTransaction({
        accountId: account.id,
        institution: account.institution,
        date: tx.date,
        amount: money.amount,
        type,
        description,
        rawDescription: verifiedInvoice ? `PAGAMENTO FATURA ${rawDescription}` : rawDescription,
        suggestedCategory: tx.category,
      }, rules);
      newRows.push({
        ...facts,
        ...classified,
        externalId,
        source: "PLUGGY",
        reconciliation: bankStatus,
        description,
      });
    }

    if (newRows.length) {
      changed += (await db.transaction.createMany({ data: newRows, skipDuplicates: true })).count;
    }
  }
  return changed;
}

export async function readPendingPluggyTransactions(
  accountId: string,
  ids: string[],
  request: (ids: string[], after?: string) => Promise<unknown>,
) {
  const records: PluggyTransaction[] = [];
  let pages = 0;
  let failed = false;
  for (let offset = 0; offset < ids.length; offset += 50) {
    const batch = ids.slice(offset, offset + 50);
    const requested = new Set(batch);
    try {
      const result = await readCursorPages((after) => request(batch, after), transactionSchema, (row) => row.id);
      if (result.records.some((row) => row.accountId !== accountId || !requested.has(row.id))) {
        throw new Error("PENDING_TRANSACTION_MISMATCH");
      }
      pages += result.pages;
      records.push(...result.records);
    } catch {
      failed = true;
    }
  }
  return { records, pages, failed };
}

async function loadHistoricalFx(records: PluggyTransaction[], accountCurrency: string) {
  const rates = new Map<number, { rate: number; date: Date } | null>();
  if (accountCurrency !== "USD") return rates;
  const days = new Set(records.map((tx) => Math.floor(tx.date.getTime() / DAY) * DAY));
  // Use observations preceding the day. Date-only statements have no known intraday time.
  const snapshots = days.size ? await prisma.netWorthSnapshot.findMany({
    where: { fxDate: { not: null, lte: new Date(Math.max(...days)), gte: new Date(Math.min(...days) - 4 * DAY) } },
    select: { fxDate: true, usdBrlRate: true },
    orderBy: [{ fxDate: "asc" }, { date: "asc" }],
  }) : [];
  let index = 0;
  let last: typeof snapshots[number] | undefined;
  for (const day of [...days].sort((a, b) => a - b)) {
    while (index < snapshots.length && (snapshots[index].fxDate?.getTime() ?? Infinity) <= day) {
      const candidate = snapshots[index++];
      if (candidate.usdBrlRate?.gt(0)) last = candidate;
    }
    const date = last?.fxDate;
    const rate = last?.usdBrlRate;
    rates.set(day, date && rate && day - date.getTime() < 4 * DAY ? { rate: rate.toNumber(), date } : null);
  }
  return rates;
}

export async function persistPluggyInventory(
  records: Investment[],
  itemId: string,
  institution: string,
  observedAt: Date,
  allowAbsenceClosure: boolean,
) {
  return prisma.$transaction(async (db) => {
    const observed: string[] = [];
    let count = 0;
    let missingPrices = 0;
    for (const row of records) {
      const externalId = `pluggy-inv-${row.id}`;
      observed.push(externalId);
      if (row.status === "TOTAL_WITHDRAWAL") {
        count += (await db.asset.updateMany({
          where: { externalId, closedAt: null },
          data: { quantity: 0, closedAt: row.date ?? observedAt, sourceItemId: itemId },
        })).count;
        continue;
      }

      if (!row.currencyCode || row.balance == null || row.quantity === 0 || row.balance === 0) {
        missingPrices++;
        continue;
      }
      const quantity = row.quantity ?? 1;
      const price = new Prisma.Decimal(row.balance).div(quantity);
      const cost = row.amountOriginal != null && row.amountOriginal > 0
        ? new Prisma.Decimal(row.amountOriginal).div(quantity).toFixed(4)
        : null;

      const data = {
        symbol: (row.code || row.number || row.name).slice(0, 32).toUpperCase(),
        name: row.name,
        assetClass: assetClass(row),
        institution,
        sourceItemId: itemId,
        quantity: quantity.toFixed(8),
        currentPrice: price.toFixed(4),
        currency: row.currencyCode,
        priceAt: row.date ?? null,
        isLiquid: row.type === "FIXED_INCOME" && (row.amountWithdrawal ?? 0) > 0,
        closedAt: null,
      };
      await db.asset.upsert({
        where: { externalId },
        update: {
          ...data,
          ...(cost !== null ? { averagePrice: cost, costCurrency: row.currencyCode, costKnown: true } : {}),
        },
        create: {
          ...data,
          externalId,
          averagePrice: cost ?? "0.0000",
          costCurrency: cost !== null ? row.currencyCode : null,
          costKnown: cost !== null,
        },
      });
      count++;
    }

    // A complete inventory for a fresh, successful item can close positions
    // previously attributed to that same item. Unknown legacy ownership is preserved.
    if (missingPrices === 0 && allowAbsenceClosure) {
      count += (await db.asset.updateMany({
        where: { sourceItemId: itemId, externalId: { startsWith: "pluggy-inv-", notIn: observed }, closedAt: null },
        data: { quantity: 0, closedAt: observedAt },
      })).count;
    }
    return { count, missingPrices };
  }, { timeout: 20_000 });
}

export async function syncPluggy(): Promise<PluggySyncSummary> {
  const clientId = process.env.PLUGGY_CLIENT_ID?.trim();
  const clientSecret = process.env.PLUGGY_CLIENT_SECRET?.trim();
  const itemIds = [...new Set((process.env.PLUGGY_ITEM_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean))];
  const configured = Boolean(clientId && clientSecret && itemIds.length);
  const summary: PluggySyncSummary = {
    skipped: !configured, itemsSynced: 0, accountsUpserted: 0, transactionsUpserted: 0,
    assetsUpserted: 0, failureCount: 0, pages: 0, missingPrices: 0, staleItems: 0, accounts: [],
  };
  if (!clientId || !clientSecret || !itemIds.length) return summary;

  const client = new PagedPluggyClient({ clientId, clientSecret });
  const deadline = Date.now() + 60_000;
  const read = deadlineReader(deadline);
  const rules = await prisma.classificationRule.findMany({
    where: { isActive: true },
    orderBy: [{ priority: "desc" }, { id: "asc" }],
  });

  for (const itemId of itemIds) {
    const before = summary.failureCount;
    try {
      const item = itemSchema.parse(await read(() => client.fetchItem(itemId)));
      const observedAt = item.lastUpdatedAt;
      if (item.status !== "UPDATED" || !observedAt || observedAt.getTime() > Date.now() + 60_000) {
        summary.failureCount++;
        continue;
      }
      const stale = Date.now() - observedAt.getTime() >= 3 * DAY;
      if (stale) summary.staleItems++;
      if (!summary.observedAt || observedAt.getTime() < new Date(summary.observedAt).getTime()) {
        summary.observedAt = observedAt.toISOString();
      }
      let institution = resolveInstitutionName(item.connector?.name, []);
      try {
        const accounts = await readNumberedPages((page) => read(() => client.fetchAccountsPage(itemId, page)), accountSchema, (row) => row.id);
        summary.pages += accounts.pages;
        if (accounts.records.some((account) => account.itemId !== itemId)) throw new Error("ACCOUNT_ITEM_MISMATCH");
        institution = resolveInstitutionName(item.connector?.name, accounts.records.map((row) => `${row.name} ${row.marketingName ?? ""}`));

        for (const account of accounts.records) {
          const externalId = `pluggy-acc-${account.id}`;
          const existing = await prisma.account.findUnique({ where: { externalId } });
          try {
            // First import covers 90 days. Repeated pulls revisit a short overlap and
            // page to completion, including corrections inside the selected interval.
            const previous = existing?.lastSyncAt;
            const lookback = new Date(Date.now() - 90 * DAY);
            const dateFrom = (previous
              ? new Date(Math.max(lookback.getTime(), Math.min(previous.getTime(), Date.now()) - 14 * DAY))
              : lookback).toISOString().slice(0, 10);
            const transactions = await readCursorPages(
              (after) => read(() => client.fetchTransactionsCursor(account.id, { dateFrom, after })),
              transactionSchema,
              (row) => row.id,
            );
            summary.pages += transactions.pages;
            if (transactions.records.some((row) => row.accountId !== account.id)) throw new Error("TRANSACTION_ACCOUNT_MISMATCH");
            const pending = existing ? await prisma.transaction.findMany({
              where: { accountId: existing.id, externalId: { startsWith: "pluggy-tx-" },
                reconciliation: "PENDING", source: { in: ["PLUGGY", "LEGACY"] } },
              select: { externalId: true },
            }) : [];
            const ids = pending.map(({ externalId: id }) => id?.slice("pluggy-tx-".length))
              .filter((id): id is string => z.string().uuid().safeParse(id).success);
            const recheck = await readPendingPluggyTransactions(account.id, ids,
              (batch, after) => read(() => client.fetchTransactionsCursor(account.id, { ids: batch, after })));
            if (ids.length) {
              summary.pages += recheck.pages;
              summary.pendingRechecked = (summary.pendingRechecked ?? 0) + recheck.records.length;
            }
            if (recheck.failed || recheck.records.length < ids.length || ids.length < pending.length) {
              summary.pendingLookupFailed = true;
            }
            const posted = recheck.records.filter((row) => row.status === "POSTED");
            const postedIds = new Set(posted.map((row) => row.id));
            const recent = transactions.records.filter((row) => !postedIds.has(row.id));
            const fx = await loadHistoricalFx([...recent, ...posted], account.currencyCode);
            const result = await prisma.$transaction(async (db) => {
              const payload = {
                name: account.marketingName?.trim() || account.name,
                institution,
                type: account.type === "CREDIT" ? AccountType.CREDIT_CARD : AccountType.CHECKING,
                // Pluggy BANK: negative is overdraft. Pluggy CREDIT: positive is
                // amount owed, negative is a credit from overpayment.
                balance: account.balance.toFixed(2),
                currency: account.currencyCode,
                creditLimit: account.creditData?.creditLimit ?? null,
                closingDay: account.creditData?.balanceCloseDate?.getUTCDate() ?? null,
                dueDay: account.creditData?.balanceDueDate?.getUTCDate() ?? null,
                balanceObservedAt: account.updatedAt ?? observedAt,
                lastSyncAt: new Date(),
              };
              const accountRecord = await db.account.upsert({
                where: { externalId },
                create: { externalId, ...payload },
                update: payload,
              });

              const count = await persistPluggyTransactions(db, recent, accountRecord, rules, fx);
              const confirmed = await persistPluggyTransactions(db, posted, accountRecord, rules, fx, true);
              return { id: accountRecord.id, count: count + confirmed, confirmed, observation: payload.balanceObservedAt };
            }, { timeout: 25_000 });
            summary.accountsUpserted++;
            summary.transactionsUpserted += result.count;
            if (ids.length) summary.pendingConfirmed = (summary.pendingConfirmed ?? 0) + result.confirmed;
            summary.accounts.push({ accountId: result.id, state: "SUCCESS", pages: transactions.pages + recheck.pages, observedAt: result.observation.toISOString() });
          } catch {
            summary.failureCount++;
            if (existing) summary.accounts.push({ accountId: existing.id, state: "FAILED" });
          }
        }
      } catch {
        summary.failureCount++;
      }

      try {
        const inventory = await readNumberedPages(
          (page) => read(() => client.fetchInvestments(itemId, undefined, { page, pageSize: 500 })),
          investmentSchema,
          (row) => row.id,
        );
        summary.pages += inventory.pages;
        if (inventory.records.some((row) => row.itemId !== itemId)) throw new Error("INVESTMENT_ITEM_MISMATCH");
        const active = await persistPluggyInventory(inventory.records, itemId, institution, observedAt, !stale);
        summary.assetsUpserted += active.count;
        summary.missingPrices += active.missingPrices;
      } catch {
        summary.failureCount++;
      }
      if (summary.failureCount === before) summary.itemsSynced++;
    } catch {
      summary.failureCount++;
    }
  }

  // Rows imported before item attribution may still represent real property.
  // Preserve them and report incomplete coverage until independently reviewed.
  const unverified = await prisma.asset.count({
    where: { externalId: { startsWith: "pluggy-inv-" }, sourceItemId: null, closedAt: null, quantity: { gt: 0 } },
  });
  summary.missingPrices += unverified;
  return summary;
}
