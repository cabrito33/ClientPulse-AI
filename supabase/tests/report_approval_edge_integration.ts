import { deepStrictEqual, match, strictEqual } from "node:assert";
import { createRevisionReviewHandler } from "../functions/_shared/review-revision.ts";

type Generated = { id: string; revisionId: string; status: string; window: { start: string; end: string } };
type ReviewBinding = {
  revisionId: string;
  renderDigest: string | null;
  approval: { requiredConfirmations: { claimIds: string[] }; recipientIntent: { binding: string } | null };
};
type SavedApproval = { approvalId: string; revisionId: string; approvedAt: string };
const [statusFile, authFile, generationFile, proofFile] = Deno.args;
const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = JSON.parse(await Deno.readTextFile(statusFile));
strictEqual(API_URL, "http://127.0.0.1:54321");
const { owner, outsider } = JSON.parse(await Deno.readTextFile(authFile));
const generated: Generated[] = JSON.parse(await Deno.readTextFile(generationFile));
Deno.env.set("SUPABASE_URL", API_URL);
Deno.env.set("SUPABASE_ANON_KEY", ANON_KEY);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", SERVICE_ROLE_KEY);

const handler = createRevisionReviewHandler();
const ownerHeader = { apikey: ANON_KEY, Authorization: "Bearer " + owner };
const foreignHeader = { apikey: ANON_KEY, Authorization: "Bearer " + outsider };
const serviceHeader = { apikey: SERVICE_ROLE_KEY, Authorization: "Bearer " + SERVICE_ROLE_KEY };
const anon = { apikey: ANON_KEY };
const invoke = async (value: object, status = 200, headers: HeadersInit = ownerHeader, code?: string) => {
  const res = await handler(new Request(API_URL, { method: "POST", headers, body: JSON.stringify(value) }));
  strictEqual(res.status, status);
  strictEqual(res.headers.get("Cache-Control"), "no-store");
  const result = await res.json();
  if (code) deepStrictEqual(result, { code });
  return result;
};
const scope = (item: Generated) => ({
  clientId: item.id, windowStart: new Date(item.window.start).toISOString(), windowEnd: new Date(item.window.end).toISOString(),
});
const read = (item: Generated) => ({ operation: "readRevision", ...scope(item) });
const zeroRender = "render-v1." + "0".repeat(64);
const zeroRecipient = "recipient-v1." + "0".repeat(64);
const approvalRequest = (item: Generated, revision: ReviewBinding) => ({
  operation: "approveRevision", ...scope(item), expectedRevisionId: revision.revisionId,
  renderDigest: revision.renderDigest ?? zeroRender, recipientBinding: revision.approval.recipientIntent?.binding ?? zeroRecipient,
  confirmation: { version: "review-v1", claimIds: revision.approval.requiredConfirmations.claimIds,
    claimsReviewed: true, deliverableConfirmed: true, recipientConfirmed: true },
});
const fallen = generated.find(r => r.id === generated[1].id && r.status === "fallback_requires_review")!;
const initial = await invoke(read(fallen));
strictEqual(initial.generation.fallbackReason, "provider_failed");
strictEqual(initial.approval.eligible, true);
strictEqual(initial.approval.effectiveApproval, null);
strictEqual(initial.approval.recipientIntent.destination, "generation-b@example.test");
match(initial.approval.recipientIntent.binding, /^recipient-v1\.[a-f0-9]{64}$/);
deepStrictEqual(initial.approval.requiredConfirmations.claimIds, ["1.1"]);
const request = approvalRequest(fallen, initial);

await invoke(request, 401, anon, "unauthenticated");
await invoke(request, 401, serviceHeader, "unauthenticated");
await invoke(request, 404, foreignHeader, "not_found");
await invoke({ ...request, actorId: crypto.randomUUID() }, 400, ownerHeader, "invalid_request");
await invoke({ ...request, agencyId: crypto.randomUUID() }, 400, ownerHeader, "invalid_request");
await invoke({ ...request, destination: "unauthorized@example.test" }, 400, ownerHeader, "invalid_request");
await invoke({ ...request, expectedRevisionId: generated[0].revisionId }, 409, ownerHeader, "revision_conflict");
await invoke({ ...request, renderDigest: "bad" }, 400, ownerHeader, "invalid_request");
await invoke({ ...request, renderDigest: zeroRender }, 409, ownerHeader, "render_digest_changed");
await invoke({ ...request, recipientBinding: zeroRecipient }, 409, ownerHeader, "recipient_changed");
for (const missing of [{ claimsReviewed: false }, { claimIds: [] }, { claimIds: ["1.1", "1.1"] },
  { deliverableConfirmed: false }, { recipientConfirmed: false }]) {
  await invoke({ ...request, confirmation: { ...request.confirmation, ...missing } }, 422, ownerHeader, "confirmation_incomplete");
}
const actorResponse = await fetch(API_URL + "/auth/v1/user", { headers: ownerHeader });
strictEqual(actorResponse.status, 200);
const actor = (await actorResponse.json()).id;
const approvalParams = { p_expected_revision_id: initial.revisionId, p_render_digest: initial.renderDigest,
  p_recipient_binding: request.recipientBinding, p_confirmation: request.confirmation, p_session_id: crypto.randomUUID() };
