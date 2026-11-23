import { importRoute, retryImportAnalysis } from "@/server/import-api";

export function POST(request: Request, { params }: { params: Promise<{ batchId: string; index: string }> }) {
  return importRoute(request, async (context) => {
    const { batchId, index } = await params;
    return retryImportAnalysis(context, batchId, index);
  });
}
