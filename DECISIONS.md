# Sprint 0 技術決策

| 項目 | 決策與理由 |
| --- | --- |
| Web | 採用 Next.js App Router、Node 24、TypeScript strict、Tailwind 4。Next.js 16 的 lint 獨立使用 ESLint。[Next.js 安裝文件](https://nextjs.org/docs/app/getting-started/installation) |
| 資料與身分 | Supabase Auth、PostgreSQL 17 專案設定、私人 Storage 與 RLS。直接上傳至 Storage 可避免把 30–50 張圖片塞進 Vercel 請求。 |
| 背景工作 | 以 PostgreSQL 工作列作為佇列及進度的共同來源，減少佇列與業務狀態雙寫。排程優先採 Supabase Cron 呼叫短生命週期 worker，避免依賴 Vercel Hobby Cron 的每日頻率。若實測函式逾時或吞吐不足，可移至獨立 worker，沿用相同租約 RPC。[Supabase Cron](https://supabase.com/docs/guides/cron) · [Vercel Cron 方案限制](https://vercel.com/docs/cron-jobs/usage-and-pricing) |
| AI | 目標採支援圖片與 Structured Outputs 的 OpenAI Responses 模型，使用環境變數固定模型。契約使用嚴格 JSON Schema 與 Ajv 驗證所有類別。上線前須使用獲准圖片驗證事實擷取，並量測成本、延遲與限流。[OpenAI Structured Outputs](https://platform.openai.com/docs/guides/structured-outputs) |
| 測試 | Vitest 驗證契約及在 PGlite PostgreSQL 套用 SQL。Playwright 驗證瀏覽器啟動。登入 JWT、簽名上傳與實際請求權限須在完整 Supabase 環境再驗。 |

正式 build 使用 Next.js 的 Webpack 模式。此工作環境限制 Turbopack 在 CSS 編譯時建立內部 socket。開發伺服器沿用預設模式。
