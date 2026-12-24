# 架構與資料契約

Next.js App Router 在 Vercel 提供頁面與短時間 API。Supabase Auth 管理登入使用者，PostgreSQL 記錄匯入、分析與收藏。私人 Storage 以 <user-id>/<image-id> 存放原圖，下載使用登入身分或短效簽名。RLS 限定帳號範圍，複合外鍵另外禁止跨帳號關聯。

| 資料 | 關聯 |
| --- | --- |
| auth.users | 使用者來源。新增帳號觸發七個預設分類 |
| import_batches、analysis_jobs | 一批有多個獨立項目，每項以批次及零起算索引唯一識別 |
| images | 同帳號同 SHA-256 唯一，重複項目可指向同一原圖 |
| categories、cards | 每卡一個分類。沒有疑點的整理結果直接成為 confirmed 並標示未核對，活動與有疑點的先留在 draft 等人工確認 |
| card_images、card_collections | 卡片與原圖、集合分別多對多 |
| merge_suggestions | 同帳號卡片對，包含理由及 pending、accepted、rejected |

## 匯入與背景分析

1. 選圖後先在瀏覽器內挑選（`sort-deck.tsx`），不要的檔案不會離開裝置。短 API 建立批次及所有 awaiting_upload 項目，使用者選的預設類別存於 `analysis_jobs.chosen_category`，自訂類別存於 `chosen_category_id`，皆為 null 表示由 AI 判斷。簽發帳號限定、單物件、禁止覆寫的上傳憑證。瀏覽器分流上傳至私人暫存位置，圖片流量直接進 Storage。
2. 上傳確認以批次 ID 與項目索引重試。後端驗證實際影像格式、大小及 SHA-256，不能信任用戶端聲稱的雜湊。驗證或搬移需耗時時，由後端工作分段處理。先確認正式物件可讀，再排入 queued。利用唯一索引及交易處理同時匯入，重複項目記為 duplicate。Storage 與 SQL 的中斷以可重試確認和清理暫存物件補償。批次結束上傳時填 sealed_at，逾時項改為 failed。封存交易須核對 expected_count。
3. 本機以輪詢程式呼叫受密鑰保護的 Next.js worker，部署環境可使用經批准的 Supabase Cron。每輪最多領取 1 筆，資料庫保存跨程序共用的最短請求間隔。SQL claim 以 FOR UPDATE SKIP LOCKED 分配工作，租約 90 秒。AI 請求逾時目標 25 秒，整輪目標 45 秒。使用者查詢獨立進度端點，不需連線等 AI 完成。
4. 有 `chosen_category` 時，送給模型的 Schema 只含該類別，回傳其他類別視為無效輸出。成功先在應用層驗證 Schema，再以當前租約提交。在同一交易加入 draft 寫入及來源連結，重送不得產生第二份卡片。第二及第三次嘗試分別等 30 及 120 秒，逾時、暫時性服務異常、worker 中斷可重試。限流會保留工作並暫停全域派送，使用提供方提示或預設 15 分鐘。拒絕、無效輸出、不可用圖片與上傳錯誤保留具體代碼。第三次失敗為終態。人工重試重新排入同一張已驗證原圖的失敗分析，避免重新上傳並遵守分析唯一索引。無有效原圖的上傳失敗可重新選圖匯入。
5. 封存後仍有非終態項目為 processing。終態依失敗數顯示 completed、partial_failure 或 failed。處理中重複項目可指向既有來源並顯示該來源的有效分析進度。
6. 合併確認以交易保存兩邊來源與集合、記錄決策，再處理原卡狀態。合併與刪除的 API 及測試列入 Sprint 1。

## 服務邊界

前端資料只用登入身分讀取。匯入、分析工作、來源連結與合併建議寫入由驗證過的伺服器處理。任何服務角色呼叫須先取得可信的使用者 ID，再用所有者條件查詢。分享連結、服務金鑰與圖片 OCR 原文不得進通用日誌。AI 回應視為不可信資料，文字需安全呈現，外連須檢查協定，禁止自動開啟。保留來源圖供人工確認，JSON Schema 本身只提供結構驗證。

