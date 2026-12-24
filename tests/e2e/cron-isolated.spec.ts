import { createHmac, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

test.skip(process.env.LIVESAVE_VERIFY_LOCAL_CRON !== "1", "Requires an empty disposable Supabase project");

test("actual cron HTTP requests reserve one minute, reject replays and resume at the boundary", async ({ request, baseURL }) => {
  const url = process.env.LIVESAVE_TEST_SUPABASE_URL;
  const apiKey = process.env.LIVESAVE_TEST_SUPABASE_PUBLISHABLE_KEY;
  const serviceKey = process.env.LIVESAVE_TEST_SUPABASE_SERVICE_ROLE_KEY;
  const secret = process.env.WORKER_CRON_SECRET;
  if (!url || !apiKey || !serviceKey || !secret || !baseURL ||
      ![url, baseURL].every((value) => new URL(value).origin === value && new URL(value).hostname === "127.0.0.1") ||
      process.env.GEMINI_API_KEY !== "isolated-empty-queue-no-provider-call") {
    throw new Error("Disposable loopback worker configuration is required");
  }
  const db = createClient(url, serviceKey, { auth: { persistSession: false } });
  const queue = await db.from("analysis_jobs").select("id", { count: "exact", head: true }).in("state", ["queued", "running", "retry_wait"]);
  expect(queue.error).toBeNull();
  expect(queue.count).toBe(0);

  const anonymous = createClient(url, apiKey, { auth: { persistSession: false } });
  expect((await anonymous.rpc("consume_analysis_cron_tick", { request_minute: 1 })).error).not.toBeNull();
  const email = `cron-${randomUUID()}@example.com`;
  const password = randomUUID();
  expect((await db.auth.admin.createUser({ email, password, email_confirm: true })).error).toBeNull();
  const signedIn = await anonymous.auth.signInWithPassword({ email, password });
  expect(signedIn.error).toBeNull();
  expect((await anonymous.rpc("consume_analysis_cron_tick", { request_minute: 1 })).error).not.toBeNull();

  const startOfMinute = Math.floor(Date.now() / 60_000) * 60;
  const post = (timestamp: number, signingKey = secret) => request.post("/api/worker/analysis", { headers: {
    "x-livesave-cron-time": String(timestamp),
    "x-livesave-cron-signature": createHmac("sha256", signingKey)
      .update(`livesave-analysis-cron-v1:${timestamp}`).digest("hex"),
  }});
  const now = Math.floor(Date.now() / 1000);
  expect((await post(now, "previous-rotated-key")).status()).toBe(401);
  expect((await post(now - 71)).status()).toBe(401);
  expect((await post(now + 30)).status()).toBe(401);

  const [left, right] = await Promise.all([post(startOfMinute - 1), post(startOfMinute - 1)]);
  expect([left.status(), right.status()]).toEqual([200, 200]);
  expect([(await left.json()).status,(await right.json()).status].sort()).toEqual(["duplicate_tick","idle"]);
  expect(await (await post(startOfMinute - 1)).json()).toEqual({ status: "duplicate_tick" });
  expect(await (await post(startOfMinute)).json()).toEqual({ status: "idle" });
  const dispatch = await db.from("analysis_dispatch").select("last_cron_minute").single();
  expect(dispatch.data?.last_cron_minute).toBe(startOfMinute / 60);
});
