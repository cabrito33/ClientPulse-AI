import { deliveryFailure, deliveryReply, isDeliveryObject, isFrozenClaim, submitSimulatedDelivery } from "./report-delivery-execution.ts";
import { deliveryRequestDigest, type ReportDeliverySimulator } from "./report-delivery-simulator.ts";
import { isReportUuid } from "./report-generation.ts";
import { createAdminClient } from "./supabaseClient.ts";

type Authorization = { agencyId: string; actorId: string; sessionId: string };
const outcomes = ["processing", "accepted", "permanent_rejection", "retryable_not_accepted", "unknown", "timeout_after_possible_acceptance"];
const denied: Record<string, number> = {
  invalid_request: 400, confirmation_required: 400, reviewer_session_required: 401, not_found: 404,
  approval_required: 409, original_unsettled: 409, resend_limit: 409, request_conflict: 409,
};

export function readResendRequest(body: unknown) {
  if (!isDeliveryObject(body) || Object.keys(body).length !== 5 || !isReportUuid(body.clientId) ||
      !isReportUuid(body.claimId) || !isReportUuid(body.requestId) || typeof body.reason !== "string" ||
      !isDeliveryObject(body.confirmation)) return null;
  const { confirmed, approvalId, revisionId, recipientBinding, renderDigest } = body.confirmation;
  if (Object.keys(body.confirmation).length !== 5 || confirmed !== true || !isReportUuid(approvalId) || !isReportUuid(revisionId) ||
      typeof recipientBinding !== "string" || !/^recipient-v1\.[a-f0-9]{64}$/.test(recipientBinding) ||
      typeof renderDigest !== "string" || !/^render-v1\.[a-f0-9]{64}$/.test(renderDigest)) return null;
  return {
    clientId: body.clientId.toLowerCase(), claimId: body.claimId.toLowerCase(), requestId: body.requestId.toLowerCase(),
    reason: body.reason, confirmation: { confirmed, approvalId: approvalId.toLowerCase(),
      revisionId: revisionId.toLowerCase(), recipientBinding, renderDigest },
  };
}

export async function requestReportResend(
  input: NonNullable<ReturnType<typeof readResendRequest>>, reviewer: Authorization, simulator: ReportDeliverySimulator,
) {
  const db = createAdminClient();
  const scope = { p_agency_id: reviewer.agencyId, p_client_id: input.clientId, p_provider_profile: simulator.profile };
  const { data, error } = await db.rpc("authorize_report_resend", {
    ...scope, p_claim_id: input.claimId, p_actor_id: reviewer.actorId, p_session_id: reviewer.sessionId,
    p_request_id: input.requestId, p_confirmation: input.confirmation, p_reason: input.reason,
  });
  if (error || !isDeliveryObject(data)) return deliveryFailure("resend_unconfirmed", 503);
  if (typeof data.code === "string" && Object.hasOwn(denied, data.code)) return deliveryFailure(data.code, denied[data.code]);
  if (!isReportUuid(data.resendId)) return deliveryFailure("resend_unconfirmed", 503);
  const resendId = data.resendId;
  if (data.status === "already_requested" && typeof data.outcome === "string" && outcomes.includes(data.outcome)) {
    return deliveryReply({ status: data.status, resendId, outcome: data.outcome });
  }
  if (data.status !== "permitted" || data.providerKey !== "cp2-resend-v1-" + resendId ||
      typeof data.requestBody !== "string" || data.requestBody.length > 200_000 || typeof data.leaseUntil !== "string") {
    return deliveryFailure("resend_unconfirmed", 503);
  }
  const body: unknown = JSON.parse(data.requestBody);
  const { approvalId, revisionId, recipientBinding, renderDigest } = input.confirmation;
  if (!isFrozenClaim(body) || body.resendId !== resendId || body.claimId !== input.claimId || body.approvalId !== approvalId ||
      body.revisionId !== revisionId || body.recipientBinding !== recipientBinding || body.renderDigest !== renderDigest) {
    return deliveryFailure("resend_unconfirmed", 503);
  }
  const digest = await deliveryRequestDigest(data.requestBody);
  const remaining = Date.parse(data.leaseUntil) - Date.now();
  if (digest !== data.requestDigest || !Number.isFinite(remaining) || remaining <= 0) {
    return deliveryFailure("resend_unconfirmed", 503);
  }
  const ticket = { attemptId: resendId, providerKey: data.providerKey, requestDigest: digest, leaseUntil: data.leaseUntil };
  const observation = await submitSimulatedDelivery(simulator, ticket, data.requestBody, remaining);
  const recorded = await db.rpc("record_report_resend_observation", {
    ...scope, p_resend_id: resendId, p_outcome: observation.outcome, p_reference: observation.reference ?? null,
  });
  if (recorded.error || (recorded.data?.status !== "recorded" && recorded.data?.status !== "already_recorded")) {
    return deliveryReply({ code: "observation_unconfirmed", resendId }, 503);
  }
  const uncertain = observation.outcome === "unknown" || observation.outcome === "timeout_after_possible_acceptance";
  return deliveryReply({ status: observation.outcome, resendId }, uncertain ? 202 : 200);
}
