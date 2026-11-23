import { completeUpload, importRoute } from "@/server/import-api";

export const maxDuration = 30;

export async function POST(request: Request, route: RouteContext<"/api/imports/[batchId]/items/[index]/complete">) {
  const { batchId, index } = await route.params;
  return importRoute(request, (context) => completeUpload(context, batchId, index));
}
