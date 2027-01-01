import { deepStrictEqual, match, strictEqual } from "node:assert";
import { createReportDeliveryHandlers } from "../functions/_shared/report-delivery.ts";
import { ReportDeliverySimulator } from "../functions/_shared/report-delivery-simulator.ts";
import { createRevisionReviewHandler } from "../functions/_shared/review-revision.ts";
import { createAdminClient } from "../functions/_shared/supabaseClient.ts";

const [statusFile, authFile, proofFile, generationFile, dp12ClaimFile] = Deno.args;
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

const simulator = new ReportDeliverySimulator();
const newWorker = () => createReportDeliveryHandlers({ scheduledSecret, simulator });
const handlers = newWorker();
const recover = (claimId: string, worker = handlers) => worker.recover(request({ clientId, agencyId, claimId }, schedulerHeaders));
const readWork = async (claimId: string) => {
  const { data, error } = await db.rpc("read_report_delivery_work", { p_agency_id: agencyId, p_client_id: clientId, p_claim_id: claimId });
  strictEqual(error, null);
  return data;
};
const age = async (claimId: string, event: "lease" | "backoff" | "dedup") => {
  const { data, error } = await db.rpc("test_age_delivery_attempt", { p_claim_id: claimId, p_event: event });
  strictEqual(error, null);
  strictEqual(data, true);
};
const rpc = (input: Parameters<typeof fetch>[0], name: string) =>
  new URL(input instanceof Request ? input.url : String(input)).pathname === "/rest/v1/rpc/" + name;

async function loseResponse(name: string, committed: boolean, action: () => Promise<Response>) {
  const transport = globalThis.fetch;
  let matches = 0;
  let persisted: unknown;
  globalThis.fetch = async (input, init) => {
    if (!rpc(input, name)) return await transport(input, init);
    matches++;
    if (committed) {
      const response = await transport(input, init);
      strictEqual(response.ok, true);
      persisted = await response.json();
    }
    throw new Error("Synthetic lost worker or acknowledgement");
  };
  try {
    const response = await action();
    strictEqual(matches, 1);
    return { response, persisted };
  } finally {
    globalThis.fetch = transport;
  }
}

async function readResult(response: Response, status: number, field: string, expected: string) {
  const result = await response.json();
  strictEqual(response.status, status);
  strictEqual(response.headers.get("Cache-Control"), "no-store");
  strictEqual(result[field], expected);
  if ("claimId" in result) match(result.claimId, /^[a-f0-9-]{36}$/);
  return result;
}

function callsFor(claimId: string) {
  return simulator.submissions.filter(call => JSON.parse(call.body).claimId === claimId);
}
async function assertBackoff(claimId: string) {
  const waiting = await readResult(await recover(claimId), 409, "code", "retry_wait");
  strictEqual(waiting.claimId, claimId);
  strictEqual(Date.parse(waiting.retryAt) > Date.now(), true);
}

const generated = JSON.parse(await Deno.readTextFile(generationFile));
const historical = generated.find((item: { id: string; status: string }) =>
  item.id === clientId && item.status === "fallback_requires_review");
const original = JSON.parse((await Deno.readTextFile(dp12ClaimFile)).split("\n").find(line => line.startsWith("{"))!);
await expectResponse(await handlers.manual(request({ clientId, windowStart: historical.window.start,
  windowEnd: historical.window.end, approvalId: original.approvalId, revisionId: original.revisionId })),
  200, { status: "already_claimed", claimId: original.claimId });
await expectResponse(await recover(original.claimId), 404, { code: "not_found", claimId: original.claimId });
strictEqual(await readWork(original.claimId), null);
strictEqual(simulator.submissions.length, 0);

let fixtureIndex = 0;
async function scenario() {
  const end = new Date(Date.parse("2026-08-03T09:00:00.000Z") + fixtureIndex++ * 604_800_000).toISOString();
  const fixture = await seed(end);
  return { ...fixture, manual: await approve(fixture) };
}
const first = await seed("2026-10-26T09:00:00.000Z");
await expectResponse(await handlers.scheduled(request(first.scheduled, schedulerHeaders)), 409, { code: "approval_required" });
const firstManual = await approve(first);
await expectResponse(await handlers.manual(request(firstManual, {})), 401, { code: "unauthenticated" });
await expectResponse(await handlers.manual(request(firstManual, foreignHeaders)), 404, { code: "not_found" });
await expectResponse(await handlers.scheduled(request(first.scheduled, ownerHeaders)), 403, { code: "forbidden" });
await expectResponse(await handlers.scheduled(request({ ...first.scheduled, agencyId: crypto.randomUUID() }, schedulerHeaders)),
  404, { code: "not_found" });
await expectResponse(await handlers.manual(request({ ...firstManual, destination: "other@example.test" })), 400, { code: "invalid_request" });
await expectResponse(await handlers.manual(request({ ...firstManual, approvalId: crypto.randomUUID() })), 409, { code: "approval_conflict" });
strictEqual(simulator.submissions.length, 0);

