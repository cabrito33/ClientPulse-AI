import { invokeReportPreview } from "@/lib/edge";
import { readPreview, readPreviewError, readPreviewRequest, type PreviewCode } from "@/lib/report-preview";

const reply = (body: unknown, status: number) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const failed = (code: PreviewCode, status: number) => reply({ code }, status);

export async function POST(request: Request) {
  if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json") return failed("invalid_request", 400);
  const input = readPreviewRequest(await request.json().catch(() => null));
  if (!input) return failed("invalid_request", 400);
  try {
    const response = await invokeReportPreview(input, AbortSignal.any([request.signal, AbortSignal.timeout(40_000)]));
    if (!response || response.status === 401) return failed("unauthenticated", 401);
    if (response.status === 403) return failed("not_found", 403);
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) return failed(readPreviewError(body), response.status);
    const preview = readPreview(body, input.configVersionId);
    return preview ? reply(preview, 200) : failed("unavailable", 502);
  } catch {
    return failed("unavailable", 503);
  }
}
