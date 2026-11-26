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

### Sprint 5 安全修補與應用程式回復

- 規則送審無法辨識的通用店名、日期暫定語句、可判定的無效公曆日期、存在兩種有效月日解讀的數字日期，以及電話或聯絡字樣混入的價格。測試含世紀閏年、年在首位、日／月在首位、中文年月日、英文月份及全形數字。擷取欄位保持原文，未提供的選填欄位保持 null。合理外觀的錯類、抄錯內容和漏抄仍需對照原圖或以人工標註資料量測。
- 30／50 張終態驗收使用合成 PNG、Schema 驗證及受控擷取（mock／non-Gemini）。用實際租約與完成 RPC 逐項斷言成功自動收藏、成功送審或明確失敗。預期分布依序為 18／6／6 和 30／10／10。測試從批次讀取 RPC 核對每張的終態及卡片狀態。
- 回復策略採切回舊版應用程式及 Worker，資料庫保留附加欄位與相容 RPC。切換前停止新版派送並等現有租約完成或到期，再切換同一環境的應用與 Worker。新版已自動歸檔的卡片仍為已確認，舊版可讀原圖、編輯卡片，並沿用舊 RPC 建立草稿。切回新版後核對舊版寫入、卡片歸檔方式與時間、原圖關聯及佇列。保留自動歸檔原始處置與後續人工編輯。
- 重跑瀏覽器回復演練時，以 #13 的 `6bb973b` 建置舊版，另以待驗證的 Sprint 5 版本建置新版。兩版共用專用 loopback Supabase，起始只套用 #13 的 migrations，Worker 使用受控擷取。設定既有本機測試 Supabase 環境值、`LIVESAVE_UPGRADE_LEGACY_URL`、`LIVESAVE_UPGRADE_DATABASE_URL`，備妥 `psql`，執行 `npm run test:e2e -- tests/e2e/sprint5-upgrade.spec.ts`。該測試會先以舊版建立原圖與草稿，原地套用 `20261124000100`，再切換新版、舊版和新版查驗結果。每次重跑使用新的隔離堆疊。
- 2026-11-24 本機重驗通過 lint、TypeScript、57 項 Vitest、兩版 production build、隔離 Supabase JWT／Storage 測試、回復演練及另外 4 項 Playwright。全部 30／50 張的終態符合上述分布。舊版能在收藏庫讀取原圖並編輯新版自動歸檔的卡，且能以舊 RPC 繼續產生草稿。舊版匯入明細仍可能對已確認卡片顯示草稿入口，回復期間從收藏庫開啟該卡。

## Sprint 6 智慧操作

隔離 Supabase 的 390px Chromium 測試驗證 Google Maps 新分頁交接及中文編碼、住宿原始連結和外部網域確認、日期不明時的手動確認、Google Calendar UTC 預填及下載 .ics。地圖交接測試攔截外站回應，避免依賴第三方網路。單元測試另外涵蓋假冒網址、同名店家及地址不足、跨時區、日期歧義、全天事件和 iCalendar 文字跳脫。AI Schema 擴充以合約測試驗證，真實 Gemini 及實機行事曆驗收另列。

## Reliability & Core UX

### P0 本機恢復

2026-11-26 發現 3187 無程序監聽，前次位於 `/private/tmp` 的程式副本、服務資料和日誌也已消失。這是連線層的失敗。重建持久且僅允許本機使用者讀取的隔離 Supabase 與 Next.js 環境後，Chromium 驗證 Auth、三張示範卡片、重整、登出與重新登入。

可重現步驟如下。以專案外的持久路徑建立一份隔離的 `supabase/` 副本，設定專用 `project_id`，從該副本的上一層啟動本機服務，並把輸出保存在私人目錄。以下使用 Supabase CLI 3.2.0 native 模式，啟動輸出包含本機連線設定，請限制檔案權限。

```sh
umask 077
SUPABASE_EXPERIMENTAL_STACK=1 npm exec --yes --package=supabase@3.2.0 -- supabase start --runtime native --preparation on-demand > "$LOCAL_STATE/start.log" 2>&1
```

回到 app 副本後執行。作業系統重啟後重新啟動隔離 Supabase，再執行這兩條。3187 若已有站點，腳本會停止並保留該程序。

