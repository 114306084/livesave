import { importRoute, sealImport } from "@/server/import-api";
import { dispatchPageAnalysis } from "@/server/page-analysis-dispatch";

export const maxDuration = 75;

export async function POST(request: Request, route: RouteContext<"/api/imports/[batchId]/seal">) {
  const { batchId } = await route.params;
  return importRoute(request, async (context) => dispatchPageAnalysis(await sealImport(context, batchId)));
}
