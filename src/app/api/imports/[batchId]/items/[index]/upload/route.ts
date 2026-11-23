import { importRoute, signUpload } from "@/server/import-api";

export async function POST(request: Request, route: RouteContext<"/api/imports/[batchId]/items/[index]/upload">) {
  const { batchId, index } = await route.params;
  return importRoute(request, (context) => signUpload(context, request, batchId, index));
}
