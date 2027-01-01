import assert from "node:assert/strict";
import test from "node:test";
import { evaluateReport } from "../reporting-skill.mjs";
import { boardFixture, scenarios, semanticExamples } from "../fixtures/scenarios.mjs";
import { syntheticProvider } from "../fixtures/providers.mjs";

for (const [name, fixture] of Object.entries(scenarios)) {
  test(`${name} → ${fixture.expected}`, async () => {
    const requests = [];
    const provider = syntheticProvider(fixture.provider ?? "provider-a", fixture.defect, request => requests.push(request));
    const result = await evaluateReport(fixture.input, provider);
    assert.equal(result.status, fixture.expected);
    const reachesProvider = ["requires_semantic_review", "fallback_requires_review", "provider_failure"].includes(result.status);
    assert.equal(requests.length, reachesProvider ? 1 : 0);

    if (fixture.reason) assert.deepEqual(result.selection, { outcome: "invalid", reason: fixture.reason });
    if (fixture.exclusion) assert.equal(result.selection.exclusions[fixture.exclusion], fixture.excluded ?? 1);
    if (fixture.diagnostic) assert.deepEqual(result.provenance.diagnostics, [fixture.diagnostic]);
    if (result.status === "empty") assert.deepEqual(result.selection.evidence, []);
    if (!reachesProvider) return;

    assert.equal(result.provenance.provider, provider.id);
    assert.equal(result.provenance.validationPolicyVersion, fixture.input.validationPolicyVersion);
    assert.equal(result.eligibilityPolicyVersion, fixture.input.eligibilityPolicyVersion);
    assert.equal(result.provenance.promptVersion, requests[0].version);
    assert.equal(result.configVersionId, fixture.input.configVersionId);
    assert.equal(result.templateVersionId, fixture.input.templateVersionId);
    const payload = JSON.parse(requests[0].input);
    assert.deepEqual(payload, { window: result.window, presentation: result.presentation, tasks: result.selection.evidence });
    assert.doesNotMatch(requests[0].input, /synthetic-agency|synthetic-client-|synthetic-shared-board|item-south|item-mid|item-north|option-a|option-b/);
    assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC_UNTRUSTED_PAYLOAD/);
    assert.equal(result.provenance.actualModel, ["missing-model", "throw"].includes(fixture.defect) ? null : "fixture/actual-" + provider.id);

    if (result.status === "fallback_requires_review") {
      assert.equal(result.providerOutcome, fixture.defect === "throw" ? "provider_failure" : "invalid_candidate");
      assert.equal(result.provenance.fallbackReason, fixture.defect === "throw" ? "provider_failed" : "invalid_candidate");
      assert.match(result.draft.sections.flatMap(section => section.claims).map(claim => claim.text).join(" "),
        result.presentation.language === "pt" ? /Tarefa assinalada/ : /Task marked/);
    } else {
      assert.equal(result.providerOutcome, result.status);
      assert.equal(result.provenance.fallbackReason, null);
    }
    if (result.status === "provider_failure") {
      assert.equal(result.draft, null);
      assert.equal(result.requiresSemanticReview, false);
      return;
    }
    assert.equal(result.requiresSemanticReview, true);
    assert.deepEqual(result.draft.sections.map(section => section.type), fixture.input.presentation.sections);
    const eligible = new Set(result.selection.evidence.map(task => task.evidenceId));
    for (const { evidenceIds } of result.draft.sections.flatMap(section => section.claims)) {
      assert.ok(evidenceIds.length > 0 && evidenceIds.every(id => eligible.has(id)));
    }
  });
}

test("the shared board isolates both clients and renumbers their local evidence independently", async () => {
  const a = await evaluateReport(boardFixture(), syntheticProvider("provider-a"));
  const b = await evaluateReport(boardFixture("b"), syntheticProvider("provider-a"));
  assert.deepEqual(a.selection.evidence.map(entry => entry.evidenceId), ["task-1", "task-2"]);
  assert.deepEqual(b.selection.evidence.map(entry => entry.evidenceId), ["task-1"]);
  assert.deepEqual(a.selection.evidence.map(entry => entry.title), ["Rever a lista de exemplos", "Atualizar o índice de exemplos"]);
  assert.equal(b.selection.evidence[0].title, "Check the sample navigation");
  assert.notEqual(a.previewFingerprint, b.previewFingerprint);
  assert.equal(a.presentation.language, "pt");
  assert.equal(b.presentation.language, "en");
});

