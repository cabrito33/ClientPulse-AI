import { approvalResult, correctionResult, readRequest, readRevision, reviewCode, type ReviewCode } from "@/lib/report-review-contract";
import { createClient } from "@/lib/supabase/server";
import { invokeIsolatedReviewer, isolatedReviewerEndpoint } from "@/lib/edge";

const reply = (value: unknown, status: number) => Response.json(value, {
  status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
});
const failure = (code: ReviewCode, status: number) => reply({ code }, status);

async function boundedJson(message: Request | Response, maximum: number): Promise<unknown> {
  const reader = message.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunks: string[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(chunks.join("") + decoder.decode());
      bytes += value.byteLength;
      if (bytes > maximum) {
        await reader.cancel();
        return null;
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return null;
  }
}

export async function POST(request: Request) {
  if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json") return failure("invalid_request", 400);
  const input = readRequest(await boundedJson(request, 34_000));
  if (!input) return failure("invalid_request", 400);
  const endpoint = isolatedReviewerEndpoint();
  if (!endpoint) return failure("rollout_disabled", 503);
  const { operation } = input;
  const uncertain = operation === "readRevision" ? "revision_unavailable" :
    operation === "saveRevision" ? "correction_unconfirmed" : "approval_unconfirmed";
  let forwarded = false;
  try {
    const supabase = await createClient();
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return failure("unauthenticated", 401);
    const { data: { user }, error: authError } = await supabase.auth.getUser(session.access_token);
    if (authError?.status && authError.status >= 500) return failure("revision_unavailable", 503);
    if (!user || user.is_anonymous || session.user.id !== user.id) return failure("unauthenticated", 401);
    const { data: client, error } = await supabase.schema("public").from("clients").select("name")
      .eq("id", input.clientId).maybeSingle();
    if (error) return failure("revision_unavailable", 503);
    if (!client) return failure("not_found", 404);
    forwarded = true;
    const upstream = await invokeIsolatedReviewer(endpoint, session.access_token, input,
      AbortSignal.any([request.signal, AbortSignal.timeout(35_000)]));
    const value = await boundedJson(upstream, 8_500_000);
    if (upstream.status === 401) return failure("unauthenticated", 401);
    if (upstream.status === 403 || upstream.status === 404) return failure("not_found", 404);
    if (!upstream.ok) {
      const code = reviewCode(value);
      return code ? failure(code, upstream.status >= 500 ? 503 : upstream.status) : failure(uncertain, 503);
    }
    if (operation === "readRevision") {
      const revision = readRevision(value, input);
      return revision && client.name.length <= 256 ? reply({ clientName: client.name, revision }, 200) : failure(uncertain, 503);
    }
    if (operation === "saveRevision" && correctionResult(value) && value.revisionId !== input.expectedRevisionId) return reply(value, 200);
    if (operation === "approveRevision" && approvalResult(value) && value.revisionId === input.expectedRevisionId) return reply(value, 200);
    return failure(uncertain, 503);
  } catch {
    return failure(forwarded ? uncertain : "revision_unavailable", 503);
  }
}
