import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { fetchAssetHistory } from "@/lib/integrations/crypto-analysis";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  asset: z.enum(["BTC", "ETH", "SOL", "BNB", "XRP", "ADA", "USD", "EUR", "BRL"]),
  timeframe: z.enum(["1H", "1D", "7D", "1M", "1A", "MAX"]),
});

export async function GET(request: Request) {
  try {
    await requireAuthorizedUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({ error: "Auth error" }, { status: 500 });
  }

  const url = new URL(request.url);
  const parsed = querySchema.safeParse({
    asset: url.searchParams.get("asset"),
    timeframe: url.searchParams.get("timeframe"),
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Parâmetros inválidos." },
      { status: 400 },
    );
  }

  try {
    const history = await fetchAssetHistory(
      parsed.data.asset,
      parsed.data.timeframe,
    );
    return NextResponse.json(history, { status: 200 });
  } catch {
    return NextResponse.json(
      { error: "Não foi possível carregar o histórico do ativo." },
      { status: 502 },
    );
  }
}
