import { useCallback, useEffect, useState } from "react";
import type { BrowserSupabase } from "./workspace";

type Source = { cardId: string; imageIds: string[]; value: unknown };
type Suggestion = {
  id: string; first_card_id: string; second_card_id: string; state: "pending" | "accepted" | "rejected";
  result_card_id: string | null; reason: string; split_at: string | null;
  conflict_fields: string[]; field_sources: Record<string, Source[]>;
};
type Decision = "accept" | "reject" | "split";

export function RelatedPanel({ client, onChange }: { client: BrowserSupabase; onChange: (draftId?: string) => void }) {
  const [rows, setRows] = useState<Suggestion[]>([]);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const generated = await client.rpc("refresh_merge_suggestions");
      if (generated.error) throw generated.error;
      const result = await client.from("merge_suggestions")
        .select("id,first_card_id,second_card_id,state,result_card_id,reason,split_at,conflict_fields,field_sources")
        .neq("state", "rejected").order("id").limit(100).overrideTypes<Suggestion[], { merge: false }>();
      if (result.error) throw result.error;
      const ids = [...new Set(result.data.flatMap((row) => [row.first_card_id, row.second_card_id]))];
      if (ids.length) {
        const cards = await client.from("cards").select("id,title,merged_into_id,merged_archive").in("id", ids);
        if (cards.error) throw cards.error;
        setTitles(Object.fromEntries(cards.data.map((card) => [card.id, card.title])));
        const available = new Set(cards.data.filter((card) => !card.merged_into_id && !card.merged_archive).map((card) => card.id));
        setRows(result.data.filter((row) => row.state === "accepted" || (available.has(row.first_card_id) && available.has(row.second_card_id))));
      } else {
        setRows([]);
      }
    } catch {
      setError("無法讀取相關截圖建議。");
    } finally {
      setBusy(false);
    }
  }, [client]);

  useEffect(() => {
    const timer = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(timer);
  }, [refresh]);

  async function resolve(row: Suggestion, decision: Decision) {
    setBusy(true);
    setError("");
    const response = await client.rpc("resolve_merge_suggestion", { suggestion_id: row.id, decision });
    if (response.error) {
      await refresh();
      setError("無法更新合併建議。請確認兩張來源卡片仍可合併。");
      return;
    }
    onChange(decision === "accept" && typeof response.data === "string" ? response.data : undefined);
    await refresh();
  }

  return (
    <section className="panel" aria-labelledby="related-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="related-heading" className="text-xl font-semibold">相關截圖建議</h2>
        <button className="button-secondary" disabled={busy} onClick={() => void refresh()}>重新整理建議</button>
      </div>
      {error && <p role="alert" className="text-red-800">{error}</p>}
      {!rows.length && !busy && !error && <p className="mt-2 text-stone-600">目前沒有相關截圖建議。</p>}
      <ul className="mt-3 divide-y divide-stone-200">
        {rows.map((row) => (
          <li key={row.id} className="grid gap-2 py-3">
            <p className="font-medium">{titles[row.first_card_id]} ／ {titles[row.second_card_id]}</p>
            <p className="text-sm text-stone-600">{row.reason}</p>
            {row.state === "pending" && <div className="flex flex-wrap gap-2">
              <button className="button-primary" disabled={busy} onClick={() => void resolve(row, "accept")}>接受合併</button>
              <button className="button-secondary" disabled={busy} onClick={() => void resolve(row, "reject")}>拒絕建議</button>
            </div>}
            {row.state === "accepted" && <>
              <p>{row.split_at ? "已拆分，原卡片已恢復。" : "已合併，原始截圖均保留。"}</p>
              {!row.split_at && <button className="button-secondary justify-self-start" disabled={busy} onClick={() => void resolve(row, "split")}>拆分並恢復原卡片</button>}
              <details>
                <summary>欄位來源{row.conflict_fields.length > 0 && "與待確認的擷取差異"}</summary>
                <ul className="mt-2 grid gap-2 text-sm">
                  {Object.entries(row.field_sources).map(([field, sources]) => <li key={field}>
                    <p className="font-medium">{field}{row.conflict_fields.includes(field) && " · 待確認"}</p>
                    {sources.map((source) => <p key={source.cardId} className="break-all">
                      {titles[source.cardId]}（{source.imageIds.length} 張來源）｜{typeof source.value === "string" ? source.value : "無值"}
                    </p>)}
                  </li>)}
                </ul>
              </details>
            </>}
          </li>
        ))}
      </ul>
    </section>
  );
}
