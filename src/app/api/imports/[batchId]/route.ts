import { importRoute, readImport } from "@/server/import-api";
import { dispatchPreviewAnalysis } from "@/server/preview-analysis-dispatch";

export const maxDuration = 75;

export async function GET(request: Request, route: RouteContext<"/api/imports/[batchId]">) {
  const { batchId } = await route.params;
  return importRoute(request, async (context) => dispatchPreviewAnalysis(await readImport(context, batchId)));
}
