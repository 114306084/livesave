# Sprint 0 技術決策

| 項目 | 決策與理由 |
| --- | --- |
| Web | 採用 Next.js App Router、Node 24、TypeScript strict、Tailwind 4。Next.js 16 的 lint 獨立使用 ESLint。[Next.js 安裝文件](https://nextjs.org/docs/app/getting-started/installation) |
| 資料與身分 | Supabase Auth、PostgreSQL 17 專案設定、私人 Storage 與 RLS。直接上傳至 Storage 可避免把 30–50 張圖片塞進 Vercel 請求。 |
| 背景工作 | 以 PostgreSQL 工作列作為佇列及進度的共同來源，減少佇列與業務狀態雙寫。排程優先採 Supabase Cron 呼叫短生命週期 worker，避免依賴 Vercel Hobby Cron 的每日頻率。若實測函式逾時或吞吐不足，可移至獨立 worker，沿用相同租約 RPC。[Supabase Cron](https://supabase.com/docs/guides/cron) · [Vercel Cron 方案限制](https://vercel.com/docs/cron-jobs/usage-and-pricing) |
| AI | 採用 Gemini Developer API Standard Free Tier 的 `gemini-3.5-flash-lite`，以 Provider Adapter 接入。啟用前確認專案未啟用帳單，429 暫停整個分析佇列。結構化資料以既有 JSON Schema 及 Ajv 驗證。[免費定價](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite) |
| 測試 | Vitest 驗證契約及在 PGlite PostgreSQL 套用 SQL。Playwright 驗證瀏覽器啟動。登入 JWT、簽名上傳與實際請求權限須在完整 Supabase 環境再驗。 |

正式 build 使用 Next.js 的 Webpack 模式。此工作環境限制 Turbopack 在 CSS 編譯時建立內部 socket。開發伺服器沿用預設模式。

## Sprint 5 自動整理

- 以類別識別欄位、含糊內容、可疑重要欄位與可比較日期的衝突判斷例外。相同圖片沿用既有去重。保留未擷取到的選填值為 null。模型的逾時、429、503 與輸出格式錯誤進入原有重試或失敗流程。
- `cards.state` 保持既有收藏可見性與可逆合併契約。`archive_method` 和 `archived_at` 記錄自動整理或使用者確認，舊資料無法判定時保留空值。`analysis_jobs` 保存分析時的處置及主類別，供批次摘要使用。卡片與原圖的關聯沿用既有 RLS。
- 新 Preview 以既有受驗證的 Preview Worker 分支為基線。功能驗收應使用隔離的免費 Supabase，部署期間保留舊 Preview。

## 免逐張確認（2026-12-22）

使用者試用 11 張，全部成功分析，也全部停在待確認，因為每張都帶有「尚未對照原圖」。使用者決定讓沒有疑點的截圖直接收藏並標示未核對。

- 活動一律確認。日期抄錯會讓人錯過活動，代價比筆記抄錯高。
- 代價是格式正常但內容抄錯的結果會進收藏庫。調整組的正確率不能代表實際錯誤率，要等 20 張驗收截圖才能估計。
- 沿用既有 RPC 與欄位，不需要 Migration。要恢復全部人工確認，讓 `archivesWithoutReview` 回傳 false 即可，已收藏的卡片不受影響。

## 補充資訊與滑卡（2026-12-24）

- 補充資訊是一個文字欄位，不拆成營業時間、電話與交通。目前沒有依營業時間篩選的功能，拆開只會增加空白欄位。舊卡片不受影響，不需要 Migration。
- 滑卡放在上傳之前。不要的與私人的截圖不會上傳或送到 Gemini，也不消耗免費額度。代價是決定時還看不到摘要。
- 使用者選的類別以縮小 Schema 保證，不只靠指令要求。新增 `create_sorted_import`，沒有選類別時沿用原本的 RPC。
- 重複截圖沿用原本的分析與類別，這次選的類別不會套用。
- 滑卡也列出自訂類別，並可當場新增。AI 仍從七個預設類別挑最合適的一組欄位，只有卡片的類別改成使用者選的，存於 `chosen_category_id`。分析完成前刪除該類別時，改用 AI 選的預設類別。AI 不會自動分到自訂類別。
- 自訂類別的卡片由已存的欄位判斷內容種類，因此保留地圖與搜尋按鈕。
- 網頁無法刪除手機相簿的照片，介面會在挑完時說明。

## 今天首頁與篩選（2026-12-24）

- 使用者看過七輪設計稿，選定大小拼格與低彩配色。色票以類別為單位放在 `data-tone`，膠囊、格子和紙膠帶共用。
- 拼格由 `layOutTiles` 依序放置並補滿空隙。測試跑過每一種類別組合，手機與電腦都不留空格。
- 地點只認寫明的縣市、常見國外城市，以及只屬於一個縣市的行政區和景點。信義區、大安區在多個縣市都有，歸入「沒寫縣市」，不猜。
- 種類依卡片文字的關鍵字判斷，可在編輯時改寫，存於 `extracted_fields.kind`。不交給 AI，因此不需要 Migration、不改 AI 指令，也不增加請求。代價是沒有關鍵字的卡片會歸入「其他」。
- 篩選與張數在瀏覽器計算，會讀入符合搜尋的全部收藏，每次 1000 張。收藏超過數千張時應改由資料庫計算。
- 倒數只顯示 60 天內的日期。截圖常沒寫年份，較遠的日期多半是已經過去的活動。
- 「未核對」只在卡片內容中顯示，不在收藏卡片上逐張標示。「確認」頁另有「還沒核對」，把 AI 直接收藏的卡片逐張和截圖並排，彌補錯字較難發現的問題。
- 目前的畫面、篩選與開啟的卡片記在網址，因此上一頁與重新整理都能用。搜尋文字不寫進網址，避免留在伺服器紀錄，重新整理後要重打。
- 小圖在瀏覽器找出截圖中像照片的位置來裁切。整張都是文字時，首頁改放標題與摘要。門檻以 31 張調整組截圖決定，商品常是白底，因此不改成文字。

## 手機使用（2026-12-24）

- 手機沿用同一個網站，加到主畫面後以全螢幕開啟，不另做原生 App。沒有做離線功能，因為收藏與原圖都要登入後從伺服器讀取。
- 背景整理沿用 PR #7 的設計：Supabase Cron 每分鐘檢查佇列，只在有待處理項目時以短效簽章呼叫 worker。Migration 改用較晚的時間戳，讓已套用後續 Migration 的資料庫能照順序更新。Migration 本身不建立排程，也不發出請求，要另外執行 `supabase/operations/enable-worker-cron.sql`。
- 排程每分鐘最多一張。開著匯入畫面時，讀取進度會順便觸發 worker，較快完成。正式環境預設關閉，以 `ANALYSIS_WHILE_PAGE_OPEN=true` 開啟。兩種觸發共用租約與最短間隔，不會重複分析。
- 免費方案的限制（2026-12-24 查閱）：Supabase 每帳號 2 個專案、每專案資料庫 500 MB、檔案 1 GB、一週沒有使用會暫停、不含自動備份。Vercel Hobby 的排程每日最多一次，因此排程放在 Supabase。Gemini 免費層的內容可能用於改進產品並由人員檢視，私人截圖應在滑卡時略過。[Supabase 方案](https://supabase.com/pricing) · [Vercel Cron](https://vercel.com/docs/cron-jobs/usage-and-pricing) · [Gemini 條款](https://ai.google.dev/gemini-api/terms)
- Vercel 函式固定在雪梨（`syd1`），與 LiveSave 的 Supabase 專案（ap-southeast-2）同區，減少每次查詢的往返時間。
- 網站沒有註冊畫面，但 Supabase 的公開金鑰仍可呼叫註冊 API。上線前要在 Supabase 關閉新使用者註冊，避免他人使用免費額度。
