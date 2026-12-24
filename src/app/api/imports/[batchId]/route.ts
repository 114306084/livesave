import { importRoute, readImport } from "@/server/import-api";
import { dispatchPageAnalysis } from "@/server/page-analysis-dispatch";

export const maxDuration = 75;

export async function GET(request: Request, route: RouteContext<"/api/imports/[batchId]">) {
  const { batchId } = await route.params;
  return importRoute(request, async (context) => dispatchPageAnalysis(await readImport(context, batchId)));
}
