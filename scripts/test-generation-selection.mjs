import assert from "node:assert/strict";
import test from "node:test";
import { loadTypeScript, fakeDatabase } from "../tests/helpers/load-typescript.mjs";
import { getIsoWeekYear, findExistingWeekReport } from "../supabase/functions/_shared/idempotency.ts";
import * as githubSelector from "../supabase/functions/_shared/github-selector.ts";
import * as eligibility from "../supabase/functions/_shared/client-eligibility.ts";
import * as candidateProvenance from "../supabase/functions/_shared/candidate-provenance.ts";
import * as reportSelection from "../supabase/functions/_shared/report-selection.ts";
import { clock, windowEnd, windowStart, statusFieldId, secret, generationGitHub } from "../tests/fixtures/generation-github.mjs";
import { syntheticCandidate } from "../tests/fixtures/structured-candidate.mjs";

const agency = "agency-a";
const a = "d3100000-0000-4000-8000-000000000001";
const b = "d3100000-0000-4000-8000-000000000002";
const ids = [a, b];
const presentation = { language: "pt", tone: "casual", detail: "detailed", sections: ["next_steps", "done"] };
const boardId = "shared-board";
const ref = "latest_closed_week";
const version = id => "d3200000-0000-4000-8000-00000000000" + (id === a ? "1" : "2");
const nextVersion = "d3200000-0000-4000-8000-000000000003";
const template = "d3300000-0000-4000-8000-000000000001";
const dummy = "v1." + "0".repeat(64);
const revision = index => "d3400000-0000-4000-8000-00000000000" + index;
const requestPreview = (id = a) => ({ clientId: id, configVersionId: version(id), window: ref });
const requestCandidate = (id = a, digest = dummy) => ({
  client_id: id, config_version_id: version(id), window: ref, preview_fingerprint: digest,
});
const active = id => ({
  route: "active", agencyId: agency, clientId: id, boardId, versionId: version(id),
  templateVersionId: template, presentation, weeklyDay: 1, weeklyHourUtc: 9,
  selector: { boardId, fieldId: "client-field", optionId: id === a ? "opt-a" : "opt-b" },
  activeMappings: ids.map(clientId => ({
    agencyId: agency, clientId, boardId, fieldId: "client-field", optionId: clientId === a ? "opt-a" : "opt-b",
  })),
});
const legacy = id => ({ route: "legacy", agencyId: agency, clientId: id, boardId });
const settings = id => ({
  id, agency_id: agency, github_project_id: boardId, auto_send_enabled: false, email: "fixture@example.test",
  agencies: { github_integrations: { pat_token: "fixture-pat" } },
});