// Hold both authorized reads at pending and delay the winner's observation until its peer replies.
const transport = globalThis.fetch;
const staged = Promise.withResolvers<void>();
const entered = Promise.withResolvers<void>();
const release = Promise.withResolvers<void>();
let pendingReads = 0;
globalThis.fetch = async (input, init) => {
  if (rpc(input, "record_report_delivery_observation")) {
    entered.resolve();
    await release.promise;
  }
  const response = await transport(input, init);
  if (rpc(input, "read_report_delivery_work")) {
    strictEqual((await response.clone().json()).status, "pending");
    if (++pendingReads === 2) staged.resolve();
    await staged.promise;
  }
  return response;
};
let firstClaim: string;
try {
  const requests = [
    handlers.manual(request(firstManual)), handlers.scheduled(request(first.scheduled, schedulerHeaders)),
  ];
  await Promise.race([entered.promise, Promise.all(requests).then(() => { throw new Error("Neither request reached the simulator"); })]);
  const peer = await readResult((await Promise.race(requests)).clone(), 200, "status", "processing");
  firstClaim = peer.claimId;
  strictEqual(callsFor(firstClaim).length, 1);
  release.resolve();
  const results = await Promise.all(requests);
  const bodies = await Promise.all(results.map(res => res.json()));
  deepStrictEqual(bodies.map(body => body.status).sort(), ["accepted", "processing"]);
  strictEqual(bodies.every(body => body.claimId === firstClaim), true);
} finally {
  release.resolve();
  globalThis.fetch = transport;
}
const initialCall = callsFor(firstClaim!)[0];
deepStrictEqual(JSON.parse(initialCall.body), {
  claimId: firstClaim!, approvalId: firstManual.approvalId, revisionId: first.current.revisionId,
  destination, channel: "email", recipientBinding: first.current.approval.recipientIntent.binding,
  renderDigest: first.current.renderDigest, deliverable: first.current.deliverable,
});
const firstScope = { agencyId, clientId, claimId: firstClaim! };
await expectResponse(await handlers.recover(request(firstScope)), 403, { code: "forbidden" });
await expectResponse(await handlers.recover(request({ ...firstScope, agencyId: crypto.randomUUID() }, schedulerHeaders)),
  404, { code: "not_found" });
await expectResponse(await handlers.recover(request({ ...firstScope, clientId: "b3100000-0000-4000-8000-000000000001" }, schedulerHeaders)),
  404, { code: "not_found" });
console.log("PASS: manual and scheduled handlers contested one committed permit and sent the exact frozen projection to the simulator");

const timeout = await scenario();
simulator.setBehavior(timeout.current.revisionId, "accept_then_timeout");
const timed = await readResult(await handlers.scheduled(request(timeout.scheduled, schedulerHeaders)), 202,
  "status", "timeout_after_possible_acceptance");
const timedTicket = callsFor(timed.claimId)[0].ticket;
const evidence = simulator.reconcile(timedTicket)!;
strictEqual(simulator.verify(timedTicket, { ...evidence, reference: "forged-ref" }), null);
strictEqual(simulator.verify(timedTicket, { ...evidence, requestDigest: "0".repeat(64) }), null);
const recovered = await Promise.all([recover(timed.claimId, newWorker()), recover(timed.claimId, newWorker())]);
for (const response of recovered) await expectResponse(response, 200, { status: "accepted", claimId: timed.claimId });
strictEqual(callsFor(timed.claimId).length, 1);

const lostPrepare = await scenario();
const prepareLoss = await loseResponse("prepare_report_delivery", true, () => handlers.manual(request(lostPrepare.manual)));
await expectResponse(prepareLoss.response, 503, { code: "claim_unconfirmed" });
const preparedId = (prepareLoss.persisted as { claimId: string }).claimId;
strictEqual((await readWork(preparedId)).status, "pending");
strictEqual(callsFor(preparedId).length, 0);
await expectResponse(await newWorker().manual(request(lostPrepare.manual)), 200, { status: "accepted", claimId: preparedId });

const lostPermit = await scenario();
const permitLoss = await loseResponse("begin_report_delivery_attempt", true, () => handlers.manual(request(lostPermit.manual)));
const lost = await readResult(permitLoss.response, 503, "code", "attempt_unconfirmed");
strictEqual(callsFor(lost.claimId).length, 0);
const lostWork = await readWork(lost.claimId);
strictEqual(lostWork.status, "processing");
await expectResponse(await recover(lost.claimId, newWorker()), 200, { status: "processing", claimId: lost.claimId });
await age(lost.claimId, "lease");
await expectResponse(await recover(lost.claimId, newWorker()), 200, { status: "retryable_not_accepted", claimId: lost.claimId });
await assertBackoff(lost.claimId);
await age(lost.claimId, "backoff");
await expectResponse(await recover(lost.claimId), 200, { status: "accepted", claimId: lost.claimId });
const afterLostPermit = callsFor(lost.claimId);
strictEqual(afterLostPermit.length, 1);
strictEqual(afterLostPermit[0].ticket.providerKey, lostWork.providerKey);
strictEqual(afterLostPermit[0].ticket.requestDigest, lostWork.requestDigest);
strictEqual((await readWork(lost.claimId)).attemptNumber, 2);

