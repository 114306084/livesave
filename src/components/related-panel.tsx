import { useCallback, useEffect, useState } from "react";
import type { BrowserSupabase } from "./workspace";

type Source = { cardId: string; imageIds: string[]; value: unknown };
type Revision = {
  title: string; summary: string; category: string | null; fields: Record<string, string | null>;
  collections: { id: string; name: string }[]; imageIds: string[];
};
type Suggestion = {
  id: string; first_card_id: string | null; second_card_id: string | null; state: "pending" | "accepted" | "rejected";
  result_card_id: string | null; reason: string; split_at: string | null;
  source_cards: { id: string; title: string }[]; split_revision: Revision | null;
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
        .select("id,first_card_id,second_card_id,state,result_card_id,reason,split_at,conflict_fields,field_sources,source_cards,split_revision")
        .neq("state", "rejected").order("id").limit(100).overrideTypes<Suggestion[], { merge: false }>();
      if (result.error) throw result.error;
      const ids = [...new Set(result.data.flatMap((row) => [row.first_card_id, row.second_card_id]).filter((id): id is string => id !== null))];
      if (ids.length) {
        const cards = await client.from("cards").select("id,title,merged_into_id,merged_archive").in("id", ids);
        if (cards.error) throw cards.error;
        setTitles(Object.fromEntries(cards.data.map((card) => [card.id, card.title])));
        const available = new Set(cards.data.filter((card) => !card.merged_into_id && !card.merged_archive).map((card) => card.id));
        setRows(result.data.filter((row) => row.state === "accepted" ||
          (row.first_card_id && row.second_card_id && available.has(row.first_card_id) && available.has(row.second_card_id))));
      } else {
        setRows(result.data.filter((row) => row.state === "accepted"));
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
    if (decision === "split" && !window.confirm("拆分會恢復原卡，並在建議歷史保留目前的合併版本與集合。確定拆分？")) {
      setBusy(false);
      return;
    }
    const response = await client.rpc("resolve_merge_suggestion", { suggestion_id: row.id, decision });
    if (response.error) {
      await refresh();
      setError("無法更新合併建議。請確認兩張來源卡片仍可合併。");
      return;
    }
    onChange(decision === "accept" && typeof response.data === "string" ? response.data : undefined);
    await refresh();
  }

  const pending = rows.filter(({ state }) => state === "pending");
  const history = rows.filter(({ state }) => state === "accepted");

  function renderRows(items: Suggestion[]) {
    return (
      <ul className="mt-3 divide-y divide-[var(--line)]">
        {items.map((row) => (
          <li key={row.id} className="grid gap-2 py-3">
            <p className="font-medium">{row.first_card_id ? titles[row.first_card_id] ?? row.source_cards[0]?.title : row.source_cards[0]?.title} ／ {row.second_card_id ? titles[row.second_card_id] ?? row.source_cards[1]?.title : row.source_cards[1]?.title}</p>
            <p className="text-sm text-[var(--muted)]">{row.reason}</p>
            {row.state === "pending" && <div className="flex flex-wrap gap-2">
              <button className="button-primary" disabled={busy} onClick={() => void resolve(row, "accept")}>接受合併</button>
              <button className="button-secondary" disabled={busy} onClick={() => void resolve(row, "reject")}>拒絕建議</button>
            </div>}
            {row.state === "accepted" && <>
              <p>{row.split_at ? "已拆分，原卡片已恢復。" : "已合併，原始截圖均保留。"}</p>
              {!row.split_at && <button className="button-secondary justify-self-start" disabled={busy} onClick={() => void resolve(row, "split")}>拆分並恢復原卡片</button>}
              {row.split_revision && <details>
                <summary>查看拆分前的合併版本</summary>
                <div className="mt-2 grid gap-2 break-words text-sm">
                  <p className="font-medium">{row.split_revision.title}</p>
                  <p>{row.split_revision.summary}</p>
                  <p>{row.split_revision.category}</p>
                  <dl>{Object.entries(row.split_revision.fields).map(([field, value]) => <div key={field} className="flex gap-2">
                    <dt>{field}</dt><dd className="min-w-0 break-all">{value ?? "無值"}</dd>
                  </div>)}</dl>
                  <p>拆分前集合{row.split_revision.collections.length ? `｜${row.split_revision.collections.map(({ name }) => name).join("、")}` : "｜無"}</p>
                  <p>來源原圖共 {row.split_revision.imageIds.length} 張</p>
                </div>
              </details>}
              <details>
                <summary>欄位來源{row.conflict_fields.length > 0 && "與待確認的擷取差異"}</summary>
                <ul className="mt-2 grid gap-2 text-sm">
                  {Object.entries(row.field_sources).map(([field, sources]) => <li key={field}>
                    <p className="font-medium">{field}{row.conflict_fields.includes(field) && " · 待確認"}</p>
                    {sources.map((source) => <p key={source.cardId} className="break-all">
                      {titles[source.cardId] ?? row.source_cards.find(({ id }) => id === source.cardId)?.title}（{source.imageIds.length} 張來源）｜{typeof source.value === "string" ? source.value : "無值"}
                    </p>)}
                  </li>)}
                </ul>
              </details>
            </>}
          </li>
        ))}
      </ul>
    );
  }

  if (!rows.length && !error) return null;

  return (
    <section className="panel" aria-labelledby="related-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="related-heading" className="text-xl font-semibold">相關截圖建議</h2>
        <button className="button-secondary" disabled={busy} onClick={() => void refresh()}>重新整理建議</button>
      </div>
      {error && <p role="alert" className="text-red-800">{error}</p>}
      {!pending.length && !busy && !error && <p className="mt-2 text-[var(--muted)]">目前沒有相關截圖建議。</p>}
      {renderRows(pending)}
      {history.length > 0 && (
        <details className="mt-4 rounded-lg border border-[var(--line)] p-3">
          <summary className="cursor-pointer font-medium">合併歷史與拆分</summary>
          {renderRows(history)}
        </details>
      )}
    </section>
  );
}
