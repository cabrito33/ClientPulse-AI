import { deepStrictEqual, match, strictEqual } from "node:assert";
import { createReportDeliveryHandlers } from "../functions/_shared/report-delivery.ts";
import { ReportDeliverySimulator } from "../functions/_shared/report-delivery-simulator.ts";
import { createRevisionReviewHandler } from "../functions/_shared/review-revision.ts";

const [statusFile, authFile, casesFile, proofFile] = Deno.args;
const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = JSON.parse(await Deno.readTextFile(statusFile));
strictEqual(API_URL, "http://127.0.0.1:54321");
const { owner, outsider } = JSON.parse(await Deno.readTextFile(authFile));
Deno.env.set("SUPABASE_URL", API_URL);
Deno.env.set("SUPABASE_ANON_KEY", ANON_KEY);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", SERVICE_ROLE_KEY);

type Original = { claimId: string; clientId: string; windowStart: string; windowEnd: string };
const cases: Record<string, Original> = JSON.parse(await Deno.readTextFile(casesFile));
const headers = { apikey: ANON_KEY, Authorization: "Bearer " + owner };
const foreign = { apikey: ANON_KEY, Authorization: "Bearer " + outsider };
const request = (body: object, auth: HeadersInit = headers) =>
  new Request(API_URL, { method: "POST", headers: auth, body: JSON.stringify(body) });
const simulator = new ReportDeliverySimulator();
const delivery = createReportDeliveryHandlers({ scheduledSecret: "synthetic-resend-scheduler", simulator });
const review = createRevisionReviewHandler();
const scope = ({ clientId, windowStart, windowEnd }: Original) =>
  ({ clientId, windowStart: new Date(windowStart).toISOString(), windowEnd: new Date(windowEnd).toISOString() });

async function response(result: Response, status: number) {
  const body = await result.json();
  strictEqual(result.status, status, JSON.stringify(body));
  strictEqual(result.headers.get("Cache-Control"), "no-store");
  return body;
}

async function resendInput(original: Original) {
  const current = await response(await review(request({ operation: "readRevision", ...scope(original) })), 200);
  return {
    clientId: original.clientId, claimId: original.claimId, requestId: crypto.randomUUID(), reason: "Client requested another copy",
    confirmation: { confirmed: true, approvalId: current.approval.effectiveApproval.approvalId, revisionId: current.revisionId,
      recipientBinding: current.approval.recipientIntent.binding, renderDigest: current.renderDigest },
  };
}
const resend = (input: object, auth: HeadersInit = headers) => delivery.resend(request(input, auth));
const first = await resendInput(cases["2026-06-08"]);
deepStrictEqual(await response(await resend(first, {}), 401), { code: "unauthenticated" });
deepStrictEqual(await response(await resend(first, foreign), 404), { code: "not_found" });
deepStrictEqual(await response(await resend({ ...first, clientId: "b3100000-0000-4000-8000-000000000001" }), 404), { code: "not_found" });
deepStrictEqual(await response(await resend({ ...first, reason: "  " }), 400), { code: "invalid_request" });
deepStrictEqual(await response(await resend({ ...first, confirmation: { ...first.confirmation, confirmed: false } }), 400),
  { code: "invalid_request" });
deepStrictEqual(await response(await resend(await resendInput(cases["2026-06-22"])), 409), { code: "original_unsettled" });
strictEqual(simulator.submissions.length, 0);

