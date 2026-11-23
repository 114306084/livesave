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
