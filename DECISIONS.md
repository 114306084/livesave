# LiveSave 技術決策

| 項目 | 決策與理由 |
| --- | --- |
| Web | 採用 Next.js App Router、Node 24、TypeScript strict、Tailwind 4。Next.js 16 的 lint 獨立使用 ESLint。[Next.js 安裝文件](https://nextjs.org/docs/app/getting-started/installation) |
| 資料與身分 | Supabase Auth、PostgreSQL 17 專案設定、私人 Storage 與 RLS。直接上傳至 Storage 可避免把 30–50 張圖片塞進 Vercel 請求。 |
| 背景工作 | 以 PostgreSQL 工作列作為佇列及進度的共同來源，減少佇列與業務狀態雙寫。排程優先採 Supabase Cron 呼叫短生命週期 worker，避免依賴 Vercel Hobby Cron 的每日頻率。若實測函式逾時或吞吐不足，可移至獨立 worker，沿用相同租約 RPC。[Supabase Cron](https://supabase.com/docs/guides/cron) · [Vercel Cron 方案限制](https://vercel.com/docs/cron-jobs/usage-and-pricing) |
| AI | 採用 Gemini Developer API Standard Free Tier 的 `gemini-3.5-flash-lite`，以 Provider Adapter 接入。啟用前確認專案未啟用帳單，429 暫停整個分析佇列。結構化資料以既有 JSON Schema 及 Ajv 驗證。[免費定價](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite) |
| 測試 | Vitest 驗證契約及在 PGlite PostgreSQL 套用 SQL。Playwright 驗證瀏覽器啟動。GitHub 的隔離 Supabase 驗證登入 JWT、簽名上傳和實際 RLS。真實 Gemini 以受控的本機 opt-in 驗收。 |

正式 build 使用 Next.js 的 Webpack 模式。此工作環境限制 Turbopack 在 CSS 編譯時建立內部 socket。開發伺服器沿用預設模式。

## Sprint 3 Worker 排程

使用 Supabase Cron 每分鐘呼叫資料庫 owner 專用函式，再透過 pg_net POST 到既有 HTTPS worker。Vault 保存端點、獨立於手動 Bearer 的 HMAC 共用密鑰與 Free Tier 確認值。pg_net 只取得短效簽章，資料庫拒絕同一分鐘的重放。函式只在佇列可領取或租約需回收時觸發，worker 原有的列鎖、租約與配額冷卻仍是唯一領取門檻。正式 Migration 只建立私有函式，啟用檔需獨立由 owner 執行。[Supabase Cron](https://supabase.com/docs/guides/cron) · [Vault 排程](https://supabase.com/docs/guides/functions/schedule-functions)
