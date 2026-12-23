import type { GeminiHttpDiagnostic } from "@/contracts/gemini";
import type { AnalysisOutput, PresetCategory } from "@/contracts/analysis";
import type { JobErrorCode } from "@/contracts/jobs";
import type { imageMimeTypes } from "@/contracts/imports";

export type AnalysisImage = {
  bytes: Uint8Array;
  mimeType: (typeof imageMimeTypes)[number];
};

export interface AnalysisProvider {
  /** With a chosen category, the output must use that category. */
  extract(image: AnalysisImage, chosen?: PresetCategory | null): Promise<AnalysisOutput>;
}

export class AnalysisFailure extends Error {
  constructor(
    readonly code: JobErrorCode,
    readonly retryAfterSeconds?: number,
    readonly diagnostic?: GeminiHttpDiagnostic,
  ) {
    super(code);
  }
}
