"use client";

import { createBrowserClient } from "@supabase/ssr";
import Link from "next/link";
import { Brand } from "./brand";
import { VerifyPanel } from "./verify-panel";
import { planSearch } from "@/contracts/browse";
import { adjust, closeOver, goTo, openOver, usePlace, type View } from "./use-place";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { FailedAnalysis } from "./failed-analysis";
import { Icon } from "./icon";
import { ImportPanel } from "./import-panel";
import { RelatedPanel } from "./related-panel";
import { LibraryPanel } from "./library-panel";
import { ReviewPanel } from "./review-panel";

export type BrowserSupabase = SupabaseClient;

function DemoLink() {
  return <p className="mt-4 text-sm"><Link className="font-bold underline" href="/demo">不用登入，先看示範</Link></p>;
}

export default function Workspace() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  // Browser clients subscribe to auth broadcasts. Instantiate only in the browser.
  const [client, setClient] = useState<BrowserSupabase | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [authError, setAuthError] = useState("");
  const [authPending, setAuthPending] = useState(false);

  useEffect(() => {
    if (!url || !key) return;
    const supabase = createBrowserClient(url, key);
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setClient(supabase);
      setUser(session?.user ?? null);
      setReady(true);
    });
    return () => data.subscription.unsubscribe();
  }, [url, key]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client) return;
    const form = new FormData(event.currentTarget);
    setAuthError("");
    setAuthPending(true);
    try {
      const { error } = await client.auth.signInWithPassword({
        email: String(form.get("email")).trim(),
        password: String(form.get("password")),
      });
      if (error) setAuthError("登入失敗，請確認電子郵件與密碼後再試。");
    } catch {
      setAuthError("暫時無法登入，請稍後再試。");
    } finally {
      setAuthPending(false);
    }
  }

  async function signOut() {
    if (!client) return;
    setAuthError("");
    setAuthPending(true);
    try {
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) setAuthError("登出失敗，請再試一次。");
      else window.history.replaceState(null, "", window.location.pathname);
    } catch {
      setAuthError("登出失敗，請再試一次。");
    } finally {
      setAuthPending(false);
    }
  }

  if (!url || !key) {
    return <><Brand /><p className="text-[var(--muted)]">請設定 Supabase URL 與公開金鑰以啟用登入。</p><DemoLink /></>;
  }

  if (!ready || !client) return <><Brand /><p role="status">正在確認登入狀態…</p></>;

  if (!user) {
    return (
      <><Brand /><section className="panel mx-auto mt-8 max-w-md">
        <h2 className="text-xl font-black">登入</h2>
        <form className="mt-4 grid gap-4" onSubmit={signIn}>
          <label className="grid gap-1 text-sm font-medium">
            電子郵件
            <input className="input" name="email" type="email" autoComplete="username" required />
          </label>
          <label className="grid gap-1 text-sm font-medium">
            密碼
            <input className="input" name="password" type="password" autoComplete="current-password" required />
          </label>
          <button className="button-primary" type="submit" disabled={authPending}>
            {authPending ? "登入中…" : "登入"}
          </button>
        </form>
        {authError && <p role="alert" className="mt-4 text-sm text-red-800">{authError}</p>}
        <DemoLink />
      </section></>
    );
  }

  return (
    <SignedInWorkspace key={user.id} client={client} user={user} signOut={signOut} signingOut={authPending} authError={authError} />
  );
}