function setup(options = {}) {
  const scopeAgency = options.agencyId ?? agency;
  const scopedSettings = id => ({ ...settings(id), agency_id: scopeAgency });
  const captures = [];
  const writes = [];
  const targets = new Map();
  const reads = [];
  const observed = { legacyFetches: 0, legacyAI: 0, email: 0, resolutions: 0, git: 0 };
  const db = fakeDatabase(c => {
    if (c.table === "clients") {
      const id = c.filters.find(row => row[1] === "id")?.[2];
      if (id) return { data: options.deny ? null : scopedSettings(id) };
      return { data: ids.map(scopedSettings) };
    }
    if (c.table === "github_integrations") return { data: options.badIntegration ? null : { pat_token: "fixture-pat" } };
    if (c.table === "reports" && c.operation === "select") return { data: [] };
    if (c.table === "reports") return { data: { id: "legacy-report" } };
    return { data: [] };
  });
  db.rpc = async (name, args) => {
    assert.ok(ids.includes(args.p_client_id));
    if (name === "persist_report_revision") {
      writes.push(args);
      if (options.persist) return options.persist();
      const id = revision(writes.length);
      if (["requires_semantic_review", "fallback_requires_review"].includes(args.p_provenance.outcome)) targets.set(args.p_client_id, id);
      return { data: id };
    }
    assert.equal(args.p_agency_id, scopeAgency);
    if (name === "read_report_review_target") {
      reads.push(args);
      return options.lookup ?? { data: { currentRevisionId: targets.get(args.p_client_id) ?? null } };
    }
    assert.equal(name, "resolve_report_generation_context");
    observed.resolutions++;
    return options.resolve?.(args.p_client_id, observed.resolutions) ?? { data: active(args.p_client_id) };
  };
  const pipeline = loadTypeScript("supabase/functions/_shared/report-generation.ts", {
    "./github-selector.ts": githubSelector, "./client-eligibility.ts": eligibility, "./candidate-provenance.ts": candidateProvenance,
    "./report-selection.ts": reportSelection,
    "./crypto.ts": { decryptPat: async () => "fixture-pat" },
  });
  const deps = {
    "../_shared/cors.ts": { corsHeaders: {}, handleCors: () => null },
    "../_shared/supabaseClient.ts": { createAdminClient: () => db, createUserClient: () => db,
      getAuthenticatedUser: async req => req.headers.get("Authorization") === "Bearer fake-user" ? { id: "owner" } : null },
    "../_shared/github.ts": { fetchBoardTasks: async () => {
      observed.legacyFetches++;
      const task = { id: "legacy", title: "Legacy work", statusCategory: "done", labels: [] };
      return { all: [task], done: [task], inProgress: [], blocked: [] };
    }, GitHubRateLimitError: class extends Error {} },
    "../_shared/gemini.ts": { generateExecutiveReport: async () => {
      observed.legacyAI++;
      return { done: "Legacy work", blockers: "", next_steps: "", modelUsed: "simulated" };
    } },
    "../_shared/resend.ts": { sendReportEmail: async () => { observed.email++; throw Error("Unexpected delivery"); } },
    "../_shared/crypto.ts": { decryptPat: async () => "fixture-pat" },
    "../_shared/idempotency.ts": { getIsoWeekYear, findExistingWeekReport },
    "../_shared/report-generation.ts": pipeline,
  };
  const globals = { Deno: { serve: () => {}, env: { get: key =>
    key === "SCHEDULED_FUNCTION_SECRET" ? "scheduler-fixture" : key === "GEMINI_API_KEY" ? "fixture" : undefined } } };
  const runtime = options.disabled ? undefined : {
    now: options.now ?? clock,
    status: () => options.noStatus ? null : { statusFieldId },
    githubFetch: (url, init) => generationGitHub({
      fault: options.githubFault, empty: options.empty, titleA: options.titleA, cardA: options.cardA,
      transform: options.transform, observe: () => observed.git++,
    })(url, init),
    provider: { id: "synthetic", requestedModel: "fixture/requested", submit: async request => {
      captures.push(request);
      if (options.providerFails) throw Error(secret);
      return { kind: "response", text: (options.candidate ?? syntheticCandidate)(request.input), actualModel: "fixture/actual" };
    } },
  };
  const manual = loadTypeScript("supabase/functions/generate-report/index.ts", deps, globals).createManualHandler(runtime);
  const scheduled = loadTypeScript("supabase/functions/dispatch-scheduled-reports/index.ts", deps, globals).createScheduledHandler(runtime);
  const preview = loadTypeScript("supabase/functions/preview-report/index.ts", deps, globals).createPreviewHandler(runtime);
  const req = (handler, body, headers) => handler(new Request("http://fixture/", { method: "POST", headers, body: JSON.stringify(body) }));
  return {
    captures, reads, writes, observed, db,
    preview: (body = requestPreview(), headers = { Authorization: "Bearer fake-user" }) => req(preview, body, headers),
    manual: (body = requestCandidate(), headers = { Authorization: "Bearer fake-user" }) => req(manual, body, headers),
    scheduled: (body = {}, headers = { "X-Scheduled-Secret": "scheduler-fixture" }) => req(scheduled, body, headers),
  };
}

function assertNoSideEffects(h) {
  assert.equal(h.observed.legacyFetches, 0);
  assert.equal(h.observed.legacyAI, 0);
  assert.equal(h.observed.email, 0);
  assert.ok(h.db.calls.every(call => call.operation === "select" && !["portal_tokens", "delivery_logs", "reports"].includes(call.table)));
}

async function getPreview(h, id = a, overrides = {}) {
  const response = await h.preview({ ...requestPreview(id), ...overrides });
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  return result;
}

