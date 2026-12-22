import Image from "next/image";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  imageMimeTypes, importUrl, maxBatchSize, maxImageBytes,
  type CompleteUploadResponse, type CreateImportResponse, type ImportApiError,
  type ImportApiErrorCode, type ImportItemProgress, type ImportProgress,
  type SignUploadRequest, type SignUploadResponse,
} from "@/contracts/imports";
import { categoryNames, reviewReasonLabels, type ReviewReason } from "@/contracts/organization";
import { batchStates, itemProgressLabel, primaryBatchState } from "@/contracts/import-progress";
import type { BatchState, JobErrorCode } from "@/contracts/jobs";
import type { BrowserSupabase } from "./workspace";

const batchLabels: Record<BatchState, string> = {
  uploading: "等待上傳完成", processing: "分析中", completed: "處理完成",
  partial_failure: "部分失敗", failed: "批次失敗",
};

export const errorLabels: Record<JobErrorCode | ImportApiErrorCode, string> = {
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

function rejectionReason(file: File) {
  if (file.size === 0) return "檔案是空的";
  if (file.size > maxImageBytes) return "超過 10 MiB";
  return "只支援 PNG、JPEG 或 WebP";
}

function readLastBatch(key: string) {
  try {
    return localStorage.getItem(key) ?? sessionStorage.getItem(key);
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
  client, userId, onOpenCard, onReview, onResults, onBatchChanged, onDraftsChanged,
}: {
  client: BrowserSupabase;
  userId: string;
  onOpenCard: (id: string) => void;
  onReview: (id: string) => void;
  onResults: (view: "library" | "inbox") => void;
  onBatchChanged: () => void;
  onDraftsChanged: () => void;
}) {
  const sessionKey = `livesave:batch:${userId}`;
  const [batchId, setBatchId] = useState(() => readLastBatch(sessionKey));
  const [recent, setRecent] = useState<{ id: string; created_at: string; expected_count: number; sealed_at: string | null }[]>([]);
  const [historyError, setHistoryError] = useState("");
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [filenames, setFilenames] = useState<string[]>([]);
  const [chosenThumbnails, setChosenThumbnails] = useState<string[]>([]);
  const [savedThumbnails, setSavedThumbnails] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<keyof typeof batchStates | "all">("all");
  const [fileError, setFileError] = useState("");
  const [skipped, setSkipped] = useState<{ name: string; reason: string }[]>([]);
  const [requestError, setRequestError] = useState("");
  const [pollError, setPollError] = useState("");
  const [itemErrors, setItemErrors] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const active = useRef<AbortController | null>(null);
  const observedDrafts = useRef(new Set<string>());

  useEffect(() => {
    const abort = new AbortController();
    void client.from("import_batches").select("id,created_at,expected_count,sealed_at").eq("user_id", userId)
      .order("created_at", { ascending: false }).limit(10).abortSignal(abort.signal).then(({ data, error }) => {
        if (abort.signal.aborted) return;
        if (error) { setHistoryError("無法載入最近匯入。"); return; }
        setHistoryError("");
        setRecent(data);
        setBatchId((current) => current ?? data[0]?.id ?? null);
      });
    return () => abort.abort();
  }, [client, userId, batchId, historyRefresh]);

  useEffect(() => {
    const urls = files.map((file) => file ? URL.createObjectURL(file) : "");
    const timer = setTimeout(() => setChosenThumbnails(urls), 0);
    return () => { clearTimeout(timer); urls.forEach((url) => { if (url) URL.revokeObjectURL(url); }); };
  }, [files]);

  const imageKey = [...new Set(progress?.items.flatMap(({ imageId }) => imageId ?? []) ?? [])].join(",");
  useEffect(() => {
    if (!imageKey) return;
    let current = true;
    const paths = imageKey.split(",").map((id) => `${userId}/${id}`);
    async function load() {
      const { data } = await client.storage.from("screenshots").createSignedUrls(paths, 300);
      if (current && data) setSavedThumbnails(Object.fromEntries(data.flatMap(({ path, signedUrl }) =>
        path && signedUrl ? [[path.split("/").at(-1)!, signedUrl]] : [])));
    }
    void load();
    const timer = setInterval(() => void load(), 240000);
    return () => { current = false; clearInterval(timer); };
  }, [client, imageKey, userId]);

  function chooseBatch(id: string) {
    if (id === batchId || busy) return;
    setProgress(null);
    setFilter("all");
    setFiles([]);
    setSkipped([]);
    setFilenames([]);
    setItemErrors({});
    setBatchId(id);
    try { localStorage.setItem(sessionKey, id); } catch { /* Navigation is still available. */ }
  }

  useEffect(() => {
    let changed = false;
    for (const item of progress?.items ?? []) {
      const id = item.analysis?.draftId;
      if (id && !observedDrafts.current.has(id)) {
        observedDrafts.current.add(id);
        changed = true;
      }
    }
    if (changed) onDraftsChanged();
  }, [progress, onDraftsChanged]);


  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    function reconnect() {
      setRefresh((value) => value + 1);
      setHistoryRefresh((value) => value + 1);
    }
    window.addEventListener("online", reconnect);
    return () => window.removeEventListener("online", reconnect);
  }, []);

  useEffect(() => {
    if (!batchId || busy) return;
    const poll = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function readProgress(id: string) {
      try {
        const data = await api<ImportProgress>(importUrl(id), { signal: AbortSignal.any([poll.signal, AbortSignal.timeout(15000)]) });
        if (poll.signal.aborted) return;
        setProgress(data);
        setPollError("");
        if (shouldPoll(data)) timer = setTimeout(() => void readProgress(id), 2500);
      } catch (error) {
        if (!poll.signal.aborted) {
          if (error instanceof ImportError && error.code === "not_found") {
            try { localStorage.removeItem(sessionKey); sessionStorage.removeItem(sessionKey); } catch { /* History remains available. */ }
            setProgress(null);
            setBatchId(null);
            return;
          }
          setPollError(navigator.onLine ? describeError(error) : "目前離線，連線後會重新載入此批次。");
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
  }, [batchId, busy, refresh, sessionKey]);

  function chooseFiles(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.currentTarget.files ?? []);
    setFiles([]);
    setFileError("");
    setSkipped([]);
    const accepted = selected.filter(getFileInfo);
    if (accepted.length > maxBatchSize) {
      event.currentTarget.value = "";
      setFileError(`每批最多可選 ${maxBatchSize} 張截圖。`);
      return;
    }
    setSkipped(selected.filter((file) => !getFileInfo(file)).map((file) => ({ name: file.name, reason: rejectionReason(file) })));
    if (!accepted.length) event.currentTarget.value = "";
    setFiles(accepted);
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
        "/api/imports", signal, { expectedCount: files.length, filenames: files.map(({ name }) => name) },
      );
      try {
        localStorage.setItem(sessionKey, id);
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

  const finishedCount = progress?.items.filter(({ state }) => ["succeeded", "failed", "duplicate"].includes(state)).length ?? 0;
  const effectiveStates = progress?.items.map(({ analysis, state }) => analysis?.state ?? state) ?? [];
  const waitingLabel = effectiveStates.includes("running") ? "分析中"
    : progress?.items.some(({ analysis }) => analysis?.state === "retry_wait" &&
      analysis.errorCode === "provider_rate_limited") ? "配額暫停"
      : effectiveStates.includes("retry_wait") ? "等待重試" : "排隊中";
  const byState = Object.groupBy(progress?.items ?? [], primaryBatchState);
  const shownItems = filter === "all" ? progress?.items ?? [] : byState[filter] ?? [];
  const settled = progress && progress.state !== "uploading" && !shouldPoll(progress);
  const resultItems = progress?.items.filter(({ state }) => state !== "duplicate") ?? [];
  const automatic = resultItems.filter(({ analysis }) => analysis?.outcome === "automatic").length;
  const review = resultItems.filter(({ analysis }) => analysis?.draftId).length;
  const failed = resultItems.filter(({ state }) => state === "failed").length;
  const duplicates = (progress?.items.length ?? 0) - resultItems.length;
  const grouped = Object.groupBy(resultItems, ({ analysis }) => analysis?.category ?? "uncategorized");
  const resultKey = settled ? `${batchId}:${automatic}:${review}:${failed}` : null;
  useEffect(() => {
    if (resultKey) onBatchChanged();
  }, [resultKey, onBatchChanged]);

  const pending = progress?.items.filter(({ state }) => state === "awaiting_upload") ?? [];
  const uploading = progress?.state === "uploading";
  const needsReselection = pending.some(({ index }) => !files[index]);

  function reselectPending(event: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(event.currentTarget.files ?? []);
    if (picked.length !== pending.length || picked.some((file) => !getFileInfo(file))) {
      event.currentTarget.value = "";
      setFileError(`請依順序選回 ${pending.length} 張符合格式的待上傳圖片。`);
      return;
    }
    setFileError("");
    const chosen = files.slice();
    const names = filenames.slice();
    pending.forEach(({ index }, position) => { chosen[index] = picked[position]; names[index] = picked[position].name; });
    setFiles(chosen);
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
      <p className="mt-2 text-sm text-stone-600">批次進度會保留。Preview 的分析由開啟頁面時的請求推進。關閉網站後，尚未完成的工作可能等到你再次開啟才繼續。</p>
      {!uploading && !busy && (
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-sm font-medium">
            選擇截圖
            <input id="import-files" className="input max-w-full" type="file" multiple accept={imageMimeTypes.join(",")} onChange={chooseFiles} />
          </label>
          <button className="button-primary" disabled={!files.length} onClick={() => void start()}>
            匯入{files.length ? ` ${files.length} 張` : ""}
          </button>
        </div>
      )}
      {!uploading && !busy && files.length > 0 && <div className="mt-3">
        <p role="status" className="text-sm font-medium">已選 {files.length} 張，格式與大小檢查通過。</p>
        <ul className="mt-2 flex max-w-full gap-2 overflow-x-auto pb-2">
          {files.map((file, index) => <li className="w-20 shrink-0" key={index}>
            {chosenThumbnails[index] && <Image src={chosenThumbnails[index]} width={80} height={64} alt="" unoptimized className="h-16 w-20 rounded object-cover" />}
            <span className="block truncate text-xs" title={file.name}>{file.name}</span>
          </li>)}
        </ul>
      </div>}
      {historyError && <div className="mt-3 flex items-center gap-2">
        <p role="alert" className="text-sm text-red-800">{historyError}</p>
        <button className="button-secondary" onClick={() => setHistoryRefresh((value) => value + 1)}>重新載入最近匯入</button>
      </div>}
      {recent.length > 0 && <label className="mt-4 grid gap-1 text-sm font-medium">
        最近匯入批次
        <select className="input" disabled={busy} value={recent.some(({ id }) => id === batchId) ? batchId! : ""}
          onChange={(event) => chooseBatch(event.target.value)}>
          <option value="" disabled>選擇批次</option>
          {recent.map(({ id, created_at, expected_count, sealed_at }) => <option key={id} value={id}>
            {new Intl.DateTimeFormat("zh-TW", { dateStyle: "short", timeStyle: "short" }).format(new Date(created_at))} · {expected_count} 張{!sealed_at && " · 尚待上傳"}
          </option>)}
        </select>
      </label>}
      {fileError && <p role="alert" className="mt-3 text-sm text-red-800">{fileError}</p>}
      {skipped.length > 0 && <div role="alert" className="mt-3 text-sm text-red-800">
        <p className="font-medium">有 {skipped.length} 張無法匯入{files.length > 0 && "，其餘可以繼續"}：</p>
        <ul className="mt-1 max-h-40 list-disc overflow-auto pl-5">
          {skipped.map(({ name, reason }, index) => <li key={index} className="break-all">{name}（{reason}）</li>)}
        </ul>
      </div>}
      {busy && <p role="status" className="mt-3 text-sm text-stone-600">正在處理上傳…</p>}
      {(requestError || pollError) && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-red-800">{requestError || pollError}</p>
          {batchId && !busy && <button className="button-secondary" onClick={() => { setRequestError(""); setRefresh((current) => current + 1); }}>重新查詢</button>}
        </div>
      )}
      {progress && (
        <div className="mt-5">
          <div className="flex justify-between gap-2 text-sm font-medium" aria-live="polite">
            <span>{progress.state === "processing" ? waitingLabel : batchLabels[progress.state]}</span>
            <span>{finishedCount} / {progress.items.length} 張</span>
          </div>
          {progress.createdAt && <p className="text-sm text-stone-600">建立於 <time dateTime={progress.createdAt}>
            {new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium", timeStyle: "short" }).format(new Date(progress.createdAt))}
          </time></p>}
          <progress aria-label="批次完成張數" className="mt-2 w-full" max={progress.items.length} value={finishedCount} />
          <dl aria-label="批次主要狀態" className="my-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
            {Object.entries(batchStates).map(([key, title]) => <div key={key} className="rounded bg-stone-100 p-2">
              <dt>{title}</dt><dd>{byState[key as keyof typeof batchStates]?.length ?? 0}</dd>
            </div>)}
          </dl>
          {settled && (
            <div className="my-4 rounded-xl paper-summary p-4 text-sm">
              <h3 className="font-semibold">本批整理成果</h3>
              <dl className="mt-2 grid grid-cols-3 gap-2">
                {[["自動整理", automatic], ["需確認", review], ["分析失敗", failed]].map(([label, count]) =>
                  <div key={label}><dt>{label}</dt><dd className="text-2xl font-semibold">{count}</dd></div>)}
              </dl>
              {duplicates > 0 && <p className="mt-2">略過 {duplicates} 張重複截圖</p>}
              <ul className="mt-2 flex flex-wrap gap-x-3">
                {Object.entries(categoryNames).flatMap(([key, name]) => {
                  const count = grouped[key as keyof typeof grouped]?.length;
                  return count ? [<li key={key}>{name} {count}</li>] : [];
                })}
              </ul>
              <div className="mt-3 flex flex-wrap gap-2">
                <button className="button-primary" onClick={() => onResults("library")}>查看整理結果</button>
                {(review > 0 || failed > 0) && <button className="button-secondary" onClick={() => onResults("inbox")}>前往待處理</button>}
              </div>
            </div>
          )}
          <details open={!settled} className="mt-2">
            <summary className="cursor-pointer text-sm font-medium">單張進度與診斷</summary>
          <label className="mt-2 grid gap-1 text-sm">篩選單張狀態
            <select className="input" value={filter} onChange={(event) => setFilter(event.target.value as typeof filter)}>
              <option value="all">全部圖片</option>
              {Object.entries(batchStates).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
            </select>
          </label>
          {shownItems.length === 0 && <p className="mt-2 text-sm">此狀態沒有圖片。</p>}
          <ul className="mt-2 max-h-80 divide-y divide-stone-200 overflow-auto rounded-lg border border-stone-200">
            {shownItems.map((item) => {
              const { index, state, errorCode, jobId, analysis, imageId } = item;
              const failure = errorCode ?? analysis?.errorCode;
              const error = itemErrors[index] || (failure && errorLabels[failure]);
              const draftId = analysis?.draftId;
              return (
                <li className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm" key={jobId}>
                  <div className="flex min-w-0 items-center gap-2">
                    {imageId && savedThumbnails[imageId] && <a href={savedThumbnails[imageId]} target="_blank" rel="noopener noreferrer" aria-label={`查看第 ${index + 1} 張原圖`}>
                      <Image src={savedThumbnails[imageId]} width={48} height={48} alt="" unoptimized className="size-12 rounded object-cover" />
                    </a>}
                    <span className="min-w-0 break-all">{item.filename ?? filenames[index] ?? `第 ${index + 1} 張`}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-stone-600">
                      {itemProgressLabel(item)}
                    </span>
                    {analysis?.category && <span>{categoryNames[analysis.category]}</span>}
                    {draftId && analysis?.reviewReasons?.map((reason) => <span key={reason} className="text-stone-600">{reviewReasonLabels[reason as ReviewReason] ?? reason}</span>)}
                    {error && <span className="text-red-800">{error}</span>}
                    {imageId && (analysis?.state ?? state) === "failed" && batchId && (
                      <button className="button-secondary" disabled={busy} onClick={() => void perform(async (signal) => {
                        setProgress(await post<ImportProgress>(`${importUrl(batchId, index)}/retry`, signal));
                      })}>重試分析</button>
                    )}
                    {analysis?.cardState === "confirmed" && analysis.cardId && <button className="button-secondary" onClick={() => onOpenCard(analysis.cardId!)}>查看收藏卡片</button>}
                    {draftId && <button className="button-secondary" onClick={() => onReview(draftId)}>審核草稿</button>}
                  </div>
                </li>
              );
            })}
          </ul>
          </details>
        </div>
      )}
      {batchId && uploading && !busy && (
        <div className="mt-3 flex flex-wrap gap-2">
          {!pending.length && <button className="button-primary" onClick={() => void perform((signal) => seal(batchId, signal))}>完成上傳</button>}
          {pending.length > 0 && !needsReselection && (
            <button className="button-primary" onClick={() => void perform((signal) => sendItems(batchId, pending.map(({ index }) => index), signal))}>
              重試待上傳圖片
            </button>
          )}
          {needsReselection && <label className="grid w-full min-w-0 gap-1 text-sm">
            依順序選回待上傳截圖
            <input className="input max-w-full" type="file" multiple accept={imageMimeTypes.join(",")} onChange={reselectPending} />
          </label>}
          {pending.length > 0 && (
            <button className="button-secondary" onClick={() => {
              if (window.confirm(`要略過 ${pending.length} 張待上傳截圖嗎？`)) void abandon(batchId);
            }}>略過待上傳圖片並完成</button>
          )}
        </div>
      )}
    </section>
  );
}
