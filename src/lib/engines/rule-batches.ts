import { createHash } from "node:crypto";
import { RecurrenceType } from "@prisma/client";
import { z } from "zod";
import { planRuleChanges, type ReprocessOptions } from "@/lib/engines/classifier";
import { prisma } from "@/lib/prisma";

export function rulePreviewFingerprint(changes: Awaited<ReturnType<typeof planRuleChanges>>["changes"]) {
  return createHash("sha256").update(JSON.stringify(changes.map(({id,updatedAt,before,after}) => ({id,updatedAt,before,after})))).digest("hex");
}

const fieldsSchema = z.object({
  category: z.string(),
  recurrenceType: z.nativeEnum(RecurrenceType),
  isRecurring: z.boolean(),
  isInternalTransfer: z.boolean(),
  explanation: z.string(),
  ruleId: z.string().nullable(),
});
const storedChangesSchema = z.object({
  id: z.string(),
  before: fieldsSchema,
  after: fieldsSchema,
  appliedUpdatedAt: z.string().datetime(),
}).array().max(2000);

export async function applyRuleBatch(options: ReprocessOptions, fingerprint: string) {
  return prisma.$transaction(async (db) => {
    const plan = await planRuleChanges(db, options);
    if (rulePreviewFingerprint(plan.changes) !== fingerprint) {
      throw new Error("Os lançamentos mudaram desde a prévia. Atualize a lista e revise as alterações.");
    }
    if (!plan.changes.length) return { count: 0 };

    const appliedAt = new Date();
    for (const row of plan.changes) {
      const result = await db.transaction.updateMany({
        where: { id: row.id, updatedAt: new Date(row.updatedAt) },
        data: { ...row.after, updatedAt: appliedAt },
      });
      if (!result.count) throw new Error("Os lançamentos mudaram durante a aplicação. Gere uma nova prévia.");
    }

    await db.ruleApplication.create({
      data: {
        ruleId: options.ruleId ?? null,
        changes: plan.changes.map((row) => ({
          id: row.id, before: { ...row.before }, after: { ...row.after }, appliedUpdatedAt: appliedAt.toISOString(),
        })),
      },
    });
    return { count: plan.changes.length };
  }, { timeout: 25_000 });
}

export async function undoRuleBatch(id: string) {
  return prisma.$transaction(async (db) => {
    const application = await db.ruleApplication.findUniqueOrThrow({ where: { id } });
    if (application.revertedAt) return { reverted: 0, preserved: 0 };

    const entries = storedChangesSchema.parse(application.changes);
    const marked = await db.ruleApplication.updateMany({
      where: { id, revertedAt: null },
      data: { revertedAt: new Date() },
    });
    if (!marked.count) return { reverted: 0, preserved: 0 };

    const beforeIds = [...new Set(entries.flatMap((entry) => entry.before.ruleId ? [entry.before.ruleId] : []))];
    const existingRules = await db.classificationRule.findMany({ where: { id: { in: beforeIds } }, select: { id: true } });
    const existingIds = new Set(existingRules.map((rule) => rule.id));
    let reverted = 0;
    for (const row of entries) {
      const result = await db.transaction.updateMany({
        where: { id: row.id, ...row.after, updatedAt: new Date(row.appliedUpdatedAt) },
        data: {
          ...row.before,
          ruleId: row.before.ruleId && existingIds.has(row.before.ruleId) ? row.before.ruleId : null,
        },
      });
      reverted += result.count;
    }
    return { reverted, preserved: entries.length - reverted };
  }, { timeout: 25_000 });
}
