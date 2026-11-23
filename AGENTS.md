# LiveSave 開發協作

先閱讀 PRODUCT_SPEC.md、ARCHITECTURE.md、TASKS.md、DECISIONS.md 與 QA.md。分析輸出、工作狀態及資料表以 `src/contracts/` 與 `supabase/migrations/` 為準。

- 從共同基準建立各自的 branch 與 worktree。依 TASKS.md 的檔案邊界開發，介面變更先由主代理協調。
- 提交前執行 lint、typecheck、test、build，以及受影響功能的 Playwright 或人工驗收。已套用的 Migration 以新增 Migration 修正。
- 保留其他代理的修改。合併前審查 diff，禁止對 main 強推。
- 禁止提交 API 金鑰、服務金鑰、私人截圖與含敏感資料的日誌。測試使用自行產生的非私人圖像。
- 外部帳號授權、付費、遠端資料刪除與正式部署須先取得使用者批准。回報實際測試、環境限制與尚未交付的功能。
- 修改 Next.js API 前，先查閱套件內 `node_modules/next/dist/docs/` 的本版文件。
