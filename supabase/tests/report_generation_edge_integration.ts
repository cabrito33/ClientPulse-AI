import { deepStrictEqual, strictEqual } from "node:assert";
import { clock, generationGitHub, statusFieldId, windowEnd, windowStart } from "../../tests/fixtures/generation-github.mjs";
import type { previewReportSelection } from "../functions/_shared/report-generation.ts";
import { syntheticCandidate } from "../../tests/fixtures/structured-candidate.mjs";

const [statusFile, authFile, phase] = Deno.args;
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
if (phase !== "preview" && phase !== "exercise") throw new Error("Invalid integration phase");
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

const captures: string[] = [];
const runtime = {
  now: clock, status: () => ({ statusFieldId }),
  githubFetch: generationGitHub({ optionA: "race-option" }) as typeof fetch,
  submit: async (json: string) => { captures.push(json); return syntheticCandidate(json); },
};
const run = (handler: (req: Request) => Promise<Response>, body: object, headers: HeadersInit) =>
  handler(new Request("http://127.0.0.1/", { method: "POST", body: JSON.stringify(body), headers }));
const manual = createManualHandler(runtime);
const scheduled = createScheduledHandler(runtime);
const preview = createPreviewHandler(runtime);
const windowRef = "latest_closed_week";
const ownerHeaders = { apikey: ANON_KEY, Authorization: "Bearer " + owner };
const outsiderHeaders = { apikey: ANON_KEY, Authorization: "Bearer " + outsider };
const configs = await fetch(API_URL + "/rest/v1/report_config_current?select=client_id,version_id", { headers: ownerHeaders });
strictEqual(configs.status, 200);
const current = new Map<string, string>((await configs.json()).map((row: { client_id: string; version_id: string }) =>
  [row.client_id, row.version_id]));
const request = (id: string) => {
  const configVersionId = current.get(id);
  if (!configVersionId) throw new Error("Missing synthetic configuration");
  return { clientId: id, configVersionId, window: windowRef };
};
const denied = await run(preview, request(ids[0]), outsiderHeaders);
strictEqual(denied.status, 404);
deepStrictEqual(await denied.json(), { code: "not_found" });
const anonymous = await run(preview, request(ids[0]), { apikey: ANON_KEY });
strictEqual(anonymous.status, 401);
deepStrictEqual(await anonymous.json(), { code: "unauthenticated" });
const disabled = await run(createPreviewHandler(), request(ids[0]), ownerHeaders);
strictEqual(disabled.status, 409);
deepStrictEqual(await disabled.json(), { code: "rollout_disabled" });

const previews: Awaited<ReturnType<typeof previewReportSelection>>[] = [];
for (const id of ids) {
  const response = await run(preview, request(id), ownerHeaders);
  strictEqual(response.status, 200);
  strictEqual(response.headers.get("Cache-Control"), "no-store");
  const data = await response.json();
  strictEqual(data.configVersionId, current.get(id));
  strictEqual(typeof data.templateVersionId, "string");
  strictEqual(data.outcome, "eligible");
  strictEqual(data.eligibleTaskCount, 1);
  strictEqual(/^v1\.[a-f0-9]{64}$/.test(data.previewFingerprint), true);
  strictEqual(/SENTINEL|CARD_|shared-board|opt-|fixture-pat|activeMappings|https:/.test(JSON.stringify(data)), false);
  previews.push(data);
}
strictEqual(captures.length, 0, "preview does not call the provider");
strictEqual(previews[0].tasks[0].title, "Client A work");
strictEqual(previews[1].tasks[0].title, "Client B work");
console.log("PASS: actual Deno preview with real Auth/PostgREST, scoped evidence, anonymous and cross-agency denials, disabled rollout, zero provider calls");
if (phase === "preview") Deno.exit(0);

strictEqual((await run(manual, { client_id: ids[0] }, { Authorization: "Bearer " + outsider })).status, 404);
strictEqual((await run(scheduled, {}, { "X-Scheduled-Secret": "wrong" })).status, 403);
strictEqual((await run(createManualHandler(), { client_id: ids[0], rollout: true }, { Authorization: "Bearer " + owner })).status, 409);

const candidate = (id: string, preview_fingerprint: string) => ({
  client_id: id, config_version_id: request(id).configVersionId, window: windowRef, preview_fingerprint,
});
const stale = await run(manual, candidate(ids[1], previews[0].previewFingerprint), ownerHeaders);
strictEqual(stale.status, 409);
deepStrictEqual(await stale.json(), { code: "preview_stale", error: "preview_stale" });
strictEqual(captures.length, 0, "stale preview never calls the provider");
for (const [index, id] of ids.entries()) {
  const { previewFingerprint, window, presentation, tasks } = previews[index];
  const response = await run(manual, candidate(id, previewFingerprint), ownerHeaders);
  strictEqual(response.status, 200);
  deepStrictEqual(await response.json(), { status: "candidate_requires_semantic_review" });
  deepStrictEqual(JSON.parse(captures[index]), { window, presentation, tasks });
}
const response = await run(scheduled, {}, { "X-Scheduled-Secret": "synthetic-scheduler" });
const result = await response.json();
strictEqual(response.status, 200);
strictEqual(result.drafts_created, 0);
strictEqual(result.auto_sent, 0);
strictEqual(result.errors.length, 0);
deepStrictEqual(result.details.sort((a: { client_id: string }, b: { client_id: string }) => a.client_id.localeCompare(b.client_id)),
  ids.map(client_id => ({ client_id, status: "candidate_requires_semantic_review" })));

const first = captures.slice(0, 2).sort();
deepStrictEqual(captures.slice(2).sort(), first);
deepStrictEqual(first.map(json => JSON.parse(json)).sort((a,b) => a.tasks[0].title.localeCompare(b.tasks[0].title)), [
  {
    window: { start: windowStart, end: windowEnd },
    presentation: { language: "en", tone: "formal", detail: "brief", sections: ["done"] },
    tasks: [{ evidenceId: "task-1", title: "Client A work", status: "done" }],
  }, {
    window: { start: windowStart, end: windowEnd },
    presentation: { language: "pt", tone: "casual", detail: "detailed", sections: ["done"] },
    tasks: [{ evidenceId: "task-1", title: "Client B work", status: "done" }],
  },
]);
console.log("PASS: actual Deno handlers agree on scoped provider input, reject stale fingerprints and require semantic claim review");
