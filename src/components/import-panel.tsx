import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  imageMimeTypes, importUrl, maxBatchSize, maxImageBytes,
  type CompleteUploadResponse, type CreateImportResponse, type ImportApiError,
  type ImportApiErrorCode, type ImportItemProgress, type ImportProgress,
  type SignUploadRequest, type SignUploadResponse,
} from "@/contracts/imports";
import type { BatchState, JobErrorCode, JobState } from "@/contracts/jobs";
import type { BrowserSupabase } from "./workspace";

const batchLabels: Record<BatchState, string> = {
  uploading: "等待上傳完成", processing: "分析中", completed: "處理完成",
  partial_failure: "部分失敗", failed: "批次失敗",
};

const stateLabels: Record<JobState, string> = {
  awaiting_upload: "等待上傳", queued: "排隊中", running: "分析中", retry_wait: "等待重試",
  succeeded: "分析完成", failed: "處理失敗", duplicate: "完全重複",
};

const errorLabels: Record<JobErrorCode | ImportApiErrorCode, string> = {
  upload_failed: "上傳未完成", invalid_image: "無法辨識圖檔或格式不符", image_unavailable: "無法讀取原圖",
  provider_timeout: "分析服務逾時", provider_rate_limited: "分析服務達速率上限",
  provider_unavailable: "分析服務暫時不可用", provider_refusal: "分析服務拒絕處理",
  invalid_ai_output: "擷取結果格式有誤", worker_interrupted: "背景工作中斷",
  unauthenticated: "請重新登入", invalid_request: "請求格式有誤", not_found: "找不到這筆匯入",
  batch_sealed: "批次已封存", uploads_pending: "仍有待完成的上傳", upload_missing: "找不到已上傳的檔案",
  temporary_failure: "服務暫時不可用，請重試",
};

class ImportError extends Error {
  constructor(readonly code: ImportApiErrorCode) {
    super(errorLabels[code]);
  }
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...init });
  if (!response.ok) {
    const failure = (await response.json().catch(() => null)) as ImportApiError | null;
    const code = failure?.error?.code;
    throw new ImportError(code && Object.hasOwn(errorLabels, code) ? code : "temporary_failure");
  }
  return response.json() as Promise<T>;
}

