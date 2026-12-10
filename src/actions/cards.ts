"use server";

import { AccountType } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAuthorizedUser } from "@/lib/auth-guard";
import { prisma } from "@/lib/prisma";

const updateCardBillingSchema = z.object({
  accountId: z.string().min(1),
  closingDay: z.number().int().min(1).max(31).nullable(),
  dueDay: z.number().int().min(1).max(31).nullable(),
  creditLimit: z.number().nonnegative().max(10_000_000).nullable(),
});

export async function updateCreditCardBillingAction(input: unknown) {
  await requireAuthorizedUser();
  const data = updateCardBillingSchema.parse(input);

  const account = await prisma.account.findUnique({
    where: { id: data.accountId },
    select: { id: true, type: true },
  });

  if (!account || account.type !== AccountType.CREDIT_CARD) {
    throw new Error("Cartão de crédito não encontrado.");
  }

  await prisma.account.update({
    where: { id: data.accountId },
    data: {
      closingDay: data.closingDay,
      dueDay: data.dueDay,
      creditLimit:
        data.creditLimit !== null ? data.creditLimit.toFixed(2) : null,
    },
  });

  revalidatePath("/gastos");
  revalidatePath("/");
  return { ok: true };
}