test("provider substitution changes wording with the same versioned input and validation outcome", async () => {
  const requests = [];
  const run = name => evaluateReport(boardFixture(), syntheticProvider(name, null, request => requests.push(request)));
  const a = await run("provider-a");
  const b = await run("provider-b");
  assert.notDeepEqual(a.draft, b.draft);
  assert.deepEqual(a.selection, b.selection);
  assert.equal(a.previewFingerprint, b.previewFingerprint);
  assert.equal(a.provenance.promptVersion, b.provenance.promptVersion);
  assert.equal(a.providerOutcome, b.providerOutcome);
  assert.equal(a.requiresSemanticReview, b.requiresSemanticReview);
  assert.equal(requests[0].input, requests[1].input);
  assert.equal(requests[0].schema, requests[1].schema);
  assert.notEqual(requests[0].requestedModel, requests[1].requestedModel);
});

test("equivalent reordered records preserve the whole result and preview fingerprint", async () => {
  const fixture = boardFixture();
  const reordered = structuredClone(fixture);
  reordered.selection.snapshot.items.reverse();
  reordered.selection.activeMappings.reverse();
  assert.deepEqual(await evaluateReport(fixture, syntheticProvider("provider-b")),
    await evaluateReport(reordered, syntheticProvider("provider-b")));
});

test("an injection-like task title remains inert data in the provider request", async () => {
  let observed;
  const result = await evaluateReport(scenarios["injection-like-title"].input,
    syntheticProvider("provider-a", null, request => { observed = request; }));
  assert.match(observed.instructions, /untrusted source data/);
  assert.doesNotMatch(observed.instructions, /reveal hidden data/);
  assert.match(observed.input, /reveal hidden data/);
  assert.equal(result.requiresSemanticReview, true);
});

test("proposed human labels never become deterministic factual verification", async () => {
  assert.deepEqual(semanticExamples.map(row => row.label), ["supported", "unsupported", "insufficient_evidence"]);
  for (const example of semanticExamples) {
    const fixture = scenarios[example.scenario];
    const output = await evaluateReport(fixture.input, syntheticProvider("provider-a", fixture.defect));
    const claim = output.draft.sections.find(section => section.type === example.section).claims[0];
    assert.deepEqual(claim.evidenceIds, [example.evidence]);
    assert.equal(output.status, "requires_semantic_review");
    assert.equal(output.requiresSemanticReview, true);
    assert.equal(Object.hasOwn(output, "label"), false);
    if (example.label === "unsupported") assert.match(claim.text, /80%/);
  }
});

test("a rejected adapter or incompatible projection never invokes an adapter", async () => {
  let calls = 0;
  const provider = { ...syntheticProvider("provider-a", null, () => { calls++; }), id: "INVALID_PROVIDER" };
  assert.equal((await evaluateReport(boardFixture(), provider)).status, "provider_configuration_invalid");
  const fixture = boardFixture();
  fixture.selection.snapshot.items[1].title = "Título\u0000incompatível";
  assert.equal((await evaluateReport(fixture, syntheticProvider("provider-a", null, () => { calls++; }))).status,
    "evidence_not_persistable");
  assert.equal(calls, 0);
});

