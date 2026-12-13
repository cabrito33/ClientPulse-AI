import { deepStrictEqual, match, strictEqual } from "node:assert";
import { generationGitHub, statusFieldId } from "../../tests/fixtures/generation-github.mjs";
import type { CandidateRuntime, previewReportSelection } from "../functions/_shared/report-generation.ts";
import { syntheticCandidate } from "../../tests/fixtures/structured-candidate.mjs";

const [statusFile, authFile, phase, scratch] = Deno.args;
const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = JSON.parse(await Deno.readTextFile(statusFile));
strictEqual(API_URL, "http://127.0.0.1:54321");
if (!ANON_KEY || !SERVICE_ROLE_KEY) throw new Error("Missing isolated stack credentials");

async function createSignedInFixture() {
  const email = crypto.randomUUID() + "@example.test";
  const password = crypto.randomUUID() + "!Aa1";
  const created = await fetch(API_URL + "/auth/v1/admin/users", {
    method: "POST",
    headers: { apikey: SERVICE_ROLE_KEY, Authorization: "Bearer " + SERVICE_ROLE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  strictEqual(created.ok, true, "create synthetic Auth user");
  const user = await created.json();
  const response = await fetch(API_URL + "/auth/v1/token?grant_type=password", {
    method: "POST",
    headers: { apikey: ANON_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  strictEqual(response.ok, true, "real synthetic Auth sign-in");
  const session = await response.json();
  strictEqual(session.user.id, user.id);
  strictEqual(typeof session.access_token, "string");
  return { id: user.id as string, token: session.access_token as string };
}

if (phase === "prepare") {
  const owner = await createSignedInFixture();
  const outsider = await createSignedInFixture();
  await Deno.writeTextFile(authFile, JSON.stringify({ owner: owner.token, outsider: outsider.token }));
  console.log(owner.id);
  Deno.exit(0);
}
if (phase !== "preview" && phase !== "exercise" && phase !== "assignment") throw new Error("Invalid integration phase");
const { owner, outsider } = JSON.parse(await Deno.readTextFile(authFile));
Deno.env.set("SUPABASE_URL", API_URL);
Deno.env.set("SUPABASE_ANON_KEY", ANON_KEY);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", SERVICE_ROLE_KEY);
Deno.env.set("SCHEDULED_FUNCTION_SECRET", "synthetic-scheduler");
const ids = ["b3100000-0000-4000-8000-000000000001", "b3100000-0000-4000-8000-000000000002"];

// Import the actual deployed modules without listening on their default ports.
Object.defineProperty(Deno, "serve", { configurable: true, value: () => undefined });
const { createManualHandler } = await import("../functions/generate-report/index.ts");
const { createScheduledHandler } = await import("../functions/dispatch-scheduled-reports/index.ts");
const { createPreviewHandler } = await import("../functions/preview-report/index.ts");
Reflect.deleteProperty(Deno, "serve");
const ownerHeaders = { apikey: ANON_KEY, Authorization: "Bearer " + owner };
const outsiderHeaders = { apikey: ANON_KEY, Authorization: "Bearer " + outsider };
const serviceHeaders = { apikey: SERVICE_ROLE_KEY, Authorization: "Bearer " + SERVICE_ROLE_KEY };
const schedulerHeaders = { "X-Scheduled-Secret": "synthetic-scheduler" };
const weekMs = 7 * 86_400_000;
// Fixed Monday UTC slots in the historical fixture, independent of the host time zone.
const base = Date.parse("2026-12-07T09:00:00Z");
const captures: Parameters<CandidateRuntime["provider"]["submit"]>[0][] = [];
const proof: object[] = [];
type Preview = Awaited<ReturnType<typeof previewReportSelection>>;
type RuntimeOptions = Parameters<typeof generationGitHub>[0];

async function rest(path: string, headers: Record<string, string> = ownerHeaders, body?: unknown) {
  return await fetch(API_URL + "/rest/v1/" + path, { headers: { ...headers, "Content-Type": "application/json" },
    method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body) });
}

async function currentConfig(id: string): Promise<string> {
  const response = await rest("report_config_current?select=version_id&client_id=eq." + id);
  strictEqual(response.status, 200);
  const versions = await response.json();
  strictEqual(versions.length, 1);
  return versions[0].version_id;
}

function runtime(week = 0, board: RuntimeOptions = {}, respond: CandidateRuntime["provider"]["submit"] = async request => ({
  kind: "response", text: syntheticCandidate(request.input),
  ...(JSON.parse(request.input).tasks[0].title === "Client A work" ? { actualModel: "fixture/actual-v7" } : {}),
})): CandidateRuntime {
  const end = base - week * weekMs;
  return { now: () => new Date(end + 34 * 60_000), status: () => ({ statusFieldId }),
    githubFetch: generationGitHub({ optionA: "race-option", end: new Date(end).toISOString(), ...board }) as typeof fetch,
    provider: { id: "synthetic", requestedModel: "fixture/requested-v1", submit: (request, signal) => {
      captures.push(request);
      return respond(request, signal);
    } },
  };
}

const run = (handler: (req: Request) => Promise<Response>, body: object, headers: HeadersInit = ownerHeaders) =>
  handler(new Request("http://127.0.0.1/", { method: "POST", body: JSON.stringify(body), headers }));
const previewBody = (id: string, configVersionId: string) => ({ clientId: id, configVersionId, window: "latest_closed_week" });
const candidateBody = (id: string, preview: Preview) => ({
  client_id: id, config_version_id: preview.configVersionId, window: "latest_closed_week", preview_fingerprint: preview.previewFingerprint,
});

async function previewFor(rt: CandidateRuntime, id: string): Promise<Preview> {
  const response = await run(createPreviewHandler(rt), previewBody(id, await currentConfig(id)));
  strictEqual(response.status, 200);
  strictEqual(response.headers.get("Cache-Control"), "no-store");
  return await response.json();
}

async function denied(response: Response, status: number, code: string) {
  strictEqual(response.status, status);
  strictEqual((await response.json()).code, code);
}

async function saved(response: Response, status: string): Promise<string> {
  strictEqual(response.status, 200);
  const data = await response.json();
  strictEqual(data.status, status);
  match(data.revision_id, /^[0-9a-f-]{36}$/);
  deepStrictEqual(Object.keys(data).sort(), ["revision_id", "status"]);
  return data.revision_id;
}

function record(id: string, preview: Preview, revisionId: string, status: string, mode: string,
  model: string | null, diagnostic: string | null, reason: string | null, candidate: unknown, capture: typeof captures[number]) {
  const { window, presentation, tasks } = preview;
  deepStrictEqual(JSON.parse(capture.input), { window, presentation, tasks });
  strictEqual(capture.requestedModel, "fixture/requested-v1");
  proof.push({ id, revisionId, status, mode, model, diagnostic, reason, candidate, promptVersion: capture.version,
    window, tasks, configId: preview.configVersionId, templateId: preview.templateVersionId,
    previewFingerprint: mode === "manual" ? preview.previewFingerprint : null });
}

if (phase === "assignment") {
  const changed = runtime(8, {}, async request => {
    await Deno.writeTextFile(scratch + "/assignment-ready", "ready");
    for (let attempts = 0; attempts < 150; attempts++) {
      try {
        await Deno.readTextFile(scratch + "/assignment-release");
        return { kind: "response", text: syntheticCandidate(request.input) };
      } catch (error) {
        if (!(error instanceof Deno.errors.NotFound)) throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error("Assignment fixture did not release the provider");
  });
  const selected = await previewFor(changed, ids[0]);
  await denied(await run(createManualHandler(changed), candidateBody(ids[0], selected)), 409, "assignment_changed");
  strictEqual(captures.length, 1);
  console.log("PASS: real assignment change while the provider was held rejects persistence");
  Deno.exit(0);
}

const rt = runtime();
const previews = await Promise.all(ids.map(id => previewFor(rt, id)));
for (const selection of previews) {
  strictEqual(selection.outcome, "eligible");
  strictEqual(selection.eligibleTaskCount, 1);
  match(selection.previewFingerprint, /^v1\.[a-f0-9]{64}$/);
  strictEqual(/SENTINEL|CARD_|shared-board|opt-|fixture-pat|activeMappings|https:/.test(JSON.stringify(selection)), false);
}
deepStrictEqual(previews.map(item => item.tasks[0].title), ["Client A work", "Client B work"]);
const input = previewBody(ids[0], previews[0].configVersionId);
await denied(await run(createPreviewHandler(rt), input, outsiderHeaders), 404, "not_found");
await denied(await run(createPreviewHandler(rt), input, { apikey: ANON_KEY }), 401, "unauthenticated");
await denied(await run(createPreviewHandler(), input), 409, "rollout_disabled");
strictEqual(captures.length, 0);
console.log("PASS: actual Deno preview with real Auth/PostgREST, scoped evidence, anonymous and cross-agency denials, disabled rollout, zero provider calls");
if (phase === "preview") Deno.exit(0);

const manual = createManualHandler(rt);
const body = candidateBody(ids[0], previews[0]);
strictEqual((await run(manual, body, outsiderHeaders)).status, 404);
strictEqual((await run(manual, body, { apikey: ANON_KEY })).status, 401);
strictEqual((await run(createScheduledHandler(rt), {}, { "X-Scheduled-Secret": "wrong" })).status, 403);
await denied(await run(createManualHandler(), { ...body, rollout: true }), 409, "rollout_disabled");
await denied(await run(manual, { ...candidateBody(ids[1], previews[1]), preview_fingerprint: previews[0].previewFingerprint }), 409, "preview_stale");

const scopedClient = await rest("clients?select=agency_id&id=eq." + ids[0], serviceHeaders);
strictEqual(scopedClient.status, 200);
const [{ agency_id }] = await scopedClient.json();
const resolved = await rest("rpc/resolve_report_generation_context", serviceHeaders, { p_agency_id: agency_id, p_client_id: ids[0] });
strictEqual(resolved.status, 200);
const lookup = { p_agency_id: agency_id, p_client_id: ids[0], p_window_start: previews[0].window.start,
  p_window_end: previews[0].window.end, p_expected_context: await resolved.json() };
const reviewTarget = await rest("rpc/read_report_review_target", serviceHeaders, lookup);
strictEqual(reviewTarget.status, 200);
deepStrictEqual(await reviewTarget.json(), { currentRevisionId: null });
for (const headers of [ownerHeaders, outsiderHeaders, { apikey: ANON_KEY }]) {
  strictEqual((await rest("rpc/read_report_review_target", headers, lookup)).ok, false);
}
strictEqual((await rest("windows", { ...serviceHeaders, "Accept-Profile": "report_provenance_private" })).ok, false);
strictEqual(captures.length, 0);

const first = await saved(await run(manual, body), "requires_semantic_review");
record(ids[0], previews[0], first, "requires_semantic_review", "manual", "fixture/actual-v7", null, null,
  JSON.parse(syntheticCandidate(captures[0].input)), captures[0]);
await denied(await run(manual, body), 409, "review_target_exists");
const scheduled = await run(createScheduledHandler(rt), {}, schedulerHeaders);
strictEqual(scheduled.status, 200);
const scheduledResult = await scheduled.json();
deepStrictEqual(scheduledResult.errors, [{ client_id: ids[0], error: "review_target_exists" }]);
strictEqual(scheduledResult.drafts_created + scheduledResult.auto_sent, 0);
strictEqual(scheduledResult.details.length, 1);
strictEqual(scheduledResult.details[0].status, "requires_semantic_review");
strictEqual(scheduledResult.details[0].client_id, ids[1]);
record(ids[1], previews[1], scheduledResult.details[0].revision_id, "requires_semantic_review", "scheduled", null, null, null,
  JSON.parse(syntheticCandidate(captures[1].input)), captures[1]);

const fails = () => { throw new Error("SYNTHETIC_PRIVATE_PROVIDER_ERROR"); };
const unknown = (request: typeof captures[number]) => ({
  kind: "response", actualModel: "fixture/actual-v7", text: syntheticCandidate(request.input).replace("task-1", "task-9"),
});
const fixtures = [
  { week: 1, index: 1, board: { statusB: "blocked" }, respond: fails, outcome: "fallback_requires_review", model: null,
    reason: "provider_failed", code: "provider_failed", type: "blockers", text: "Tarefa assinalada como bloqueada no quadro: «Client B work»." },
  { week: 2, index: 0, board: {}, respond: unknown, outcome: "fallback_requires_review", model: "fixture/actual-v7",
    reason: "invalid_candidate", code: "unknown_evidence", type: "done", text: "Task marked as complete on the board: «Client A work»." },
  { week: 3, index: 0, board: { statusA: "in_progress" }, respond: fails, outcome: "provider_failure", model: null,
    reason: null, code: "provider_failed" },
  { week: 4, index: 0, board: { statusA: "in_progress" }, respond: (request: typeof captures[number]) => ({
      kind: "response", text: syntheticCandidate(request.input).replace("80%.", "80% at https://example.test/hidden."),
    }), outcome: "invalid_candidate", model: null, reason: null, code: "invalid_schema" },
] as const;
for (const scenario of fixtures) {
  const id = ids[scenario.index];
  const scoped = runtime(scenario.week, scenario.board, async request => scenario.respond(request));
  const selected = await previewFor(scoped, id);
  const revision = await saved(await run(createManualHandler(scoped), candidateBody(id, selected)), scenario.outcome);
  const candidate = "text" in scenario ? { sections: selected.presentation.sections.map(type => ({
    type, claims: type === scenario.type ? [{ text: scenario.text, evidenceIds: ["task-1"] }] : [],
  })) } : null;
  record(id, selected, revision, scenario.outcome, "manual", scenario.model, scenario.code, scenario.reason, candidate, captures.at(-1)!);
}

const configChange = runtime(5, {}, async request => {
  const config = await rest("rpc/save_report_configuration", ownerHeaders, {
    p_client_id: ids[0], p_expected_version_id: previews[0].configVersionId, p_template_version_id: previews[0].templateVersionId,
    p_language: "en", p_tone: "casual", p_detail: "brief", p_weekly_day: 1, p_weekly_hour_utc: 9,
    p_project_id: "shared-board", p_selector_field_id: "client-field", p_selector_option_id: "race-option",
  });
  strictEqual(config.status, 200);
  return { kind: "response", text: syntheticCandidate(request.input) };
});
const configPreview = await previewFor(configChange, ids[0]);
await denied(await run(createManualHandler(configChange), candidateBody(ids[0], configPreview)), 409, "assignment_changed");

const both = Promise.withResolvers<void>();
let concurrentCalls = 0;
const overlap = runtime(6, {}, async (request, signal) => {
  if (++concurrentCalls === 2) both.resolve();
  await Promise.race([both.promise, new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }))]);
  return { kind: "response", text: syntheticCandidate(request.input) };
});
const overlapPreview = await previewFor(overlap, ids[0]);
const pair = await Promise.all([0, 1].map(() => run(createManualHandler(overlap), candidateBody(ids[0], overlapPreview))));
pair.sort((a, b) => a.status - b.status);
const winner = await saved(pair[0], "requires_semantic_review");
await denied(pair[1], 409, "revision_conflict");
strictEqual(concurrentCalls, 2);
record(ids[0], overlapPreview, winner, "requires_semantic_review", "manual", null, null, null,
  JSON.parse(syntheticCandidate(captures.at(-1)!.input)), captures.at(-1)!);

const ack = runtime(7);
const ackPreview = await previewFor(ack, ids[0]);
const transport = globalThis.fetch;
let sent = 0;
let ackRevision = "";
globalThis.fetch = async (input, init) => {
  const response = await transport(input, init);
  if (!(input instanceof Request ? input.url : String(input)).endsWith("/rpc/persist_report_revision")) return response;
  sent++;
  strictEqual(response.ok, true);
  ackRevision = await response.json();
  throw new Error("SYNTHETIC LOST RESPONSE AFTER COMMIT");
};
try {
  await denied(await run(createManualHandler(ack), candidateBody(ids[0], ackPreview)), 503, "persistence_uncertain");
  await denied(await run(createManualHandler(ack), candidateBody(ids[0], ackPreview)), 409, "review_target_exists");
} finally {
  globalThis.fetch = transport;
}
strictEqual(sent, 1);
match(ackRevision, /^[0-9a-f-]{36}$/);
record(ids[0], ackPreview, ackRevision, "requires_semantic_review", "manual", "fixture/actual-v7", null, null,
  JSON.parse(syntheticCandidate(captures.at(-1)!.input)), captures.at(-1)!);

const badTitle = runtime(9, { titleA: "Unpersistable\0title" });
const before = captures.length;
const badPreview = await previewFor(badTitle, ids[0]);
await denied(await run(createManualHandler(badTitle), candidateBody(ids[0], badPreview)), 422, "evidence_not_persistable");
strictEqual(captures.length, before);

await Deno.writeTextFile(scratch + "/generation-proof.json", JSON.stringify(proof));
console.log("PASS: actual handlers persisted scoped manual and scheduled revisions, bounded fallback and diagnostic outcomes");
console.log("PASS: real configuration change, overlapping revision conflict, lost acknowledgement without replay, and evidence preflight");
