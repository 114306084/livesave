import { timingSafeEqual } from "node:crypto";
import { GeminiFreeProvider } from "@/server/ai/gemini";
import { verifiedCronMinute } from "@/server/cron-auth";
import { runAnalysisWorker } from "@/server/analysis-worker";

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

  const { GEMINI_API_KEY, GEMINI_FREE_PROJECT_CONFIRMED, SUPABASE_SERVICE_ROLE_KEY, NEXT_PUBLIC_SUPABASE_URL } = process.env;
  if (GEMINI_FREE_PROJECT_CONFIRMED !== "true" || !GEMINI_API_KEY || !SUPABASE_SERVICE_ROLE_KEY || !NEXT_PUBLIC_SUPABASE_URL) {
    return Response.json({ status: "disabled" }, { status: 503, headers });
  }

  const configuredInterval = Number(process.env.GEMINI_MIN_INTERVAL_SECONDS ?? "15");
  const minimumInterval = Number.isInteger(configuredInterval) ? Math.min(3600, Math.max(10, configuredInterval)) : 15;
  try {
    const result = await runAnalysisWorker({
      url: NEXT_PUBLIC_SUPABASE_URL, serviceKey: SUPABASE_SERVICE_ROLE_KEY, minimumInterval,
    }, new GeminiFreeProvider(GEMINI_API_KEY), cronMinute ?? undefined);
    return Response.json(result, { headers });
  } catch {
    console.warn(JSON.stringify({ event: "analysis_worker_temporary_failure", trigger: cronMinute === null ? "manual" : "cron" }));
    return Response.json({ status: "unavailable" }, { status: 503, headers });
  }
}
