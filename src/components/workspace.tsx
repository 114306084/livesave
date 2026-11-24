"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ImportPanel } from "./import-panel";
import { RelatedPanel } from "./related-panel";
import { LibraryPanel } from "./library-panel";
import { ReviewPanel } from "./review-panel";

export type BrowserSupabase = SupabaseClient;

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
    return <p className="text-stone-600">請設定 Supabase URL 與公開金鑰以啟用登入。</p>;
  }

  if (!ready || !client) return <p role="status">正在確認登入狀態…</p>;

  if (!user) {
    return (
      <section className="max-w-md rounded-xl border border-stone-200 bg-white p-6">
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
      </section>
    );
  }

  return (
    <div className="grid gap-6" key={user.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="break-all text-sm text-stone-600">{user.email}</span>
        <button className="button-secondary" onClick={signOut} disabled={authPending}>登出</button>
      </div>
      {authError && <p role="alert" className="text-sm text-red-800">{authError}</p>}
      <SignedInWorkspace client={client} userId={user.id} />
    </div>
  );
}

function SignedInWorkspace({ client, userId }: { client: BrowserSupabase; userId: string }) {
  const [draftId, setDraftId] = useState<string | null>(null);
  const [libraryRevision, setLibraryRevision] = useState(0);
  const refreshLibrary = useCallback(() => setLibraryRevision((current) => current + 1), []);

  return (
    <>
      <ImportPanel client={client} userId={userId} onDraftsChanged={refreshLibrary} onReview={(id) => {
        setDraftId(id);
        document.getElementById("review-heading")?.focus();
      }} />
      <ReviewPanel revision={libraryRevision} client={client} draftId={draftId} onReview={setDraftId} onConfirm={() => setLibraryRevision((current) => current + 1)} />
      <RelatedPanel client={client} onChange={(id) => {
        if (id) setDraftId(id);
        else setDraftId(null);
        setLibraryRevision((current) => current + 1);
      }} />
      <LibraryPanel client={client} userId={userId} revision={libraryRevision} />
    </>
  );
}
