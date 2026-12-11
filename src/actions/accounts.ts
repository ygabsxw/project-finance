"use server";

import { AccountType } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAuthorizedUser } from "@/lib/auth-guard";
import { upsertDailyNetWorthSnapshot } from "@/lib/engines/snapshot";
import { prisma } from "@/lib/prisma";

const upsertManualAccountSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().trim().min(2, "Informe o nome da conta.").max(80),
  institution: z.string().trim().min(2, "Informe a instituição.").max(60),
  type: z.nativeEnum(AccountType),
  balance: z.coerce.number().finite("Saldo inválido."),
  currency: z.enum(["BRL", "USD"]).default("BRL"),
});

/**
 * Creates a manual account or updates the balance of an account without Open Finance
 * (e.g. Flash VA, Nomad, Revolut, Inter Global) and refreshes the daily net worth snapshot.
 */
export async function upsertManualAccountAction(input: unknown) {
  await requireAuthorizedUser();
  const data = upsertManualAccountSchema.parse(input);

  if (data.id) {
    await prisma.account.update({
      where: { id: data.id },
      data: {
        name: data.name,
        institution: data.institution,
        type: data.type,
        balance: data.balance.toFixed(2),
        currency: data.currency,
        lastSyncAt: new Date(),
      },
    });
  } else {
    await prisma.account.create({
      data: {
        name: data.name,
        institution: data.institution,
        type: data.type,
        balance: data.balance.toFixed(2),
        currency: data.currency,
        lastSyncAt: new Date(),
      },
    });
  }

  await upsertDailyNetWorthSnapshot();
  revalidatePath("/", "layout");

  return { ok: true };
}
