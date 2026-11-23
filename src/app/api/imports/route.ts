import { createImport, importRoute } from "@/server/import-api";

export function POST(request: Request) {
  return importRoute(request, (context) => createImport(context, request), 201);
}
