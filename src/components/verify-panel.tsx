import { useEffect, useState } from "react";
import { CardDetails } from "./card-details";
import { CardReader } from "./card-reader";
import type { BrowserSupabase } from "./workspace";

/** Shows cards the AI saved by itself, one at a time next to the screenshot, so mistakes are quick to spot. */
export function VerifyPanel({ client, revision, paused, onStart, onChanged }: {
  client: BrowserSupabase; revision: number; paused: boolean; onStart: () => void; onChanged: () => void;
}) {
  const [ids, setIds] = useState<string[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [active, setActive] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    void client.from("cards").select("id").eq("state", "confirmed").eq("archive_method", "automatic").is("human_reviewed_at", null)
      .is("merged_into_id", null).eq("merged_archive", false).order("created_at", { ascending: false }).order("id")
      .abortSignal(abort.signal).then(({ data, error }) => {
        if (abort.signal.aborted) return;
        setFailed(Boolean(error));
        if (data) setIds(data.map(({ id }) => id));
      });
    return () => abort.abort();
  }, [client, revision]);

  const waiting = ids.filter((id) => !skipped.includes(id));
  const current = waiting.at(0);
  if (failed) return <p role="alert" className="text-red-800">無法載入還沒核對的收藏。</p>;
  if (!ids.length) return null;

  return (
    <section className="panel" aria-labelledby="verify-heading">
      <h2 id="verify-heading" className="text-2xl font-black">還沒核對 <span className="text-base font-medium text-[var(--muted)]">{ids.length} 張</span></h2>
      <p className="mt-1 text-sm text-[var(--muted)]">這些是 AI 直接收藏的，店名或地址可能抄錯。對照截圖看一眼就好。</p>
      {active && !paused && current
        ? <CardDetails key={current} label={`還有 ${waiting.length} 張`} closeLabel="先看到這裡" onClose={() => setActive(false)}>
          <CardReader client={client} id={current} verifying onSkip={() => setSkipped([...skipped, current])}
            onChanged={(_message, confirmed) => {
              // Saving an edit also records that a person has seen the card.
              if (confirmed) setIds(ids.filter((id) => id !== current));
              onChanged();
            }} />
        </CardDetails>
        : <button className="button-primary mt-4" onClick={() => { setSkipped([]); setActive(true); onStart(); }}>
          {active && !paused ? "再看一次跳過的" : "開始核對"}</button>}
    </section>
  );
}
