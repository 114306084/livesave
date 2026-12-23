import sharp from "sharp";
import { afterEach, expect, it, vi } from "vitest";
import type { AnalysisOutput } from "@/contracts/analysis";
import { runAnalysisWorker } from "@/server/analysis-worker";

vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllGlobals());

const food = (venue: string): AnalysisOutput => ({
  title: "巷口小吃", summary: "", extraction: { category: "food", fields: { venue, dish: null, address: null, price: null, url: null, extraInfo: null } },
});
const event: AnalysisOutput = {
  title: "路跑", summary: "", extraction: { category: "event", fields: {
    eventName: "路跑", organizer: null, dateText: "2026-11-30", deadlineText: null, address: null, price: null, url: null, extraInfo: null,
  } },
};

it.each([
  ["a clear card", food("阿明麵店"), "complete_analysis_with_organization", [], "auto_archived"],
  ["a doubtful card", food("可能是阿明麵店"), "complete_analysis_for_review", ["identity_missing", "important_field_unclear", "source_unverified"], "draft_created"],
  ["any event", event, "complete_analysis_for_review", ["source_unverified"], "draft_created"],
])("routes %s to the library or to review", async (_name, output, rpc, reasons, status) => {
  const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#fff" } }).png().toBuffer();
  const completed: { name: string; body: { reasons: string[] } }[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(input instanceof Request ? input.url : input).pathname;
    if (path.endsWith("/claim_next_analysis")) {
      return Response.json([{ id: "job", user_id: "user", image_id: "image", lease_token: "token" }]);
    }
    if (path.includes("/storage/")) return new Response(new Uint8Array(image), { headers: { "content-type": "image/png" } });
    completed.push({ name: path.split("/").at(-1)!, body: JSON.parse(String(init?.body)) });
    return Response.json("card");
  });
  const result = await runAnalysisWorker(
    { url: "http://127.0.0.1:54321", serviceKey: "test", minimumInterval: 10 }, { extract: async () => output },
  );
  expect(result).toEqual({ status });
  expect(completed).toHaveLength(1);
  expect(completed[0].name).toBe(rpc);
  expect(completed[0].body.reasons).toEqual(reasons);
});
