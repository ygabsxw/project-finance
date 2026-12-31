"use server";

import { AccountOwnership, AccountType } from "@prisma/client";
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
  ownership: z.nativeEnum(AccountOwnership).optional(),
  monthlyAllowance: z.coerce
    .number()
    .nonnegative("A cota mensal não pode ser negativa.")
    .max(1_000_000)
    .nullable()
    .optional(),
});

const updateAccountProfileSchema = z.object({
  accountId: z.string().min(1, "Conta inválida."),
  ownership: z.nativeEnum(AccountOwnership),
  monthlyAllowance: z.coerce
    .number()
    .nonnegative("A cota mensal não pode ser negativa.")
    .max(1_000_000)
    .nullable(),
});

/**
 * Creates a manual account or updates the balance of an account without Open Finance
 * (e.g. Flash VA, Nomad, Revolut, Inter Global) and refreshes the daily net worth snapshot.
 */
export async function upsertManualAccountAction(input: unknown) {
  await requireAuthorizedUser();
  const data = upsertManualAccountSchema.parse(input);

  const allowanceStr =
    data.monthlyAllowance !== undefined && data.monthlyAllowance !== null
      ? data.monthlyAllowance.toFixed(2)
      : undefined;

  if (data.id) {
    await prisma.account.update({
      where: { id: data.id, AND: {externalId: null, currency: data.currency, type: data.type} },
      data: {
        name: data.name,
        institution: data.institution,
        type: data.type,
        balance: data.balance.toFixed(2),
        currency: data.currency,
        ...(data.ownership ? { ownership: data.ownership } : {}),
        ...(data.monthlyAllowance !== undefined
          ? { monthlyAllowance: allowanceStr ?? null }
          : {}),
        balanceObservedAt: new Date(),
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
        ownership: data.ownership ?? AccountOwnership.PERSONAL,
        monthlyAllowance: allowanceStr ?? null,
        balanceObservedAt: new Date(),
      },
    });
  }

  const snapshotPending = await upsertDailyNetWorthSnapshot().then(() => false, () => true);
  revalidatePath("/", "layout");

  return { ok: true, snapshotPending };
}

/**
 * Updates account ownership classification (PERSONAL / BENEFIT / THIRD_PARTY)
 * and optional monthly benefit allowance (e.g. VR/VA monthly quota).
 */
export async function updateAccountProfileAction(input: unknown) {
  await requireAuthorizedUser();
  const data = updateAccountProfileSchema.parse(input);

  await prisma.account.update({
    where: { id: data.accountId },
    data: {
      ownership: data.ownership,
      monthlyAllowance:
        data.monthlyAllowance !== null
          ? data.monthlyAllowance.toFixed(2)
          : null,
    },
  });

  revalidatePath("/");
  revalidatePath("/gastos");
  revalidatePath("/regras");
  revalidatePath("/transacoes");

  return { ok: true };
}
