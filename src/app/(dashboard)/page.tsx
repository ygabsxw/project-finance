import { redirect } from "next/navigation";
import { LogOut, ShieldCheck } from "lucide-react";
import { signOutAction } from "@/actions/auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";

export const dynamic = "force-dynamic";

export default async function DashboardHomePage() {
  let userEmail = "";

  try {
    const user = await requireAuthorizedUser();
    userEmail = user.email ?? "";
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      redirect("/login");
    }
    throw error;
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl items-center justify-center px-4 py-12">
      <Card className="w-full">
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-emerald-600" />
              <CardTitle>Personal Finance & Wealth Hub</CardTitle>
            </div>
            <CardDescription>
              Fase 1 concluída: ambiente, segurança, Prisma e autenticação privada prontos.
            </CardDescription>
          </div>
          <Badge variant="secondary">Sessão Autorizada</Badge>
        </CardHeader>

        <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-sm text-muted-foreground">
            Autenticado como <span className="font-medium text-foreground">{userEmail}</span>
          </div>

          <form action={signOutAction}>
            <Button type="submit" variant="outline" size="sm">
              <LogOut className="mr-2 h-4 w-4" />
              Sair
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
