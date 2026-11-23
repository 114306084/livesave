import Workspace from "@/components/workspace";

export default function Home() {
  return (
    <main className="mx-auto max-w-5xl px-5 py-10 sm:px-8 sm:py-16">
      <header className="mb-8 border-b border-stone-200 pb-6">
        <h1 className="text-4xl font-semibold tracking-tight text-teal-950">LiveSave</h1>
        <p className="mt-2 text-stone-600">匯入截圖、審核擷取資訊並收藏。</p>
      </header>
      <Workspace />
    </main>
  );
}
