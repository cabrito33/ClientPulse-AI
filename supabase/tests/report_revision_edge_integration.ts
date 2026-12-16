import { deepStrictEqual, match, strictEqual } from "node:assert";
import { createRevisionReviewHandler } from "../functions/_shared/review-revision.ts";
import { candidatePolicyVersion } from "../functions/_shared/candidate-provenance.ts";
import type { Candidate } from "../functions/_shared/claim-validator.ts";

type Generated = { id: string; revisionId: string; status: string; window: { start: string; end: string } };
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
const anonymousHeader = { apikey: ANON_KEY };
const invoke = async (value: object, status = 200, headers = ownerHeader, code?: string) => {
  const res = await handler(new Request(API_URL, { method: "POST", headers, body: JSON.stringify(value) }));
  strictEqual(res.status, status);
  strictEqual(res.headers.get("Cache-Control"), "no-store");
  strictEqual(res.headers.get("X-Content-Type-Options"), "nosniff");
  match(res.headers.get("Content-Type") ?? "", /^application\/json/);
  const result = await res.json();
  if (code) deepStrictEqual(result, { code });
  return result;
};
const b = generated[1];
const a = generated[0];
const fallback = generated.find(r => r.id === b.id && r.status === "fallback_requires_review")!;
const diagnostic = generated.find(r => r.status === "provider_failure")!;
const scope = (item: Generated) => ({
  clientId: item.id, windowStart: new Date(item.window.start).toISOString(), windowEnd: new Date(item.window.end).toISOString(),
});
const read = (item: Generated) => ({ operation: "readRevision", ...scope(item) });
const save = (item: Generated, revisionId: string, candidate: unknown) =>
  ({ operation: "saveRevision", ...scope(item), expectedRevisionId: revisionId, candidate });

console.log("Checking authenticated reviewer and direct role boundaries");
await invoke(read(b), 401, anonymousHeader as typeof ownerHeader, "unauthenticated");
await invoke(read(b), 404, foreignHeader, "not_found");
await invoke({ ...read(b), revisionId: a.revisionId }, 404, ownerHeader, "not_found");
await invoke({ ...read(b), actorId: crypto.randomUUID() }, 400, ownerHeader, "invalid_request");
const auth = await fetch(API_URL + "/auth/v1/user", { headers: ownerHeader });
strictEqual(auth.status, 200);
const actor = (await auth.json()).id;
const rpc = { p_actor_id: actor, p_client_id: b.id, p_window_start: b.window.start,
  p_window_end: b.window.end, p_revision_id: b.revisionId };
for (const headers of [ownerHeader, foreignHeader, anonymousHeader]) {
  for (const [name, body] of [["read_report_revision", rpc], ["correct_report_revision", {
    p_actor_id: actor, p_client_id: b.id, p_window_start: b.window.start, p_window_end: b.window.end,
    p_expected_revision_id: b.revisionId, p_candidate: "{}",
  }]] as const) {
    strictEqual((await fetch(API_URL + "/rest/v1/rpc/" + name, { method: "POST",
      headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body) })).ok, false);
  }
}
for (const headers of [ownerHeader, serviceHeader]) {
  strictEqual((await fetch(API_URL + "/rest/v1/revisions", {
    headers: { ...headers, "Accept-Profile": "report_provenance_private" },
  })).ok, false);
}

const original = await invoke(read(b));
strictEqual(original.revisionId, b.revisionId);
strictEqual(original.currentRevisionId, b.revisionId);
strictEqual(original.windowEnd, scope(b).windowEnd);
strictEqual(original.correction, null);
strictEqual(original.generation.mode, "scheduled");
strictEqual(original.previewFingerprint, null);
strictEqual(original.reviewable, true);
match(original.renderDigest, /^render-v1\.[a-f0-9]{64}$/);
deepStrictEqual(Object.keys(original.deliverable).sort(), ["detail", "format", "language", "sections", "tone"]);
const projected = JSON.stringify(original.deliverable);
strictEqual(/evidenceIds|task-1|Client B work|fallbackReason|synthetic|shared-board/.test(projected), false);
const diagnosticRead = await invoke({ ...read(diagnostic), revisionId: diagnostic.revisionId });
strictEqual(diagnosticRead.reviewable, false);
strictEqual(diagnosticRead.renderDigest, null);
strictEqual(diagnosticRead.deliverable, null);
await invoke(save(diagnostic, diagnostic.revisionId, { sections: [] }), 409, ownerHeader, "revision_conflict");
console.log("PASS: reviewer scope and diagnostic-only access");

