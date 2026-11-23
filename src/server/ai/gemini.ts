import "server-only";
import { analysisInstructions, analysisOutputJsonSchema, isAnalysisOutput } from "@/contracts/analysis";
import { AnalysisFailure, type AnalysisImage, type AnalysisProvider } from "./provider";

export const geminiFreeModel = "gemini-3.5-flash-lite";

function quotaDelay(response: Response) {
  const hint = response.headers.get("retry-after");
  if (hint && /^\d+$/.test(hint)) return Math.max(60, Number(hint));
  const deadline = hint ? Date.parse(hint) : NaN;
  return Number.isNaN(deadline) ? 900 : Math.max(60, Math.ceil((deadline - Date.now()) / 1000));
}

export class GeminiFreeProvider implements AnalysisProvider {
  constructor(private readonly apiKey: string) {}

  async extract(image: AnalysisImage) {
    let response: Response;
    try {
      response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${geminiFreeModel}:generateContent`, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(25_000),
        headers: { "Content-Type": "application/json", "x-goog-api-key": this.apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: analysisInstructions + " Write the title and summary in Traditional Chinese." }] },
          contents: [{ parts: [{
            inlineData: { mimeType: image.mimeType, data: Buffer.from(image.bytes).toString("base64") },
          }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseJsonSchema: analysisOutputJsonSchema,
            maxOutputTokens: 4096,
          },
        }),
      });
    } catch (error) {
      throw new AnalysisFailure(error instanceof Error && error.name === "TimeoutError" ? "provider_timeout" : "provider_unavailable");
    }

    if (response.status === 429) throw new AnalysisFailure("provider_rate_limited", quotaDelay(response));
    if (response.status >= 500) throw new AnalysisFailure("provider_unavailable");
    if (!response.ok) throw new AnalysisFailure("provider_refusal");

    const data = await response.json().catch(() => null);
    if (data?.promptFeedback?.blockReason || data?.candidates?.[0]?.finishReason === "SAFETY") {
      throw new AnalysisFailure("provider_refusal");
    }
    const parts: { text?: string; thought?: boolean }[] | undefined = data?.candidates?.[0]?.content?.parts;
    const content = parts?.filter((part) => !part.thought).map((part) => part.text ?? "").join("");
    let result: unknown;
    try {
      result = JSON.parse(content ?? "");
    } catch {
      throw new AnalysisFailure("invalid_ai_output");
    }
    if (!isAnalysisOutput(result)) throw new AnalysisFailure("invalid_ai_output");
    return result;
  }
}
