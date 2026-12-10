import { NextResponse } from "next/server";
import { verifyBearerToken } from "@/lib/auth-guard";
import { runFullSync } from "@/lib/engines/sync-orchestrator";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const authHeader = request.headers.get("authorization");
  const isValid = verifyBearerToken(authHeader, process.env.CRON_SECRET);

  if (!isValid) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401 },
    );
  }

  try {
    const summary = await runFullSync();
    return NextResponse.json(summary, { status: 200 });
  } catch {
    return NextResponse.json(
      { error: "Internal sync error" },
      { status: 500 },
    );
  }
}
