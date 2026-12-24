import sharp from "sharp";
import { afterEach, expect, it, vi } from "vitest";
import { analysisRequest, type AnalysisOutput, type PresetCategory } from "@/contracts/analysis";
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

async function run(output: AnalysisOutput, chosen_category?: PresetCategory) {
  const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#fff" } }).png().toBuffer();
  const completed: { name: string; body: { reasons: string[] } }[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(input instanceof Request ? input.url : input).pathname;
    if (path.endsWith("/claim_next_analysis")) {
      return Response.json([{ id: "job", user_id: "user", image_id: "image", lease_token: "token", chosen_category }]);
    }
    if (path.includes("/storage/")) return new Response(new Uint8Array(image), { headers: { "content-type": "image/png" } });
    completed.push({ name: path.split("/").at(-1)!, body: JSON.parse(String(init?.body)) });
    return Response.json("card");
  });
  const extract = vi.fn(async () => output);
  const result = await runAnalysisWorker(
    { url: "http://127.0.0.1:54321", serviceKey: "test", minimumInterval: 10 }, { extract },
  );
  expect(completed).toHaveLength(1);
  return { result, extract, completed: completed[0] };
}

it.each([
  ["a clear card", food("阿明麵店"), undefined, "complete_analysis_with_organization", [], "auto_archived"],
  ["a doubtful card", food("可能是阿明麵店"), undefined, "complete_analysis_for_review", ["identity_missing", "important_field_unclear", "source_unverified"], "draft_created"],
  ["any event", event, undefined, "complete_analysis_for_review", ["source_unverified"], "draft_created"],
  ["an unclear category", { ...food("阿明麵店"), title: "截圖" }, undefined, "complete_analysis_for_review", ["category_unclear", "source_unverified"], "draft_created"],
  ["a category the person chose", { ...food("阿明麵店"), title: "截圖" }, "food", "complete_analysis_with_organization", [], "auto_archived"],
] as const)("routes %s to the library or to review", async (_name, output, chosen, rpc, reasons, status) => {
  const { result, extract, completed } = await run(output, chosen);
  expect(result).toEqual({ status });
  expect(extract).toHaveBeenCalledWith(expect.anything(), chosen ?? null);
  expect(completed.name).toBe(rpc);
  expect(completed.body.reasons).toEqual(reasons);
});

it("never replaces the chosen category", async () => {
  const { result, completed } = await run(food("阿明麵店"), "travel");
  expect(result).toEqual({ status: "failure_recorded", failure: { code: "invalid_ai_output" } });
  expect(completed.name).toBe("finish_analysis_job");
  expect(analysisRequest("travel").schema.properties.extraction.anyOf.map(({ properties }) => properties.category.enum)).toEqual([["travel"]]);
});
