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

## 串接前決定

- 凍結上傳確認與封存的回應、錯誤及競態語意。定義重複項如何顯示既有來源的分析進度與授權預覽。
- 定義批次重分類和合併 payload。合併保留原卡或另存永久沿革，避免刪卡連帶移除決策紀錄。
- 先對完整 Supabase 跑兩帳號與匿名的 JWT、簽名 Storage 和 worker RPC 權限驗證，再接 30／50 張批次及雙 worker 測試。

## Sprint 1 執行狀態

| 工作 | 狀態與驗證 |
| --- | --- |
| Sprint 0 遠端同步 | `origin/main` 已核對為 `40967222184018addaf8cddfd8585ac884cab6e8`。本機 Vitest 13 項、Playwright 1 項通過。遠端 [Actions](https://github.com/114306084/livesave/actions/runs/45125744468) 全數通過。 |
| Sprint 1 共用契約 | 以 imports.ts、第三份 Migration 與 ARCHITECTURE.md 的 Sprint 1 契約為準。初始基準 `c62f34c`，三個代理已從同一基準開始。[契約 PR](https://github.com/114306084/livesave/pull/1)。 |
| 真實 Supabase | 工作機缺少 Supabase CLI 與 Docker。測試分支將在 GitHub Actions 的隔離容器驗證 JWT、簽名上傳與原圖讀取。 |
| AI 與部署 | 真實 AI 驗收需要獲准的專案金鑰和模型。正式部署另待批准。 |

接續工作由前端、後端／AI、測試整合分支各自提交，主代理核對職責邊界與 CI。跨分支契約異動先更新共用基準。GitHub PR 未通過檢查前保持開放。
