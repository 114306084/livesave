# Sprint 0 技術決策

| 項目 | 決策與理由 |
| --- | --- |
| Web | 採用 Next.js App Router、Node 24、TypeScript strict、Tailwind 4。Next.js 16 的 lint 獨立使用 ESLint。[Next.js 安裝文件](https://nextjs.org/docs/app/getting-started/installation) |
| 資料與身分 | Supabase Auth、PostgreSQL 17 專案設定、私人 Storage 與 RLS。直接上傳至 Storage 可避免把 30–50 張圖片塞進 Vercel 請求。 |
| 背景工作 | 以 PostgreSQL 工作列作為佇列及進度的共同來源，減少佇列與業務狀態雙寫。排程優先採 Supabase Cron 呼叫短生命週期 worker，避免依賴 Vercel Hobby Cron 的每日頻率。若實測函式逾時或吞吐不足，可移至獨立 worker，沿用相同租約 RPC。[Supabase Cron](https://supabase.com/docs/guides/cron) · [Vercel Cron 方案限制](https://vercel.com/docs/cron-jobs/usage-and-pricing) |
| AI | 採用 Gemini Developer API Standard Free Tier 的 `gemini-3.5-flash-lite`，以 Provider Adapter 接入。啟用前確認專案未啟用帳單，429 暫停整個分析佇列。結構化資料以既有 JSON Schema 及 Ajv 驗證。[免費定價](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite) |
| 測試 | Vitest 驗證契約及在 PGlite PostgreSQL 套用 SQL。Playwright 驗證瀏覽器啟動。登入 JWT、簽名上傳與實際請求權限須在完整 Supabase 環境再驗。 |

正式 build 使用 Next.js 的 Webpack 模式。此工作環境限制 Turbopack 在 CSS 編譯時建立內部 socket。開發伺服器沿用預設模式。

## Sprint 4 技術決策

- Worker 遇 Gemini HTTP 503 時沿用資料庫租約內的退避與重試，記錄去敏原因碼。失敗的排程分鐘已消耗，由下一個簽名分鐘接續。429 由全域配額狀態暫停。草稿依分析工作唯一化，過時的租約無法重新寫入。
- 拆分將合併卡片的最後編輯版本及集合關聯留在同帳號可讀的審計記錄。還原的原卡之後可刪除，來源圖片及稽核版本保留。
- 免費 Preview 採隔離 Vercel Hobby 專案。目標 Supabase Free 專案未驗收前停用正式 Cron，實際模型測試沿用已確認的 Gemini Free Tier。
