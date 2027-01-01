import { readBoundedJson } from "./bounded-json.ts";
import {
  deliveryFailure as failure, type DeliveryScope, isDeliveryObject as object, prepareDelivery, recoverDelivery,
} from "./report-delivery-execution.ts";
import type { ReportDeliverySimulator } from "./report-delivery-simulator.ts";
import { isReportUuid } from "./report-generation.ts";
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
        return await prepareDelivery(body, { mode: "manual", agencyId: client.agency_id, actorId: actor.id,
          sessionId: verified.claims.session_id, revisionId: body.revisionId.toLowerCase(), approvalId: body.approvalId.toLowerCase(),
        }, simulator);
      } catch {
        return failure("claim_unconfirmed", 503);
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
