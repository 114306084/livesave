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

2026-11-24 第一次跑繁中資料集時服務很不穩定：21 張只有 3 張取得有效回覆，10 張 HTTP 503、6 張逾時、2 張連線失敗。3 張有效回覆的分類與重要欄位都正確，但樣本太少，不能推論正確率。成功請求的延遲 P50 為 7.970 秒，P95 為 15.501 秒。逐張紀錄見 `tests/fixtures/gemini-benchmark-zh-evidence.json`。

同日在隔離 Supabase 以簽章排程觸發 worker，驗證遇到這種故障時能否恢復。兩張截圖中的第二張連續兩次收到 HTTP 503，退避後由後續排程完成，兩張都建立草稿。紀錄見 `tests/fixtures/gemini-signed-recovery-evidence.json`。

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

## #18 後發布驗收（2026-11-27）

GitHub 核對 main `e675ca94`，#14 `f2d7ea3c` → #15 `e10270cb` → #16 `fefd38f8` → #17 `95c194e0` → #18 `323f47a7` 均為開啟的 Draft。原 3192 未監聽。本輪在新建的 loopback Supabase 與獨立工作區執行。

### 8 → 30 張生活情境與受控審核

- 先產生 8 張暖身圖，再擴至 30 張。20 張用交通部觀光署公開資料的店名、區域、活動名及日期製作生活情境畫面，10 張為自製筆記、購物與備忘。圖面以 Chromium 本地呈現，省略聯絡人、電話、詳細地址與原站圖片。畫面採自製排版，活動日期刻意遮蔽，兩張同名餐廳分屬不同縣市。樣本來源、資料 ID 及類別見 [素材清單](tests/fixtures/release-lifestyle.json)。[景點](https://data.gov.tw/dataset/7777) · [活動](https://data.gov.tw/dataset/7778) · [餐飲](https://data.gov.tw/dataset/7779) · [住宿](https://data.gov.tw/dataset/7780) · [政府資料開放授權條款第 1 版](https://data.gov.tw/license)
- 30 張 Playwright 使用實際私人 Storage 與受控擷取欄位。七類混選，在已登入且 30 張待審可見時開始，到收藏成功訊息出現時結束。390px **250 ms**、1440px **217 ms**，各 30／30、4 次點擊、0 次下拉、0 次進詳細編輯，保有七類與 30 個來源關聯，兩種寬度都沒有水平溢出。計時範圍是自動操作與本機回應。人工讀圖時間、模型品質與從匯入開始的時間尚未量測。另以一般匯入測試驗證 5／30／50 張、重試與重登。
- 102 張回歸覆蓋第三頁及伺服器端類別篩選。每頁最多 50 張，批次選取只影響當頁，篩選或翻頁會清除選取。預覽顯示缺圖及已偵測的簽名或縮圖錯誤，這兩種情況要求個別核對。遠端改標題後確認會失敗，卡片維持草稿，回到更新後清單且需重新勾選。批次改類別保留來源及草稿狀態。Storage 可讀性提醒來自瀏覽器已偵測到的失敗，資料庫確認時仍核對卡片快照和來源關聯。長時間開著預覽時，短效原圖連結可透過「重新整理草稿」重簽。
- 這輪 Gemini 真實請求 **0 次**。沒有取得當下同一金鑰專案的未連結帳單及可用配額證明，歷史 6／7 結果留在原章節。兩批可重現圖面包含公開資料改編及自製素材，30 張原生生活截圖與真實 Gemini 從匯入到收藏的資料品質仍待驗證。只有在確認 AI Studio 專案與金鑰相符、未連結帳單且有配額後，才從 8 張開始。採原本 429 冷卻、503 可重試及 worker 退避規則。

### 搜尋遷移、應用回切與備份還原

- 在 main schema 植入兩帳號、舊草稿與收藏、分類集合、多來源、匯入與合併資料，再依 Draft 鏈的順序套用四支 migration。#15 無 migration。驗證搜尋、舊欄位讀寫、合併拆分、權限和新確認交易。用舊版 main 與新版連同一個已升級的隔離資料庫，從新版確認草稿、以 main 搜尋並編輯摘要，再用新版讀回修改。人工確認時間及欄位保留。
- #16 在另外 10,000 筆合成卡片量到 `ALTER TABLE` **546.374 ms**。交易中觀測到 `AccessExclusiveLock`；`cards` 總大小 **18,743,296 → 18,448,384 bytes**，同期 WAL **17,998,536 bytes**。表重寫可消除既有膨脹，表大小差額不能用來估算暫時磁碟上限。持鎖延遲與瞬間磁碟峰值需用接近發布資料量和並行負載的環境再量。
- 實際把 PostgreSQL `public` 資料與 `auth.users/identities` 還原到另一套同 migration 版本的空 Supabase。備份包含 public schema、角色（省略角色密碼）及 11 筆 migration 檔名與 SHA-256；目的端角色、schema 和 policies 由乾淨的 Supabase 與相同 migrations 建立，再核對 RLS 定義和實際權限。5 個合成私人原圖取自 Storage 原始位元組並全部以 SHA-256 驗證回存。所有者可登入、簽名讀圖、搜尋及修改，另一帳號與匿名都無法讀寫卡片或簽名。此演練使用既有 schema 與角色恢復應用資料。實際部署環境的自訂角色、平台設定、備份保留、PITR 和完整規模仍需獨立驗收。
- 測試環境為 Supabase CLI 3.2.0 native、PostgreSQL 17。只需本機專用環境並暫停 worker 即可重跑。升級腳本以 main-only migration 的空庫為來源，指定 `LIVESAVE_DISPOSABLE_UPGRADE=1`、`LIVESAVE_UPGRADE_DATABASE_URL` 和 `LIVESAVE_PSQL` 執行 `node scripts/rehearse-review-upgrade.mjs`。以 `LIVESAVE_SEARCH_SAMPLE_ROWS` 選取 1 至 1,000,000 筆重寫樣本。備份回復需要另一套以全部 migrations 初始化的空庫，使用兩份 Supabase native start JSON 日誌執行下列指令。輸出目錄保持私有且留在 repo 外。

```sh
umask 077
LIVESAVE_DISPOSABLE_RESTORE=1 LIVESAVE_POSTGRES_BIN="$PG_BIN" \
  node scripts/rehearse-release-restore.mjs "$UPGRADED_LOG" "$FRESH_LOG" "$BACKUP_DIR"
```

- 回切瀏覽器驗收先將 main 與目前分支各自 build，兩份 build 都使用升級後的 loopback Supabase。啟動 main 於另一個本機連接埠，設定現有整合測試的 `LIVESAVE_TEST_SUPABASE_*` 與 `LIVESAVE_VERIFY_LOCAL_SUPABASE=1`，另設 `LIVESAVE_REHEARSAL_MAIN_URL` 指向 main，執行 `npm run test:e2e -- tests/e2e/release-recovery.spec.ts`。
- 本機 lint、typecheck、production build、72 項 Vitest（含隔離 Supabase integration）、9 項 Playwright 通過。額外單跑 Supabase integration 亦通過。真實 Gemini 與舊 Sprint 5 專用回復案例保持選用，這輪以 main → #18 的回復案例驗證。CI 的 Supabase integration 會執行混合 30 張、導覽與過期預覽回歸。見 [量測資料](tests/fixtures/release-rehearsal-evidence.json) 與 [發布門檻](TASKS.md)。

### 真人驗收（需使用者參與）

使用 8 張和 30 張各自的本機登入帳號。兩批都是已備好的待審草稿。重新建立操作環境時，在已確認隔離的本機 Supabase 啟動 app，並執行：

```sh
umask 077
node scripts/render-release-corpus.mjs "$PILOT_DIR" 8
node scripts/render-release-corpus.mjs "$MIXED_DIR" 30
LIVESAVE_DISPOSABLE_REVIEW=1 node scripts/prepare-release-review.mjs \
  "$START_LOG" "$PILOT_DIR" "$LOCAL_APP_URL" "$PILOT_LOGIN"
LIVESAVE_DISPOSABLE_REVIEW=1 node scripts/prepare-release-review.mjs \
  "$START_LOG" "$MIXED_DIR" "$LOCAL_APP_URL" "$MIXED_LOGIN"
```

1. 用 8 張帳號登入。到「待處理」，開兩張同名餐廳的原圖並對照不同縣市。開活動原圖，判定遮蔽的日期是否應留空。
2. 用 30 張帳號登入。清單出現且可操作時開始計時。看每張原圖，修正需要處理的類別或欄位，然後選取本頁、預覽並逐張核對警示。看到收藏成功訊息時停止計時。如故意保留某張，記錄該張及理由。
3. 在收藏庫回查同名配對、缺值、原圖、類別和人工編輯。若曾誤確認，記錄發現與修正方式。只在表內寫樣本 ID 與觀察。

| 操作者代號 | 裝置寬度 | 張數 | 開始／結束 | 審核總時長 | 看圖或編輯次數 | 警示／修正／保留 | 誤確認與備註 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| | | 8 | | | | | |
| | | 30 | | | | | |

## 修正與找回（2026-12-22）

`tests/e2e/correct-and-find.spec.ts` 在隔離 Supabase 以 390px 驗證整段流程，使用 30 張受控草稿：開啟第 21 張後原圖與標題都在畫面內、七個類別的欄位都可填寫、改類別並補店家與地址、重新載入圖片時保留未儲存的修改、確認後接到下一張、以「台北 咖啡」和「咖啡 臺北」找回，以及 9 張合格圖片加 1 張 HEIC 只略過後者。`tests/search.test.ts` 在 PGlite 先寫入卡片再套用搜尋 Migration，驗證既有卡片可搜尋。這些是受控測試，不代表 AI 品質或真人操作時間。

Migration `20261222000100` 重建 `search_normalized`，套用期間會重寫 `cards` 並持有獨占鎖。它與 `20261126000100` 的鎖定及磁碟量測應在發布前一起進行。回切時保留此 Migration 即可，#19 的應用程式仍可查詢同名欄位。

## 真實手機截圖量測

`tests/real-screenshots.test.ts` 讀取 Repository 之外的目錄，內含遮蔽個資後的圖片與 `cases.json`（格式見 `tests/support/screenshot-score.ts`）。標準答案須在看到模型輸出前寫好，圖片雜湊不符時會停止。它分開計算分類、欄位、憑空補值、抄到廣告或其他區塊的價格，以及事後能否用關鍵字找回。服務失敗另列，遇 429 停止。

確認 Gemini 專案未連結帳單並有剩餘額度後執行：

```sh
LIVESAVE_VERIFY_REAL_SCREENSHOTS=1 LIVESAVE_REAL_SCREENSHOTS=/absolute/path/pilot-8 \
  node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/real-screenshots.test.ts
```

結果含模型原始輸出，寫在同一個私人目錄，不提交到 Git。

### AI 指令：保留負面評價（2026-12-22）

12 張調整組截圖中，一張貼文警告不要去的店家被摘要寫成推薦。原指令重跑同一張 4 次，1 次寫反。分析指令加入「截圖警告的項目不得寫成推薦，應寫明警告或略過」後，同一張共 9 次都沒有寫反，但 9 次都只是略過該店，沒有寫出警告。樣本太小，不能證明已根除。

較寬的寫法「保留作者對每個項目的意見」會讓另一張商品截圖的摘要照抄網頁標題（4 次中 2 次），因此沒有採用。

採用後重跑 12 張：分類 12／12、標註欄位 22／22，沒有憑空補值。前一輪為 11／12、21／22，同一張在不同輪的分類會變動，差異不代表指令帶來進步。標準答案尚未由使用者核對，這些圖也用來調整指令，因此不是驗收結果。計分不檢查摘要語意，需人工閱讀。

### AI 指令：筆記內容（2026-12-22）

三張長文或教學截圖（限動長文、定妝步驟、手寫英文作文）在原指令下，筆記常只描述「這是一張什麼圖」、只抄到前半，或漏掉步驟的但書。每張各跑 3 次，以圖上關鍵內容是否全部出現計算：

| 截圖 | 指令前 | 指令後 |
|---|---|---|
| 限動長文，寫到結尾 | 0／3 | 2／2，另 1 次 HTTP 503 |
| 定妝步驟，保留膚質但書 | 1／2，另 1 次 HTTP 503 | 3／3 |
| 英文作文，保留老師評語 | 0／3 | 3／3 |

代價是筆記接近逐字抄錄，因此待處理清單與批次預覽改為限制行數，長筆記的編輯框加高。英文作文的批改有時直接併入內文，無法分辨原句與修改。

重跑 16 張：分類 16／16、標註欄位 24／26。課程名稱有 1 次把「創業家」讀成「創業者」，另跑 4 次都正確。阿里山二日遊的地點欄有 1 次留空，另跑 3 次有 1 次留空，原指令 4 次都有填，可能是輕微退步，目的地與摘要仍完整。這些都是調整組，不是驗收結果。

### 作文重點與搜尋連結（2026-12-23）

老師批改過的手寫作業改記內容重點、老師評語與分數、可學的寫法。曾試著列出「原句 → 修改」，同一張跑十多次，多數輪次會出現老師沒寫的修改（例如 unchanging → unchanged）或抄錯，因此不列，改為提示看原圖。較早的寫法也讓其他截圖套用作文格式，並使兩張截圖的筆記變成空白，現在的指令限定只用於批改過的手寫作業。多站行程要求在摘要列出站點。

最後一輪 16 張：分類 16／16、標註欄位 26／26，有 1 次把評價網站填成賣家。這些圖用來調整指令，不是驗收結果。至此指令凍結，下一輪使用未看過的截圖。

截圖沒有網址時，美食、住宿、旅遊以名稱產生 Google Maps 與 Google 搜尋連結，購物產生商品搜尋，賣家為蝦皮時加上蝦皮搜尋。連結標示為搜尋，不宣稱是官方網址。沒有完整門牌時標示「請核對地點」，因為同名店家可能有多家。擷取到的一般網址需再按一次確認網域。外部網站未在測試中實際開啟。

### 免逐張確認與等待時間（2026-12-22）

在隔離 Supabase 以正式 Worker 與真實 Gemini 跑 6 張調整組截圖，從選圖到全部完成 62 秒，之前使用者在自己的 Mac 上 6 張約 2 分半。5 張直接收藏並標示未核對，1 張活動留待確認。Gemini 累計約 284 次免費請求，這次沒有遇到 429。這是單次量測，不代表正確率。

390px 手機寬度下，第一張收藏卡片的位置由約 710px 移到約 270px，首屏可看到 4 張。

### 未看過的截圖第一次量測（2026-12-24）

使用者新提供 16 張手機截圖。1 張是小組會議逐字稿，含組員名字，未送出。其餘 15 張遮蔽帳號、頭像與人臉後，先寫好標準答案並記錄雜湊，再以 `53832cf` 的凍結指令各測一次，共 20 次免費請求（含重試）。

| 項目 | 結果 |
|---|---|
| 分類 | 15／15，其中 4 張的標準答案接受兩種類別 |
| 標註欄位 | 程式計分 21／24 |
| 會直接收藏 | 11 張 |
| 直接收藏中有寫錯的內容 | 2 張：店名抄錯一個字、標題把跨境購買寫成代購 |
| 留給人確認 | 4 張：1 張活動、3 張有疑點。其中 1 張地址漏字，警示並未指出是地址 |

程式計分用關鍵字比對，沒有抓到店名抄錯的字與標題用詞，這兩項是逐張人工閱讀發現的。4 張的營業時間、交通或獎金等資訊沒有存到卡片上，美食與活動沒有欄位可放營業時間。

樣本只有 15 張，多數是 Threads 貼文，沒有手寫筆記，標準答案也還沒由使用者核對，因此不能當成穩定的錯誤率。

### 補充資訊與滑卡（2026-12-24）

加入「補充資訊」後，以 31 張截圖各重跑一次。分類 31／31，預期有補充資訊的 5 張都有填，逐張閱讀沒有看到編造的內容。這 31 張（含第一次量測的 15 張）從此屬於調整組，下一次驗收要用新的截圖。

仍存在的錯誤：一家旅店的店名抄錯一個字、價格留空。圖書館地址漏「一」字，以前因日期欄有疑點而留待確認，現在沒有警示，會直接收藏。

指定類別以真實 Gemini 測試。第一次把一般貼文指定為課堂筆記時，筆記被套上「老師評語：無」等作文格式。補充指令後，成功回應的 4 次一般截圖都沒有再出現，批改過的作文仍保留原格式。同時送出多張時遇到 503 與 1 次 429，正式流程一次只送一張並會重試。這次新增約 48 次免費請求，累計約 352 次。

滑卡以 Playwright 在 390px 與 1280px 驗證滑鼠、觸控、方向鍵、上一張、放大與指定類別，並確認開始整理前資料庫沒有任何匯入項目。尚未在實體手機上測試。

自訂類別以受控資料驗證：當場新增並留下、再次選用、不能使用他人的類別、分析途中刪除類別時改用 AI 的類別。尚未用真實 Gemini 跑過自訂類別，送給模型的內容與「讓 AI 分類」相同。

### 今天首頁與篩選（2026-12-24）

以 26 張調整組截圖的既有擷取結果，加上 10 張虛構資料，在 390px 與 1280px 檢查首頁、篩選、卡片內容、編輯、確認、加截圖與滑卡，沒有水平溢出。沒有呼叫 Gemini。

地點與種類以單元測試涵蓋，流程測試涵蓋「臺北的咖啡廳」搜尋與兩排篩選。真實資料的美食 5 張中，4 張找得到縣市，1 張只寫信義區，歸入「沒寫縣市」。種類是關鍵字判斷，沒有量測過正確率。

尚未在實體手機與 Safari 驗證。`sprint5-upgrade`、`release-recovery` 與 `gemini-live` 已改用新的按鈕名稱，但這次沒有執行。
