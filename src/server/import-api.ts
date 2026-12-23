import "server-only";

import { createServerClient } from "@supabase/ssr";
import { createClient, isAuthRetryableFetchError } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { isPresetCategory, type PresetCategory } from "@/contracts/analysis";
import { getBatchState } from "@/contracts/jobs";
import type { JobErrorCode, JobState } from "@/contracts/jobs";
import {
  imageMimeTypes, maxBatchSize, maxImageBytes,
  type CanonicalAnalysis, type CreateImportResponse, type ImportApiError,
  type ImportApiErrorCode, type ImportItemProgress, type ImportProgress,
  type SignUploadResponse,
} from "@/contracts/imports";
import { verifyScreenshot, type VerifiedScreenshot } from "./screenshot";

const stagingBucket = "screenshot-staging";
const originalsBucket = "screenshots";
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

const responseStatus = {
  unauthenticated: 401,
  invalid_request: 400,
  not_found: 404,
  upload_missing: 409,
  batch_sealed: 409,
  uploads_pending: 409,
  temporary_failure: 503,
} satisfies Record<ImportApiErrorCode, number>;

class ImportError extends Error {
  constructor(readonly code: ImportApiErrorCode) {
    super(code);
  }
}

type ProgressRow = {
  sealed: boolean;
  created_at: string;
  original_filename: string | null;
  review_reasons: string[] | null;
  item_index: number;
  job_id: string;
  job_state: JobState;
  job_error: JobErrorCode | null;
  image_id: string | null;
  canonical_id: string | null;
  canonical_state: CanonicalAnalysis["state"] | null;
  canonical_error: JobErrorCode | null;
  draft_id: string | null;
  organization_outcome: CanonicalAnalysis["outcome"];
  organization_category: CanonicalAnalysis["category"];
  card_state: "confirmed" | "draft" | null;
};

type TransitionResponse = { jobId: string; imageId?: string | null } | { error: ImportApiErrorCode };

type ItemAction = "prepare" | "complete" | "invalid_image" | "abandon";

type ImportDatabase = {
  public: {
    Tables: Record<never, never>;
    Views: Record<never, never>;
    Functions: {
      create_import_batch: {
        Args: { p_user: string; p_count: number };
        Returns: CreateImportResponse;
      };
      create_named_import: {
        Args: { p_user: string; p_count: number; p_names: string[] };
        Returns: CreateImportResponse;
      };
      create_sorted_import: {
        Args: { p_user: string; p_count: number; p_names: string[]; p_categories: (PresetCategory | null)[] };
        Returns: CreateImportResponse;
      };
      read_import_details: {
        Args: { p_user: string; p_batch: string };
        Returns: ProgressRow[];
      };
      transition_import_item: {
        Args: {
          p_user: string;
          p_batch: string;
          p_index: number;
          p_action: ItemAction;
          p_sha256?: string;
          p_mime_type?: VerifiedScreenshot["mimeType"];
          p_byte_size?: number;
        };
        Returns: TransitionResponse;
      };
      retry_import_analysis: {
        Args: { p_user: string; p_batch: string; p_index: number };
        Returns: ImportApiErrorCode | null;
      };
      seal_import_batch: {
        Args: { p_user: string; p_batch: string };
        Returns: ImportApiErrorCode | null;
      };
    };
  };
};

async function authenticateRequest() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !publishableKey || !serviceKey) throw new ImportError("temporary_failure");

  const cookieStore = await cookies();
  const authClient = createServerClient(url, publishableKey, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (updates) => {
        for (const { name, value, options } of updates) cookieStore.set(name, value, options);
      },
    },
  });

  const { data, error } = await authClient.auth.getUser();
  if (error && (isAuthRetryableFetchError(error) || (error.status ?? 0) >= 500)) {
    throw new ImportError("temporary_failure");
  }
  if (!data.user) throw new ImportError("unauthenticated");

  const db = createClient<ImportDatabase>(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return { db, userId: data.user.id };
}

type Context = Awaited<ReturnType<typeof authenticateRequest>>;