test("actual preview, manual and scheduled boundaries deliver equivalent scoped projections", async () => {
  const h = setup();
  const previews = [];
  for (const id of ids) {
    const preview = await getPreview(h, id);
    previews.push(preview);
    assert.equal(preview.outcome, "eligible");
    assert.equal(preview.configVersionId, version(id));
    assert.equal(preview.templateVersionId, template);
    assert.equal(preview.eligibleTaskCount, 1);
    assert.match(preview.previewFingerprint, /^v1\.[a-f0-9]{64}$/);
    assert.doesNotMatch(JSON.stringify(preview), /SENTINEL|CARD_|agency-a|shared-board|opt-|fixture-pat|activeMappings|https:/);
  }
  assert.equal(h.reads.length + h.writes.length + h.captures.length, 0, "preview never touches persistence or the provider");
  const manual = await h.manual(requestCandidate(a, previews[0].previewFingerprint));
  assert.equal(manual.status, 200);
  assert.deepEqual(await manual.json(), { status: "requires_semantic_review", revision_id: revision(1) });
  const response = await h.scheduled();
  const result = await response.json();
  assert.deepEqual(result.details, [{ client_id: b, status: "requires_semantic_review", revision_id: revision(2) }]);
  assert.deepEqual(result.errors, [{ client_id: a, error: "review_target_exists" }]);
  assert.equal(result.drafts_created, 0);
  for (const [index, title] of ["Client A work", "Client B work"].entries()) {
    assert.deepEqual(JSON.parse(h.captures[index].input), {
      window: { start: windowStart, end: windowEnd }, presentation,
      tasks: [{ evidenceId: "task-1", title, status: "done" }],
    });
    assert.deepEqual(h.writes[index].p_evidence, previews[index].tasks);
    assert.equal(h.writes[index].p_expected_revision_id, null);
    assert.equal(h.writes[index].p_provenance.actualModel, "fixture/actual");
    assert.equal(h.writes[index].p_provenance.promptVersion, h.captures[index].version);
    assert.equal(h.writes[index].p_provenance.previewFingerprint, index ? undefined : previews[index].previewFingerprint);
    assert.doesNotMatch(h.captures[index].input, /SENTINEL|CARD_|agency-a|shared-board|opt-|fixture-pat|https:/);
  }
  assertNoSideEffects(h);
});

for (const [label, candidate, code] of [
  ["malformed provider JSON", () => "{" + secret, "invalid_schema"],
  ["forged provider authority", input => JSON.stringify({ ...JSON.parse(syntheticCandidate(input)), modelId: secret }), "invalid_schema"],
  ["absent references", input => syntheticCandidate(input).replace('"evidenceIds":["task-1"]', '"evidenceIds":[]'), "missing_evidence"],
  ["evidence outside the selected snapshot", input => syntheticCandidate(input).replace("task-1", "task-2"), "unknown_evidence"],
]) {
  test(`actual isolated handlers use safe fallback after ${label}`, async () => {
    const h = setup({ candidate });
    const preview = await getPreview(h);
    const response = await h.manual(requestCandidate(a, preview.previewFingerprint));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "fallback_requires_review", revision_id: revision(1) });
    const scheduled = await (await h.scheduled()).json();
    assert.equal(scheduled.drafts_created, 0);
    assert.equal(scheduled.auto_sent, 0);
    assert.deepEqual(scheduled.errors, [{ client_id: a, error: "review_target_exists" }]);
    assert.doesNotMatch(JSON.stringify(scheduled), /SENTINEL|task-2|80%/);
    assert.equal(h.captures.length, 2);
    assert.ok(h.writes.every(write => write.p_provenance.diagnostics[0] === code && write.p_provenance.fallbackReason === "invalid_candidate"));
    assert.doesNotMatch(JSON.stringify(h.writes), /SENTINEL|task-2|80%/);
    assertNoSideEffects(h);
  });
}

