"use server";

import { revalidatePath } from "next/cache";
import { requireAuthorizedUser } from "@/lib/auth-guard";
import { runFullSync, type SyncState } from "@/lib/engines/sync-orchestrator";

export interface ManualSyncResult {
  ok: boolean;
  state: SyncState;
  processed: number;
  updated: number;
  syncedAt: string;
  warnings: string[];
}

/**
 * Triggers an authenticated manual full sync across configured connectors,
 * market quotes, classification rules, and daily snapshot.
 */
export async function triggerManualSyncAction(): Promise<ManualSyncResult> {
  await requireAuthorizedUser();

  const summary = await runFullSync();

  revalidatePath("/", "layout");

  return {
    ok: summary.ok,
    state: summary.state,
    processed: summary.rules.processed,
    updated:
      summary.rules.updated +
      summary.pluggy.transactionsUpserted +
      summary.market.updatedAssets +
      summary.crypto.pricesUpdated,
    syncedAt: summary.syncedAt,
    warnings: summary.warnings,
  };
}
