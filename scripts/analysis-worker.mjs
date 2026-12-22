import { setTimeout as delay } from "node:timers/promises";

const endpoint = new URL(process.env.LIVESAVE_WORKER_URL ?? "http://127.0.0.1:3000/api/worker/analysis");
const secret = process.env.WORKER_SECRET;
if (!secret || !["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname) || endpoint.protocol !== "http:") {
  throw new Error("Set WORKER_SECRET and use a local HTTP worker endpoint.");
}

for (;;) {
  try {
    const result = await fetch(endpoint, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(80_000),
      redirect: "error",
    });
    const { status } = await result.json();
    if (status === "disabled" || result.status === 401) {
      throw new Error("Worker disabled or unauthorized. Check local credentials and Free Tier settings.");
    }
    if (status !== "idle") process.stdout.write(`Worker: ${status}\n`);
    // The database enforces the interval between Gemini requests, so this only sets how soon a new job is noticed.
    await delay(result.ok ? 2_000 : 60_000);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Worker disabled")) throw error;
    process.stderr.write("Worker endpoint unavailable. Retrying in 60 seconds.\n");
    await delay(60_000);
  }
}
