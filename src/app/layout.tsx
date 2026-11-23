import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "LiveSave",
  description: "整理與收藏截圖",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-Hant">
      <body className="min-h-screen bg-stone-50 text-stone-900 antialiased">{children}</body>
    </html>
  );
}
