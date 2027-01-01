import { deepStrictEqual, strictEqual } from "node:assert";
import { createReportDeliveryHandlers } from "../functions/_shared/report-delivery.ts";
import { createRevisionReviewHandler } from "../functions/_shared/review-revision.ts";
import { createAdminClient } from "../functions/_shared/supabaseClient.ts";

const [statusFile, authFile, proofFile] = Deno.args;
const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = JSON.parse(await Deno.readTextFile(statusFile));
strictEqual(API_URL, "http://127.0.0.1:54321");
const { owner, outsider } = JSON.parse(await Deno.readTextFile(authFile));
Deno.env.set("SUPABASE_URL", API_URL);
Deno.env.set("SUPABASE_ANON_KEY", ANON_KEY);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", SERVICE_ROLE_KEY);

const db = createAdminClient();
const review = createRevisionReviewHandler();
const ownerHeaders = { apikey: ANON_KEY, Authorization: "Bearer " + owner };
const foreignHeaders = { apikey: ANON_KEY, Authorization: "Bearer " + outsider };
const clientId = "b3100000-0000-4000-8000-000000000002";
const destination = "generation-b@example.test";
const scheduledSecret = "synthetic-delivery-scheduler";
const schedulerHeaders = { "X-Scheduled-Secret": scheduledSecret };
const request = (body: object, headers: HeadersInit = ownerHeaders) =>
  new Request(API_URL, { method: "POST", headers, body: JSON.stringify(body) });

const { data: client, error: clientError } = await db.from("clients").select("agency_id").eq("id", clientId).single();
strictEqual(clientError, null);
const agencyId: string = client!.agency_id;
const { data: context, error: contextError } = await db.rpc("resolve_report_generation_context", {
  p_agency_id: agencyId, p_client_id: clientId,
});
strictEqual(contextError, null);
strictEqual(context.route, "active");

async function seed(windowEnd: string) {
  const windowStart = new Date(Date.parse(windowEnd) - 604_800_000).toISOString();
  const { data: revisionId, error } = await db.rpc("persist_report_revision", {
    p_client_id: clientId, p_expected_context: context, p_window_start: windowStart, p_window_end: windowEnd,
    p_expected_revision_id: null, p_mode: "scheduled", p_provenance: {
      outcome: "fallback_requires_review", provider: "synthetic-delivery", fallbackReason: "provider_failed",
      promptVersion: "fixture-v1", validationPolicyVersion: "cp2-claims-pg-v1",
    },
    p_evidence: [{ evidenceId: "task-1", title: "Synthetic evidence for delivery", status: "done" }],
    p_candidate: { sections: context.presentation.sections.map((type: string) => ({
      type, claims: type === "done" ? [{ text: "The fixture marks this task complete.", evidenceIds: ["task-1"] }] : [],
    })) },
  });
  strictEqual(error, null);
  const scope = { clientId, windowStart, windowEnd };
  const response = await review(request({ operation: "readRevision", ...scope }));
  strictEqual(response.status, 200);
  const current = await response.json();
  strictEqual(current.revisionId, revisionId);
  strictEqual(current.approval.recipientIntent.destination, destination);
  return { scope, current, scheduled: { ...scope, agencyId } };
}

async function approve(fixture: Awaited<ReturnType<typeof seed>>) {
  const { scope, current } = fixture;
  const response = await review(request({ operation: "approveRevision", ...scope, expectedRevisionId: current.revisionId,
    renderDigest: current.renderDigest, recipientBinding: current.approval.recipientIntent.binding,
    confirmation: { version: "review-v1", claimIds: current.approval.requiredConfirmations.claimIds,
      claimsReviewed: true, deliverableConfirmed: true, recipientConfirmed: true },
  }));
  strictEqual(response.status, 200);
  const { approvalId } = await response.json();
  return { ...scope, approvalId, revisionId: current.revisionId };
}

async function expectResponse(response: Response, status: number, body: object) {
  strictEqual(response.status, status);
  strictEqual(response.headers.get("Cache-Control"), "no-store");
  deepStrictEqual(await response.json(), body);
}

