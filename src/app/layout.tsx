import type { Metadata, Viewport } from "next";
import { Figtree, Noto_Sans_TC } from "next/font/google";
import "./globals.css";

const latin = Figtree({ subsets: ["latin"], variable: "--font-latin" });
// The Chinese font comes in many small files. The browser fetches only those a page needs.
const chinese = Noto_Sans_TC({ preload: false, variable: "--font-chinese" });

export const metadata: Metadata = {
  title: "LiveSave",
  description: "整理與收藏截圖",
  appleWebApp: { capable: true, title: "LiveSave", statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#f5ece4", viewportFit: "cover" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-Hant" className={`${latin.variable} ${chinese.variable}`}>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
