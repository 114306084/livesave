# Supabase 平台驗收

一般的 `npm test` 執行 PGlite 測試。這些測試涵蓋 PostgreSQL 約束及 RLS，Supabase Auth 和 Storage 使用平台 shim。

要執行額外驗收，先在隔離的本機 Supabase 專案以 `supabase start` 套用 Migration。從 `supabase status` 取得 API URL、publishable 或 anon key 和 service role key，透過環境變數提供給測試程序：

```sh
export LIVESAVE_TEST_SUPABASE_URL=http://127.0.0.1:54321
# 另設 LIVESAVE_TEST_SUPABASE_PUBLISHABLE_KEY 與 LIVESAVE_TEST_SUPABASE_SERVICE_ROLE_KEY。
LIVESAVE_VERIFY_LOCAL_SUPABASE=1 npm test -- tests/supabase-local.test.ts
```

未啟用時，Vitest 顯示平台驗收已跳過。啟用但設定不完整或 URL 並非 HTTP loopback 時，測試會失敗。請使用專用的一次性本機服務。測試建立具隨機名稱的帳號及圖片，供事後檢查，測試結束後會保留。請勿指向轉送至其他環境的本機位址。
