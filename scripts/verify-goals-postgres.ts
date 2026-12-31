import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { AssetClass, PrismaClient } from "@prisma/client";
import { persistGoalContribution, persistGoalWithLinks } from "../src/lib/goal-writes";

// Uses a caller-provided test connection and rolls back synthetic fixtures by removing them.
export async function verifyGoalsPostgres(db: PrismaClient) {
  const name = `test-goal-${randomUUID()}`;
  const payload = { name, targetAmount: "500", targetDate: new Date("2030-01-31"), manualSavedAmount: "0" };
  const asset = await db.asset.create({
    data: {
      symbol: "TEST", name, institution: "Synthetic", assetClass: AssetClass.CASH,
      quantity: "1", averagePrice: "100", currentPrice: "100",
    },
  });

  try {
    const competing = await Promise.allSettled([
      persistGoalWithLinks(db, { assetLinks: [{ assetId: asset.id, allocationPct: 70 }], payload }),
      persistGoalWithLinks(db, { assetLinks: [{ assetId: asset.id, allocationPct: 45 }], payload }),
    ]);
    assert.equal(competing.filter((result) => result.status === "fulfilled").length, 1);
    const [winner] = await db.financialGoal.findMany({ where: { name }, include: { assetLinks: true } });
    assert(winner);
    assert.equal(winner.assetLinks.length, 1);
    assert(Number(winner.assetLinks[0].allocationPct) <= 100);

    const request = randomUUID();
    await Promise.all([
      persistGoalContribution(db, winner.id, 1.57, request),
      persistGoalContribution(db, winner.id, 1.57, request),
      persistGoalContribution(db, winner.id, 1.01, randomUUID()),
    ]);
    const saved = await db.financialGoal.findUniqueOrThrow({ where: { id: winner.id } });
    assert.equal(saved.manualSavedAmount.toFixed(2), "2.58");
    assert.equal(await db.goalContribution.count({ where: { goalId: winner.id } }), 2);
    await assert.rejects(() => persistGoalContribution(db, winner.id, 9, request));
    await assert.rejects(() => persistGoalWithLinks(db, {
      id: winner.id, priorManualSavedAmount: 0, assetLinks: [], payload,
    }));
  } finally {
    const goalIds = (await db.financialGoal.findMany({ where: { name }, select: { id: true } })).map((row) => row.id);
    await db.goalContribution.deleteMany({ where: { goalId: { in: goalIds } } });
    await db.financialGoal.deleteMany({ where: { id: { in: goalIds } } });
    await db.asset.delete({ where: { id: asset.id } });
  }
}
