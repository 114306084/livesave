import { timingSafeEqual } from "node:crypto";
import { configuredAnalysisWorker } from "@/server/configured-analysis-worker";

export const runtime = "nodejs";
export const maxDuration = 75;

export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  const expected = Buffer.from(`Bearer ${process.env.WORKER_SECRET ?? ""}`);
  const received = Buffer.from(request.headers.get("authorization") ?? "");
  if (!process.env.WORKER_SECRET || received.length !== expected.length || !timingSafeEqual(received, expected)) {
    return Response.json({ status: "unauthorized" }, { status: 401, headers });
  }

  const run = configuredAnalysisWorker();
  if (!run) return Response.json({ status: "disabled" }, { status: 503, headers });

  try {
    return Response.json(await run(), { headers });
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503, headers });
  }
}
