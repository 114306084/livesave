# 驗收

## Sprint 0

1. `npm ci`，執行 `npm run dev` 並開首頁，確認出現 LiveSave 與繁中語系。
2. 依序執行 `npm run lint`、`npm run typecheck`、`npm test`、`npm run build`。
3. 安裝 Playwright Chromium 後執行 `npm run test:e2e`。以 production build 驗證首頁。
4. Vitest 會在 PGlite 套用兩份正式 SQL。平台 shim 只提供 Supabase 管理的 JWT 與 Storage 介面，測得的是 PostgreSQL 實際 RLS 與約束。

## 完整 Supabase 與 Sprint 1

- 在隔離環境啟動 Supabase，確認 Migration 可由空專案套用。建立 A、B 兩個測試帳號，確認各有七個預設分類。
- A 上傳圖，B 與匿名使用者分別嘗試讀取圖路徑、查詢工作、竄改卡片與集合關聯。確認 RLS 拒絕；A 可取得限時簽名下載。確認未授權角色無法執行工作 RPC。
- 使用非私人產生圖片匯入 30 和 50 張，混入完全相同檔案、損壞影像及上傳中斷。逐張核對狀態、原因、批次終態。跨帳號各上傳相同檔案，各自可見自己的資料。
- 同時啟動兩個 worker、模擬限流及租約逾期。確認過期 worker 無法寫回，最多三次嘗試成功或進終態，同一來源只產生一張初始卡片。
- 用有與沒有日期、地址、價格和網址的圖片核對擷取。驗證空值、人工改寫、接受和拒絕合併、來源保留、批次改類別、加入多個集合、搜尋與刪除。
- 確認 CI、Preview 與正式環境沒有公開儲存桶、私人測試資料或前端服務金鑰。正式部署需批准。
