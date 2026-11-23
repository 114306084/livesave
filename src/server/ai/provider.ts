import type { AnalysisOutput } from "@/contracts/analysis";
import type { JobErrorCode } from "@/contracts/jobs";
import type { imageMimeTypes } from "@/contracts/imports";

export type AnalysisImage = {
  bytes: Uint8Array;
  mimeType: (typeof imageMimeTypes)[number];
};

export interface AnalysisProvider {
  extract(image: AnalysisImage): Promise<AnalysisOutput>;
}

export class AnalysisFailure extends Error {
  constructor(readonly code: JobErrorCode, readonly retryAfterSeconds?: number) {
    super(code);
  }
}