```sh
node scripts/local-smart-actions.mjs "$LOCAL_STATE/start.log" "$LOCAL_STATE"
node scripts/verify-local-smart-actions.mjs "$LOCAL_STATE/login.txt"
```

### 受控回歸

Playwright 的 401 與網路中斷使用攔截回應，登入、重新登入、批次讀取、寫入與搜尋使用真實的隔離 Supabase。5／30／50 張測試使用明示的受控擷取資料。搜尋 Migration 僅在隔離本機／CI 測試。Preview 的分析由頁面請求推進，關站後的持續執行尚無驗收。

### 真實 Gemini 指標

繁中資料集沿用每類 3 張公開網頁。以有效結構輸出／實際請求為服務成功率。分類與重要欄位正確率以有效輸出為分母。錯誤自動歸檔以套用目前決策規則且判為自動的結果為分母，分類有誤、標註欄位未命中或已知缺值被補造即計為錯誤。HTTP 503、429 或結構錯誤均排除在分類及歸檔分母之外。可用 `LIVESAVE_BENCHMARK_CORPUS=zh-tw` 選擇繁中 corpus。

## P0 品質與批次驗收

### 歷史六筆錯誤

上輪證據只有去敏分類、欄位命中與缺值旗標。模型原始文字未留存。以下「缺欄位」指預期欄位在回覆的類別結構內不存在或沒有值，無法判定模型在其他欄位是否抄到原文。

| 案例 | 標註 → 回覆 | 判讀 |
| --- | --- | --- |
| zh-tw-06 提拉米蘇 | 美食 → 其他 | 餐點欄位未命中。價格缺值旗標失敗，但其他類的 Schema 沒有價格鍵，這一筆無法證明憑空補價。 |
| zh-tw-10 圓山大飯店 | 住宿 → 旅遊 | 住宿名稱欄位未命中。飯店也可當景點，單張百科畫面不足以推定保存意圖。 |
| zh-tw-12 澳門威尼斯人 | 住宿 → 其他 | 住宿名稱欄位未命中。度假村可跨住宿與景點，百科正文也有其他用途。 |
| zh-tw-14 臺灣燈會 | 活動 → 其他 | 活動名稱欄位未命中。活動系列的百科條目與某一屆活動的報名或收藏意圖有歧義。 |
| zh-tw-16 PlayStation 5 | 商品 → 其他 | 商品名稱欄位未命中。產品百科可用於查閱，亦可能是購買收藏。 |
| zh-tw-17 Nintendo Switch | 商品 → 其他 | 商品名稱欄位未命中。百科圖片沒有明確購買意圖。 |

原決策檢查模型自己選的類別是否有可辨識欄位，以及輸出中的日期、價格與網址格式。合理的文字足以通過，規則沒有獨立來源證明語意分類或重要欄位正確。新 Worker 一律以原子交易存入預整理草稿，並在細節保留原始擷取。現有自動卡仍可編輯及保留原圖，人工操作另記錄時間。服務故障沿用失敗及退避，選填 null 原樣存入。

### 測試門檻

- 歷史 corpus 及獨立七類繁中 corpus 均在 Free Tier opt-in 重新量測。獨立樣本仍主要是百科，不能代表私有截圖使用情境。新模式自動覆蓋率為 0，自動歸檔錯誤率的分母為 0 時記為不適用。擴大自動歸檔前須以較具代表性的資料證明錯誤率不高於 5%。
- 本機和 CI 的 5／30／50 張、去重、失敗重試、跨帳號隔離、斷網與重登使用受控圖片及資料，與 Gemini 真實品質分開計算。

## 收藏庫視覺更新

在 390px 與 1440px 驗證收藏卡片載入時就顯示來源縮圖、待確認縮圖可直接打開原圖、分類捷徑可操作。收藏使用等比例縮圖，缺少來源時顯示佔位。沿用私人 Storage 的短效網址。

## 集中審核與整合驗收

### 30 張受控操作

在 fresh Supabase 匯入測試資料（30 張真的可下載的合成 PNG，擷取資料受控）後執行 `tests/e2e/batch-review.spec.ts`。計時從已登入且 30 張待審可見開始，到確認結果出現為止。步驟是選美食、選取該分類、選「其他」、批次改類別、預覽、逐張勾選其中一張警示、確認。有效確認率為 30／30。確認前未勾警示時按鈕停用。

