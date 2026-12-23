import { isPresetCategory, type PresetCategory } from "./analysis";
import type { BatchState, JobErrorCode, JobState } from "./jobs";

export const maxBatchSize = 50;
export const maxImageBytes = 10 * 1024 * 1024;
export const imageMimeTypes = ["image/png", "image/jpeg", "image/webp"] as const;

export type CreateImportRequest = {
  expectedCount: number;
  filenames?: string[];
  /** One entry per file: the category the person chose, or null to let the model decide. */
  categories?: (ChosenCategory | null)[];
};
/** A preset key, or the ID of a category the person created. */
export type ChosenCategory = string;
export const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export function isChosenCategory(value: unknown): value is ChosenCategory {
  return isPresetCategory(value) || (typeof value === "string" && uuidPattern.test(value));
}
export type ImportItem = { index: number; jobId: string };
export type CreateImportResponse = { batchId: string; items: ImportItem[] };
export type SignUploadRequest = { mimeType: (typeof imageMimeTypes)[number]; byteSize: number };
export type SignUploadResponse = { path: string; token: string };
export type ImportItemProgress = ImportItem & {
  state: JobState;
  errorCode: JobErrorCode | null;
  imageId: string | null;
  analysis: CanonicalAnalysis | null;
  filename?: string | null;
};
export type ImportProgress = { state: BatchState; createdAt?: string; items: ImportItemProgress[] };

export type ImportApiErrorCode =
  | "unauthenticated"
  | "invalid_request"
  | "not_found"
  | "batch_sealed"
  | "uploads_pending"
  | "upload_missing"
  | "temporary_failure";

export type ImportApiError = { error: { code: ImportApiErrorCode } };

export type CompleteUploadResponse = ImportItemProgress;
export type SealImportResponse = ImportProgress;

export type CanonicalAnalysis = {
  jobId: string;
  state: Extract<JobState, "queued" | "running" | "retry_wait" | "succeeded" | "failed">;
  errorCode: JobErrorCode | null;
  draftId: string | null;
  cardId?: string | null;
  reviewReasons?: string[];
  cardState?: "confirmed" | "draft" | null;
  outcome: "automatic" | "review" | null;
  category: PresetCategory | null;
};

export function importUrl(batchId: string, itemIndex?: number) {
  const batch = `/api/imports/${encodeURIComponent(batchId)}`;
  return itemIndex === undefined ? batch : `${batch}/items/${itemIndex}`;
}
