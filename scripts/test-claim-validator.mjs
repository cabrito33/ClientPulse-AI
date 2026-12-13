import assert from "node:assert/strict";
import test from "node:test";
import { validateCandidate } from "../supabase/functions/_shared/claim-validator.ts";

const snapshot = {
  previewFingerprint: "v1." + "a".repeat(64),
  presentation: { sections: ["done", "blockers"] },
  tasks: [{ evidenceId: "task-1", title: "Implemented authentication" }, { evidenceId: "task-2", title: "Wrote sign-in tests" }],
};
const otherSnapshot = {
  previewFingerprint: "v1." + "b".repeat(64),
  presentation: { sections: ["done", "blockers"] },
  tasks: [{ evidenceId: "task-1", title: "Corrected billing export" }, { evidenceId: "task-3", title: "CONFIDENTIAL_OTHER_CLIENT" }],
};
const statement = (text = "Authentication was implemented.", evidenceIds = ["task-1"]) => ({ text, evidenceIds });
const candidate = (...claims) => ({ sections: [{ type: "done", claims }, { type: "blockers", claims: [] }] });
const run = (value, input = snapshot) => validateCandidate(JSON.stringify(value), input);
const invalid = code => ({ outcome: "invalid", code });

test("accepts references shared by multiple claims and multiple references in one claim", () => {
  const value = candidate(statement(), statement("Sign-in was implemented and tested.", ["task-2", "task-1"]));
  const expected = { outcome: "requires_semantic_review", snapshotFingerprint: snapshot.previewFingerprint, candidate: value };
  assert.deepEqual(run(value), expected);
  assert.deepEqual(run(value), expected, "deterministic with the same trusted inputs");
});

test("allows pinned sections with no claims and keeps their order", () => {
  const value = candidate();
  assert.deepEqual(run(value).candidate, value);
  const reversed = { presentation: { sections: ["blockers", "done"] }, previewFingerprint: snapshot.previewFingerprint, tasks: [] };
  const empty = { sections: [...value.sections].reverse() };
  assert.equal(run(empty, reversed).outcome, "requires_semantic_review");
});

test("a local ID present only in another client's snapshot is unknown in the current snapshot", () => {
  const value = candidate(statement("CONFIDENTIAL_OTHER_CLIENT", ["task-3"]));
  assert.equal(run(value, otherSnapshot).outcome, "requires_semantic_review");
  assert.deepEqual(run(value), invalid("unknown_evidence"));
});

test("repeated local IDs bind to the exact supplied snapshot and still require semantic review", () => {
  const value = candidate(statement());
  assert.equal(run(value).snapshotFingerprint, snapshot.previewFingerprint);
  assert.equal(run(value, otherSnapshot).snapshotFingerprint, otherSnapshot.previewFingerprint);
  assert.equal(run(value, otherSnapshot).outcome, "requires_semantic_review");
  assert.deepEqual(run(candidate(statement()), { ...snapshot, tasks: [] }), invalid("unknown_evidence"));
});

test("an unsupported 80% impact claim with an eligible authentication reference is never approved", () => {
  const value = candidate(statement("Authentication reduced incidents by 80%."));
  const result = run(value);
  assert.deepEqual(result, { outcome: "requires_semantic_review", snapshotFingerprint: snapshot.previewFingerprint, candidate: value });
  for (const key of ["approved", "factuallyVerified", "deliveryEligible", "confidence"]) assert.equal(Object.hasOwn(result, key), false);
});

test("treats eligible titles and claim markup as text and excludes them from diagnostics", () => {
  const title = "<strong>CONFIDENTIAL_OTHER_CLIENT</strong>";
  const value = candidate(statement("<em>Untrusted factual text</em>"));
  const withMarkup = { ...snapshot, tasks: [{ evidenceId: "task-1", title }] };
  const result = run(value, withMarkup);
  assert.equal(result.candidate.sections[0].claims[0].text, value.sections[0].claims[0].text);
  assert.doesNotMatch(JSON.stringify(result), /CONFIDENTIAL_OTHER_CLIENT/);
  const bad = run(candidate(statement(title, ["task-9"])), withMarkup);
  assert.deepEqual(bad, invalid("unknown_evidence"));
  assert.doesNotMatch(JSON.stringify(bad), /CONFIDENTIAL_OTHER_CLIENT|task-9/);
});

