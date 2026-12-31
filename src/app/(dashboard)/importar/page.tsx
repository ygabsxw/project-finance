import { requireAuthorizedUser } from "@/lib/auth-guard";
import { prisma } from "@/lib/prisma";
import { ImportForm } from "@/components/transactions/import-form";

export default async function ImportPage(){
  await requireAuthorizedUser();
  const accounts=await prisma.account.findMany({select:{id:true,name:true,currency:true},orderBy:{name:"asc"}});
  return <main className="mx-auto max-w-xl space-y-5 rounded-xl border bg-card p-5">
    <h1 className="text-xl font-semibold">Conferir extrato CSV ou OFX</h1>
    <ImportForm accounts={accounts}/>
  </main>;
}