## Sprint 1 匯入契約

`src/contracts/imports.ts` 定義 wire types。匯入端點一律要求登入並限定帳號。錯誤使用 `{error:{code}}`，未登入 401、格式錯誤 400、資源不可見 404、封存或待上傳衝突 409、暫時性失敗 503。

暫存 bucket 為 `screenshot-staging`，路徑為 `<user-id>/<job-id>`。只有後端可以核發暫存上傳 token。正式 bucket 為 `screenshots`。上傳確認端點為 `POST /api/imports/:id/items/:index/complete`，無 request body，回傳 `CompleteUploadResponse`。缺暫存物件回傳 `upload_missing`，已確認項目重送回傳目前結果。若檔案在驗證時明確無效，項目寫為 failed 並回傳項目狀態。

`POST /api/imports/:id/seal` 回傳 `SealImportResponse`，無 request body。若仍有 awaiting_upload，回傳 `uploads_pending`。客戶端可先呼叫 `POST /api/imports/:id/items/:index/abandon` 將上傳失敗項轉為終態，回應同 complete。封存和項目狀態異動由伺服器在同一批次鎖下進行，已封存的批次可安全重送 seal。可另以排程關閉逾時的暫存項目。

工作項目的 `analysis` 顯示其原圖的有效分析狀態及可用 draftId。duplicate 保留項目狀態，並從同帳號同 imageId 的 canonical 工作讀取分析進度。使用者以登入身分取得原圖預覽，Storage 路徑屬於原圖列。

## Sprint 2 免費排程評估