const concurrent = await Promise.all([resend(first), resend(first)]);
const results = await Promise.all(concurrent.map(result => response(result, 200)));
deepStrictEqual(results.map(result => result.status).sort(), ["accepted", "already_requested"]);
const firstId = results[0].resendId;
match(firstId, /^[0-9a-f-]{36}$/);
strictEqual(results[1].resendId, firstId);
strictEqual(simulator.submissions.length, 1);
const sent = simulator.submissions[0];
strictEqual(sent.ticket.attemptId, firstId);
strictEqual(sent.ticket.providerKey, "cp2-resend-v1-" + firstId);
strictEqual(JSON.parse(sent.body).claimId, first.claimId);
strictEqual(JSON.parse(sent.body).approvalId, first.confirmation.approvalId);
deepStrictEqual(await response(await resend(first), 200), { status: "already_requested", resendId: firstId, outcome: "accepted" });
deepStrictEqual(await response(await resend({ ...first, requestId: crypto.randomUUID() }), 409), { code: "resend_limit" });
deepStrictEqual(await response(await resend({ ...first, reason: "A conflicting reason for replay" }), 409), { code: "request_conflict" });

const revisedCase = cases["2026-06-15"];
const stale = await resendInput(revisedCase);
const revisionScope = scope(revisedCase);
const before = await response(await review(request({ operation: "readRevision", ...revisionScope })), 200);
await response(await review(request({ operation: "saveRevision", ...revisionScope,
  expectedRevisionId: before.revisionId, candidate: { sections: before.sections } })), 200);
deepStrictEqual(await response(await resend(stale), 409), { code: "approval_required" });
const revised = await response(await review(request({ operation: "readRevision", ...revisionScope })), 200);
const freshApproval = await response(await review(request({ operation: "approveRevision", ...revisionScope,
  expectedRevisionId: revised.revisionId, renderDigest: revised.renderDigest, recipientBinding: revised.approval.recipientIntent.binding,
  confirmation: { version: "review-v1", claimIds: revised.approval.requiredConfirmations.claimIds,
    claimsReviewed: true, deliverableConfirmed: true, recipientConfirmed: true },
})), 200);
deepStrictEqual(await response(await resend(stale), 409), { code: "approval_required" });
const updated = await response(await resend(await resendInput(revisedCase)), 200);
strictEqual(updated.status, "accepted");
const updatedBody = JSON.parse(simulator.submissions[1].body);
strictEqual(updatedBody.approvalId, freshApproval.approvalId);
strictEqual(updatedBody.revisionId, revised.revisionId);
strictEqual(simulator.submissions.length, 2);

const lost = await resendInput(cases["2026-08-03"]);
const transport = globalThis.fetch;
let lostId: string | undefined;
globalThis.fetch = async (input, init) => {
  const result = await transport(input, init);
  if (!new URL(input instanceof Request ? input.url : String(input)).pathname.endsWith("/rpc/authorize_report_resend")) return result;
  const body = await result.json();
  strictEqual(body.status, "permitted");
  lostId = body.resendId;
  throw new Error("Synthetic lost resend permit acknowledgement");
};
try {
  deepStrictEqual(await response(await resend(lost), 503), { code: "resend_unconfirmed" });
} finally {
  globalThis.fetch = transport;
}
if (!lostId) throw new Error("The permit did not commit");
deepStrictEqual(await response(await resend(lost), 200), { status: "already_requested", resendId: lostId, outcome: "processing" });
strictEqual(simulator.submissions.length, 2);

const timeout = await resendInput(cases["2026-08-10"]);
simulator.setBehavior(timeout.confirmation.revisionId, "accept_then_timeout");
const uncertain = await response(await resend(timeout), 202);
strictEqual(uncertain.status, "timeout_after_possible_acceptance");
deepStrictEqual(await response(await resend(timeout), 200), {
  status: "already_requested", resendId: uncertain.resendId, outcome: "timeout_after_possible_acceptance",
});
deepStrictEqual(await response(await resend({ ...timeout, requestId: crypto.randomUUID() }), 409), { code: "resend_limit" });
strictEqual(simulator.submissions.length, 3);

await Deno.writeTextFile(proofFile, JSON.stringify({ submissions: simulator.submissions, lostId }));
console.log("PASS: verified owner and confirmation, an exact new approval, duplicate contention, lost permit and timeout through the simulated resend handler");
