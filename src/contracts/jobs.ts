export const jobStates = [
  "awaiting_upload", "queued", "running", "retry_wait", "succeeded", "failed", "duplicate",
] as const;

export const jobErrorCodes = [
  "upload_failed", "invalid_image", "image_unavailable", "provider_timeout",
  "provider_rate_limited", "provider_unavailable", "provider_refusal", "invalid_ai_output",
  "worker_interrupted",
] as const;

export type JobState = (typeof jobStates)[number];
export type JobErrorCode = (typeof jobErrorCodes)[number];
export type BatchState = "uploading" | "processing" | "completed" | "partial_failure" | "failed";

const terminalStates = new Set<JobState>(["succeeded", "duplicate", "failed"]);

export function getBatchState(sealed: boolean, jobs: readonly JobState[]): BatchState {
  if (!sealed) return "uploading";
  if (jobs.length === 0 || jobs.some((state) => !terminalStates.has(state))) return "processing";
  const failures = jobs.filter((state) => state === "failed").length;
  if (failures === jobs.length) return "failed";
  return failures > 0 ? "partial_failure" : "completed";
}
