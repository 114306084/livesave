import { timingSafeEqual } from "node:crypto";
import { configuredAnalysisWorker } from "@/server/configured-analysis-worker";
import { verifiedCronMinute } from "@/server/cron-auth";

export const runtime = "nodejs";
export const maxDuration = 75;

export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  const secret = process.env.WORKER_SECRET;
  if (!secret) return Response.json({ status: "unauthorized" }, { status: 401, headers });
  const cronSecret = process.env.WORKER_CRON_SECRET;
  const cronMinute = cronSecret && cronSecret !== secret && /^[A-Za-z0-9_-]{32,256}$/.test(cronSecret)
    ? verifiedCronMinute(request.headers, cronSecret) : null;
  const expected = Buffer.from(`Bearer ${secret}`);
  const received = Buffer.from(request.headers.get("authorization") ?? "");
  if (cronMinute === null && (received.length !== expected.length || !timingSafeEqual(received, expected))) {
    return Response.json({ status: "unauthorized" }, { status: 401, headers });
  }

  const run = configuredAnalysisWorker();
  if (!run) return Response.json({ status: "disabled" }, { status: 503, headers });

  try {
    return Response.json(await run(cronMinute ?? undefined), { headers });
  } catch {
    console.warn(JSON.stringify({ event: "analysis_worker_temporary_failure", trigger: cronMinute === null ? "manual" : "cron" }));
    return Response.json({ status: "unavailable" }, { status: 503, headers });
  }
}