type Submit = Parameters<typeof createReportDeliveryHandlers>[0]["submit"];
type Claim = Parameters<Submit>[0];
const calls: Claim[] = [];
const first = await seed("2026-04-06T09:00:00.000Z");
const second = await seed("2026-04-13T09:00:00.000Z");
const third = await seed("2026-04-20T09:00:00.000Z");
const entered = Promise.withResolvers<Claim>();
const release = Promise.withResolvers<void>();
const handlers = createReportDeliveryHandlers({ scheduledSecret, async submit(claim, signal) {
  strictEqual(signal.aborted, false);
  calls.push(claim);
  if (claim.revisionId === first.current.revisionId) {
    entered.resolve(claim);
    await release.promise;
  }
  if (claim.revisionId === third.current.revisionId) throw new Error("Synthetic lost provider acknowledgement");
} });

await expectResponse(await handlers.scheduled(request(first.scheduled, schedulerHeaders)), 409, { code: "approval_required" });
const manual = await approve(first);
await expectResponse(await handlers.manual(request(manual, {})), 401, { code: "unauthenticated" });
await expectResponse(await handlers.manual(request(manual, foreignHeaders)), 404, { code: "not_found" });
await expectResponse(await handlers.scheduled(request(first.scheduled, ownerHeaders)), 403, { code: "forbidden" });
await expectResponse(await handlers.scheduled(request({ ...first.scheduled, agencyId: crypto.randomUUID() }, schedulerHeaders)),
  404, { code: "not_found" });
await expectResponse(await handlers.manual(request({ ...manual, destination: "other@example.test" })),
  400, { code: "invalid_request" });
await expectResponse(await handlers.manual(request({ ...manual, approvalId: crypto.randomUUID() })),
  409, { code: "approval_conflict" });
strictEqual(calls.length, 0);

const winner = handlers.manual(request(manual));
const frozen = await Promise.race([
  entered.promise,
  winner.then(response => { throw new Error("Manual claim returned before the simulator entered: " + response.status); }),
]);
const parallel = await Promise.all([
  handlers.scheduled(request(first.scheduled, schedulerHeaders)),
  handlers.manual(request(manual)),
  handlers.scheduled(request(first.scheduled, schedulerHeaders)),
]);
for (const replay of parallel) await expectResponse(replay, 200, { status: "already_claimed", claimId: frozen.claimId });
strictEqual(calls.length, 1);
release.resolve();
await expectResponse(await winner, 202, { status: "submitted", claimId: frozen.claimId });

const secondManual = await approve(second);
const scheduledWinner = await handlers.scheduled(request(second.scheduled, schedulerHeaders));
const scheduledClaim = calls[1];
strictEqual(scheduledWinner.status, 202);
deepStrictEqual(await scheduledWinner.json(), { status: "submitted", claimId: scheduledClaim.claimId });
await expectResponse(await handlers.manual(request(secondManual)), 200, { status: "already_claimed", claimId: scheduledClaim.claimId });

const thirdManual = await approve(third);
const uncertain = await handlers.manual(request(thirdManual));
const uncertainClaim = calls[2];
await expectResponse(uncertain, 503, { code: "delivery_unconfirmed", claimId: uncertainClaim.claimId });
await expectResponse(await handlers.scheduled(request(third.scheduled, schedulerHeaders)),
  200, { status: "already_claimed", claimId: uncertainClaim.claimId });
strictEqual(calls.length, 3);

for (const [claim, fixture, approvalId] of [
  [frozen, first, manual.approvalId], [scheduledClaim, second, secondManual.approvalId], [uncertainClaim, third, thirdManual.approvalId],
] as const) {
  deepStrictEqual(claim, { claimId: claim.claimId, revisionId: fixture.current.revisionId, approvalId, channel: "email",
    destination, recipientBinding: fixture.current.approval.recipientIntent.binding,
    renderDigest: fixture.current.renderDigest, deliverable: fixture.current.deliverable });
}
await Deno.writeTextFile(proofFile, JSON.stringify(calls));
console.log("PASS: real Auth and PostgREST with one simulated call per window, concurrent replays and an ambiguous provider acknowledgement");