test("manual Auth and RLS denial and scheduler authentication precede privileged reads", async () => {
  const h = setup({ deny: true });
  assert.equal((await h.preview(undefined, {})).status, 401);
  const denied = await h.preview();
  assert.equal(denied.status, 404);
  assert.equal(denied.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await denied.json(), { code: "not_found" });
  assert.equal((await h.manual(undefined, { "X-Scheduled-Secret": "scheduler-fixture" })).status, 401);
  assert.equal((await h.manual()).status, 404);
  assert.equal((await h.scheduled(undefined, { "X-Scheduled-Secret": "wrong" })).status, 403);
  assert.equal(h.observed.resolutions, 0);
  assertNoSideEffects(h);
});

test("default-disabled handlers ignore public activation claims and return no private context", async () => {
  const h = setup({ disabled: true });
  const forged = { enabled: true, agency_id: "agency-forged", selector: { fieldId: "forged" }, versionId: "forged" };
  const response = await h.manual({ client_id: a, ...forged });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, "rollout_disabled");
  const result = await (await h.scheduled(forged)).json();
  assert.ok(result.errors.every(row => row.error === "rollout_disabled"));
  assert.deepEqual(await (await h.preview()).json(), { code: "rollout_disabled" });
  assert.equal(h.captures.length, 0);
  assert.equal(h.observed.git, 0);
  assertNoSideEffects(h);
});

for (const [name, options, code] of [
  ["missing active binding", { resolve: id => ({ data: { ...legacy(id), route: "managed_unassigned" } }) }, "managed_assignment_required"],
  ["incompatible board", { resolve: id => ({ data: { ...legacy(id), route: "assignment_mismatch" } }) }, "assignment_mismatch"],
  ["failed database read", { resolve: () => ({ error: { message: secret } }) }, "routing_unavailable"],
  ["missing status mapping", { noStatus: true }, "status_unavailable"],
  ["missing status metadata", { githubFault: "status" }, "status_unavailable"],
  ["invalid integration", { badIntegration: true }, "integration_unavailable"],
  ["incomplete board", { githubFault: "partial" }, "retrieval_failed"],
  ["unknown mapping option", { githubFault: "selector" }, "selection_invalid"],
]) {
  test(name + " is safe on the preview and generation boundaries", async () => {
    const h = setup(options);
    assert.deepEqual(await (await h.preview()).json(), { code });
    const manual = await (await h.manual()).json();
    const scheduled = await (await h.scheduled()).json();
    assert.equal(manual.code, code);
    assert.equal(scheduled.errors.length, 2);
    assert.ok(scheduled.errors.every(row => row.error === code));
    assert.doesNotMatch(JSON.stringify({ manual, scheduled }), /SENTINEL|fixture-pat|activeMappings/);
    assert.equal(h.captures.length, 0);
    assertNoSideEffects(h);
  });
}

for (const [label, lookup, code, status] of [
  ["changed context during lookup", { error: { code: "40001", message: secret } }, "assignment_changed", 409],
  ["read failure", { error: { code: "XX000", message: secret } }, "persistence_read_failed", 503],
  ["inconsistent lookup response", { data: { currentRevisionId: secret } }, "persistence_context_unavailable", 503],
  ["existing review target", { data: { currentRevisionId: revision(1) } }, "review_target_exists", 409],
]) {
  test(`pre-provider review lookup fails closed for ${label}`, async () => {
    const h = setup({ lookup });
    const preview = await getPreview(h);
    const response = await h.manual(requestCandidate(a, preview.previewFingerprint));
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { code, error: code });
    assert.equal(h.reads.length, 1);
    assert.equal(h.captures.length + h.writes.length, 0);
    assertNoSideEffects(h);
  });
}

for (const [label, persist, code, status] of [
  ["bad references", () => ({ error: { code: "23503", message: secret } }), "persistence_constraint", 422],
  ["known database failure", () => ({ error: { code: "XX000", message: secret } }), "persistence_failed", 503],
  ["lost database response", () => { throw Error(secret); }, "persistence_uncertain", 503],
  ["inconsistent acknowledgement", () => ({ data: secret }), "persistence_uncertain", 503],
]) {
  test(`persistence reports ${label} without replaying the call`, async () => {
    const h = setup({ persist });
    const preview = await getPreview(h);
    const response = await h.manual(requestCandidate(a, preview.previewFingerprint));
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { code, error: code });
    assert.equal(h.captures.length, 1);
    assert.equal(h.reads.length, 1);
    assert.equal(h.writes.length, 1);
    assertNoSideEffects(h);
  });
}