function post<T>(path: string, signal: AbortSignal, body?: object) {
  return api<T>(path, {
    method: "POST",
    signal,
    ...(body && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
  });
}

function describeError(error: unknown) {
  return error instanceof ImportError ? error.message : errorLabels.temporary_failure;
}

function getFileInfo(file: File): SignUploadRequest | null {
  const mimeType = imageMimeTypes.find((type) => type === file.type);
  return mimeType && file.size > 0 && file.size <= maxImageBytes ? { mimeType, byteSize: file.size } : null;
}

function readLastBatch(key: string) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function shouldPoll(progress: ImportProgress) {
  return progress.state === "processing" || progress.items.some(
    ({ analysis, state }) => ["queued", "running", "retry_wait"].includes(analysis?.state ?? state),
  );
}

const uploadConcurrency = 4;

export function ImportPanel({
  client, userId, onReview,
}: {
  client: BrowserSupabase;
  userId: string;
  onReview: (id: string) => void;
}) {
  const sessionKey = `livesave:batch:${userId}`;
  const [batchId, setBatchId] = useState(() => readLastBatch(sessionKey));
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [filenames, setFilenames] = useState<string[]>([]);
  const [fileError, setFileError] = useState("");
  const [requestError, setRequestError] = useState("");
  const [pollError, setPollError] = useState("");
  const [itemErrors, setItemErrors] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!batchId || busy) return;
    const poll = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function readProgress(id: string) {
      try {
        const data = await api<ImportProgress>(importUrl(id), { signal: poll.signal });
        if (poll.signal.aborted) return;
        setProgress(data);
        setPollError("");
        if (shouldPoll(data)) timer = setTimeout(() => void readProgress(id), 2500);
      } catch (error) {
        if (!poll.signal.aborted) {
          setPollError(describeError(error));
          if (!(error instanceof ImportError) || error.code === "temporary_failure") {
            timer = setTimeout(() => void readProgress(id), 5000);
          }
        }
      }
    }
    void readProgress(batchId);
    return () => {
      poll.abort();
      clearTimeout(timer);
    };
  }, [batchId, busy, refresh]);

  function chooseFiles(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.currentTarget.files ?? []);
    setFiles([]);
    setFileError("");
    if (selected.length > maxBatchSize) {
      event.currentTarget.value = "";
      setFileError(`每批最多可選 ${maxBatchSize} 張截圖。`);
      return;
    }
    const invalid = selected.find((file) => !getFileInfo(file));
    if (invalid) {
      event.currentTarget.value = "";
      setFileError(`不接受「${invalid.name}」。請選擇 10 MiB 以下的 PNG、JPEG 或 WebP 圖片。`);
      return;
    }
    setFiles(selected);
  }

  function showItem(item: ImportItemProgress) {
    setProgress((current) => current && {
      ...current,
      items: current.items.map((previous) => previous.index === item.index ? item : previous),
    });
  }

  async function uploadItem(id: string, index: number, file: File, signal: AbortSignal) {
    const itemPath = importUrl(id, index);
    const info = getFileInfo(file);
    if (!info) return false;

    try {
      const signed = await post<SignUploadResponse>(`${itemPath}/upload`, signal, info);
      signal.throwIfAborted();
      const { error } = await client.storage.from("screenshot-staging").uploadToSignedUrl(
        signed.path, signed.token, file, { contentType: info.mimeType },
      );
      signal.throwIfAborted();
      // Completion also recovers a prior upload whose response was lost.
      const item = await post<CompleteUploadResponse>(`${itemPath}/complete`, signal).catch((failure: unknown) => {
        if (error && failure instanceof ImportError && failure.code === "upload_missing") {
          throw new Error(errorLabels.upload_failed);
        }
        throw failure;
      });
      showItem(item);
      setItemErrors((previous) => ({ ...previous, [index]: "" }));
      return true;
    } catch (error) {
      if (!signal.aborted) {
        const message = error instanceof ImportError ? error.message : errorLabels.upload_failed;
        setItemErrors((previous) => ({ ...previous, [index]: message }));
      }
      return false;
    }
  }

  async function seal(id: string, signal: AbortSignal) {
    const data = await post<ImportProgress>(`${importUrl(id)}/seal`, signal);
    setProgress(data);
    setFiles([]);
  }

  async function sendItems(id: string, indexes: number[], signal: AbortSignal) {
    let allUploaded = true;
    for (let offset = 0; offset < indexes.length; offset += uploadConcurrency) {
      signal.throwIfAborted();
      const group = indexes.slice(offset, offset + uploadConcurrency);
      const results = await Promise.all(group.map((index) => uploadItem(id, index, files[index], signal)));
      if (results.includes(false)) allUploaded = false;
    }
    if (allUploaded) await seal(id, signal);
  }

  async function perform(task: (signal: AbortSignal) => Promise<void>) {
    const signal = active.current?.signal;
    if (!signal || signal.aborted) return;
    setBusy(true);
    setRequestError("");
    setPollError("");
    try {
      await task(signal);
    } catch (error) {
      if (!signal.aborted) setRequestError(describeError(error));
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  async function start() {
    await perform(async (signal) => {
      const { batchId: id, items } = await post<CreateImportResponse>(
        "/api/imports", signal, { expectedCount: files.length },
      );
      try {
        sessionStorage.setItem(sessionKey, id);
      } catch { /* Progress remains available for the current view. */ }
      setBatchId(id);
      setFilenames(files.map(({ name }) => name));
      setItemErrors({});
      setProgress({
        state: "uploading",
        items: items.map((item) => ({
          ...item, state: "awaiting_upload", errorCode: null, imageId: null, analysis: null,
        })),
      });
      await sendItems(id, items.map(({ index }) => index), signal);
    });
  }

  const pending = progress?.items.filter(({ state }) => state === "awaiting_upload") ?? [];
  const uploading = progress?.state === "uploading";
  const hasPendingFiles = pending.length > 0 && pending.every(({ index }) => files[index]);

  function reselectPendingFiles(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.currentTarget.files ?? []);
    setFileError("");
    if (selected.length !== pending.length || selected.some((file) => !getFileInfo(file))) {
      event.currentTarget.value = "";
      setFileError(`請依待上傳項目順序選回 ${pending.length} 張 10 MiB 以下的 PNG、JPEG 或 WebP 圖片。`);
      return;
    }
    const recovered = files.slice();
    const names = filenames.slice();
    pending.forEach(({ index }, position) => {
      recovered[index] = selected[position];
      names[index] = selected[position].name;
    });
    setFiles(recovered);
    setFilenames(names);
  }

  async function abandon(id: string) {
    await perform(async (signal) => {
      for (const { index } of pending) {
        const item = await post<CompleteUploadResponse>(`${importUrl(id, index)}/abandon`, signal);
        showItem(item);
        setItemErrors((previous) => ({ ...previous, [index]: "" }));
      }
      await seal(id, signal);
    });
  }

  return (
    <section aria-labelledby="import-heading" className="panel">
      <h2 id="import-heading" className="text-xl font-semibold">匯入截圖</h2>
      {!uploading && !busy && (
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="grid w-full min-w-0 gap-1 text-sm font-medium sm:w-auto">
            選擇截圖
            <input className="input max-w-full" type="file" multiple accept={imageMimeTypes.join(",")} onChange={chooseFiles} aria-describedby="import-formats" />
            <span id="import-formats" className="font-normal text-stone-600">每批最多 50 張，每張 10 MiB 以下。</span>
          </label>
          <button className="button-primary" disabled={!files.length} onClick={() => void start()}>
            匯入{files.length ? ` ${files.length} 張` : ""}
          </button>
        </div>
      )}
      {fileError && <p role="alert" className="mt-3 text-sm text-red-800">{fileError}</p>}
      {busy && <p role="status" className="mt-3 text-sm text-stone-600">
        {!progress || uploading ? "正在處理上傳…" : "正在更新分析狀態…"}
      </p>}
      {(requestError || pollError) && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-red-800">{requestError || pollError}</p>
          {batchId && !busy && <button className="button-secondary" onClick={() => { setRequestError(""); setRefresh((current) => current + 1); }}>重新查詢</button>}
        </div>
      )}
      {progress && (
        <div className="mt-5">
          <div className="flex justify-between gap-2 text-sm font-medium" aria-live="polite">
            <span>{batchLabels[progress.state]}</span>
            <span>{progress.items.filter(({ state }) => ["succeeded", "failed", "duplicate"].includes(state)).length} / {progress.items.length} 張</span>
          </div>
          <ul className="mt-2 max-h-80 divide-y divide-stone-200 overflow-auto rounded-lg border border-stone-200">
            {progress.items.map(({ index, state, errorCode, jobId, analysis, imageId }) => {
              const failure = errorCode ?? analysis?.errorCode;
              const error = itemErrors[index] || (failure && errorLabels[failure]);
              const draftId = analysis?.draftId;
              return (
                <li className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm" key={jobId}>
                  <span className="min-w-0 break-all">{filenames[index] ?? `第 ${index + 1} 張`}</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-stone-600">
                      {stateLabels[state]}{state === "duplicate" && analysis ? ` · ${stateLabels[analysis.state]}` : ""}
                    </span>
                    {error && <span className="text-red-800">{error}{(analysis?.state ?? state) === "retry_wait" && "，系統會自動重試"}</span>}
                    {imageId && (analysis?.state ?? state) === "failed" && batchId && (
                      <button className="button-secondary" disabled={busy} onClick={() => void perform(async (signal) => {
                        setProgress(await post<ImportProgress>(`${importUrl(batchId, index)}/retry`, signal));
                      })}>重試分析</button>
                    )}
                    {draftId && <button className="button-secondary" onClick={() => onReview(draftId)}>審核草稿</button>}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {batchId && uploading && !busy && (
        <div className="mt-3 flex flex-wrap gap-2">
          {!pending.length && <button className="button-primary" onClick={() => void perform((signal) => seal(batchId, signal))}>完成上傳</button>}
          {hasPendingFiles && (
            <button className="button-primary" onClick={() => void perform((signal) => sendItems(batchId, pending.map(({ index }) => index), signal))}>
              重試待上傳圖片
            </button>
          )}
          {pending.length > 0 && !hasPendingFiles && (
            <label className="grid w-full min-w-0 gap-1 text-sm font-medium">
              重新選取待上傳截圖
              <input className="input max-w-full" type="file" multiple accept={imageMimeTypes.join(",")}
                onChange={reselectPendingFiles} aria-describedby="import-resume-order" />
              <span id="import-resume-order" className="font-normal text-stone-600">依清單順序選回待上傳的圖片，再按重試。</span>
            </label>
          )}
          {pending.length > 0 && (
            <button className="button-secondary" onClick={() => {
              if (window.confirm(`要略過 ${pending.length} 張待上傳截圖並完成批次嗎？`)) void abandon(batchId);
            }}>略過待上傳圖片並完成</button>
          )}
        </div>
      )}
    </section>
  );
}
