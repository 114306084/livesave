import "server-only";
import { GeminiFreeProvider } from "./ai/gemini";
import { runAnalysisWorker } from "./analysis-worker";

export function configuredAnalysisWorker() {
  const {
    GEMINI_API_KEY, GEMINI_FREE_PROJECT_CONFIRMED, GEMINI_MIN_INTERVAL_SECONDS,
    SUPABASE_SERVICE_ROLE_KEY, NEXT_PUBLIC_SUPABASE_URL,
  } = process.env;
  if (GEMINI_FREE_PROJECT_CONFIRMED !== "true" || !GEMINI_API_KEY ||
      !SUPABASE_SERVICE_ROLE_KEY || !NEXT_PUBLIC_SUPABASE_URL) return null;

  const configuredInterval = Number(GEMINI_MIN_INTERVAL_SECONDS ?? "10");
  const minimumInterval = Number.isInteger(configuredInterval)
    ? Math.min(3600, Math.max(10, configuredInterval))
    : 10;
  const config = { url: NEXT_PUBLIC_SUPABASE_URL, serviceKey: SUPABASE_SERVICE_ROLE_KEY, minimumInterval };
  return (cronMinute?: number) => runAnalysisWorker(config, new GeminiFreeProvider(GEMINI_API_KEY), cronMinute);
}
