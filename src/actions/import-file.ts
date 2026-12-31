"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAuthorizedUser } from "@/lib/auth-guard";
import { processFile } from "@/lib/import-file";

export async function importFile(input:unknown,confirm:unknown){
  await requireAuthorizedUser();
  const commit=z.boolean().parse(confirm);
  try {
    const rows=await processFile(input,commit);
    if(commit)revalidatePath("/","layout");
    return {rows};
  }catch{
    return {error:"Não foi possível validar o extrato. Confira formato, datas, identidade, valores e moeda da conta."};
  }
}
