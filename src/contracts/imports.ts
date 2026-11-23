import type { BatchState, JobErrorCode, JobState } from "./jobs";

export const maxBatchSize = 50;
export const maxImageBytes = 10 * 1024 * 1024;
export const imageMimeTypes = ["image/png", "image/jpeg", "image/webp"] as const;

export type CreateImportRequest = { expectedCount: number };
export type ImportItem = { index: number; jobId: string };
export type CreateImportResponse = { batchId: string; items: ImportItem[] };
export type SignUploadRequest = { mimeType: (typeof imageMimeTypes)[number]; byteSize: number };
export type SignUploadResponse = { path: string; token: string };
export type ImportItemProgress = ImportItem & {
  state: JobState;
  errorCode: JobErrorCode | null;
  imageId: string | null;
};
export type ImportProgress = { state: BatchState; items: ImportItemProgress[] };
