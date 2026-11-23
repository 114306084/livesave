import { importRoute, readImport } from "@/server/import-api";

export async function GET(request: Request, route: RouteContext<"/api/imports/[batchId]">) {
  const { batchId } = await route.params;
  return importRoute(request, (context) => readImport(context, batchId));
}
