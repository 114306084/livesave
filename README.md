# LiveSave

LiveSave 將舊截圖整理為可審核、搜尋與編輯的收藏卡片。Sprint 0 提供可啟動的 Next.js 骨架、資料庫 Migration、AI 契約及驗證工具。

## 開發

使用 Node.js 24 與 npm。

```sh
npm ci
npm run dev
```

開啟 http://localhost:3000。執行 lint、typecheck、test 和 build 後，可用 `npx playwright install chromium` 及 `npm run test:e2e` 檢查 production 首頁。

需要 Supabase 整合時，使用 Supabase CLI 和 Docker 在本機執行 `supabase start`，再依 CLI 資訊填寫由 `.env.example` 複製的 `.env.local`。遠端 Migration、外部專案設定與正式部署依 TASKS.md 的授權流程進行。分析金鑰與 worker 密鑰只存放伺服器或部署環境。骨架啟動與自動測試無須外部帳號。

產品範圍、架構、協作與驗收見 [產品規格](PRODUCT_SPEC.md)、[架構](ARCHITECTURE.md)、[任務](TASKS.md)、[技術決策](DECISIONS.md)、[驗收](QA.md) 與 [代理協作](AGENTS.md)。

## 免費分析 worker

用 Google AI Studio 的獨立 Free Tier 專案。確認專案未連結 Cloud Billing、可用 `gemini-3.5-flash-lite`，再把金鑰加到伺服器環境的 `GEMINI_API_KEY`。確認後設定 `GEMINI_FREE_PROJECT_CONFIRMED=true` 與隨機 `WORKER_SECRET`。Google Free Tier 可使用輸入與輸出改善產品，測試只傳送允許分享的圖片。[Gemini 定價](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite) · [模型規格](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite)

啟動 Web 後，在另一個終端執行 `npm run worker:local`。設定自訂本機端口時，以 `LIVESAVE_WORKER_URL` 指定完整的 localhost worker URL。每輪最多分析一張，配額不足會暫停整個分析佇列，恢復後繼續領取。瀏覽器仍可上傳及編輯既有收藏。正式環境可由獲准的排程呼叫 `POST /api/worker/analysis`，以 `Authorization: Bearer …` 傳送同一密鑰。

隔離 Supabase CI 使用生成圖片驗證真實登入、私人儲存與瀏覽器操作。測試用結構化輸入經正式 SQL worker 交易建立草稿，Gemini 呼叫需另以已確認的 Free Tier 專案驗證。

### Supabase Free 雲端觸發

先確認部署環境與 Gemini 專案都符合免費方案。於 Supabase Vault 新增 `livesave_worker_url`（完整 HTTPS worker 路徑）、`livesave_worker_cron_secret`（與應用端 `WORKER_CRON_SECRET` 相同的 32–256 字元英數、底線或連字號，必須與 `WORKER_SECRET` 不同）、`livesave_worker_free_confirmed=true`。由資料庫 owner 執行 `supabase/operations/enable-worker-cron.sql` 建立固定名稱的分鐘級工作。用 Dashboard 監看工作狀態，應避免把 Vault 或 pg_net 請求佇列內容寫入日誌。可從 Cron Dashboard 停用工作。免費專案暫停或 Gemini 退避期間保留待處理項目。[Supabase 免費專案休眠](https://supabase.com/docs/guides/platform/free-project-pausing)

pg_net 請求佇列只接收短效 HMAC 與時間戳。worker 驗證時間、簽章，並用資料庫原子登記每分鐘最多一次，阻擋重放。Vault 若可供公開 API 角色讀取，啟用檔與每次 tick 均會停止。部分 Supabase 環境授權受信任的 service role 讀取 Vault，請勿公開 Vault API schema 或將 service role 金鑰交給前端。手動觸發用的 `WORKER_SECRET` 不寫入 Vault。[pg_net 權限](https://supabase.com/docs/guides/database/extensions/pg_net)
