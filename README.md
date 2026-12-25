# LiveSave

把手機截圖整理成可以搜尋、篩選和修改的收藏。國立政治大學資訊管理學系「系統分析與設計」課程專題。

使用者選好截圖後，左滑不要、右滑留下。系統用 Google Gemini 讀取店名、地址、日期、價格等內容，歸入七個類別。沒有疑點的結果直接收藏並標示「未核對」，活動和有疑點的結果先請使用者對照原圖確認。收藏可以用「台南的美食」這類文字搜尋，也能接到地圖或行事曆。

![LiveSave 首頁，依類別整理截圖並顯示最近的截止日](docs/images/home.png)

## 試用

網站是 https://livesave-sprint4-preview.vercel.app 。登入頁的「不用登入，先看示範」（`/demo`）用虛構資料展示收藏庫、搜尋、編輯和確認流程，修改只留在該分頁。

匯入截圖與 AI 分析需要作者提供的帳號，目前不開放註冊。截圖會送到 Google Gemini 免費方案分析，請勿上傳含個人資料的圖片。

## 主要功能

| 功能 | 說明 |
| --- | --- |
| 滑卡匯入 | 一次最多 50 張，只上傳留下的截圖，也可以先指定類別 |
| 背景分析 | 關掉網頁仍會繼續，暫時失敗會自動重試，每張最多 3 次 |
| 確認與修正 | 對照原圖核對，所有欄位都能修改 |
| 搜尋與篩選 | 依關鍵字、類別、縣市和種類尋找 |
| 接續使用 | 開啟地圖搜尋，或把活動加入行事曆 |
| 合併相關截圖 | 名稱相同的收藏可以合併，也能還原 |

![搜尋「台南的美食」，依地點和種類篩選並開啟一張收藏](docs/images/search.png)

## 系統架構

```mermaid
flowchart LR
  Browser[瀏覽器] -->|匯入| API[Next.js API]
  Browser -->|搜尋與修改，受 RLS 限制| DB[(PostgreSQL 工作佇列與卡片)]
  Browser -->|上傳與讀取原圖| Storage[(私人圖片儲存空間)]
  API --> DB
  Cron[Supabase Cron 每分鐘] -->|簽章請求| Worker[分析程式]
  Worker --> DB
  Worker --> Storage
  Worker -->|截圖與輸出格式| Gemini[Gemini API]
```

使用 Next.js 16、React 19、TypeScript、Tailwind CSS 4、Supabase（PostgreSQL 17）和 Vercel。

| 想看的內容 | 程式位置 |
| --- | --- |
| 類別、欄位與模型輸出驗證 | `src/contracts/analysis.ts` |
| 判斷是否需要確認 | `src/contracts/organization.ts` |
| 地點與種類的搜尋解析 | `src/contracts/browse.ts` |
| 免登入示範 | `src/demo/` |
| 呼叫 Gemini | `src/server/ai/gemini.ts` |
| 工作佇列與租約 | `supabase/migrations/20261123000200_job_leases.sql` |
| 資料表與帳號隔離 | `supabase/migrations/20261123000100_foundation.sql` |

## 測試與限制

自動測試使用預設的模型回應，只驗證系統行為，不代表 AI 的正確率。另以 15 張真實截圖做過小規模評估：關鍵字計分的欄位為 21／24，直接收藏的 11 張中有 2 張含錯誤內容。標準答案尚未經人工核對，評估後也修改過指令，因此不能當成目前版本的正確率。過程與限制見 [QA.md](QA.md)。

本專案使用 AI 程式助理協助開發與測試。

## 在本機執行

需要 Node.js 24、npm、Docker 和 Supabase CLI。

```sh
npm ci
supabase start
cp .env.example .env.local
npm run dev
```

執行 `npm run dev` 之前，先把 `supabase start` 顯示的網址與金鑰填入 `.env.local`，再開啟 http://localhost:3000 。只看示範不需要 Docker 或金鑰，`npm ci` 後執行 `npm run dev`，開啟 http://localhost:3000/demo 。

```sh
npm run lint
npm run typecheck
npm test
npx playwright install chromium
npm run build
npm run test:e2e
```

自動測試不需要外部帳號，需要 Supabase 或 Gemini 的測試預設會略過。金鑰只能放在 `.env.local` 或部署環境，不可提交到 Git。