const rpcScope = { p_actor_id: actor, p_client_id: fallen.id,
  p_window_start: initial.windowStart, p_window_end: initial.windowEnd };
const background = await fetch(API_URL + "/rest/v1/rpc/approve_report_revision", { method: "POST",
  headers: { ...serviceHeader, "Content-Type": "application/json" }, body: JSON.stringify({ ...approvalParams, ...rpcScope }),
});
strictEqual(background.status, 200);
deepStrictEqual(await background.json(), { code: "reviewer_session_required" });
for (const headers of [ownerHeader, foreignHeader, anon]) {
  for (const [name, params] of [
    ["read_report_approval", { p_revision_id: initial.revisionId }],
    ["approve_report_revision", approvalParams],
  ] as const) {
    const denied: Response = await fetch(API_URL + "/rest/v1/rpc/" + name, { method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ ...params, ...rpcScope }),
    });
    strictEqual(denied.ok, false);
  }
}
for (const headers of [ownerHeader, serviceHeader]) {
  for (const method of ["GET", "POST"]) {
    const direct: Response = await fetch(API_URL + "/rest/v1/approvals", { method,
      headers: { ...headers, "Accept-Profile": "report_provenance_private", "Content-Profile": "report_provenance_private",
        "Content-Type": "application/json" }, body: method === "POST" ? "{}" : undefined,
    });
    strictEqual(direct.ok, false);
  }
}
for (const fixture of generated.filter(r => ["provider_failure", "invalid_candidate"].includes(r.status))) {
  const diagnostic = await invoke({ ...read(fixture), revisionId: fixture.revisionId });
  deepStrictEqual(diagnostic.approval.blockingReasons, ["not_reviewable"]);
  await invoke(approvalRequest(fixture, diagnostic), 409, ownerHeader, "revision_conflict");
}
const empty = await invoke(read(generated[1]));
deepStrictEqual(empty.approval.blockingReasons, ["no_content"]);
await invoke(approvalRequest(generated[1], empty), 409, ownerHeader, "no_content");
const changedContext = await invoke(read(generated[0]));
deepStrictEqual(changedContext.approval.blockingReasons, ["historical_context_changed"]);
await invoke(approvalRequest(generated[0], changedContext), 409, ownerHeader, "historical_context_changed");

const approved = await invoke(request);
strictEqual(approved.revisionId, initial.revisionId);
strictEqual(typeof approved.approvedAt, "string");
deepStrictEqual(await invoke(request), approved);
deepStrictEqual((await invoke(read(fallen))).approval.effectiveApproval, approved);
const correction = await invoke({ operation: "saveRevision", ...scope(fallen),
  expectedRevisionId: initial.revisionId, candidate: { sections: initial.sections } });
const revised = await invoke(read(fallen));
strictEqual(revised.revisionId, correction.revisionId);
strictEqual(revised.renderDigest, initial.renderDigest);
strictEqual(revised.approval.effectiveApproval, null);
strictEqual((await invoke({ ...read(fallen), revisionId: initial.revisionId })).approval.effectiveApproval, null);
await invoke(request, 409, ownerHeader, "revision_conflict");

const currentRequest = approvalRequest(fallen, revised);
const transport = globalThis.fetch;
let writes = 0;
let committed: unknown;
globalThis.fetch = async (input, init) => {
  const response = await transport(input, init);
  if (!(input instanceof Request ? input.url : String(input)).endsWith("/rpc/approve_report_revision")) return response;
  writes++;
  strictEqual(response.ok, true);
  committed = await response.json();
  throw new Error("Synthetic lost approval acknowledgement");
};
try {
  await invoke(currentRequest, 503, ownerHeader, "approval_unconfirmed");
} finally {
  globalThis.fetch = transport;
}
strictEqual(writes, 1);
const recovered: SavedApproval = (await invoke(read(fallen))).approval.effectiveApproval;
deepStrictEqual(recovered, committed);
deepStrictEqual(await invoke(currentRequest), recovered);
await Deno.writeTextFile(proofFile, JSON.stringify({
  actor, original: approved.approvalId, current: recovered.approvalId, destination: request.recipientBinding, render: request.renderDigest,
}));
console.log("PASS: real Auth/PostgREST approval, claim coverage, stale/conflicting bindings, immutable identical-text edit and lost acknowledgement recovery");
Deno.exit(0);
