import { NextResponse } from "next/server";
import { verifyBearerToken } from "@/lib/auth-guard";
import { runFullSync } from "@/lib/engines/sync-orchestrator";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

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
    const status = summary.state === "SUCCESS" ? 200 : summary.state === "BUSY" ? 409 : 503;
    return NextResponse.json({
      id: summary.id,
      state: summary.state,
      finishedAt: summary.syncedAt,
      stages: Object.fromEntries(Object.entries(summary.stages).map(([source, stage]) =>
        [source, { state: stage.state, code: stage.code, durationMs: stage.durationMs }],
      )),
    }, { status });
  } catch {
    return NextResponse.json(
      { error: "Internal sync error" },
      { status: 500 },
    );
  }
}
