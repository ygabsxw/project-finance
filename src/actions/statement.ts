"use server";
import {requireAuthorizedUser} from "@/lib/auth-guard";
import {prisma} from "@/lib/prisma";
import {statementQuery, statementRow, statementSchema} from "@/lib/statement";

export async function exportStatement(input:unknown) {
  await requireAuthorizedUser();
  const query = await statementQuery(statementSchema.parse(input));
  return (await prisma.transaction.findMany(query)).map(statementRow);
}
