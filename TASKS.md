# LiveSave 進度

- Sprint 1 的登入、批次匯入、工作重試、審核與收藏已合併。50 張並行上傳、跨帳號隔離、正常登入及私人 Storage 均有隔離 Supabase 驗收。[MVP PR](https://github.com/114306084/livesave/pull/5)
- Sprint 2 真實 Gemini 首張景點截圖已跑完 worker、七分支 Schema、草稿、修正、收藏、搜尋與重新登入。PR #6 已合併到 `e4ba293`。[真實驗收 PR](https://github.com/114306084/livesave/pull/6)

## Sprint 3

| 項目 | 狀態 |
| --- | --- |
| 七類真實截圖量測 | 每類 3 張，21 張實際提交至 Gemini Free Tier。16 筆有效回覆、5 筆 HTTP 503。逐案例計數和口徑見 QA.md。 |
| 免費背景排程 | Cron＋Vault 的實作獨立審查。需核准的免費 Supabase 和 HTTPS worker 部署、Vault 權限審查與實際排程驗收。[排程 PR](https://github.com/114306084/livesave/pull/7) |
| 相關影像建議 | 利用已擷取的名稱配對。接受、拒絕、欄位衝突及可拆分歷史皆在獨立 PR。[合併建議 PR](https://github.com/114306084/livesave/pull/8) |
| 正式部署 | 尚待批准。維持 NT$0，只有在確認專案未連結帳單及有免費配額的環境才啟用 Gemini。 |

跨分支契約請先協調，同步依賴後執行 lint、typecheck、Vitest、production build、Playwright 以及相關 Supabase 驗收。實際模型和排程驗收結果分開記錄。