| Viewport | 自動操作耗時 | 點擊／下拉 | 完整編輯器 | 誤確認／修正 | 改分類操作 |
| --- | ---: | --- | ---: | --- | --- |
| 390px | 295ms | 5／2 | 0 | 0／0 | 下拉一次、提交一次 |
| 1440px | 294ms | 5／2 | 0 | 0／0 | 下拉一次、提交一次 |

時間為 Playwright 操作與本機回應。每張均攤分別約 9.8ms 與 9.8ms，不包含人類看圖、判斷、上傳、模型等待、登入或建立測試資料，不作為人工效率或改善幅度。警示必須經過獨立勾選。兩種尺寸均檢查無水平溢出。可在收藏庫修正已確認卡片，保留既有原圖與擷取結果。

### 真實 Gemini Free

`tests/lifestyle-gemini.test.ts` 以自製且無個資的繁中生活風格圖測試七類。畫面接近社群推薦、海報、筆記與購物清單，標題清晰且樣本小，不能代表實際私人截圖。6／7 請求有效，活動海報回 503。有效回覆中分類和重要欄位皆 6／6，受標註的缺值 4／4 保留。6／6 送人工確認；自動歸檔錯誤率不適用。這組只評估模型輸出，30 張真實模型端到端與實際人工操作時間待資料集與人工驗收。

使用已確認未連結帳單的 Gemini，設定 `LIVESAVE_VERIFY_LIFESTYLE_GEMINI=1`、`LIVESAVE_LIFESTYLE_OUTPUT`（私人絕對路徑）後單獨執行該 Vitest。每次請求至少間隔 15 秒，遇 429 停止。逐案結果見 `tests/fixtures/gemini-lifestyle-evidence.json`。

### Main 升級與回復

隔離 Supabase 從 main `e675ca9` 的 Migration 啟動。用 `scripts/rehearse-review-upgrade.mjs` 植入兩帳號、已確認卡片與舊草稿、匯入工作、多原圖關聯、自訂分類、集合與合併紀錄。依序套用 20261124000100、20261126000100、20261126000200、20261126000300，驗證跨帳號讀取拒絕、舊搜尋／欄位寫入、來源與集合、拆分、預覽缺來源警示、人工時間及舊草稿狀態。腳本要求明確指定 disposable loopback 及 psql，適用於由 main Migration 初始化的空測試庫。另用 main 瀏覽器應用連到已升級的隔離資料庫，以已驗證的測試帳號實際搜尋、編輯並核對寫入結果。

| PR | 審查判定與順序 | 主要注意事項 |
| --- | --- | --- |
| #14 | 第一，具備程式審查條件 | 增加歸檔欄位、trigger 與工作 RPC。先升級隔離資料庫。等待安全預整理版本一同部署。 |
| #15 | 第二，具備程式審查條件 | 選填 AI 契約及智慧動作，沒有 Migration。實機行事曆仍待驗。 |
| #16 | 第三，具備程式審查條件 | 搜尋 stored generated column 可能重寫表並持鎖，先在測試資料庫估算耗時與磁碟空間。 |
| #17 | 第四，具備程式審查條件 | 新增預整理 RPC、原檔名、人工核對欄位和進度 RPC。新版應用須等待 Schema 存在。 |
| 本批次審核 PR | 第五，待審查 | 新 RPC 依快照做同一交易確認，且保留舊卡片編輯路徑。 |

這些判定允許開始 code review。PR 保持 Draft。正式操作前先取得授權，備份 PostgreSQL（保留 roles／policies 及 Migration 清單）與私人 Storage 原始物件，另在隔離環境試還原並核對跨帳號權限。關閉 Worker 發送，先套協定相容 Migration，再完整發佈安全預整理版本。遇到問題先切回舊應用，保留已套用的新增欄位及已寫入資料。若必須回復資料庫，先將備份還原至隔離環境，核對上線期間新增資料後再決定切換。30 張真實端到端、實際人工讀圖、備份回復演練、隔離雲端設定和正式批准仍是部署門檻。
