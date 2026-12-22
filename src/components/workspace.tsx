"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { FailedAnalysis } from "./failed-analysis";
import { ImportPanel } from "./import-panel";
import { RelatedPanel } from "./related-panel";
import { LibraryPanel } from "./library-panel";
import { ReviewPanel } from "./review-panel";

export type BrowserSupabase = SupabaseClient;

function Header({ children }: { children?: ReactNode }) {
  return (
    <header className="mb-3 flex items-center gap-3 sm:mb-5">
      <span className="brand-mark" aria-hidden="true">♡</span>
      <h1 className="mr-auto text-2xl font-bold tracking-tight sm:text-3xl">LiveSave</h1>
      {children}
    </header>
  );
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
    } catch {
      setAuthError("登出失敗，請再試一次。");
    } finally {
      setAuthPending(false);
    }
  }

  if (!url || !key) {
    return <><Header /><p className="text-stone-600">請設定 Supabase URL 與公開金鑰以啟用登入。</p></>;
  }

  if (!ready || !client) return <><Header /><p role="status">正在確認登入狀態…</p></>;

  if (!user) {
    return (
      <><Header /><section className="panel mx-auto mt-8 max-w-md">
        <h2 className="text-xl font-semibold">登入</h2>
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
      </section></>
    );
  }

  return (
    <div key={user.id}>
      <Header>
        <span className="hidden max-w-xs truncate text-xs text-[var(--muted)] sm:block">{user.email}</span>
        <button className="button-secondary" onClick={signOut} disabled={authPending}>登出</button>
      </Header>
      {authError && <p role="alert" className="mb-3 text-sm text-red-800">{authError}</p>}
      <SignedInWorkspace client={client} userId={user.id} />
    </div>
  );
}

function SignedInWorkspace({ client, userId }: { client: BrowserSupabase; userId: string }) {
  const [openedCardId, setOpenedCardId] = useState<string | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [libraryRevision, setLibraryRevision] = useState(0);
  const [view, setView] = useState<"library" | "inbox" | "imports" | "groups">("library");
  const refresh = useCallback(() => setLibraryRevision((current) => current + 1), []);
  const tabs = [
    ["library", "收藏庫", "♡"], ["inbox", "待處理", "✦"], ["imports", "匯入", "＋"], ["groups", "分類", "◈"],
  ] as const;

  return (
    <div className="grid min-w-0 gap-3 md:grid-cols-[11rem_minmax(0,1fr)] md:gap-5">
      <nav aria-label="工作區" className="workspace-nav grid grid-cols-4 gap-1 self-start md:grid-cols-1">
        {tabs.map(([key, label, icon]) => (
          <button key={key} aria-current={view === key ? "page" : undefined}
            className="workspace-tab"
            onClick={() => { setOpenedCardId(null); setView(key); }}><span className="mr-1 hidden sm:inline md:mr-2" aria-hidden="true">{icon}</span>{label}</button>
        ))}
      </nav>
      <div className="min-w-0">
        <div hidden={view !== "imports"}>
          <ImportPanel client={client} userId={userId} onResults={(next) => { setOpenedCardId(null); setView(next); }} onOpenCard={(id) => { setOpenedCardId(id); setView("library"); }} onBatchChanged={refresh} onDraftsChanged={refresh} onReview={(id) => {
            setDraftId(id);
            setView("inbox");
          }} />
        </div>
        {view === "inbox" && (
          <div className="grid gap-4">
            <ReviewPanel revision={libraryRevision} client={client} draftId={draftId} onReview={setDraftId} onConfirm={refresh} />
            <RelatedPanel client={client} onChange={(id) => { setDraftId(id ?? null); refresh(); }} />
            <FailedAnalysis client={client} />
          </div>
        )}
        {(view === "library" || view === "groups") && (
          <LibraryPanel key={openedCardId ?? view} initialCardId={openedCardId} client={client} userId={userId} revision={libraryRevision} groupsOnly={view === "groups"} />
        )}
      </div>
    </div>
  );
}