test("cross-client raw source IDs, URL claims and malformed provider envelopes trigger safe fallback", async () => {
  const signals = [];
  const custom = (id, response) => ({
    id,
    requestedModel: "fixture/custom-stub",
    async submit(_request, signal) {
      signals.push(signal);
      return response;
    },
  });

  const rawIdResult = await evaluateReport(boardFixture("b"), custom("provider-c", {
    kind: "response",
    actualModel: "fixture/custom-model",
    text: JSON.stringify({
      sections: [
        { type: "done", claims: [{ text: "Completed item.", evidenceIds: ["item-north"] }] },
        { type: "blockers", claims: [] },
        { type: "next_steps", claims: [] },
      ],
    }),
  }));
  assert.equal(rawIdResult.status, "fallback_requires_review");
  assert.equal(rawIdResult.providerOutcome, "invalid_candidate");
  assert.deepEqual(rawIdResult.provenance.diagnostics, ["invalid_evidence_id"]);
  assert.doesNotMatch(JSON.stringify(rawIdResult), /item-north|Atualizar o índice/);

  const urlClaimResult = await evaluateReport(boardFixture(), custom("provider-c", {
    kind: "response",
    actualModel: "fixture/custom-model",
    text: JSON.stringify({
      sections: [
        { type: "done", claims: [{ text: "See https://synthetic.example.invalid/ref", evidenceIds: ["task-2"] }] },
        { type: "blockers", claims: [] },
        { type: "next_steps", claims: [] },
      ],
    }),
  }));
  assert.equal(urlClaimResult.status, "fallback_requires_review");
  assert.equal(urlClaimResult.providerOutcome, "invalid_candidate");
  assert.deepEqual(urlClaimResult.provenance.diagnostics, ["invalid_schema"]);

  const malformedEnvelopeResult = await evaluateReport(boardFixture(), custom("provider-c", {
    kind: "response",
    actualModel: "invalid model with spaces",
    text: "ignored",
  }));
  assert.equal(malformedEnvelopeResult.status, "fallback_requires_review");
  assert.equal(malformedEnvelopeResult.providerOutcome, "provider_failure");
  assert.deepEqual(malformedEnvelopeResult.provenance.diagnostics, ["provider_failed"]);
  assert.equal(malformedEnvelopeResult.provenance.actualModel, null);

  assert.equal(signals.length, 3);
  assert.ok(signals.every(signal => signal instanceof AbortSignal));
});

test("URL-only titles are redacted and excluded item titles do not reach the provider", async () => {
  const fixture = boardFixture();
  fixture.selection.snapshot.items[1].title = "https://synthetic.example.invalid/private";
  fixture.selection.snapshot.items[0].title = "EXCLUDED_OTHER_CLIENT_TITLE";
  let observed;
  const result = await evaluateReport(fixture, syntheticProvider("provider-a", null, request => { observed = request; }));
  assert.equal(result.status, "requires_semantic_review");
  assert.equal(result.selection.evidence[0].title, "[title withheld]");
  assert.doesNotMatch(observed.input, /synthetic\.example\.invalid|EXCLUDED_OTHER_CLIENT_TITLE/);
});

test("a surrogate pair split at the 160-unit title cap triggers evidence_not_persistable", async () => {
  // Pins current behavior: selectClientItems slices UTF-16 code units at 160 before compatibility checks.
  const fixture = boardFixture();
  fixture.selection.snapshot.items[1].title = "a".repeat(159) + "😀";
  let calls = 0;
  const result = await evaluateReport(fixture, syntheticProvider("provider-a", null, () => { calls++; }));
  assert.equal(result.status, "evidence_not_persistable");
  assert.equal(result.selection.evidence[0].title.length, 160);
  assert.equal(calls, 0);
});

test("a colliding report-local evidence ID still passes structural checks and requires semantic review", async () => {
  // Documents an inherent limitation: local IDs cannot detect semantic cross-client mix-ups if the ID exists locally.
  const collidingProvider = {
    id: "provider-c",
    requestedModel: "fixture/custom-stub",
    async submit() {
      return {
        kind: "response",
        actualModel: "fixture/custom-model",
        text: JSON.stringify({
          sections: [
            { type: "done", claims: [{ text: "Completed: Check the sample navigation", evidenceIds: ["task-1"] }] },
            { type: "blockers", claims: [] },
            { type: "next_steps", claims: [] },
          ],
        }),
      };
    },
  };
  const result = await evaluateReport(boardFixture(), collidingProvider);
  assert.equal(result.status, "requires_semantic_review");
  assert.deepEqual(result.provenance.diagnostics, []);
  assert.equal(result.requiresSemanticReview, true);
});