for (const [label, value, code] of [
  ["null root", null, "invalid_schema"],
  ["array root", [], "invalid_schema"],
  ["missing sections field", {}, "invalid_schema"],
  ["non-array sections", { sections: "done" }, "invalid_schema"],
  ["malformed section", { sections: [null, { type: "blockers", claims: [] }] }, "invalid_schema"],
  ["non-array claims", { sections: [{ type: "done", claims: {} }, { type: "blockers", claims: [] }] }, "invalid_schema"],
  ["malformed claim", candidate(null), "invalid_schema"],
  ["blank claim", candidate(statement("  \t")), "invalid_schema"],
  ["wrong evidence array type", candidate(statement("Work", "task-1")), "invalid_schema"],
  ["missing evidence field", candidate({ text: "Work" }), "missing_evidence"],
  ["empty evidence array", candidate(statement("Work", [])), "missing_evidence"],
  ["invented evidence ID", candidate(statement("Work", ["task-9"])), "unknown_evidence"],
  ["invalid local ID", candidate(statement("Work", ["task-01"])), "invalid_evidence_id"],
  ["duplicate evidence IDs", candidate(statement("Work", ["task-1", "task-1"])), "duplicate_evidence"],
  ["unsupported section", { sections: [{ type: "summary", claims: [] }, { type: "blockers", claims: [] }] }, "unsupported_section"],
  ["section outside the configured set", { sections: [{ type: "next_steps", claims: [] }, { type: "blockers", claims: [] }] }, "section_mismatch"],
  ["missing configured section", { sections: [{ type: "done", claims: [] }] }, "section_mismatch"],
  ["duplicate section", { sections: Array(2).fill({ type: "done", claims: [] }) }, "section_mismatch"],
  ["wrong section order", { sections: [...candidate().sections].reverse() }, "section_mismatch"],
  ["oversized section list", { sections: Array(4).fill({ type: "done", claims: [] }) }, "limit_exceeded"],
  ["too many claims", candidate(...Array(11).fill(statement())), "limit_exceeded"],
  ["too many evidence references", candidate(statement("Work", Array(7).fill("task-1"))), "limit_exceeded"],
  ["oversized claim text", candidate(statement("x".repeat(601))), "limit_exceeded"],
  ["forged model identity", { ...candidate(), modelId: "untrusted" }, "invalid_schema"],
  ["forged agency and evidence index", { ...candidate(), agencyId: "other", evidenceIndex: ["task-9"] }, "invalid_schema"],
  ["forged section approval", { sections: [{ type: "done", claims: [], approved: true }, { type: "blockers", claims: [] }] }, "invalid_schema"],
  ["forged claim source", candidate({ ...statement(), externalTaskId: "raw-id", sourceUrl: "https://example.test" }), "invalid_schema"],
]) {
  test(`rejects ${label}`, () => assert.deepEqual(run(value), invalid(code)));
}

test("enforces the wire limit before parsing and rejects non-JSON and non-text provider output", () => {
  assert.deepEqual(validateCandidate("é".repeat(16_385), snapshot), invalid("limit_exceeded"));
  assert.deepEqual(validateCandidate(" ".repeat(32_769), snapshot), invalid("limit_exceeded"));
  assert.deepEqual(validateCandidate("```json\n{}\n```", snapshot), invalid("invalid_schema"));
  assert.deepEqual(validateCandidate(candidate(), snapshot), invalid("invalid_schema"));
});

test("rejects malformed or internally inconsistent trusted snapshots", () => {
  assert.deepEqual(run(candidate(), { ...snapshot, previewFingerprint: "missing" }), invalid("invalid_snapshot"));
  assert.deepEqual(run(candidate(), { ...snapshot, tasks: [snapshot.tasks[0], snapshot.tasks[0]] }), invalid("invalid_snapshot"));
  assert.deepEqual(run(candidate(), { ...snapshot, presentation: { sections: ["done", "done"] } }), invalid("invalid_snapshot"));
});
