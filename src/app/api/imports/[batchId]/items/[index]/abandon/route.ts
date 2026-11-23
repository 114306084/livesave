import { abandonUpload, importRoute } from "@/server/import-api";

export async function POST(request: Request, route: RouteContext<"/api/imports/[batchId]/items/[index]/abandon">) {
  const { batchId, index } = await route.params;
  return importRoute(request, (context) => abandonUpload(context, batchId, index));
}