test("an empty selection does not call the model", async () => {
  const h = setup({ empty: true });
  const preview = await getPreview(h);
  assert.equal(preview.outcome, "empty");
  assert.equal(preview.eligibleTaskCount, 0);
  assert.deepEqual(preview.tasks, []);
  assert.equal((await (await h.manual(requestCandidate(a, preview.previewFingerprint))).json()).status, "empty");
  assert.ok((await (await h.scheduled()).json()).details.every(row => row.status === "empty"));
  assert.equal(h.captures.length, 0);
  assertNoSideEffects(h);
});

test("active changes after retrieval prevent model input", async () => {
  const h = setup({ resolve: (id, index) => ({ data: { ...active(id), versionId: index % 2 ? version(id) : nextVersion } }) });
  assert.deepEqual(await (await h.preview()).json(), { code: "assignment_changed" });
  assert.equal((await (await h.manual()).json()).code, "assignment_changed");
  assert.ok((await (await h.scheduled()).json()).errors.every(row => row.error === "assignment_changed"));
  assert.equal(h.captures.length, 0);
  assertNoSideEffects(h);
});

test("preview rejects unsupported windows, stale revisions and forged or malformed inputs before GitHub access", async () => {
  const h = setup();
  for (const body of [null, [], { ...requestPreview(), clientId: "bad" }, { ...requestPreview(), configVersionId: 7 },
    ...["agencyId", "boardId", "selector", "credentials", "rollout", "previewFingerprint"].map(key => ({ ...requestPreview(), [key]: true }))]) {
    assert.deepEqual(await (await h.preview(body)).json(), { code: "invalid_request" });
  }
  assert.deepEqual(await (await h.preview({ ...requestPreview(), window: "arbitrary" })).json(), { code: "invalid_window" });
  assert.deepEqual(await (await h.preview({ ...requestPreview(), configVersionId: nextVersion })).json(), { code: "config_stale" });
  assert.equal(h.observed.resolutions, 1);
  assert.equal(h.observed.git, 0);
  assert.equal(h.captures.length, 0);
  assertNoSideEffects(h);
});

test("missing and ambiguous item assignments contribute only aggregate exclusions", async () => {
  const h = setup({ transform: rows => {
    const [missing, ambiguous] = rows;
    missing.fieldValues.nodes.shift();
    missing.fieldValues.totalCount--;
    ambiguous.fieldValues.nodes.push({ ...ambiguous.fieldValues.nodes[0], id: "second-assignment" });
    ambiguous.fieldValues.totalCount++;
    missing.content.title = ambiguous.content.title = secret;
    return rows;
  } });
  const preview = await getPreview(h);
  assert.equal(preview.outcome, "empty");
  assert.deepEqual(preview.tasks, []);
  assert.deepEqual(preview.exclusions, { missing_assignment: 1, ambiguous_assignment: 1, unknown_assignment_option: 0,
    unsupported_item_type: 0, invalid_activity: 0, out_of_period: 1, invalid_item_data: 0 });
  assert.doesNotMatch(JSON.stringify(preview), /SENTINEL|CARD_|second-assignment/);
  assertNoSideEffects(h);
});

test("canonical preview is deterministic when board order and stripped links vary", async () => {
  const options = {};
  const h = setup(options);
  const initial = await getPreview(h);
  options.transform = rows => rows.reverse();
  options.titleA = "Client A work https://internal.example/another-path";
  assert.deepEqual(await getPreview(h), initial);
  assertNoSideEffects(h);
});

