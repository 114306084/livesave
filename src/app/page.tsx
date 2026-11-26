import Workspace from "@/components/workspace";

export default function Home() {
  return (
    <main className="mx-auto max-w-7xl px-4 py-5 sm:px-8 sm:py-8">
      <header className="mb-5 flex items-center gap-3 sm:mb-7">
        <span className="brand-mark" aria-hidden="true">✦</span>
        <div>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">LiveSave</h1>
          <p className="text-sm text-[var(--muted)]">你的截圖收藏</p>
        </div>
      </header>
      <Workspace />
    </main>
  );
}
