# LiveSave 進度

## 修正與找回（2026-12 Sprint 1，疊加於 #19）

- 改類別後顯示新類別的全部欄位，原類別的內容保留並可編輯。
- 核對與收藏內容在清單上方開啟，原圖可在同一畫面捲動查看，確認後接著下一張。
- 搜尋支援多個關鍵字與臺／台互通，只比對內容。匯入只略過不合格的檔案並列出原因。
- 待處理的草稿可單張或批次不收藏。原始截圖保留，匯入進度顯示「未收藏」。
- 待完成：40 張真實手機截圖的標註，以及用其中 20 張量測 Gemini 基準。

- Sprint 1 的登入、批次匯入、工作重試、審核與收藏已合併。50 張並行上傳、跨帳號隔離、正常登入及私人 Storage 均有隔離 Supabase 驗收。[MVP PR](https://github.com/114306084/livesave/pull/5)
- Sprint 2 真實 Gemini 首張景點截圖已跑完 worker、七分支 Schema、草稿、修正、收藏、搜尋與重新登入。PR #6 已合併到 `e4ba293`。[真實驗收 PR](https://github.com/114306084/livesave/pull/6)

## #18 後 Sprint 與發布門檻

- 本機已交付七類 8／30 張情境圖、當頁混批、超過 100 張分頁、來源警示及過期預覽回復。Playwright 與 Supabase integration CI 覆蓋混批和回歸。機器量測與真人記錄表在 [QA.md](QA.md)。
- 本機已演練 main → #18、搜尋重寫、舊版可讀寫、新版回切、PostgreSQL 及私人原圖備份還原與跨帳號權限。發布前仍需以接近目標資料量的隔離環境驗證持鎖／磁碟峰值及平台層備份、設定和回切。
- 取得當下未連結帳單與 Gemini Free 可用配額證據，以及可使用的原生生活截圖後，先實測 8 張，再確認能否安全擴至 30。安排使用者完成看圖與計時。這兩項均待驗收。
- 依序審查 #14–#18 及本 Sprint Draft。取得獨立發布批准後，才可規劃部署與任何雲端變更。

## 集中審核與整合準備

- 上線前採用有預覽與逐張警示核對的批次確認。保留蜜桃相簿視覺、來源圖、詳細編輯和收藏庫修正。
- 390px 與 1440px 受控 30 張操作測試通過。另有獨立七類生活風格 Gemini Free 結果，兩種證據分列 QA.md。
- main 至最新的隔離 Migration 演練及備份回復風險見 QA.md。保持相依 Draft，未套用雲端。
- 下一步取得具代表性且可傳送 Gemini 的 30 張資料並驗收全程，另安排人工計時及雲端演練批准。

## P0 品質與批次體驗

- 交付安全預整理模式、人工核實時間、原始擷取對照、集中確認。
- 批次提供選檔預覽、原始檔名、建立時間、互斥狀態統計、狀態篩選與原圖入口。
- 繁中六案逐案回顧見 QA.md。新增獨立七類案例，真實 Gemini 與受控回歸分開。
- 疊加於 PR #16。只驗收本機隔離環境，待代表性評測通過後另行評估整合。

## Reliability & Core UX

- 已恢復本機 Sprint 6 3187。用隔離 Supabase 驗證三張示範卡片、重整、登出與重新登入。重啟步驟見 QA.md。
- 批次選取按帳號保留，連線恢復後重新讀取。配額暫停、待確認、已收藏和重複顯示個別狀態。Preview 的 Worker 仍由頁面請求推進。
- 收藏庫新增手機分類捷徑和全半形、空白正規化搜尋。搜尋 Migration 用於隔離驗收，待批准後評估部署。
- 繁中七類 Gemini 評測分開統計服務成功、分類、欄位和錯誤自動歸檔。受控測試和真實模型驗收分開保存。
- Sprint 5／6 仍為 Draft。既有雲端資料庫及 Relwise 維持原狀。

## Sprint 6 智慧操作

- 美食與旅遊保留可識別的 Google Maps 原連結。產生搜尋連結需要可辨識名稱及足夠地址。
- 活動支援 Google Calendar 預填及 iCalendar，使用明確的活動日期與時差。報名截止原文獨立保留。使用者可在匯出前確認日期。
- 住宿保留已知平台連結與未核實的擷取網站，並提供搜尋入口。價格沿用截圖擷取值。
- 操作由卡片欄位衍生，帶來源與原圖 ID。新增的活動及住宿欄位是既有 JSON 的選填欄位，無需資料庫 Migration。行事曆表單調整只用於當次匯出。

## Sprint 5 自動整理

- 新分析在租約有效時一併寫入工作結果、主類別、卡片、原圖關聯及整理決策。已存在的草稿與收藏維持原狀。自動整理和人工確認分別保留方式與時間。
- 收藏庫為預設頁。待處理集中分類或欄位例外、相關截圖與失敗項目。最近匯入保留批次摘要、原圖進度與診斷。可從獨立頁管理分類與集合。
- Supabase Dashboard 已確認帳號用滿兩個 Free 名額。獨立雲端 Preview 等待釋出名額或指定其他隔離專案。原有 Preview 繼續提供現行流程。
- 下一步以隔離 Preview 驗證單一真實 Gemini 批次、手動改類別、網路復原、重新登入和瀏覽器窄螢幕，再審查整合。

## Preview 分析工作

- 雲端 Preview 排隊資料曾有 JPEG 和合成 PNG 兩筆，皆為零次嘗試、無工作錯誤。舊版 Worker 接到請求後回傳 `401 unauthorized`。輪替 Preview 專用 Worker 機密並重新部署後，一次手動觸發回傳 HTTP 200 與 `draft_created`，較早排入的合成 PNG 變為 `succeeded`，嘗試一次。部署 ID 為 `dpl_7B7f9xS5os3uewiCweYbQAyttn99`。
- 自動觸發僅限 Vercel Preview。登入並通過批次所有權檢查後，封存或讀取有待處理工作的批次會在回應後執行一次 Worker。沿用資料庫租約、配額冷卻及草稿交易。重新登入時可還原帳號最新封存批次，待審清單隨批次草稿更新。關閉所有對應批次畫面後，跨工作或退避重試需要下次安全觸發。獨立排程仍由 PR #7 驗收，正式 Cron 未啟用。

## Sprint 3

| 項目 | 狀態 |
| --- | --- |
| 七類真實截圖量測 | 每類 3 張，21 張實際提交至 Gemini Free Tier。16 筆有效回覆、5 筆 HTTP 503。逐案例計數和口徑見 QA.md。 |
| 免費背景排程 | Cron＋Vault 的實作獨立審查。需核准的免費 Supabase 和 HTTPS worker 部署、Vault 權限審查與實際排程驗收。[排程 PR](https://github.com/114306084/livesave/pull/7) |
| 相關影像建議 | 利用已擷取的名稱配對。接受、拒絕、欄位衝突及可拆分歷史皆在獨立 PR。[合併建議 PR](https://github.com/114306084/livesave/pull/8) |
| 正式部署 | 尚待批准。維持 NT$0，只有在確認專案未連結帳單及有免費配額的環境才啟用 Gemini。 |

跨分支契約請先協調，同步依賴後執行 lint、typecheck、Vitest、production build、Playwright 以及相關 Supabase 驗收。實際模型和排程驗收結果分開記錄。

## 歷史驗收與開發紀錄

以下保留 Sprint 0–2 的交接與驗收記錄。現行狀態見上方。

# 工程交接

Sprint 0 共同基準包含 Next.js、資料庫、AI／工作契約、測試、CI 與安全設定。Starter UI 僅顯示專案狀態。

| Sprint 1 工作 | 分支 | 主要檔案 | 相依與交付 |
| --- | --- | --- | --- |
| 前端 | feature/import-review-ui | src/app 頁面、src/components | 基於下方介面先完成真實登入、上傳、進度、審核及收藏介面。依賴後端 API 接通才可驗收。 |
| 後端與 AI | feature/import-analysis-api | src/app/api、src/server、增量 Migration | 負責簽名上傳、實檔驗證、去重、封存、worker、AI 寫入與合併。與前端共用 src/contracts 的凍結契約。 |
| 測試整合 | test/mvp-integration | tests、supabase/tests | 先擴充 RLS、重試及 50 張上傳案例。端到端驗收依賴前後端合入及測試專案。 |
| 主代理 | main | 共用契約、依賴與 CI | 審核 Migration 順序及介面異動，整合分支與執行發布門檻。 |

## API 交接

- `POST /api/imports` 接收 `{expectedCount: number}`，回傳 `{batchId, items: [{index, jobId}]}`。
- `POST /api/imports/:batchId/items/:index/upload` 接收 `{mimeType, byteSize}`，核發 `{path, token}`。上傳完成呼叫同項目的 `/complete`，重送回傳同項目狀態。
- `POST /api/imports/:batchId/seal` 封存上傳。 `GET /api/imports/:batchId` 提供 `{state, items: [{index, jobId, state, errorCode, imageId}]}`。狀態型別見 jobs.ts，可空欄位回傳 null。
- 卡片、分類、集合沿用 Auth 所有者篩選；批次重分類與合併確認使用交易端點，由主代理在串接前確認 payload。
- 介面工作可先基於共用契約並行，整合測試必須接真實服務。

## 七天順序

第 1 天完成基準。第 2–3 天並行開發登入、匯入和背景分析。第 4–5 天串接審核、合併、分類與收藏。第 6 天驗收 30 及 50 張批次、重試、隔離與隱私。第 7 天在取得授權後執行 Preview 和正式部署檢查。

## 外部授權

GitHub 遠端需確認帳號或組織、repo 名稱及可見性並恢復登入。Supabase 專案、AI 金鑰與費用、Vercel 專案與正式部署需使用者批准。已套用環境的重設與遠端資料刪除需另外批准。

## 介面重新設計（2026-12-24，Draft PR #20）

- 首頁改為「今天」：60 天內的活動倒數與各類別的大小拼格。沒有收藏的類別不出現。
- 選類別後可用「地點」「種類」再篩選，搜尋框可直接打「台南的美食」。
- 手機主選單為今天、加截圖、確認。分類與集合管理、登出移到設定。
- 電腦版點卡片在右側看內容，手機版以整頁顯示。勾選框按「選取」才出現。
- yu 同意後再改：上一頁回到列表、修正「台北好吃的」搜尋、地圖與訂位按鈕移到店名下、逐張核對 AI 直接收藏的卡片、首頁的文字截圖改用標題。
- 待完成：yu 在 Mac 試用、實體手機測試。

## 試用後調整（2026-12-22，Draft PR #20）

- 沒有疑點的截圖直接收藏並標示未核對，活動與有疑點的仍需確認。
- Gemini 請求間隔由 15 秒改為 10 秒，選圖後直接上傳（後來改為先滑卡挑選，仍可一鍵全部匯入）。
- 收藏卡片先看內容再編輯，手機版縮小標頭、導覽與篩選。
- 待處理草稿先看重點、疑點與原圖，可直接確認，要改才開表單。清單移除逐張的類別選單與按鈕。
- 等 20 張未看過的截圖，量測直接收藏的實際錯誤率。
- 美食、旅遊、住宿與活動增加「補充資訊」欄位。
- 選圖後可滑卡挑選並指定類別。使用者已選擇放在上傳前，可跳過。

## 串接前決定

- 凍結上傳確認與封存的回應、錯誤及競態語意。定義重複項如何顯示既有來源的分析進度與授權預覽。
- 定義批次重分類和合併 payload。合併保留原卡或另存永久沿革，避免刪卡連帶移除決策紀錄。
- 先對完整 Supabase 跑兩帳號與匿名的 JWT、簽名 Storage 和 worker RPC 權限驗證，再接 30／50 張批次及雙 worker 測試。

## Sprint 1 執行狀態

| 工作 | 狀態與驗證 |
| --- | --- |
| Sprint 0 遠端同步 | `origin/main` 已核對為 `40967222184018addaf8cddfd8585ac884cab6e8`。本機 Vitest 13 項、Playwright 1 項通過。遠端 [Actions](https://github.com/114306084/livesave/actions/runs/45125744468) 全數通過。 |
| Sprint 1 共用契約 | 以 imports.ts、第三份 Migration 與 ARCHITECTURE.md 的 Sprint 1 契約為準。初始基準 `c62f34c`，三個代理已從同一基準開始。[契約 PR](https://github.com/114306084/livesave/pull/1)。 |
| A 前端 | `8a5dcba` 實作 Supabase 登入、批次簽名上傳、逐張進度、草稿編輯與確認。Lint、型別檢查、13 項 Vitest、production build 和 Chromium 首頁檢查通過。[前端草稿 PR](https://github.com/114306084/livesave/pull/4)。 |
| B 後端／AI | `11fd01d`，遠端分支 `be37961`，已實作六個登入限定的匯入 API、實際圖檔解碼、去重、進度與交易封存。Lint、型別檢查、13 項 Vitest、production build 與 PGlite RPC 驗證通過。[後端草稿 PR](https://github.com/114306084/livesave/pull/3)。 |
| C 測試整合 | `eaaf79a` 新增 30／50 項、重複來源與跨帳號隔離測試，標準 GitHub CI 已通過。[整合 PR](https://github.com/114306084/livesave/pull/2) · [標準 CI](https://github.com/114306084/livesave/actions/runs/45126236484)。 |
| 真實 Supabase | GitHub Actions 已用隔離的 Supabase 服務驗證 migrations、兩個實際 JWT、匿名與跨帳號隔離、簽名上傳及原圖下載。[Supabase CI](https://github.com/114306084/livesave/actions/runs/45126236566)。 |
| AI 與部署 | Sprint 2 採未連結帳單的 Gemini Free Tier 專案。正式部署另待批准。 |

三個分支的變更在隔離工作目錄合併驗證，lint、typecheck、16 項 Vitest、production build、Chromium 首頁檢查全部通過。需實際 Supabase 的 Vitest 在這次本機合併檢查跳過，已在上方專用 CI 通過。

### 尚未完成與下一步

- **下一個可執行任務** 在隔離 Supabase 將三支合併測試，驗證瀏覽器登入、批次上傳 API 及進度回報，並新增真實服務上的並行去重與重送驗收。
- **接續功能** 完成排程 AI worker、租約內的草稿與來源原子寫入、暫存清理，以及審核後的收藏庫搜尋、類別／集合管理和合併建議。現有資料庫及平台測試未涵蓋完整瀏覽器到 AI 流程。
- **需要使用者操作** GitHub 已可用。Sprint 2 沿用 Gemini 免費方案與受控金鑰設定。正式部署另行批准。

跨分支契約異動先更新共用基準。三支功能 PR 以 `sprint1/contracts` 為比較基準，留在各自的分支待審查。

## Sprint 1 主整合

- #1 `5ded075`、#3 `e0191dd`、#4 `af41a3c`、#2 `569d6b3` 依序合併到 main。每次先同步乾淨的 worktree，再執行本機全套、遠端 CI 並核對合併 SHA。
- MVP 增量實作 Gemini Provider Adapter、全域配額暫停、分析重試、草稿／來源交易、批次確認與可搜尋編輯的收藏庫。收藏庫支援類別篩選、批次改類別、自訂類別、集合與刪除卡片。原圖留在私人 Storage。
- 隔離版 Supabase Auth／Storage 測試與瀏覽器流程在本機通過。標準檢查通過 lint、typecheck、17 項 Vitest、production build 與 2 項 Chromium smoke。瀏覽器驗收使用實際隔離 Supabase 測試登入、5 張混合批次、30 與 50 張獨立圖檔、每張原圖位元組讀回、雜湊去重、單項重試、類別與集合篩選及卡片重登持久性。瀏覽器測試透過真實資料庫交易寫入明示的測試擷取結果，Gemini 的實際呼叫與內容準確度仍待驗證。
- 預算維持 NT$0。Worker 預設停用，啟用需要一個未連結帳單、可用 `gemini-3.5-flash-lite` 的 AI Studio 專案。先跑一張非私人真實截圖，確認專案模型權限、配額及擷取後可人工修改。
- 進階相似圖片合併及定期清理暫存仍待排程。[MVP PR #5](https://github.com/114306084/livesave/pull/5)正式部署待批准。

## Sprint 2 真實 Gemini 驗收

- Sprint 1 main `5eb05f4` 的 [一般 CI](https://github.com/114306084/livesave/actions/runs/45131664289) 與 [Supabase CI](https://github.com/114306084/livesave/actions/runs/45131664339) 均通過。
- P0-A／B 驗收工具使用同一個正式 Provider Adapter 與既有 anyOf Schema。它會查詢模型、實際上傳一張去識別化截圖、觸發 worker 一次、驗證擷取後的分類及欄位，再走修改、確認、搜尋及重新登入。去敏證據只保留雜湊、狀態、檢查結果及診斷碼。本機通過 lint、typecheck、22 項 Vitest、production build 和 2 項 Chromium smoke，也驗證缺少免費專案確認時在發出請求前停止並寫入前置紀錄。已裁切無個人資料的公開景點實際畫面供後續模型驗收。
- 2026-11-23 已在 LiveSave 專用 AI Studio Free tier 專案完成首張真實截圖驗收。帳單未設定，新增雲端成本 NT$0。模型查詢與實際生成皆為 HTTP 200。隔離本機 Supabase 的 Playwright 測試 1 項通過，worker 回傳 HTTP 200 並建立草稿。Gemini 接受七分支 anyOf JSON Schema，公開景點截圖正確歸為旅遊、地址符合預期、缺少的日期為 null。瀏覽器驗證人工修改、確認、搜尋及重新登入後持久性。單張樣本驗證旅遊類的擷取品質。
- P0-C 已評估 Supabase Cron＋Vault 的分鐘級免費觸發及每日備案。等 P0-A／B 通過後再配置，尚未建立雲端排程。
- P1 合併建議、欄位來源追蹤及拆分待核心流程驗收後開始。

## 手機使用（2026-12-24）

- 已實作主畫面圖示與名稱、簽章排程、可開關的正式環境派工。
- 使用者核准後已上線：雲端資料庫先備份並試還原，再套用 8 份 Migration。`9f9d95d` 以 Vercel CLI 部署到 https://livesave-sprint4-preview.vercel.app ，推送分支不會自動更新。PR 仍為 Draft。
- 以一個暫時帳號與一張虛構菜單驗證：沒有開啟頁面時由排程完成分析，看不到其他帳號的資料與圖片。該帳號已刪除，原有資料列數不變。新使用者註冊已關閉。
- 觀察到 Gemini 回傳 503 一次、pg_net 連線失敗一次，兩者都在後續的排程完成。這是一張圖的結果，不代表長期穩定度。
- 尚未完成：實體 iPhone 驗收選圖、滑卡、地圖連結與 `.ics` 下載。沒有定期備份，也沒有重設密碼功能。

## 自動部署（2026-12-25）

- Vercel 專案 `livesave-sprint4-preview` 已連接此 repo。更新 `main` 會自動部署到正式網址，其他分支產生預覽版。前面「推送分支不會自動更新」的紀錄只適用於這天之前。
- 資料庫 Migration 不會跟著自動套用，仍須先備份並取得批准。
