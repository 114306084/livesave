import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "LiveSave",
    short_name: "LiveSave",
    description: "整理與收藏截圖",
    lang: "zh-Hant",
    id: "/",
    start_url: "/",
    display: "standalone",
    background_color: "#f5ece4",
    theme_color: "#f5ece4",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
