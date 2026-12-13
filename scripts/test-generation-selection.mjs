import assert from "node:assert/strict";
import test from "node:test";
import { loadTypeScript, fakeDatabase } from "../tests/helpers/load-typescript.mjs";
import { getIsoWeekYear, findExistingWeekReport } from "../supabase/functions/_shared/idempotency.ts";
import * as githubSelector from "../supabase/functions/_shared/github-selector.ts";
import * as eligibility from "../supabase/functions/_shared/client-eligibility.ts";
import { clock, windowEnd, windowStart, statusFieldId, secret, generationGitHub } from "../tests/fixtures/generation-github.mjs";

const agency = "agency-a";
const a = "client-a";
const b = "client-b";
const ids = [a, b];
const presentation = { language: "pt", tone: "casual", detail: "detailed", sections: ["next_steps", "done"] };
const boardId = "shared-board";
const active = id => ({
  route: "active", agencyId: agency, clientId: id, boardId, versionId: "revision-" + id,
  templateVersionId: "template-v1", presentation, weeklyDay: 1, weeklyHourUtc: 9,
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
  const captures = [];
  const observed = { legacyFetches: 0, legacyAI: 0, email: 0, resolutions: 0, git: 0 };
  const db = fakeDatabase(c => {
    if (c.table === "clients") {
      const id = c.filters.find(row => row[1] === "id")?.[2];
      if (id) return { data: options.deny ? null : settings(id) };
      return { data: ids.map(settings) };
    }
    if (c.table === "github_integrations") return { data: options.badIntegration ? null : { pat_token: "fixture-pat" } };
    if (c.table === "reports" && c.operation === "select") return { data: [] };
    if (c.table === "reports") return { data: { id: "legacy-report" } };
    return { data: [] };
  });
  db.rpc = (name, args) => {
    assert.equal(name, "resolve_report_generation_context");
    assert.equal(args.p_agency_id, agency);
    assert.ok(ids.includes(args.p_client_id));
    observed.resolutions++;
    return Promise.resolve(options.resolve?.(args.p_client_id, observed.resolutions) ?? { data: active(args.p_client_id) });
  };
  const pipeline = loadTypeScript("supabase/functions/_shared/report-generation.ts", {
    "./github-selector.ts": githubSelector, "./client-eligibility.ts": eligibility,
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
    githubFetch: generationGitHub({ fault: options.githubFault, empty: options.empty, observe: () => observed.git++ }),
    submit: async json => {
      captures.push(json);
      if (options.providerFails) throw Error(secret);
    },
  };
  const manual = loadTypeScript("supabase/functions/generate-report/index.ts", deps, globals).createManualHandler(runtime);
  const scheduled = loadTypeScript("supabase/functions/dispatch-scheduled-reports/index.ts", deps, globals).createScheduledHandler(runtime);
  const req = (handler, body, headers) => handler(new Request("http://fixture/", { method: "POST", headers, body: JSON.stringify(body) }));
  return {
    captures, observed, db,
    manual: (body = { client_id: a }, headers = { Authorization: "Bearer fake-user" }) => req(manual, body, headers),
    scheduled: (body = {}, headers = { "X-Scheduled-Secret": "scheduler-fixture" }) => req(scheduled, body, headers),
  };
}

function assertNoSideEffects(h) {
  assert.equal(h.observed.legacyFetches, 0);
  assert.equal(h.observed.legacyAI, 0);
  assert.equal(h.observed.email, 0);
  assert.ok(h.db.calls.every(call => call.operation === "select" && !["portal_tokens", "delivery_logs", "reports"].includes(call.table)));
}

test("actual handlers deliver equal scoped serialized payloads for both clients", async () => {
  const h = setup();
  for (const id of ids) {
    const response = await h.manual({ client_id: id, period_days: 7 });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, "candidate_ready");
  }
  const response = await h.scheduled();
  const result = await response.json();
  assert.deepEqual(result.details, ids.map(client_id => ({ client_id, status: "candidate_ready" })));
  assert.equal(result.drafts_created, 0);
  assert.deepEqual(h.captures.slice(0, 2), h.captures.slice(2));
  for (const [index, title] of ["Client A work", "Client B work"].entries()) {
    assert.deepEqual(JSON.parse(h.captures[index]), {
      window: { start: windowStart, end: windowEnd }, presentation,
      tasks: [{ evidenceId: "task-1", title, status: "done" }],
    });
    assert.doesNotMatch(h.captures[index], /SENTINEL|CARD_|agency-a|shared-board|opt-|fixture-pat|https:/);
  }
  assertNoSideEffects(h);
});

test("manual Auth and RLS denial and scheduler authentication precede privileged reads", async () => {
  const h = setup({ deny: true });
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
  assert.equal(h.captures.length, 0);
  assert.equal(h.observed.git, 0);
  assertNoSideEffects(h);
});

for (const [name, options, code] of [
  ["missing active binding", { resolve: id => ({ data: { ...legacy(id), route: "managed_unassigned" } }) }, "managed_assignment_required"],
  ["incompatible board", { resolve: id => ({ data: { ...legacy(id), route: "assignment_mismatch" } }) }, "assignment_mismatch"],
  ["failed database read", { resolve: () => ({ error: { message: secret } }) }, "routing_unavailable"],
  ["missing status mapping", { noStatus: true }, "status_unavailable"],
  ["invalid integration", { badIntegration: true }, "integration_unavailable"],
  ["incomplete board", { githubFault: "partial" }, "retrieval_failed"],
  ["unknown mapping option", { githubFault: "selector" }, "selection_invalid"],
  ["provider failure", { providerFails: true }, "provider_failed"],
]) {
  test(name + " is safe on both handlers", async () => {
    const h = setup(options);
    const manual = await (await h.manual()).json();
    const scheduled = await (await h.scheduled()).json();
    assert.equal(manual.code, code);
    assert.equal(scheduled.errors.length, 2);
    assert.ok(scheduled.errors.every(row => row.error === code));
    assert.doesNotMatch(JSON.stringify({ manual, scheduled }), /SENTINEL|fixture-pat|activeMappings/);
    if (!options.providerFails) assert.equal(h.captures.length, 0);
    assertNoSideEffects(h);
  });
}

test("an empty selection does not call the model", async () => {
  const h = setup({ empty: true });
  assert.equal((await (await h.manual()).json()).status, "empty");
  assert.ok((await (await h.scheduled()).json()).details.every(row => row.status === "empty"));
  assert.equal(h.captures.length, 0);
  assertNoSideEffects(h);
});

test("active changes after retrieval prevent model input", async () => {
  const h = setup({ resolve: (id, index) => ({ data: { ...active(id), versionId: index % 2 ? "before" : "after" } }) });
  assert.equal((await (await h.manual()).json()).code, "assignment_changed");
  assert.ok((await (await h.scheduled()).json()).errors.every(row => row.error === "assignment_changed"));
  assert.equal(h.captures.length, 0);
  assertNoSideEffects(h);
});

test("forged scope, revision and period are rejected and schedule follows the pinned slot", async () => {
  const h = setup();
  for (const tampered of [{ agency_id: "forged" }, { selector: {} }, { version_id: "forged" }, { period_days: -1 }, { period_days: "7" }]) {
    assert.equal((await (await h.manual({ client_id: a, ...tampered })).json()).code, "invalid_request");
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
    assert.equal((await h.manual()).status, 201);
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
  assert.equal((await (await h.manual()).json()).code, "assignment_changed");
  assert.ok((await (await h.scheduled()).json()).errors.every(row => row.error === "assignment_changed"));
  assert.equal(h.observed.legacyFetches, 3);
  assert.equal(h.observed.legacyAI, 0);
  assert.equal(h.observed.email, 0);
});
