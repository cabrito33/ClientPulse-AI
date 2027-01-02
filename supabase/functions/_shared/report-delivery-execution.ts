import { isReportUuid } from "./report-generation.ts";
import { type DeliveryTicket, deliveryRequestDigest, ReportDeliverySimulator } from "./report-delivery-simulator.ts";
import { createAdminClient } from "./supabaseClient.ts";

export type DeliveryScope = { clientId: string; windowStart: string; windowEnd: string };
export type DeliveryAuthority = { agencyId: string } & (
  | { mode: "manual"; actorId: string; sessionId: string; revisionId: string; approvalId: string }
  | { mode: "scheduled" }
);
type WorkScope = { p_agency_id: string; p_client_id: string; p_claim_id: string };
type Admin = ReturnType<typeof createAdminClient>;
type FrozenClaim = {
  claimId: string; approvalId: string; revisionId: string; channel: "email"; destination: string;
  recipientBinding: string; renderDigest: string; deliverable: Record<string, unknown>;
};
type Observation = {
  outcome: "accepted" | "permanent_rejection" | "retryable_not_accepted" | "unknown" | "timeout_after_possible_acceptance";
  reference?: string;
};

const reply = (value: object, status = 200) => Response.json(value, {
  status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});
export { reply as deliveryReply };
export const deliveryFailure = (code: string, status: number, claimId?: string) =>
  reply(claimId ? { code, claimId } : { code }, status);
export const isDeliveryObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const digest = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const instant = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));

export function isFrozenClaim(value: unknown): value is FrozenClaim & Record<string, unknown> {
  return isDeliveryObject(value) && isReportUuid(value.claimId) && isReportUuid(value.revisionId) && isReportUuid(value.approvalId) &&
    value.channel === "email" && typeof value.destination === "string" && value.destination.length > 0 &&
    value.destination.length <= 254 && typeof value.recipientBinding === "string" && /^recipient-v1\.[a-f0-9]{64}$/.test(value.recipientBinding) &&
    typeof value.renderDigest === "string" && /^render-v1\.[a-f0-9]{64}$/.test(value.renderDigest) &&
    isDeliveryObject(value.deliverable) && value.deliverable.format === "report-text-v1";
}