export async function importRoute(
  request: Request,
  action: (context: Context) => Promise<object>,
  status = 200,
): Promise<Response> {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const origin = request.headers.get("origin");
    const requestUrl = new URL(request.url);
    // Next.js normalizes loopback URLs to localhost. Compare with the original
    // HTTP authority so a browser opened at 127.0.0.1 remains same-origin.
    const host = request.headers.get("host") ?? requestUrl.host;
    const expectedOrigin = new URL(`${requestUrl.protocol}//${host}`).origin;
    if (request.method !== "GET" && (
      request.headers.get("sec-fetch-site") === "cross-site" ||
      (origin !== null && origin !== expectedOrigin)
    )) throw new ImportError("invalid_request");

    const context = await authenticateRequest();
    return Response.json(await action(context), { status, headers });
  } catch (error) {
    const code = error instanceof ImportError ? error.code : "temporary_failure";
    return Response.json({ error: { code } } satisfies ImportApiError, {
      status: responseStatus[code], headers,
    });
  }
}

function checkedBatchId(batchId: string) {
  if (!uuidPattern.test(batchId)) throw new ImportError("invalid_request");
  return batchId;
}

function checkedItemIndex(index: string) {
  if (!/^(?:0|[1-9][0-9]?)$/.test(index) || Number(index) >= maxBatchSize) {
    throw new ImportError("invalid_request");
  }
  return Number(index);
}

async function readObjectBody(request: Request): Promise<Record<string, unknown>> {
  const data: unknown = await request.json().catch(() => null);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new ImportError("invalid_request");
  }
  return data as Record<string, unknown>;
}

export async function createImport(context: Context, request: Request): Promise<CreateImportResponse> {
  const { expectedCount, filenames, categories } = await readObjectBody(request);
  if (typeof expectedCount !== "number" || !Number.isInteger(expectedCount) ||
    expectedCount < 1 || expectedCount > maxBatchSize) {
    throw new ImportError("invalid_request");
  }

  const args = { p_user: context.userId, p_count: expectedCount };
  if (filenames !== undefined && (!Array.isArray(filenames) || filenames.length !== expectedCount ||
    filenames.some((name) => typeof name !== "string" || !name.trim() || name.length > 255 || /[\u0000-\u001f]/u.test(name)))) {
    throw new ImportError("invalid_request");
  }
  if (categories !== undefined && (!Array.isArray(filenames) || !Array.isArray(categories) ||
    categories.length !== expectedCount || categories.some((value) => value !== null && !isPresetCategory(value)))) {
    throw new ImportError("invalid_request");
  }
  const { data, error } = Array.isArray(categories)
    ? await context.db.rpc("create_sorted_import", { ...args, p_names: filenames as string[], p_categories: categories })
    : Array.isArray(filenames)
      ? await context.db.rpc("create_named_import", { ...args, p_names: filenames })
      : await context.db.rpc("create_import_batch", args);
  if (error || !data) throw new ImportError("temporary_failure");
  return data;
}

export async function readImport(context: Context, batchId: string): Promise<ImportProgress> {
  const { data, error } = await context.db.rpc("read_import_details", {
    p_user: context.userId, p_batch: checkedBatchId(batchId),
  });
  if (error) throw new ImportError("temporary_failure");
  if (!data?.length) throw new ImportError("not_found");

  const items: ImportItemProgress[] = data.map((job) => ({
    index: job.item_index,
    jobId: job.job_id,
    filename: job.original_filename,
    state: job.job_state,
    errorCode: job.job_error,
    imageId: job.image_id,
    analysis: job.canonical_id && job.canonical_state ? {
      jobId: job.canonical_id,
      state: job.canonical_state,
      errorCode: job.canonical_error,
      cardState: job.card_state,
      reviewReasons: job.review_reasons ?? [],
      cardId: job.card_state ? job.draft_id : null,
      draftId: job.card_state === "draft" ? job.draft_id : null,
      outcome: job.organization_outcome ?? (job.card_state === "draft" ? "review" : null),
      category: job.organization_category,
    } : null,
  }));

  return { createdAt: data[0].created_at, state: getBatchState(data[0].sealed, items.map(({ state }) => state)), items };
}

async function readItem(context: Context, batchId: string, index: number): Promise<ImportItemProgress> {
  const progress = await readImport(context, batchId);
  const item = progress.items.find((item) => item.index === index);
  if (!item) throw new ImportError("not_found");
  return item;
}

async function transitionItem(
  context: Context,
  batchId: string,
  index: number,
  action: ItemAction,
  screenshot?: VerifiedScreenshot,
) {
  const { data, error } = await context.db.rpc("transition_import_item", {
    p_user: context.userId,
    p_batch: checkedBatchId(batchId),
    p_index: index,
    p_action: action,
    ...(screenshot && {
      p_sha256: screenshot.sha256,
      p_mime_type: screenshot.mimeType,
      p_byte_size: screenshot.byteSize,
    }),
  });
  if (error || !data) throw new ImportError("temporary_failure");
  if ("error" in data) throw new ImportError(data.error);
  return data;
}

