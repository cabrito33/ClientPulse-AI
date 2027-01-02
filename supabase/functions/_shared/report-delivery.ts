import { readBoundedJson } from "./bounded-json.ts";
import {
  deliveryFailure as failure, type DeliveryScope, isDeliveryObject as object, prepareDelivery, recoverDelivery,
} from "./report-delivery-execution.ts";
import type { ReportDeliverySimulator } from "./report-delivery-simulator.ts";
import { isReportUuid } from "./report-generation.ts";
import { readResendRequest, requestReportResend } from "./report-resend.ts";
import { createUserClient, getAuthenticatedUser } from "./supabaseClient.ts";

type Runtime = { scheduledSecret: string; simulator: ReportDeliverySimulator };
const hour = (value: unknown): value is string => typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:00:00\.000Z$/.test(value) && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const scopeKeys = ["clientId", "windowStart", "windowEnd"];

function isScope(value: unknown, fields: string[]): value is DeliveryScope & Record<string, unknown> {
  return object(value) && Object.keys(value).length === scopeKeys.length + fields.length &&
    [...scopeKeys, ...fields].every(field => Object.hasOwn(value, field)) && isReportUuid(value.clientId) &&
    hour(value.windowStart) && hour(value.windowEnd) && Date.parse(value.windowEnd) - Date.parse(value.windowStart) === 604_800_000;
}

async function reviewerIdentity(req: Request) {
  const token = req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return failure("unauthenticated", 401);
  const actor = await getAuthenticatedUser(req);
  return actor && !actor.is_anonymous ? { token, actorId: actor.id } : failure("unauthenticated", 401);
}

async function scopedReviewer(req: Request, identity: { token: string; actorId: string }, clientId: string, unavailable: string) {
  const user = createUserClient(req);
  const { data: verified } = await user.auth.getClaims(identity.token);
  if (verified?.claims.sub !== identity.actorId || !isReportUuid(verified.claims.session_id)) {
    return failure("reviewer_session_required", 401);
  }
  const { data: client, error } = await user.from("clients").select("agency_id").eq("id", clientId.toLowerCase()).maybeSingle();
  if (error) return failure(unavailable, 503);
  if (!client) return failure("not_found", 404);
  return { agencyId: client.agency_id, actorId: identity.actorId, sessionId: verified.claims.session_id };
}

// Trusted isolated runtime only. The existing Project 1 entrypoints do not register these handlers.
export function createReportDeliveryHandlers({ scheduledSecret, simulator }: Runtime) {
  function authorizeScheduler(req: Request) {
    if (req.method !== "POST") return failure("method_not_allowed", 405);
    if (!scheduledSecret || req.headers.get("X-Scheduled-Secret") !== scheduledSecret) return failure("forbidden", 403);
    return null;
  }

  return {
    async manual(req: Request) {
      if (req.method !== "POST") return failure("method_not_allowed", 405);
      try {
        const identity = await reviewerIdentity(req);
        if (identity instanceof Response) return identity;
        const body = await readBoundedJson(req, 2048);
        if (!isScope(body, ["revisionId", "approvalId"]) || !isReportUuid(body.revisionId) || !isReportUuid(body.approvalId)) {
          return failure("invalid_request", 400);
        }
        const reviewer = await scopedReviewer(req, identity, body.clientId, "claim_unconfirmed");
        if (reviewer instanceof Response) return reviewer;
        return await prepareDelivery(body, { mode: "manual", ...reviewer,
          revisionId: body.revisionId.toLowerCase(), approvalId: body.approvalId.toLowerCase(),
        }, simulator);
      } catch {
        return failure("claim_unconfirmed", 503);
      }
    },
    async resend(req: Request) {
      if (req.method !== "POST") return failure("method_not_allowed", 405);
      try {
        const identity = await reviewerIdentity(req);
        if (identity instanceof Response) return identity;
        const input = readResendRequest(await readBoundedJson(req, 2048));
        if (!input) return failure("invalid_request", 400);
        const reviewer = await scopedReviewer(req, identity, input.clientId, "resend_unconfirmed");
        if (reviewer instanceof Response) return reviewer;
        return await requestReportResend(input, reviewer, simulator);
      } catch {
        return failure("resend_unconfirmed", 503);
      }
    },
    async scheduled(req: Request) {
      const denied = authorizeScheduler(req);
      if (denied) return denied;
      try {
        const body = await readBoundedJson(req, 2048);
        if (!isScope(body, ["agencyId"]) || !isReportUuid(body.agencyId)) return failure("invalid_request", 400);
        return await prepareDelivery(body, { mode: "scheduled", agencyId: body.agencyId.toLowerCase() }, simulator);
      } catch {
        return failure("claim_unconfirmed", 503);
      }
    },
    async recover(req: Request) {
      const denied = authorizeScheduler(req);
      if (denied) return denied;
      try {
        const body = await readBoundedJson(req, 2048);
        if (!object(body) || Object.keys(body).length !== 3 || !isReportUuid(body.agencyId) ||
            !isReportUuid(body.clientId) || !isReportUuid(body.claimId)) return failure("invalid_request", 400);
        return await recoverDelivery(body.agencyId.toLowerCase(), body.clientId.toLowerCase(), body.claimId.toLowerCase(), simulator);
      } catch {
        return failure("claim_unconfirmed", 503);
      }
    },
  };
}
