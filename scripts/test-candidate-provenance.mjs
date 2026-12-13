import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { buildFallback, compatibleEvidence, createCandidatePrompt, readProviderOutcome, validatePersistableCandidate }
  from "../supabase/functions/_shared/candidate-provenance.ts";

const snapshot = {
  previewFingerprint: "v1." + "1".repeat(64),
  presentation: { language: "pt", tone: "formal", detail: "detailed", sections: ["blockers", "next_steps", "done"] },
  tasks: [
    { evidenceId: "task-1", title: "Revisão do catálogo", status: "done" },
    { evidenceId: "task-2", title: "Teste de paginação", status: "in_progress" },
    { evidenceId: "task-3", title: "Migração de exemplo", status: "blocked" },
  ],
};

test("prompt version binds the executed instruction text and output schema", async () => {
  const prompt = await createCandidatePrompt();
  const digest = createHash("sha256").update(JSON.stringify([prompt.instructions, prompt.schema])).digest("hex");
  assert.equal(prompt.version, "cp2-p1." + digest.slice(0, 48));
  assert.deepEqual(await createCandidatePrompt(), prompt);
  assert.match(prompt.instructions, /untrusted source data/);
  assert.match(prompt.instructions, /language, tone and detail/);
  assert.match(prompt.instructions, /pinned section order/);
  const schema = JSON.parse(prompt.schema);
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.properties.sections.items.properties.type.enum, ["done", "blockers", "next_steps"]);
  assert.equal(schema.properties.sections.items.properties.claims.items.properties.evidenceIds.uniqueItems, true);
});

test("provider outcomes distinguish reported, missing and malformed actual model identity", () => {
  assert.deepEqual(readProviderOutcome({ kind: "response", text: "{}", actualModel: "fixture/actual-v7" }),
    { kind: "response", text: "{}", actualModel: "fixture/actual-v7" });
  assert.deepEqual(readProviderOutcome({ kind: "response", text: "{}" }), { kind: "response", text: "{}", actualModel: null });
  assert.deepEqual(readProviderOutcome({ kind: "response", text: "{}", actualModel: "https://example.test/SECRET" }),
    { kind: "failure", reason: "malformed_response" });
  assert.deepEqual(readProviderOutcome({ kind: "failure", message: "PRIVATE ERROR" }), { kind: "failure", reason: "provider_failure" });
});

test("fallback is deterministic, localized and attributes only supported states in pinned order", () => {
  const fallback = buildFallback(snapshot);
  assert.deepEqual(buildFallback(snapshot), fallback);
  assert.deepEqual(fallback.sections.map(section => section.type), ["blockers", "next_steps", "done"]);
  assert.deepEqual(fallback.sections[1].claims, []);
  assert.deepEqual(fallback.sections[0].claims, [{ text: "Tarefa assinalada como bloqueada no quadro: «Migração de exemplo».", evidenceIds: ["task-3"] }]);
  assert.deepEqual(fallback.sections[2].claims, [{ text: "Tarefa assinalada como concluída no quadro: «Revisão do catálogo».", evidenceIds: ["task-1"] }]);
  assert.doesNotMatch(JSON.stringify(fallback), /paginação|task-2|80%/);
  const en = buildFallback({ ...snapshot, presentation: { ...snapshot.presentation, language: "en" } });
  assert.match(en.sections[2].claims[0].text, /^Task marked as complete on the board:/);
  assert.equal(validatePersistableCandidate(JSON.stringify(fallback), snapshot).outcome, "requires_semantic_review");
});

test("fallback remains bounded and refuses unsupported or persistence-incompatible evidence", () => {
  const tasks = Array.from({ length: 11 }, (_, i) => ({ evidenceId: `task-${i+1}`, title: "Fixture", status: "done" }));
  assert.equal(buildFallback({ ...snapshot, tasks }).sections[2].claims.length, 10);
  assert.equal(buildFallback({ ...snapshot, tasks: [snapshot.tasks[1]] }), null);
  assert.equal(buildFallback({ ...snapshot, presentation: { ...snapshot.presentation, sections: ["next_steps"] } }), null);
  assert.equal(buildFallback({ ...snapshot, tasks: [{ ...snapshot.tasks[0], title: "www.example.test" }] }), null);
});

test("candidate and evidence compatibility reject URLs, NUL, lone surrogates, blanks and excessive UTF-16 length", () => {
  const candidate = text => JSON.stringify({ sections: [
    { type: "blockers", claims: [] }, { type: "next_steps", claims: [] }, { type: "done", claims: [{ text, evidenceIds: ["task-1"] }] },
  ] });
  for (const text of ["Visit HTTPS://example.test", "Injected\0NUL", "\ud800", "\u0085\u00a0\ufeff"]) {
    assert.deepEqual(validatePersistableCandidate(candidate(text), snapshot), { outcome: "invalid", code: "invalid_schema" });
    assert.equal(compatibleEvidence([{ ...snapshot.tasks[0], title: text }]), false);
  }
  assert.equal(compatibleEvidence([{ ...snapshot.tasks[0], title: "📦".repeat(80) }]), true);
  assert.equal(compatibleEvidence([{ ...snapshot.tasks[0], title: "📦".repeat(81) }]), false);
  assert.equal(compatibleEvidence([snapshot.tasks[0], snapshot.tasks[0]]), false);
  assert.equal(validatePersistableCandidate(candidate("📦".repeat(300)), snapshot).outcome, "requires_semantic_review");
  assert.equal(validatePersistableCandidate(candidate("📦".repeat(301)), snapshot).code, "limit_exceeded");
});