其他文件：[產品規格](PRODUCT_SPEC.md)、[架構](ARCHITECTURE.md)、[技術決策](DECISIONS.md)、[驗收](QA.md)、[任務紀錄](TASKS.md)、[協作方式](AGENTS.md)。

## 免費分析 worker

用 Google AI Studio 的獨立 Free Tier 專案。確認專案未連結 Cloud Billing、可用 `gemini-3.5-flash-lite`，再把金鑰加到伺服器環境的 `GEMINI_API_KEY`。確認後設定 `GEMINI_FREE_PROJECT_CONFIRMED=true` 與隨機 `WORKER_SECRET`。Google Free Tier 可使用輸入與輸出改善產品，測試只傳送允許分享的圖片。[Gemini 定價](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite) · [模型規格](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite)

啟動 Web 後，在另一個終端執行 `npm run worker:local`。設定自訂本機端口時，以 `LIVESAVE_WORKER_URL` 指定完整的 localhost worker URL。每輪最多分析一張，配額不足會暫停整個分析佇列，恢復後繼續領取。瀏覽器仍可上傳及編輯既有收藏。正式環境可由獲准的排程呼叫 `POST /api/worker/analysis`，以 `Authorization: Bearer …` 傳送同一密鑰。

隔離 Supabase CI 使用生成圖片驗證真實登入、私人儲存與瀏覽器操作。測試用結構化輸入經正式 SQL worker 交易建立草稿，Gemini 呼叫需另以已確認的 Free Tier 專案驗證。

### Supabase Free 雲端觸發

先確認部署環境與 Gemini 專案都符合免費方案。於 Supabase Vault 新增 `livesave_worker_url`（完整 HTTPS worker 路徑）、`livesave_worker_cron_secret`（與應用端 `WORKER_CRON_SECRET` 相同的 32–256 字元英數、底線或連字號，必須與 `WORKER_SECRET` 不同）、`livesave_worker_free_confirmed=true`。由資料庫 owner 執行 `supabase/operations/enable-worker-cron.sql` 建立固定名稱的分鐘級工作。用 Dashboard 監看工作狀態，應避免把 Vault 或 pg_net 請求佇列內容寫入日誌。可從 Cron Dashboard 停用工作。免費專案暫停或 Gemini 退避期間保留待處理項目。[Supabase 免費專案休眠](https://supabase.com/docs/guides/platform/free-project-pausing)

pg_net 請求佇列只接收短效 HMAC 與時間戳。worker 驗證時間、簽章，並用資料庫原子登記每分鐘最多一次，阻擋重放。Vault 若可供公開 API 角色讀取，啟用檔與每次 tick 均會停止。部分 Supabase 環境授權受信任的 service role 讀取 Vault，請勿公開 Vault API schema 或將 service role 金鑰交給前端。手動觸發用的 `WORKER_SECRET` 不寫入 Vault。[pg_net 權限](https://supabase.com/docs/guides/database/extensions/pg_net)

#### 簽章輪替、停用與恢復

1. 暫停 Cron 工作，保持原有資料庫佇列。只在受控工作環境產生新隨機密鑰，並分別覆寫 Vault 的 `livesave_worker_cron_secret` 與 Preview／目標 worker 的 `WORKER_CRON_SECRET`。手動用的 `WORKER_SECRET` 獨立保管。
2. 確認新 worker 已載入密鑰，舊簽章得到 HTTP 401，新簽章通過時最多領取一筆。保持正式排程停用，直到獲准。部署仍使用免費方案與已確認未連結帳單的 Gemini。
3. 若一次呼叫已消耗該分鐘但領取失敗，監看 HTTP 503 和 `analysis_worker_temporary_failure` 事件。下一分鐘自動嘗試，已排隊工作不受影響。遇 Gemini 503 時依既有次數和退避重試。相同分鐘重送回傳 `duplicate_tick`。
4. 在目標 Supabase Free 先核對 Vault schema 的有效權限與 PostgREST 暴露清單。公開金鑰及一般 JWT 不能讀 Vault 或呼叫 worker RPC。pg_net 只應收到短效簽章與時間戳。驗證受控 HTTPS 端點和暫停／恢復測試後，再按核准程序啟用。
