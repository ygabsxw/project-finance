import { Prisma, type PrismaClient } from "@prisma/client";

export async function persistGoalWithLinks(db: PrismaClient, data: {
  id?: string;
  priorManualSavedAmount?: number;
  assetLinks: Array<{ assetId: string; allocationPct: number }>;
  payload: Prisma.FinancialGoalCreateInput;
}) {
  for (let attempt = 0; ; attempt++) {
    try {
      await db.$transaction(async (tx) => {
        const assetIds = data.assetLinks.map((link) => link.assetId);
        const [assets, used] = await Promise.all([
          tx.asset.count({ where: { id: { in: assetIds }, OR: [
            { closedAt: null },
            ...(data.id ? [{ goalLinks: { some: { goalId: data.id } } }] : []),
          ] } }),
          tx.goalAssetLink.groupBy({
            by: ["assetId"],
            where: { assetId: { in: assetIds }, goalId: data.id ? { not: data.id } : undefined },
            _sum: { allocationPct: true },
          }),
        ]);
        if (assets !== assetIds.length) {
          throw new Error("Um dos ativos selecionados já foi encerrado.");
        }
        const allocations = new Map(used.map((item) => [item.assetId, item._sum.allocationPct]));
        for (const link of data.assetLinks) {
          const total = new Prisma.Decimal(link.allocationPct).plus(allocations.get(link.assetId) ?? 0);
          if (total.greaterThan(100)) {
            throw new Error("O vínculo excede 100% do ativo. Confira a parcela disponível.");
          }
        }

        let goalId: string;
        if (data.id) {
          if (data.priorManualSavedAmount === undefined) {
            throw new Error("Atualize a meta e tente novamente.");
          }
          const updated = await tx.financialGoal.updateMany({
            where: { id: data.id, manualSavedAmount: data.priorManualSavedAmount.toFixed(2) },
            data: data.payload,
          });
          if (updated.count !== 1) {
            throw new Error("O valor guardado mudou. Atualize a meta antes de editar.");
          }
          goalId = data.id;
          await tx.goalAssetLink.deleteMany({ where: { goalId } });
        } else {
          const created = await tx.financialGoal.create({ data: data.payload, select: { id: true } });
          goalId = created.id;
        }

        if (data.assetLinks.length > 0) {
          await tx.goalAssetLink.createMany({
            data: data.assetLinks.map((link) => ({
              goalId,
              assetId: link.assetId,
              allocationPct: link.allocationPct.toFixed(2),
            })),
          });
        }
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      break;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) ||
          error.code !== "P2034" || attempt >= 2) throw error;
    }
  }
}

export async function persistGoalContribution(db: PrismaClient, id: string, amount: number, requestId: string) {
  const decimalAmount = new Prisma.Decimal(amount.toFixed(2));

  await db.$transaction(async (tx) => {
    const inserted = await tx.goalContribution.createMany({
      data: [{ id: requestId, goalId: id, amount: decimalAmount }],
      skipDuplicates: true,
    });
    if (inserted.count === 0) {
      const prior = await tx.goalContribution.findUnique({ where: { id: requestId } });
      if (!prior || prior.goalId !== id || !prior.amount.equals(decimalAmount)) {
        throw new Error("Este aporte já foi registrado com outros dados.");
      }
      return;
    }
    await tx.financialGoal.update({
      where: { id },
      data: { manualSavedAmount: { increment: decimalAmount } },
    });
  });
}
