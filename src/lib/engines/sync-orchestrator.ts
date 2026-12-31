import { randomUUID } from "node:crypto";
import { generateMonthlyCfoInsight, runSilentLeakAudit } from "@/lib/ai/insights";
import { classifyUnknownTransactionsWithAi, type AiBatchClassifyResult } from "@/lib/engines/classifier";
import { allowsDailySnapshot, upsertDailyNetWorthSnapshot } from "@/lib/engines/snapshot";
import { syncBinanceAndCryptoPrices, type CryptoSyncSummary } from "@/lib/integrations/crypto";
import { refreshMarketQuotes } from "@/lib/integrations/market-data";
import { syncPluggy, type PluggyAccountAttempt, type PluggySyncSummary } from "@/lib/integrations/pluggy";
import { prisma } from "@/lib/prisma";

const LEASE_ID = "full-sync";
const LEASE_MS = 240_000;

export type SyncState = "SUCCESS" | "PARTIAL" | "FAILED" | "BUSY";
export type StageState = "DISABLED" | "SUCCESS" | "PARTIAL" | "FAILED" | "STALE";
export interface SyncStage {
  state: StageState;
  durationMs: number;
  observedAt?: string;
  pages?: number;
  missingPrices?: number;
  pendingRechecked?: number;
  pendingConfirmed?: number;
  pendingLookupFailed?: boolean;
  accounts?: PluggyAccountAttempt[];
  code?: string;
}

export type StageName = "pluggy" | "binance" | "cryptoQuotes" | "market" | "ai" | "snapshot" | "reports";
type Stages = Partial<Record<StageName, SyncStage>>;

export interface FullSyncSummary {
  id: string | null;
  ok: boolean;
  state: SyncState;
  syncedAt: string;
  pluggy: PluggySyncSummary;
  crypto: CryptoSyncSummary;
  market: { usdBrlRate: number | null; updatedAssets: number };
  rules: { processed: number; updated: number };
  aiClassification: AiBatchClassifyResult;
  stages: Stages;
  warnings: string[];
}

export async function acquireSyncLease(owner: string) {
  const rows = await prisma.$queryRaw<Array<{ owner: string }>>`
    INSERT INTO "SyncLease" ("id", "owner", "expiresAt")
    VALUES (${LEASE_ID}, ${owner}, CURRENT_TIMESTAMP + ${LEASE_MS} * INTERVAL '1 millisecond')
    ON CONFLICT ("id") DO UPDATE
    SET "owner" = EXCLUDED."owner", "expiresAt" = EXCLUDED."expiresAt"
    WHERE "SyncLease"."expiresAt" <= CURRENT_TIMESTAMP
    RETURNING "owner"
  `;
  return rows[0]?.owner === owner;
}

export async function releaseSyncLease(owner: string) {
  await prisma.syncLease.deleteMany({ where: { id: LEASE_ID, owner } });
}

export { allowsDailySnapshot };

function isDegraded(state: StageState) {
  return state === "PARTIAL" || state === "FAILED" || state === "STALE";
}