function transportBody({ claimId, approvalId, revisionId, channel, destination, recipientBinding, renderDigest, deliverable }: FrozenClaim) {
  return JSON.stringify({ claimId, approvalId, revisionId, channel, destination, recipientBinding, renderDigest, deliverable },
    (_key, value) => isDeliveryObject(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
      : value);
}

const rejected: Record<string, number> = {
  invalid_request: 400, not_found: 404, reviewer_session_required: 401, revision_conflict: 409,
  approval_required: 409, approval_conflict: 409, delivery_already_claimed: 409,
};
const retryBlocked = ["invalid_binding", "dedup_unavailable", "dedup_expired", "attempt_limit", "delivery_closed", "reconciliation_required"];
const uncertain = (status: unknown) =>
  status === "lease_expired" || status === "unknown" || status === "timeout_after_possible_acceptance";
const attemptNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 3;

export async function submitSimulatedDelivery(simulator: ReportDeliverySimulator, ticket: DeliveryTicket, body: string, remaining: number): Promise<Observation> {
  const unknown = { outcome: "unknown" } as const;
  try {
    const result = await simulator.submit(ticket, body, AbortSignal.timeout(Math.min(25_000, remaining)));
    return "evidence" in result ? simulator.verify(ticket, result.evidence) ?? unknown : result;
  } catch {
    return unknown;
  }
}

async function observe(
  db: Admin, scope: WorkScope, simulator: ReportDeliverySimulator, attemptId: string,
  source: "worker" | "reconciliation", observation: Observation,
) {
  const { data, error } = await db.rpc("record_report_delivery_observation", {
    ...scope, p_attempt_id: attemptId, p_provider_profile: simulator.profile, p_source: source,
    p_outcome: observation.outcome, p_reference: observation.reference ?? null,
  });
  if (error || !isDeliveryObject(data)) return deliveryFailure("observation_unconfirmed", 503, scope.p_claim_id);
  if (data.code === "stale_attempt" || data.code === "state_conflict") return deliveryFailure(data.code, 409, scope.p_claim_id);
  if (data.status !== "recorded" && data.status !== "already_recorded") {
    return deliveryFailure("observation_unconfirmed", 503, scope.p_claim_id);
  }
  return reply({ status: observation.outcome, claimId: scope.p_claim_id }, uncertain(observation.outcome) ? 202 : 200);
}

async function advance(
  db: Admin, scope: WorkScope, simulator: ReportDeliverySimulator, previousClaim = false,
  manual?: { revisionId: string; approvalId: string },
) {
  const claimId = scope.p_claim_id;
  const { data: work, error } = await db.rpc("read_report_delivery_work", scope);
  if (error) return deliveryFailure("claim_unconfirmed", 503, claimId);
  if (work === null) return previousClaim ? reply({ status: "already_claimed", claimId }) : deliveryFailure("not_found", 404);
  if (!isDeliveryObject(work) || !isFrozenClaim(work) || work.claimId !== claimId ||
      (manual && (work.approvalId !== manual.approvalId || work.revisionId !== manual.revisionId))) {
    return deliveryFailure("claim_unconfirmed", 503, claimId);
  }
  if (work.providerProfile !== simulator.profile || work.providerKey !== "cp2-delivery-v1-" + claimId) {
    return deliveryFailure("invalid_binding", 409, claimId);
  }
  if (work.status === "accepted" || work.status === "permanent_rejection" || work.status === "processing") {
    return reply({ status: work.status, claimId });
  }
  if (uncertain(work.status)) {
    if (!isReportUuid(work.attemptId) || !digest(work.requestDigest) || !instant(work.leaseUntil)) {
      return deliveryFailure("claim_unconfirmed", 503, claimId);
    }
    const ticket = { attemptId: work.attemptId, providerKey: work.providerKey, requestDigest: work.requestDigest, leaseUntil: work.leaseUntil };
    const evidence = simulator.reconcile(ticket);
    const verified = evidence && simulator.verify(ticket, evidence);
    if (!verified) {
      if (work.status === "lease_expired") {
        // This records expiry under the database fence without asking for another permit.
        const expiration = await observe(db, scope, simulator, ticket.attemptId, "worker", { outcome: "unknown" });
        if (expiration.status === 503) return expiration;
      }
      return deliveryFailure("reconciliation_required", 409, claimId);
    }
    return await observe(db, scope, simulator, ticket.attemptId, "reconciliation", verified);
  }
  const next = work.status === "pending" && work.attemptId === null && work.attemptNumber === null ? 1 :
    work.status === "retryable_not_accepted" && attemptNumber(work.attemptNumber) ? work.attemptNumber + 1 : null;
  if (next === null) return deliveryFailure("claim_unconfirmed", 503, claimId);

  const body = transportBody(work);
  const requestDigest = await deliveryRequestDigest(body);
  const { data: permit, error: permitError } = await db.rpc("begin_report_delivery_attempt", {
    ...scope, p_provider_profile: simulator.profile, p_request_digest: requestDigest,
  });
  if (permitError || !isDeliveryObject(permit)) return deliveryFailure("attempt_unconfirmed", 503, claimId);
  if (permit.code === "processing") return reply({ status: "processing", claimId });
  if (permit.code === "retry_wait" && instant(permit.retryAt)) {
    return reply({ code: "retry_wait", claimId, retryAt: permit.retryAt }, 409);
  }
  if (typeof permit.code === "string" && retryBlocked.includes(permit.code)) return deliveryFailure(permit.code, 409, claimId);
  if (permit.status !== "permitted" || !isReportUuid(permit.attemptId) || !attemptNumber(permit.attemptNumber) ||
      permit.attemptNumber !== next || permit.providerKey !== work.providerKey || !instant(permit.leaseUntil) ||
      (next > 1 && (!instant(permit.dedupUntil) || permit.dedupUntil !== work.dedupUntil ||
        Date.parse(permit.leaseUntil) >= Date.parse(permit.dedupUntil)))) {
    return deliveryFailure("attempt_unconfirmed", 503, claimId);
  }
  const remaining = Date.parse(permit.leaseUntil) - Date.now();
  if (remaining <= 0) return deliveryFailure("reconciliation_required", 409, claimId);
  const ticket: DeliveryTicket = { attemptId: permit.attemptId, providerKey: work.providerKey, requestDigest, leaseUntil: permit.leaseUntil };
  const observation = await submitSimulatedDelivery(simulator, ticket, body, remaining);
  return await observe(db, scope, simulator, ticket.attemptId, "worker", observation);
}

export async function prepareDelivery(scope: DeliveryScope, authority: DeliveryAuthority, simulator: ReportDeliverySimulator) {
  const db = createAdminClient();
  const manual = authority.mode === "manual" ? authority : undefined;
  const clientId = scope.clientId.toLowerCase();
  const { data, error } = await db.rpc("prepare_report_delivery", {
    p_agency_id: authority.agencyId, p_client_id: clientId, p_channel: "email", p_mode: authority.mode,
    p_window_start: scope.windowStart, p_window_end: scope.windowEnd, p_actor_id: manual?.actorId ?? null,
    p_session_id: manual?.sessionId ?? null, p_revision_id: manual?.revisionId ?? null, p_approval_id: manual?.approvalId ?? null,
    p_provider_profile: simulator.profile, p_dedup_seconds: simulator.dedupSeconds,
  });
  if (error || !isDeliveryObject(data)) return deliveryFailure("claim_unconfirmed", 503);
  if (typeof data.code === "string" && Object.hasOwn(rejected, data.code)) return deliveryFailure(data.code, rejected[data.code]);
  if ((data.status !== "prepared" && data.status !== "already_claimed") || !isReportUuid(data.claimId)) {
    return deliveryFailure("claim_unconfirmed", 503);
  }
  return await advance(db, { p_agency_id: authority.agencyId, p_client_id: clientId, p_claim_id: data.claimId },
    simulator, data.status === "already_claimed", manual);
}

export function recoverDelivery(agencyId: string, clientId: string, claimId: string, simulator: ReportDeliverySimulator) {
  return advance(createAdminClient(), { p_agency_id: agencyId, p_client_id: clientId, p_claim_id: claimId }, simulator);
}
