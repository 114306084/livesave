import { importRoute, sealImport } from "@/server/import-api";

export async function POST(request: Request, route: RouteContext<"/api/imports/[batchId]/seal">) {
  const { batchId } = await route.params;
  return importRoute(request, (context) => sealImport(context, batchId));
}
