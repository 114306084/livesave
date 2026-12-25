import type { Metadata } from "next";
import { Suspense } from "react";
import DemoWorkspace from "@/demo/demo-workspace";

export const metadata: Metadata = { title: "LiveSave 示範" };

export default function Demo() {
  return (
    <main className="mx-auto max-w-[84rem] px-4 pt-3 pb-32 sm:px-8 sm:pt-5 lg:pb-10">
      <Suspense><DemoWorkspace /></Suspense>
    </main>
  );
}
