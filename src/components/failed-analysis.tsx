import { useEffect, useState } from "react";
import { importUrl } from "@/contracts/imports";
import type { JobErrorCode } from "@/contracts/jobs";
import { errorLabels } from "./import-panel";
import type { BrowserSupabase } from "./workspace";

type Failed = { id: string; batch_id: string; item_index: number; image_id: string | null; error_code: JobErrorCode };

export function FailedAnalysis({ client }: { client: BrowserSupabase }) {
  const [items, setItems] = useState<Failed[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    void client.from("analysis_jobs").select("id,batch_id,item_index,image_id,error_code")
      .eq("state", "failed").order("created_at", { ascending: false }).limit(100).abortSignal(abort.signal)
      .overrideTypes<Failed[], { merge: false }>().then(({ data, error }) => {
        if (abort.signal.aborted) return;
        if (error) setError("無法載入失敗項目。");
        else setItems(data);
      });
    return () => abort.abort();
  }, [client, revision]);

  async function retry(item: Failed) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`${importUrl(item.batch_id, item.item_index)}/retry`, { method: "POST" });
      if (!response.ok) throw new Error();
      // The authenticated progress endpoint can advance retry work on Preview.
      void fetch(importUrl(item.batch_id), { cache: "no-store" }).catch(() => undefined);
      setItems((previous) => previous?.filter(({ id }) => id !== item.id) ?? null);
      setNotice("已排入重試。");
    } catch {
      setError("無法重試這張截圖，請稍後再試。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="failures-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="failures-heading" className="text-xl font-semibold">失敗的截圖</h2>
        <button className="button-secondary" onClick={() => { setError(""); setRevision((value) => value + 1); }}>重新整理失敗項目</button>
      </div>
      {error && <p role="alert" className="mt-2 text-red-800">{error}</p>}
      {notice && <p role="status" className="mt-2 text-teal-800">{notice}</p>}
      {!items && !error && <p role="status" className="mt-2">正在載入失敗項目…</p>}
      {items?.length === 0 && <p className="mt-2 text-sm text-stone-600">沒有需要重試的截圖。</p>}
      <ul className="divide-y divide-stone-200">
        {items?.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
            <span>批次 {item.batch_id.slice(0, 8)} · 第 {item.item_index + 1} 張 · {errorLabels[item.error_code]}</span>
            {item.image_id
              ? <button className="button-secondary" disabled={busy} onClick={() => void retry(item)}>重試分析</button>
              : <span className="text-stone-600">請重新匯入原圖</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
