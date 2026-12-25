"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Brand } from "@/components/brand";
import { CardDetails } from "@/components/card-details";
import { CardReader } from "@/components/card-reader";
import { Icon } from "@/components/icon";
import { LibraryPanel } from "@/components/library-panel";
import { adjust, goTo, usePlace } from "@/components/use-place";
import { createDemoClient } from "./client";

/** The real library over made-up cards, so visitors can try it without an account. */
export default function DemoWorkspace() {
  const [client] = useState(() => createDemoClient());
  const { view, search } = usePlace();
  const [keyword, setKeyword] = useState("");
  const [revision, setRevision] = useState(0);
  const [drafts, setDrafts] = useState<{ id: string }[]>([]);
  const [message, setMessage] = useState("");
  const refresh = useCallback(() => setRevision((current) => current + 1), []);
  const reviewing = view === "inbox";

  useEffect(() => {
    let current = true;
    void client.from("cards").select("id").eq("state", "draft").order("created_at", { ascending: false })
      .then(({ data }) => { if (current) setDrafts(data ?? []); });
    return () => { current = false; };
  }, [client, revision]);

  function go(next: "library" | "inbox") {
    setKeyword("");
    setMessage("");
    goTo(next === "library" ? {} : { view: next });
    window.scrollTo(0, 0);
  }

  function find(text: string) {
    setKeyword(text);
    if (view !== "library") goTo({ search: "1" });
    else if (text && !search) goTo({ search: "1" });
    else if (!text) adjust({ search: "" });
  }

  return (<>
    <p className="paper-summary mb-3 rounded-2xl px-4 py-2 text-sm">
      示範模式：資料皆為虛構，修改只留在這個分頁。AI 分析與匯入需要登入。 <Link className="font-bold underline" href="/">回到登入</Link>
    </p>
    <header className="app-header" data-view={view}>
      <Brand />
      <label className="search">
        <Icon name="search" />
        <input type="search" aria-label="搜尋收藏" placeholder="試試「台南的美食」" value={keyword} onChange={(event) => find(event.target.value)} />
      </label>
      <nav aria-label="工作區" className="workspace-nav">
        <button className="nav-home" aria-current={reviewing ? undefined : "page"} onClick={() => go("library")}><Icon name="lodging" />今天</button>
        <button className="nav-review" aria-current={reviewing ? "page" : undefined} onClick={() => go("inbox")}>
          <Icon name="inbox" />確認{drafts.length > 0 && <span className="badge">{drafts.length}</span>}</button>
      </nav>
    </header>
    {reviewing ? (
      <section className="panel" aria-labelledby="demo-review">
        <h2 id="demo-review" className="text-xl font-black">要你確認</h2>
        <p className="mt-1 text-sm text-[var(--muted)]">日期不清楚或缺少店名的結果不會直接收藏，先請你對照原圖。</p>
        {message && <p role="status" className="paper-feedback mt-3">{message}</p>}
        {drafts.length ? <CardDetails label="核對草稿" closeLabel="稍後處理" onClose={() => go("library")}>
          <CardReader key={drafts[0].id} client={client} id={drafts[0].id} state="draft" onChanged={(text) => {
            setMessage(text);
            refresh();
          }} />
        </CardDetails> : <p className="mt-6">都確認完了。</p>}
      </section>
    ) : (
      <LibraryPanel client={client} userId="demo" revision={revision} keyword={keyword} drafts={drafts.length}
        onClear={() => find("")} onReview={() => go("inbox")} />
    )}
  </>);
}
