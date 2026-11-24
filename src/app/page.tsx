import Workspace from "@/components/workspace";

export default function Home() {
  return (
    <main className="mx-auto max-w-7xl px-4 py-5 sm:px-8 sm:py-8">
      <header className="mb-8 border-b border-stone-200 pb-6">
        <h1 className="text-4xl font-semibold tracking-tight text-teal-950">LiveSave</h1>
        <p className="mt-2 text-stone-600">你的截圖收藏</p>
      </header>
      <Workspace />
    </main>
  );
}
