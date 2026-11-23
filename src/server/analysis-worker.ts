import "server-only";
import { createClient } from "@supabase/supabase-js";
import { AnalysisFailure, type AnalysisProvider } from "./ai/provider";
import { verifyScreenshot } from "./screenshot";

type Claim = { id: string; user_id: string; image_id: string; lease_token: string };

export async function runAnalysisWorker(
  config: { url: string; serviceKey: string; minimumInterval: number },
  provider: AnalysisProvider,
  cronMinute?: number,
) {
  const db = createClient(config.url, config.serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(10_000) }),
    },
  });
  if (cronMinute !== undefined) {
    const consumed = await db.rpc("consume_analysis_cron_tick", { request_minute: cronMinute });
    if (consumed.error) throw new Error("Cron replay guard unavailable");
    if (!consumed.data) return { status: "duplicate_tick" };
  }
  const claim = await db.rpc("claim_next_analysis", { minimum_interval: config.minimumInterval });
  if (claim.error) throw new Error("Worker claim unavailable");
  const job = (claim.data as Claim[] | null)?.[0];
  if (!job) return { status: "idle" };

  const lease = { job_id: job.id, token: job.lease_token };
  const result = await extract(job);
  if (result instanceof AnalysisFailure) {
    const { data, error } = result.code === "provider_rate_limited"
      ? await db.rpc("defer_analysis_for_quota", { ...lease, delay_seconds: result.retryAfterSeconds })
      : await db.rpc("finish_analysis_job", { ...lease, output: null, failure_code: result.code });
    if (error) throw new Error("Worker retry update unavailable");
    return {
      status: !data ? "lease_expired" : result.code === "provider_rate_limited" ? "paused" : "failure_recorded",
      failure: { code: result.code, ...result.diagnostic },
    };
  }

  const { data, error } = await db.rpc("complete_analysis_with_draft", { ...lease, output: result });
  if (error) throw new Error("Worker completion unavailable");
  return { status: data ? "draft_created" : "lease_expired" };

  async function extract(job: Claim) {
    try {
      const { data, error } = await db.storage.from("screenshots").download(`${job.user_id}/${job.image_id}`);
      if (error || !data) return new AnalysisFailure("image_unavailable");
      const image = await verifyScreenshot(data);
      if (!image) return new AnalysisFailure("image_unavailable");
      return provider.extract(image).catch((cause: unknown) =>
        cause instanceof AnalysisFailure ? cause : new AnalysisFailure("provider_unavailable"));
    } catch {
      return new AnalysisFailure("provider_unavailable");
    }
  }
}