const equivalent: Candidate = { sections: original.sections };
const invalidCandidate = (text: string, evidenceIds: string[]) => ({ sections: equivalent.sections.map((s, i) => ({
  ...s, claims: i === 0 ? [{ text, evidenceIds }] : [],
})) });
await invoke(save(b, b.revisionId, invalidCandidate("Claim", [])), 422, ownerHeader, "missing_evidence");
await invoke(save(b, b.revisionId, invalidCandidate("Claim", ["task-9"])), 422, ownerHeader, "unknown_evidence");
await invoke(save(b, b.revisionId, invalidCandidate("Claim", ["task-1", "task-1"])), 422, ownerHeader, "duplicate_evidence");
await invoke(save(b, b.revisionId, invalidCandidate("a".repeat(601), ["task-1"])), 422, ownerHeader, "limit_exceeded");
await invoke(save(b, b.revisionId, invalidCandidate("Blocked by www.example.test", ["task-1"])), 422, ownerHeader, "invalid_schema");
await invoke(save(b, b.revisionId, invalidCandidate("\ud800", ["task-1"])), 422, ownerHeader, "invalid_schema");
await invoke(save(b, b.revisionId, invalidCandidate("a".repeat(34_000), ["task-1"])), 400, ownerHeader, "invalid_request");
await invoke(save(b, b.revisionId, { ...equivalent, subject: "Unbound subject" }), 422, ownerHeader, "invalid_schema");
await invoke(save(b, b.revisionId, { sections: equivalent.sections.slice().reverse() }), 422, ownerHeader, "section_mismatch");
await invoke(save(b, b.revisionId, equivalent), 404, foreignHeader, "not_found");
await invoke(save(b, a.revisionId, equivalent), 404, ownerHeader, "not_found");
console.log("PASS: rejected invalid corrections without advancing the pointer");

const same = await invoke(save(b, b.revisionId, equivalent));
strictEqual(same.outcome, "requires_semantic_review");
const afterSame = await invoke(read(b));
strictEqual(afterSame.renderDigest, original.renderDigest);
deepStrictEqual(afterSame.deliverable, original.deliverable);
deepStrictEqual(afterSame.evidence, original.evidence);
deepStrictEqual(afterSame.generation, original.generation);
strictEqual(afterSame.correction.actorId, actor);
strictEqual(afterSame.correction.validationPolicyVersion, candidatePolicyVersion);
strictEqual(afterSame.predecessorId, b.revisionId);
await invoke(save(b, b.revisionId, equivalent), 409, ownerHeader, "revision_conflict");
const originalAgain = await invoke({ ...read(b), revisionId: b.revisionId });
deepStrictEqual(originalAgain, { ...original, currentRevisionId: same.revisionId, approval: {
  ...original.approval, eligible: false, blockingReasons: ["revision_conflict"],
} });

const claimText = "Unverified improvement of 300%. <b>literal text</b>";
const changed = await invoke(save(b, same.revisionId, invalidCandidate(claimText, ["task-1"])));
strictEqual(changed.outcome, "requires_semantic_review");
const afterEdit = await invoke(read(b));
strictEqual(afterEdit.deliverable.sections[0].claims[0], claimText);
strictEqual(afterEdit.renderDigest === original.renderDigest, false);
strictEqual(afterEdit.generation.revisionId, b.revisionId);
const empty = await invoke(save(b, changed.revisionId,
  { sections: equivalent.sections.map(s => ({ type: s.type, claims: [] })) }));
strictEqual(empty.outcome, "no_content");
strictEqual((await invoke(read(b))).outcome, "no_content");

const fallbackOriginal = await invoke(read(fallback));
const fallbackCorrected = await invoke(save(fallback, fallback.revisionId, { sections: fallbackOriginal.sections }));
const afterFallback = await invoke(read(fallback));
deepStrictEqual(afterFallback.generation, fallbackOriginal.generation);
strictEqual(afterFallback.generation.fallbackReason, "provider_failed");
strictEqual(afterFallback.outcome, "requires_semantic_review");
const old = await invoke(read(a));
await invoke(save(a, a.revisionId, { sections: old.sections }), 409, ownerHeader, "historical_context_changed");

await Deno.writeTextFile(proofFile, JSON.stringify({
  actor, original: b.revisionId, same: same.revisionId, changed: changed.revisionId, empty: empty.revisionId,
  fallback: fallback.revisionId, fallbackCorrected: fallbackCorrected.revisionId,
}));
console.log("PASS: real Auth and PostgREST for scoped current/history reads, correction provenance, safe projections and bounded denials");
Deno.exit(0);