function SignedInWorkspace({ client, user, signOut, signingOut, authError }: {
  client: BrowserSupabase; user: User; signOut: () => void; signingOut: boolean; authError: string;
}) {
  const { view, search, draft } = usePlace();
  const draftId = draft || null;
  const [drafts, setDrafts] = useState(0);
  const [keyword, setKeyword] = useState("");
  const [libraryRevision, setLibraryRevision] = useState(0);
  const refresh = useCallback(() => setLibraryRevision((current) => current + 1), []);

  useEffect(() => {
    const abort = new AbortController();
    // The badge is a hint, so a failed count simply leaves the last one.
    void client.from("cards").select("id", { count: "exact", head: true }).eq("state", "draft")
      .is("merged_into_id", null).eq("merged_archive", false).abortSignal(abort.signal)
      .then(({ count }) => { if (!abort.signal.aborted && count !== null) setDrafts(count); });
    return () => abort.abort();
  }, [client, libraryRevision]);

  useEffect(() => {
    function onBack() {
      // The search text itself stays out of the address, which only records that there is one.
      if (!new URLSearchParams(window.location.search).has("search")) setKeyword("");
    }
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, []);

  function go(next: View) {
    setKeyword("");
    goTo(next === "library" ? {} : { view: next });
    window.scrollTo(0, 0);
  }

  function find(text: string) {
    setKeyword(text);
    if (view !== "library") goTo({ search: "1" });
    else if (text && !search) goTo({ ...Object.fromEntries(new URLSearchParams(window.location.search)), search: "1", card: "" });
    else if (!text) adjust({ search: "" });
    // A place in the words replaces the place picked before. Otherwise 台南的美食 finds nothing while 台北 is picked.
    // Read from the address, because typing right after picking a place can come before the next render.
    const place = new URLSearchParams(window.location.search).get("place");
    if (place && !planSearch(text).places.every((name) => name === place)) adjust({ place: "", kind: "" });
  }

  const openDraft = useCallback((id: string | null) => {
    if (id) openOver("draft", id);
    else closeOver("draft");
  }, []);

  return (<>
    <header className="app-header" data-view={view}>
      <Brand />
      <label className="search">
        <Icon name="search" />
        <input type="search" aria-label="搜尋收藏" placeholder="搜尋店名、地址、內容" value={keyword} onChange={(event) => find(event.target.value)} />
      </label>
      <nav aria-label="工作區" className="workspace-nav">
        <button className="nav-home" aria-current={view === "library" ? "page" : undefined} onClick={() => go("library")}><Icon name="lodging" />今天</button>
        <button className="nav-add" aria-current={view === "imports" ? "page" : undefined} onClick={() => go("imports")}>
          <span className="lg:hidden"><Icon name="plus" size={24} /></span><span className="sr-only lg:not-sr-only">加截圖</span></button>
        <button className="nav-review" aria-current={view === "inbox" ? "page" : undefined} onClick={() => go("inbox")}>
          <Icon name="inbox" />確認{drafts > 0 && <span className="badge">{drafts}</span>}</button>
      </nav>
      <button className="settings-button" aria-label="設定" popoverTarget="settings-menu"><Icon name="settings" /></button>
      <div id="settings-menu" popover="auto" className="settings-menu">
        <p className="truncate px-3 py-1 text-xs text-[var(--muted)]">{user.email}</p>
        <button popoverTarget="settings-menu" popoverTargetAction="hide" onClick={() => go("groups")}>管理分類與集合</button>
        <button onClick={signOut} disabled={signingOut}>登出</button>
      </div>
    </header>
    {authError && <p role="alert" className="mb-3 text-sm text-red-800">{authError}</p>}
    <div hidden={view !== "imports"} className="page-narrow">
      <ImportPanel client={client} userId={user.id} onResults={go} onOpenCard={(id) => goTo({ card: id })} onBatchChanged={refresh} onDraftsChanged={refresh} onReview={(id) => goTo({ view: "inbox", draft: id })} />
    </div>
    {view === "inbox" && (
      <div className="grid gap-4">
        <ReviewPanel revision={libraryRevision} client={client} draftId={draftId} onReview={openDraft} onConfirm={refresh} />
        <VerifyPanel client={client} revision={libraryRevision} paused={draftId !== null} onStart={() => openDraft(null)} onChanged={refresh} />
        <RelatedPanel client={client} onChange={(id) => { openDraft(id ?? null); refresh(); }} />
        <FailedAnalysis client={client} />
      </div>
    )}
    {(view === "library" || view === "groups") && (
      <LibraryPanel key={view} client={client} userId={user.id}
        revision={libraryRevision} groupsOnly={view === "groups"} keyword={keyword} drafts={drafts}
        onClear={() => find("")} onReview={() => go("inbox")} onImport={() => go("imports")} />
    )}
  </>);
}
