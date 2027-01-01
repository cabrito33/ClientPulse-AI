import { readBoundedJson } from "./bounded-json.ts";
import { isReportUuid } from "./report-generation.ts";
import { createAdminClient, createUserClient, getAuthenticatedUser } from "./supabaseClient.ts";

type Scope = { clientId: string; windowStart: string; windowEnd: string };
type Authority = { agencyId: string } & (
  | { mode: "manual"; actorId: string; sessionId: string; revisionId: string; approvalId: string }
  | { mode: "scheduled" }
);
type Claim = {
  claimId: string; approvalId: string; revisionId: string; channel: "email"; destination: string;
  recipientBinding: string; renderDigest: string; deliverable: Record<string, unknown>;
};
type Runtime = { scheduledSecret: string; submit: (claim: Claim, signal: AbortSignal) => Promise<void> };

const reply = (value: object, status: number) => Response.json(value, {
  status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});
const failure = (code: string, status: number) => reply({ code }, status);
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const hour = (value: unknown): value is string => typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:00:00\.000Z$/.test(value) && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const scopeKeys = ["clientId", "windowStart", "windowEnd"];

function isScope(value: unknown, fields: string[]): value is Scope & Record<string, unknown> {
  return object(value) && Object.keys(value).length === scopeKeys.length + fields.length &&
    [...scopeKeys, ...fields].every(field => Object.hasOwn(value, field)) && isReportUuid(value.clientId) &&
    hour(value.windowStart) && hour(value.windowEnd) && Date.parse(value.windowEnd) - Date.parse(value.windowStart) === 604_800_000;
}

function isClaim(value: unknown): value is Claim {
  return object(value) && isReportUuid(value.claimId) && isReportUuid(value.revisionId) && isReportUuid(value.approvalId) &&
    value.channel === "email" && typeof value.destination === "string" && value.destination.length > 0 &&
    value.destination.length <= 254 && typeof value.recipientBinding === "string" && /^recipient-v1\.[a-f0-9]{64}$/.test(value.recipientBinding) &&
    typeof value.renderDigest === "string" && /^render-v1\.[a-f0-9]{64}$/.test(value.renderDigest) &&
    object(value.deliverable) && value.deliverable.format === "report-text-v1";
}

const rejected: Record<string, number> = {
  invalid_request: 400, not_found: 404, reviewer_session_required: 401, revision_conflict: 409,
  approval_required: 409, approval_conflict: 409, delivery_already_claimed: 409,
};

async function deliver(scope: Scope, authority: Authority, submit: Runtime["submit"]) {
  const manual = authority.mode === "manual" ? authority : null;
  const { data, error } = await createAdminClient().rpc("claim_report_delivery", {
    p_agency_id: authority.agencyId, p_client_id: scope.clientId.toLowerCase(), p_channel: "email", p_mode: authority.mode,
    p_window_start: scope.windowStart, p_window_end: scope.windowEnd, p_actor_id: manual?.actorId ?? null,
    p_session_id: manual?.sessionId ?? null, p_revision_id: manual?.revisionId ?? null, p_approval_id: manual?.approvalId ?? null,
  });
  if (error || !object(data)) return failure("claim_unconfirmed", 503);
  if (typeof data.code === "string" && Object.hasOwn(rejected, data.code)) return failure(data.code, rejected[data.code]);
  if (data.status === "already_claimed" && isReportUuid(data.claimId)) {
    return reply({ status: data.status, claimId: data.claimId }, 200);
  }
  if (data.status !== "claimed" || !isClaim(data) ||
      (manual && (data.approvalId !== manual.approvalId || data.revisionId !== manual.revisionId))) {
    return failure("claim_unconfirmed", 503);
  }
  const { claimId, approvalId, revisionId, channel, destination, recipientBinding, renderDigest, deliverable } = data;
  try {
    await submit({ claimId, approvalId, revisionId, channel, destination, recipientBinding, renderDigest, deliverable },
      AbortSignal.timeout(25_000));
  } catch {
    // The slot stays consumed even when the provider acknowledgement is unknown.
    return reply({ code: "delivery_unconfirmed", claimId }, 503);
  }
  return reply({ status: "submitted", claimId }, 202);
}

// Trusted isolated runtime only. The existing Project 1 entrypoints do not register these handlers.
export function createReportDeliveryHandlers({ scheduledSecret, submit }: Runtime) {
  return {
    async manual(req: Request) {
      if (req.method !== "POST") return failure("method_not_allowed", 405);
      try {
        const token = req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
        if (!token) return failure("unauthenticated", 401);
        const actor = await getAuthenticatedUser(req);
        if (!actor || actor.is_anonymous) return failure("unauthenticated", 401);
        const body = await readBoundedJson(req, 2048);
        if (!isScope(body, ["revisionId", "approvalId"]) || !isReportUuid(body.revisionId) || !isReportUuid(body.approvalId)) {
          return failure("invalid_request", 400);
        }
        const user = createUserClient(req);
        const { data: verified } = await user.auth.getClaims(token);
        if (verified?.claims.sub !== actor.id || !isReportUuid(verified.claims.session_id)) {
          return failure("reviewer_session_required", 401);
        }
        const { data: client, error } = await user.from("clients").select("agency_id").eq("id", body.clientId.toLowerCase()).maybeSingle();
        if (error) return failure("claim_unconfirmed", 503);
        if (!client) return failure("not_found", 404);
        return await deliver(body, { mode: "manual", agencyId: client.agency_id, actorId: actor.id,
          sessionId: verified.claims.session_id, revisionId: body.revisionId.toLowerCase(), approvalId: body.approvalId.toLowerCase(),
        }, submit);
      } catch {
        return failure("claim_unconfirmed", 503);
      }
    },
    async scheduled(req: Request) {
      if (req.method !== "POST") return failure("method_not_allowed", 405);
      if (!scheduledSecret || req.headers.get("X-Scheduled-Secret") !== scheduledSecret) return failure("forbidden", 403);
      try {
        const body = await readBoundedJson(req, 2048);
        if (!isScope(body, ["agencyId"]) || !isReportUuid(body.agencyId)) return failure("invalid_request", 400);
        return await deliver(body, { mode: "scheduled", agencyId: body.agencyId.toLowerCase() }, submit);
      } catch {
        return failure("claim_unconfirmed", 503);
      }
    },
  };
}