export async function runFullSync(): Promise<FullSyncSummary> {
  const owner = randomUUID();
  const startedAt = new Date();
  const summary: FullSyncSummary = {
    id: null, ok: false, state: "FAILED", syncedAt: startedAt.toISOString(),
    warnings: [], stages: {},
    pluggy: { skipped: true, itemsSynced: 0, accountsUpserted: 0, transactionsUpserted: 0, assetsUpserted: 0, failureCount: 0, pages: 0, missingPrices: 0, staleItems: 0, accounts: [] },
    crypto: { binanceSkipped: true, binanceState: "DISABLED", assetsSynced: 0, pricesUpdated: 0, missingPrices: 0, pages: 0, durationMs: 0 },
    market: { usdBrlRate: null, updatedAssets: 0 },
    // New imports are classified once. Historical rule changes require a reviewed batch.
    rules: { processed: 0, updated: 0 },
    aiClassification: { skipped: true, candidates: 0, updated: 0 },
  };

  if (!await acquireSyncLease(owner)) {
    summary.state = "BUSY";
    summary.warnings.push("Já há uma sincronização em andamento. Acompanhe o estado das fontes e tente novamente depois.");
    return summary;
  }

  let id: string | null = null;
  const addStage = (
    key: StageName,
    state: StageState,
    start: number,
    details: Omit<SyncStage, "state" | "durationMs"> = {},
  ) => {
    summary.stages[key] = { state, durationMs: Date.now() - start, ...details };
  };
  const saveProgress = async () => {
    if (Date.now() - startedAt.getTime() >= LEASE_MS - 30_000) throw new Error("SYNC_DEADLINE");
    if (id) await prisma.syncRun.update({ where: { id }, data: { stages: JSON.parse(JSON.stringify(summary.stages)) } });
  };

  try {
    // Recover the status of an interrupted process after its lease has expired.
    await prisma.syncRun.updateMany({
      where: { state: "RUNNING" },
      data: { state: "FAILED", finishedAt: startedAt },
    });
    const run = await prisma.syncRun.create({ data: { startedAt, state: "RUNNING", stages: {} } });
    summary.id = id = run.id;

    let start = Date.now();
    try {
      summary.pluggy = await syncPluggy();
      const result = summary.pluggy;
      const state = result.skipped ? "DISABLED" :
        (result.failureCount || result.missingPrices)
          ? (result.itemsSynced || result.accountsUpserted || result.assetsUpserted ? "PARTIAL" : "FAILED")
          : result.staleItems ? "STALE" : "SUCCESS";
      addStage("pluggy", state, start, {
        observedAt: result.observedAt, pages: result.pages, accounts: result.accounts,
        missingPrices: result.missingPrices,
        pendingRechecked: result.pendingRechecked,
        pendingConfirmed: result.pendingConfirmed,
        pendingLookupFailed: result.pendingLookupFailed,
        ...(isDegraded(state) ? { code: "BANK_DATA_INCOMPLETE" } : {}),
      });
      if (isDegraded(state)) summary.warnings.push("Open Finance tem dados parciais ou atrasados. Confira as conexões no Pluggy e sincronize novamente.");
      if (result.pendingLookupFailed) summary.warnings.push("O Pluggy não devolveu todos os lançamentos provisórios solicitados. Eles continuam em revisão.");
    } catch {
      addStage("pluggy", "FAILED", start, { code: "BANK_SYNC_FAILED" });
      summary.warnings.push("Falha na importação do Open Finance. As fontes seguintes continuam disponíveis.");
    }
    await saveProgress();

    start = Date.now();
    try {
      const result = await syncBinanceAndCryptoPrices();
      summary.crypto = result;
      const walletId = !result.binanceSkipped
        ? (await prisma.account.findUnique({ where: { externalId: "binance-wallet-main" }, select: { id: true } }))?.id
        : null;
      addStage("binance", result.binanceState, start, {
        observedAt: result.observedAt, pages: result.pages,
        code: result.inventoryErrors?.join(","),
        accounts: walletId ? [{
          accountId: walletId,
          state: result.binanceState === "SUCCESS" ? "SUCCESS" : "FAILED",
          observedAt: result.observedAt, pages: result.pages,
        }] : undefined,
      });
      addStage("cryptoQuotes", result.missingPrices ? "PARTIAL" : "SUCCESS", start, { missingPrices: result.missingPrices });
      if (isDegraded(result.binanceState)) summary.warnings.push("O inventário Binance está incompleto. As quantidades anteriores foram preservadas.");
      if (result.missingPrices) summary.warnings.push(`Sem cotação cripto confirmada para ${result.missingPrices} posição(ões).`);
    } catch {
      addStage("binance", "FAILED", start, { code: "CRYPTO_SYNC_FAILED" });
      addStage("cryptoQuotes", "FAILED", start, { code: "CRYPTO_QUOTES_FAILED" });
      summary.warnings.push("Falha ao sincronizar posições ou cotações de criptoativos.");
    }
    await saveProgress();

    let fxDate: Date | null = null;
    start = Date.now();
    try {
      const result = await refreshMarketQuotes();
      fxDate = result.fxDate;
      summary.market = { usdBrlRate: result.usdBrlRate, updatedAssets: result.updatedAssets };
      const missingFx = result.requiresFx && !result.usdBrlRate;
      const partial = result.failedSymbols.length > 0 || missingFx;
      addStage("market", partial ? "PARTIAL" : "SUCCESS", start, {
        observedAt: fxDate?.toISOString(),
        missingPrices: result.failedSymbols.length,
        ...(missingFx ? { code: "FX_UNAVAILABLE" } : {}),
      });
      if (missingFx) summary.warnings.push("Câmbio observado indisponível. Os valores em dólar exigem uma referência válida.");
      if (result.failedSymbols.length) summary.warnings.push(`Sem cotação recente para ${result.failedSymbols.length} ativo(s) de bolsa.`);
    } catch {
      addStage("market", "FAILED", start, { code: "MARKET_SYNC_FAILED" });
      summary.warnings.push("Falha ao consultar cotações de mercado.");
    }
    await saveProgress();

    start = Date.now();
    if (allowsDailySnapshot(summary.stages)) {
      try {
        const snapshot = await upsertDailyNetWorthSnapshot({
          date: new Date(),
          ...(summary.market.usdBrlRate && fxDate ? { usdBrlRate: summary.market.usdBrlRate, fxDate } : {}),
        });
        addStage("snapshot", "SUCCESS", start, { observedAt: snapshot.date.toISOString() });
      } catch {
        addStage("snapshot", "FAILED", start, { code: "SNAPSHOT_PENDING" });
        summary.warnings.push("O histórico patrimonial ficou pendente. Os registros importados foram preservados para a próxima tentativa.");
      }
    } else {
      addStage("snapshot", "PARTIAL", start, { code: "SOURCE_INCOMPLETE" });
      summary.warnings.push("O histórico patrimonial anterior foi preservado até que as fontes estejam completas.");
    }
    await saveProgress();

    start = Date.now();
    try {
      summary.aiClassification = await classifyUnknownTransactionsWithAi({ limit: 15 });
      const result = summary.aiClassification;
      const state = result.skipped ? (result.candidates ? "FAILED" : "DISABLED") : "SUCCESS";
      addStage("ai", state, start);
      if (state === "FAILED") summary.warnings.push("A classificação por IA não foi concluída. Os lançamentos continuam disponíveis para revisão.");
    } catch {
      addStage("ai", "FAILED", start, { code: "AI_CLASSIFICATION_FAILED" });
      summary.warnings.push("A classificação por IA falhou. Os lançamentos continuam disponíveis para revisão.");
    }

    start = Date.now();
    try {
      await Promise.all([
        generateMonthlyCfoInsight(),
        runSilentLeakAudit(),
      ]);
      addStage("reports", "SUCCESS", start);
    } catch {
      addStage("reports", "FAILED", start, { code: "REPORT_REFRESH_FAILED" });
      summary.warnings.push("Uma análise derivada ficou pendente e será tentada na próxima execução.");
    }

    summary.state = Object.values(summary.stages).some(({ state }) => isDegraded(state)) ? "PARTIAL" : "SUCCESS";
    summary.ok = summary.state === "SUCCESS";
    return summary;
  } catch {
    summary.state = "FAILED";
    summary.warnings.push("A execução foi interrompida. Confira o estado das fontes antes de tentar novamente.");
    return summary;
  } finally {
    const finishedAt = new Date();
    summary.syncedAt = finishedAt.toISOString();
    try {
      if (id) await prisma.syncRun.update({
        where: { id },
        data: { state: summary.state, finishedAt, stages: JSON.parse(JSON.stringify(summary.stages)) },
      });
    } finally {
      await releaseSyncLease(owner);
    }
  }
}
