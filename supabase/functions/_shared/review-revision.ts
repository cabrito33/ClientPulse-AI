import { validatePersistedCandidate } from "./candidate-provenance.ts";
import { isReportUuid } from "./report-generation.ts";
import { createAdminClient, createUserClient, getAuthenticatedUser } from "./supabaseClient.ts";

const reply = (value: unknown, status: number) => Response.json(value, {
  status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});
const canonicalHour = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:00:00\.000Z$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
};
const renderDigest = /^render-v1\.[a-f0-9]{64}$/;
const recipientBinding = /^recipient-v1\.[a-f0-9]{64}$/;

function validConfirmation(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { version, claimIds, claimsReviewed, deliverableConfirmed, recipientConfirmed } = value as Record<string, unknown>;
  return Object.keys(value).length === 5 && version === "review-v1" &&
    Array.isArray(claimIds) && claimIds.length <= 30 &&
    claimIds.every(id => typeof id === "string" && /^[1-3]\.(?:[1-9]|10)$/.test(id)) &&
    [claimsReviewed, deliverableConfirmed, recipientConfirmed].every(check => typeof check === "boolean");
}

async function boundedBody(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(body + decoder.decode());
      bytes += value.byteLength;
      if (bytes > 34_000) {
        await reader.cancel();
        return null;
      }
      body += decoder.decode(value, { stream: true });
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return null;
  }
}

// Trusted test/runtime factory only. No Edge entrypoint or browser flag registers this handler.
export function createRevisionReviewHandler() {
  return async (req: Request) => {
    if (req.method !== "POST") return reply({ code: "method_not_allowed" }, 405);
    try {
      const actor = await getAuthenticatedUser(req);
      if (!actor) return reply({ code: "unauthenticated" }, 401);
      const body = await boundedBody(req);
      const save = body?.operation === "saveRevision";
      const approve = body?.operation === "approveRevision";
      const fields = save ? ["expectedRevisionId", "candidate"] :
        approve ? ["expectedRevisionId", "renderDigest", "recipientBinding", "confirmation"] : ["revisionId"];
      if (!body || (body.operation !== "readRevision" && !save && !approve) || !isReportUuid(body.clientId) ||
          !canonicalHour(body.windowStart) || !canonicalHour(body.windowEnd) ||
          Date.parse(body.windowEnd) - Date.parse(body.windowStart) !== 604_800_000 ||
          Object.keys(body).some(key => !["operation", "clientId", "windowStart", "windowEnd",
            ...fields].includes(key)) ||
          (save || approve ? !isReportUuid(body.expectedRevisionId) :
            Object.hasOwn(body, "revisionId") && !isReportUuid(body.revisionId))) {
        return reply({ code: "invalid_request" }, 400);
      }
      if (save && !Object.hasOwn(body, "candidate")) return reply({ code: "invalid_request" }, 400);
      if (approve && (typeof body.renderDigest !== "string" || !renderDigest.test(body.renderDigest) ||
          typeof body.recipientBinding !== "string" || !recipientBinding.test(body.recipientBinding))) {
        return reply({ code: "invalid_request" }, 400);
      }
      if (approve && !validConfirmation(body.confirmation)) return reply({ code: "confirmation_incomplete" }, 422);
      const userClient = createUserClient(req);
      const { data: client, error: authorizationError } = await userClient.from("clients").select("id")
        .eq("id", body.clientId.toLowerCase()).maybeSingle();
      if (authorizationError) return reply({ code: "revision_unavailable" }, 503);
      if (!client) return reply({ code: "not_found" }, 404);

      const scope = { p_actor_id: actor.id, p_client_id: client.id,
        p_window_start: body.windowStart, p_window_end: body.windowEnd };
      const db = createAdminClient();
      if (approve) {
        const token = req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
        if (!token || actor.is_anonymous) return reply({ code: "reviewer_session_required" }, 401);
        const { data: verified } = await userClient.auth.getClaims(token);
        if (verified?.claims.sub !== actor.id || !isReportUuid(verified.claims.session_id)) {
          return reply({ code: "reviewer_session_required" }, 401);
        }
        const { data: result, error: failure } = await db.rpc("approve_report_revision", {
          ...scope, p_session_id: verified.claims.session_id, p_expected_revision_id: body.expectedRevisionId.toLowerCase(),
          p_render_digest: body.renderDigest,
          p_recipient_binding: body.recipientBinding, p_confirmation: body.confirmation,
        });
        if (failure?.code === "42501") return reply({ code: "not_found" }, 404);
        if (failure || !result) return reply({ code: "approval_unconfirmed" }, 503);
        if (result.code) {
          if (result.code === "reviewer_session_required") return reply({ code: result.code }, 401);
          return reply({ code: result.code }, result.code === "confirmation_incomplete" ? 422 : 409);
        }
        if (!isReportUuid(result.approvalId) || result.revisionId !== body.expectedRevisionId.toLowerCase() ||
            typeof result.approvedAt !== "string") return reply({ code: "approval_unconfirmed" }, 503);
        return reply(result, 200);
      }
      const { data, error } = await db.rpc(save ? "read_report_revision" : "read_report_approval", { ...scope,
        p_revision_id: (save ? body.expectedRevisionId : body.revisionId)?.toLowerCase() ?? null });
      if (error) return reply({ code: "revision_unavailable" }, 503);
      if (!data) return reply({ code: "not_found" }, 404);
      if (!save) return reply(data, 200);
      if (!data.reviewable || data.revisionId !== data.currentRevisionId) {
        return reply({ code: "revision_conflict" }, 409);
      }
      const checked = validatePersistedCandidate(JSON.stringify(body.candidate), {
        presentation: data.presentation, tasks: data.evidence,
      });
      if (checked.outcome === "invalid") return reply({ code: checked.code }, 422);

      const { data: saved, error: failure } = await db.rpc("correct_report_revision", {
        ...scope, p_expected_revision_id: data.revisionId, p_candidate: JSON.stringify(checked.candidate),
      });
      if (!failure && saved) return reply(saved, 200);
      if (failure?.code === "42501") return reply({ code: "not_found" }, 404);
      if (failure?.code === "40001") return reply({ code: "revision_conflict" }, 409);
      if (failure?.code === "55000") return reply({ code: "historical_context_changed" }, 409);
      // The write may have committed even if the response was lost. Reload the current target before editing again.
      if (failure?.code === "22023") return reply({ code: "invalid_candidate" }, 422);
      return reply({ code: "correction_unconfirmed" }, 503);
    } catch {
      return reply({ code: "revision_unavailable" }, 503);
    }
  };
}
