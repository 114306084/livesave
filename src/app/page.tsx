import { Suspense } from "react";
import Workspace from "@/components/workspace";

export default function Home() {
  return (
    <main className="mx-auto max-w-[84rem] px-4 pt-3 pb-32 sm:px-8 sm:pt-5 lg:pb-10">
      <Suspense><Workspace /></Suspense>
    </main>
  );
}