完成真實 Gemini 驗收後，優先在已核准的 Supabase Free 專案以 Cron 每分鐘觸發一次，透過 pg_net POST 到既有 HTTPS worker。網址和 worker Bearer 密鑰分開存於 Vault。沿用資料庫單一有效租約、最短請求間隔、90 秒租約、配額冷卻與 fenced completion，避免重疊觸發重複消耗配額。平台配額與使用資格應先核對，停用時保留待處理項目。[Supabase Cron](https://supabase.com/docs/guides/cron) · [Vault 與 pg_net 排程](https://supabase.com/docs/guides/functions/schedule-functions)

服務及配額可用時，每分鐘觸發的首件通常在下一個 tick 被領取，單工 worker 有 50 筆待辦時約需 50 個 tick。退避、冷啟動、網路失敗或免費服務休眠會增加延遲。Vercel Hobby 原生 Cron 為每日觸發且精度為一小時，可作為接受隔日處理的備案，需符合 Hobby 使用資格。[Vercel Cron 方案限制](https://vercel.com/docs/cron-jobs/usage-and-pricing)

## Sprint 3 相關截圖

使用現有 AI 結果中的分類專屬名稱建立精確配對，例如餐廳、景點或商品名稱。多義或缺少穩定識別欄位的結果不自動提議。配對處理只在同一帳號、同類別內執行，沿用原擷取結果，沒有新增 Gemini 呼叫。

接受後建立一張合併草稿並隱藏兩張原卡。圖片與集合以聯集加入，逐欄保存來源卡、圖片及原值。不同且非空的值留空待審。拒絕保留原卡與拒絕記錄。拆分恢復原卡、封存合併卡，並保留歷史欄位來源。已接受的來源卡及合併卡由關聯保護，避免破壞可拆分的歷史。

Sprint 4 將已接受的合併歷史與可刪除的原卡分開。拆分前的合併版本以唯讀快照存放於建議歷史，包含最後的標題、分類、欄位、集合名稱與來源圖片 ID。拆分恢復兩個原版本；原卡刪除時只清除活躍外鍵，歷史識別、欄位來源與原圖仍留存。刪除成功需取得實際受影響的卡片 ID。

## Sprint 5 自動整理資料流

分析工作維持上傳、驗證圖片、雜湊去重、領取租約及原有重試。Worker 驗證 Gemini 的既有 JSON Schema，將有效結果交由 `organizationReasons()`。`complete_analysis_with_organization()` 在同一交易內保存分析工作結果、卡片、來源、分類與整理處置。同一租約的重送不會再建卡。無法通過 Schema 的輸出和提供者錯誤沿用工作失敗狀態，等待系統重試的項目不列為分類例外。

| 類別 | 至少一個可辨識的欄位 |
| --- | --- |
| 課堂筆記 | 課程或主題 |
| 美食 | 店家或餐點 |
| 旅遊 | 目的地或地點 |
| 住宿 | 住宿名稱 |
| 活動／競賽 | 活動名稱 |
| 想買商品 | 商品名稱 |
| 其他 | 可辨識的筆記 |

通用或含糊標題標記 `category_unclear`。沒有可辨識欄位標記 `identity_missing`。已擷取但形式含糊的名稱、日期、價格、地址或網址標記 `important_field_unclear`。能比較的完整住宿日期若順序矛盾，標記 `conflicting_dates`。缺少的選填欄位保留 null。這些規則評估合法擷取結果是否可用，無法證實模型抄錄的內容與原圖完全相符，因此仍保留原始圖、工作輸出和可修正的收藏卡片。

Migration `20261124000100` 追加歸檔方式、時間和原因。收藏可見性沿用 `state`，以獨立的 `archive_method` 區分自動與人工，舊卡片不回填。批次摘要記錄初次整理時的主類別與結果，即使使用者之後改類別。原圖、RLS 和合併拆分歷史沿用原契約。

工作區預設「今天」首頁，由 `home-board.tsx` 依收藏內容排出拼格。地點、種類、搜尋語意與倒數的規則在 `contracts/browse.ts`。「確認」分為擷取例外、相關截圖和使用者可重試的失敗。匯入頁選好圖就上傳，完成後顯示整理好、要確認與失敗的張數，單張狀態可以展開查看。分類與收藏集合有獨立入口。收藏卡片與待處理草稿都先顯示內容，按編輯才出現表單，操作按鈕固定在畫面下方。草稿清單只列內容，單張的確認、改類別與不收藏在點開後操作，多張用勾選批次處理。新 Preview 部署前先在隔離 Supabase 套用 migration，現有 Preview 仍使用原資料和版本。

## P0 預整理

Worker 以服務端限定 RPC 在同一交易保存分析、來源圖片與待確認原因。模型輸出保持在工作結果，卡片的人工修正獨立保存。新增欄位辨識人工操作時間，既有自動歸檔及原圖關聯保留。批次存放原始檔名且只由同帳號查詢，縮圖用私人 Storage 短時效網址。進度主狀態以每張工作為單位互斥分類，完全重複也只計一次。

Worker 依 `archivesWithoutReview` 決定去向。`organizationReasons` 沒有列出疑點、且類別不是活動時，呼叫 `complete_analysis_with_organization` 直接收藏，`archive_method` 記為 `automatic`。其他結果呼叫 `complete_analysis_for_review` 留為草稿。使用者儲存卡片或按「內容沒問題」後，資料庫觸發器寫入 `human_reviewed_at`，未核對標示隨之消失。這些規則看不出模型抄錯但格式正常的內容，因此未核對的卡片可能有錯。

兩次 Gemini 請求至少間隔 10 秒，由 `claim_next_analysis` 在資料庫強制，一次只分析一張，低於免費方案每分鐘 15 次的上限。

## 批次確認

待確認頁以單張、所選或分類內卡片建立預覽。一般草稿共用預覽。有其他警示或缺少來源的卡片要求個別核對。確認 RPC 由登入者以 RLS 權限呼叫，依 ID 順序鎖定卡片，比對標題、類別、欄位與原因快照。卡片已變動、被合併或缺少必要核對時，整批不寫入。修改分類只變更草稿主類別，原擷取及來源仍保留。收藏後沿用原本的編輯器修正。

## 搜尋與類別欄位

`card_search_text()` 將標題、摘要與欄位值正規化為 `search_normalized`，值之間以換行分隔，不含欄位代號。`src/contracts/search.ts` 以相同規則處理關鍵字，每個詞都必須符合。兩邊的正規化規則需一起修改。

`editableFields()` 依目前類別決定編輯器的欄位。改類別不刪除原類別的值，模型的原始輸出仍保存在 `analysis_jobs.result`。
