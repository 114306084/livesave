# 驗收

## Sprint 0

1. `npm ci`，執行 `npm run dev` 並開首頁，確認出現 LiveSave 與繁中語系。
2. 依序執行 `npm run lint`、`npm run typecheck`、`npm test`、`npm run build`。
3. 安裝 Playwright Chromium 後執行 `npm run test:e2e`。以 production build 驗證首頁。
4. Vitest 會在 PGlite 套用正式 Migration。平台 shim 只提供 Supabase 管理的 JWT 與 Storage 介面，測得的是 PostgreSQL 實際 RLS 與約束。

## 完整 Supabase 與 Sprint 1

- 在隔離環境啟動 Supabase，確認 Migration 可由空專案套用。建立 A、B 兩個測試帳號，確認各有七個預設分類。
- A 上傳圖，B 與匿名使用者分別嘗試讀取圖路徑、查詢工作、竄改卡片與集合關聯。確認 RLS 拒絕；A 可取得限時簽名下載。確認未授權角色無法執行工作 RPC。
- 使用非私人產生圖片匯入 30 和 50 張，混入完全相同檔案、損壞影像及上傳中斷。逐張核對狀態、原因、批次終態。跨帳號各上傳相同檔案，各自可見自己的資料。
- 同時啟動兩個 worker、模擬限流及租約逾期。確認過期 worker 無法寫回，最多三次嘗試成功或進終態，同一來源只產生一張初始卡片。
- 用有與沒有日期、地址、價格和網址的圖片核對擷取。驗證空值、人工改寫、接受和拒絕合併、來源保留、批次改類別、加入多個集合、搜尋與刪除。
- 確認 CI、Preview 與正式環境沒有公開儲存桶、私人測試資料或前端服務金鑰。正式部署需批准。

## Sprint 2 真實 Gemini 驗收

先在 Google AI Studio 確認已完成帳號啟用、專案為 Free Tier、Cloud Billing 未連結，且 Rate Limit 頁有 `gemini-3.5-flash-lite` 的可用限額。僅把金鑰存入未追蹤的 `.env.local` 或本機秘密管理工具。本測試一次觸發正式 worker，成功時建立一張真實分析草稿。測試前關閉同一個隔離環境的其他 worker，並使用空的 Supabase 分析佇列。