const afterContact = await scenario();
const deadWorker = await loseResponse("record_report_delivery_observation", false, () => handlers.manual(request(afterContact.manual)));
const abandoned = await readResult(deadWorker.response, 503, "code", "observation_unconfirmed");
strictEqual(callsFor(abandoned.claimId).length, 1);
strictEqual((await readWork(abandoned.claimId)).status, "processing");
await age(abandoned.claimId, "lease");
await expectResponse(await recover(abandoned.claimId, newWorker()), 200, { status: "accepted", claimId: abandoned.claimId });
strictEqual(callsFor(abandoned.claimId).length, 1);

const afterRecord = await scenario();
const observationLoss = await loseResponse("record_report_delivery_observation", true, () => handlers.manual(request(afterRecord.manual)));
const committed = await readResult(observationLoss.response, 503, "code", "observation_unconfirmed");
strictEqual((await readWork(committed.claimId)).status, "accepted");
await expectResponse(await recover(committed.claimId, newWorker()), 200, { status: "accepted", claimId: committed.claimId });
strictEqual(callsFor(committed.claimId).length, 1);
console.log("PASS: worker loss before and after contact, committed response loss and concurrent reconciliation caused no duplicate submission");

const retry = await scenario();
simulator.setBehavior(retry.current.revisionId, "reject_then_timeout");
const held = Promise.withResolvers<void>();
const unblock = Promise.withResolvers<void>();
let recordCalls = 0;
globalThis.fetch = async (input, init) => {
  if (rpc(input, "record_report_delivery_observation") && ++recordCalls === 1) {
    held.resolve();
    await unblock.promise;
  }
  return await transport(input, init);
};
try {
  const stale = handlers.manual(request(retry.manual));
  await Promise.race([held.promise, stale.then(res => { throw new Error("Could not hold old observation: " + res.status); })]);
  const submission = simulator.submissions.find(call => JSON.parse(call.body).revisionId === retry.manual.revisionId)!;
  const retryId = JSON.parse(submission.body).claimId;
  await age(retryId, "lease");
  await expectResponse(await recover(retryId), 200, { status: "retryable_not_accepted", claimId: retryId });
  await assertBackoff(retryId);
  await age(retryId, "backoff");
  simulator.setBehavior(retry.current.revisionId, "accepted");
  await expectResponse(await recover(retryId), 200, { status: "accepted", claimId: retryId });
  unblock.resolve();
  await expectResponse(await stale, 409, { code: "stale_attempt", claimId: retryId });
  const retried = callsFor(retryId);
  strictEqual(retried.length, 2);
  strictEqual(retried[0].body, retried[1].body);
  strictEqual(retried[0].ticket.providerKey, retried[1].ticket.providerKey);
  strictEqual(retried[0].ticket.requestDigest, retried[1].ticket.requestDigest);
} finally {
  unblock.resolve();
  globalThis.fetch = transport;
}

const expired = await scenario();
simulator.setBehavior(expired.current.revisionId, "reject_then_timeout");
const expiredResult = await readResult(await handlers.manual(request(expired.manual)), 202,
  "status", "timeout_after_possible_acceptance");
await age(expiredResult.claimId, "dedup");
await expectResponse(await recover(expiredResult.claimId), 200, { status: "retryable_not_accepted", claimId: expiredResult.claimId });
await expectResponse(await recover(expiredResult.claimId), 409, { code: "dedup_expired", claimId: expiredResult.claimId });
strictEqual(callsFor(expiredResult.claimId).length, 1);

const unknown = await scenario();
simulator.setBehavior(unknown.current.revisionId, "unknown");
const unresolved = await readResult(await handlers.manual(request(unknown.manual)), 202, "status", "unknown");
const replacement = createReportDeliveryHandlers({ scheduledSecret, simulator: new ReportDeliverySimulator() });
await expectResponse(await recover(unresolved.claimId, replacement), 409, { code: "invalid_binding", claimId: unresolved.claimId });
await expectResponse(await recover(unresolved.claimId), 409, { code: "reconciliation_required", claimId: unresolved.claimId });
strictEqual(callsFor(unresolved.claimId).length, 1);

const rejected = await scenario();
simulator.setBehavior(rejected.current.revisionId, "permanent_rejection");
const permanent = await readResult(await handlers.manual(request(rejected.manual)), 200, "status", "permanent_rejection");
await expectResponse(await recover(permanent.claimId), 200, { status: "permanent_rejection", claimId: permanent.claimId });
strictEqual(callsFor(permanent.claimId).length, 1);

await Deno.writeTextFile(proofFile, JSON.stringify(simulator.submissions));
console.log("PASS: verified non-acceptance, retry backoff, frozen request bytes, stale observations, unknown results and expired deduplication");