export async function signUpload(
  context: Context, request: Request, batchId: string, rawIndex: string,
): Promise<SignUploadResponse> {
  const index = checkedItemIndex(rawIndex);
  const { mimeType, byteSize } = await readObjectBody(request);
  if (!imageMimeTypes.some((value) => value === mimeType) ||
    typeof byteSize !== "number" || !Number.isInteger(byteSize) ||
    byteSize < 1 || byteSize > maxImageBytes) {
    throw new ImportError("invalid_request");
  }

  const { jobId } = await transitionItem(context, batchId, index, "prepare");
  const path = `${context.userId}/${jobId}`;
  const { data, error } = await context.db.storage.from(stagingBucket)
    .createSignedUploadUrl(path, { upsert: false });
  if (error || !data) throw new ImportError("temporary_failure");
  return { path, token: data.token };
}

function isMissingStorageObject(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const status = "status" in error ? String(error.status) : "";
  const statusCode = "statusCode" in error ? String(error.statusCode) : "";
  const code = "code" in error ? error.code : "";
  return status === "404" || statusCode === "404" || code === "NoSuchKey";
}

async function cleanupStaging(context: Context, path: string) {
  await context.db.storage.from(stagingBucket).remove([path]);
}

export async function completeUpload(context: Context, batchId: string, rawIndex: string) {
  const index = checkedItemIndex(rawIndex);
  const item = await readItem(context, batchId, index);
  if (item.state !== "awaiting_upload") return item;

  const path = `${context.userId}/${item.jobId}`;
  const { data: staged, error } = await context.db.storage.from(stagingBucket).download(path);
  if (error) {
    if (!isMissingStorageObject(error)) throw new ImportError("temporary_failure");

    // A concurrent completion can confirm the item and remove staging between
    // our first read and the download. Return its result in that case.
    const latest = await readItem(context, batchId, index);
    if (latest.state !== "awaiting_upload") return latest;
    throw new ImportError("upload_missing");
  }
  if (!staged) throw new ImportError("temporary_failure");

  const screenshot = await verifyScreenshot(staged);
  if (!screenshot) {
    await transitionItem(context, batchId, index, "invalid_image");
    await cleanupStaging(context, path);
    return readItem(context, batchId, index);
  }

  const originals = context.db.storage.from(originalsBucket);
  const upload = await originals.upload(path, screenshot.bytes, { upsert: false, contentType: screenshot.mimeType });
  if (upload.error) {
    // Replays can encounter the immutable candidate already promoted by an
    // earlier request. Verify its bytes before publishing any SQL reference.
    const existing = await originals.download(path);
    const candidate = existing.data && await verifyScreenshot(existing.data);
    if (existing.error || candidate?.sha256 !== screenshot.sha256) {
      const latest = await readItem(context, batchId, index);
      if (latest.state !== "awaiting_upload") return latest;
      throw new ImportError("temporary_failure");
    }
  }

  const result = await transitionItem(context, batchId, index, "complete", screenshot);
  // The SQL transaction proved that the unused candidate is not referenced.
  // An ambiguous SQL failure leaves it in place so a retry can verify it safely.
  if (result.imageId !== item.jobId) await originals.remove([path]);
  await cleanupStaging(context, path);
  return readItem(context, batchId, index);
}

export async function abandonUpload(context: Context, batchId: string, rawIndex: string) {
  const index = checkedItemIndex(rawIndex);
  const { jobId } = await transitionItem(context, batchId, index, "abandon");
  await cleanupStaging(context, `${context.userId}/${jobId}`);
  return readItem(context, batchId, index);
}

export async function sealImport(context: Context, batchId: string) {
  const { data, error } = await context.db.rpc("seal_import_batch", {
    p_user: context.userId, p_batch: checkedBatchId(batchId),
  });
  if (error) throw new ImportError("temporary_failure");
  if (data) throw new ImportError(data);
  return readImport(context, batchId);
}

export async function retryImportAnalysis(context: Context, batchId: string, rawIndex: string) {
  const index = checkedItemIndex(rawIndex);
  const { data, error } = await context.db.rpc("retry_import_analysis", {
    p_user: context.userId, p_batch: checkedBatchId(batchId), p_index: index,
  });
  if (error) throw new ImportError("temporary_failure");
  if (data) throw new ImportError(data);
  return readImport(context, batchId);
}