1. 啟動全新的本機 Supabase，將本機 URL、公開金鑰及 service role 金鑰寫入 `.env.local`，加上 `WORKER_SECRET`、`GEMINI_API_KEY` 和經帳號持有人確認的 `GEMINI_FREE_PROJECT_CONFIRMED=true`。
2. 在無個人帳號資訊的瀏覽器視窗截取一張經確認可提交的畫面，將圖片放在 Repository 之外。可使用交通部觀光署的公開頁面，只裁取臺北市立動物園名稱及地址。[公開驗收來源](https://www.tad.gov.tw/m1.aspx?id=230&sNo=0001016)
3. 在同一個 `.env.local` 設定 `LIVESAVE_VERIFY_LIVE_GEMINI=1`、`LIVESAVE_GEMINI_SCREENSHOT`（絕對路徑）、預期類別 `LIVESAVE_GEMINI_EXPECT_CATEGORY=travel`、欄位 `LIVESAVE_GEMINI_EXPECT_FIELD=address`，以及截圖中清楚可見的 `LIVESAVE_GEMINI_EXPECT_TEXT=新光路二段30號`。如果裁切畫面沒有日期，可加上 `LIVESAVE_GEMINI_EXPECT_NULL_FIELD=dateText`。
4. 執行 `npm run build`，接著執行 `node --env-file=.env.local node_modules/@playwright/test/cli.js test tests/e2e/gemini-live.spec.ts`。Playwright 負責啟動本機 production server；此驗收只允許 loopback Supabase 與應用程式。

`test-results/` 下的 `gemini-evidence.json` 錄下模型查詢與 worker 階段、截圖與 Schema SHA-256、anyOf 分支數、欄位比對結果及去敏診斷，無原始截圖、擷取文字或祕密。完整通過時階段為 `complete`。重跑需使用新測試佇列，並確認仍有免費配額。預設 CI 不觸發 Gemini。

| HTTP | 診斷方向 |
| --- | --- |
| 400 | 檢查 `invalid_schema` 或 `invalid_request`，確認實際提交的 `responseJsonSchema` 和圖片格式。 |
| 403 | 檢查 AI Studio 專案資格、帳號限制、金鑰權限及 Free Tier 狀態。 |
| 404 | 檢查模型 ID、API 版本與專案可用性。 |
| 429 | 佇列依 Retry-After 或預設退避暫停。等配額恢復後再驗收。 |

## Sprint 3 七類截圖評測

21 張公開網頁的真實 Chromium 截圖，每類三張。以現有 provider、原有 Schema 和已確認免費的專案測量。資料集只涵蓋公開英文百科的典型例子，類別由人工指定。某些百科頁在真實使用中有多種合理用途，例如商品百科不一定代表購買意圖。讀者應以這個樣本的實測結果評估。

| 指標 | 實測 |
| --- | --- |
| 服務成功率 | 16／21（76.2%），5 筆 HTTP 503 |
| 分類正確 | 有效回覆 14／16（87.5%），全樣本 14／21（66.7%） |
| 重要欄位正確 | 有效回覆 10／16（62.5%），全樣本 10／21（47.6%） |
| 重要欄位缺漏 | 有效回覆 2／16（12.5%），將服務失敗視為無欄位時 7／21（33.3%） |
| 無值檢查 | 有有效回覆且標註的 2 筆皆回傳 null |
| 模型請求延遲 | 成功請求 P50 7.519 秒，P95 11.593 秒 |

重要欄位以一個事前標註的可見值判分，忽略大小寫、標點及空白。其他同義翻譯仍可能被計為不符。延遲含 HTTP 和結構驗證，不含截圖、排隊及資料庫。版本化證據只保留雜湊、分類、布林檢查和去敏 HTTP 結果。圖檔放在 Repository 之外。

重跑時在已確認未連結帳單的環境設定 `LIVESAVE_VERIFY_GEMINI_BENCHMARK=1`、`LIVESAVE_BENCHMARK_OUTPUT`（Repository 之外的絕對目錄）及 Chromium 路徑，再執行 `node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/gemini-benchmark.test.ts`。程式每次請求至少間隔 15 秒，遇 429 停止。若從同一輸出目錄重跑尚未完成的案例，使用 `LIVESAVE_BENCHMARK_RESUME=1`，程式會比對圖片與 Schema 雜湊並保留既有結果。

## Sprint 5 自動整理

- 單元驗證識別欄位、選填 null、分類疑義、重要欄位及日期衝突。資料庫驗證租約重放、來源關聯、舊草稿、批次結果的帳號隔離和自動／人工方式。
- 專用 Supabase Playwright 驗證 390px 收藏首頁、批次 5／30／50 張、去重與來源、故意中斷重試請求後恢復、待處理及人工確認、自動收藏及編輯、分類集合、重登和可逆合併。這組測試用明示的擷取資料套用真實交易。
- 真實 Gemini 驗收沿用 `tests/e2e/gemini-live.spec.ts` 的 opt-in 指令和 Free Tier 限制，涵蓋自動整理及人工確認分支。隔離雲端部署待獨立 Supabase 專案與帳戶授權。

2026-11-24 在隔離 Supabase 及 Gemini Free Tier 實際分析公開景點截圖。Worker 回傳 `auto_archived`，分類為旅遊、地址符合預期、缺少日期為 null。Playwright 驗證自動收藏、編輯、搜尋、登出後再登入及原圖讀回。前一次獨立嘗試遇到 Gemini 503，Worker 記錄為可重試的服務錯誤；該嘗試未當成分類例外。成功證據見 `tests/fixtures/gemini-auto-organization-evidence.json`。

## Sprint 6 智慧操作

隔離 Supabase 的 390px Chromium 測試驗證 Google Maps 新分頁交接及中文編碼、住宿原始連結和外部網域確認、日期不明時的手動確認、Google Calendar UTC 預填及下載 .ics。地圖交接測試攔截外站回應，避免依賴第三方網路。單元測試另外涵蓋假冒網址、同名店家及地址不足、跨時區、日期歧義、全天事件和 iCalendar 文字跳脫。AI Schema 擴充以合約測試驗證，真實 Gemini 及實機行事曆驗收另列。