for (const [label, change, empty] of [
  ["minimized evidence content", ({ options }) => { options.titleA = "Changed title"; }],
  ["evidence identity with identical content", ({ options }) => { options.cardA = "NEW_CARD"; }],
  ["template revision", ({ context }) => { context.templateVersionId = nextVersion; }],
  ["configuration revision", ({ context }) => { context.versionId = nextVersion; }],
  ["reporting window", state => { state.now = new Date("2026-12-21T09:34:12Z"); }, true],
  ["selector identity", ({ context }) => {
    context.selector.optionId = "opt-b";
    context.activeMappings[0].optionId = "opt-b";
    context.activeMappings[1].optionId = "opt-a";
  }, true],
]) {
  test(`changed ${label} invalidates the fingerprint before provider access`, async () => {
    const context = active(a);
    const state = { context, now: clock(), options: { empty, now: () => state.now, resolve: () => ({ data: context }) } };
    const h = setup(state.options);
    const first = await getPreview(h);
    change(state);
    if (context.versionId !== version(a)) {
      const count = h.observed.git;
      assert.equal((await (await h.manual(requestCandidate(a, first.previewFingerprint))).json()).code, "config_stale");
      assert.equal(h.observed.git, count);
    }
    const fresh = await getPreview(h, a, { configVersionId: context.versionId });
    assert.notEqual(fresh.previewFingerprint, first.previewFingerprint);
    const stale = await h.manual({ ...requestCandidate(a, first.previewFingerprint), config_version_id: context.versionId });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).code, "preview_stale");
    assert.equal(h.captures.length, 0);
    assertNoSideEffects(h);
  });
}

test("fingerprints cannot be reused across clients or across otherwise identical agencies", async () => {
  const first = setup({ empty: true });
  const preview = await getPreview(first);
  assert.equal((await (await first.manual(requestCandidate(b, preview.previewFingerprint))).json()).code, "preview_stale");
  const agencyId = "agency-b";
  const context = active(a);
  context.agencyId = agencyId;
  for (const mapping of context.activeMappings) mapping.agencyId = agencyId;
  const sibling = setup({ agencyId, empty: true, resolve: () => ({ data: context }) });
  assert.equal((await (await sibling.manual(requestCandidate(a, preview.previewFingerprint))).json()).code, "preview_stale");
  for (const h of [first, sibling]) {
    assert.equal(h.captures.length, 0);
    assertNoSideEffects(h);
  }
});

test("forged scope, revision and period are rejected and schedule follows the pinned slot", async () => {
  const h = setup();
  for (const tampered of [{ agency_id: "forged" }, { selector: {} }, { version_id: "forged" }, { period_days: -1 }, { period_days: "7" }]) {
    assert.equal((await (await h.manual({ ...requestCandidate(), ...tampered })).json()).code, "invalid_request");
  }
  const result = await (await h.scheduled({ target_day: 1, target_hour_utc: 9, version_id: "forged" })).json();
  assert.ok(result.errors.every(row => row.error === "invalid_request"));
  const notDue = setup({ now: () => new Date("2026-12-14T10:01:00Z") });
  assert.ok((await (await notDue.scheduled()).json()).details.every(row => row.status === "not_due"));
  assert.equal(h.captures.length + notDue.captures.length, 0);
  assertNoSideEffects(h);
  assertNoSideEffects(notDue);
});

test("legacy and saved intent on ungoverned boards use existing draft paths", async () => {
  for (const route of ["legacy", "saved_intent"]) {
    const h = setup({ resolve: id => ({ data: { ...legacy(id), route } }) });
    assert.deepEqual(await (await h.preview()).json(), { code: "managed_assignment_required" });
    assert.equal((await (await h.manual(requestCandidate())).json()).code, "managed_assignment_required");
    assert.equal((await h.manual({ client_id: a, period_days: 7 })).status, 201);
    assert.equal((await (await h.scheduled()).json()).drafts_created, 2);
    assert.equal(h.observed.legacyFetches, 3);
    assert.equal(h.observed.legacyAI, 3);
    assert.equal(h.observed.email, 0);
    assert.equal(h.captures.length, 0);
  }
});

test("a board that becomes managed during a legacy fetch does not reach the legacy model", async () => {
  const h = setup({ resolve: (id, index) => ({ data: { ...legacy(id),
    route: index % 2 ? "legacy" : "managed_unassigned" } }) });
  assert.equal((await (await h.manual({ client_id: a, period_days: 7 })).json()).code, "assignment_changed");
  assert.ok((await (await h.scheduled()).json()).errors.every(row => row.error === "assignment_changed"));
  assert.equal(h.observed.legacyFetches, 3);
  assert.equal(h.observed.legacyAI, 0);
  assert.equal(h.observed.email, 0);
});
