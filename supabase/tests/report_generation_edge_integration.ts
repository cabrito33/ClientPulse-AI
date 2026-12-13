import { deepStrictEqual, strictEqual } from "node:assert";
import { clock, generationGitHub, statusFieldId, windowEnd, windowStart } from "../../tests/fixtures/generation-github.mjs";

const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = JSON.parse(await Deno.readTextFile(Deno.args[0]));
strictEqual(API_URL, "http://127.0.0.1:54321");
if (!ANON_KEY || !SERVICE_ROLE_KEY) throw new Error("Missing isolated stack credentials");
Deno.env.set("SUPABASE_URL", API_URL);
Deno.env.set("SUPABASE_ANON_KEY", ANON_KEY);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", SERVICE_ROLE_KEY);
Deno.env.set("SCHEDULED_FUNCTION_SECRET", "synthetic-scheduler");

async function passwordSignIn(id: string) {
  const password = crypto.randomUUID() + "!Aa1";
  const updated = await fetch(API_URL + "/auth/v1/admin/users/" + id, {
    method: "PUT",
    headers: { apikey: SERVICE_ROLE_KEY, Authorization: "Bearer " + SERVICE_ROLE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ password, email_confirm: true }),
  });
  strictEqual(updated.ok, true, "fixture password update");
  const user = await updated.json();
  const response = await fetch(API_URL + "/auth/v1/token?grant_type=password", {
    method: "POST",
    headers: { apikey: ANON_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ email: user.email, password }),
  });
  strictEqual(response.ok, true, "real synthetic Auth sign-in");
  const session = await response.json();
  strictEqual(session.user.id, id);
  strictEqual(typeof session.access_token, "string");
  return session.access_token as string;
}

const owner = await passwordSignIn("a3000000-0000-4000-8000-000000000001");
const outsider = await passwordSignIn("a3000000-0000-4000-8000-000000000002");
const ids = ["a3100000-0000-4000-8000-000000000001", "a3100000-0000-4000-8000-000000000002"];

// Import the actual deployed modules without listening on their default ports.
Object.defineProperty(Deno, "serve", { configurable: true, value: () => undefined });
const { createManualHandler } = await import("../functions/generate-report/index.ts");
const { createScheduledHandler } = await import("../functions/dispatch-scheduled-reports/index.ts");
Reflect.deleteProperty(Deno, "serve");

const captures: string[] = [];
const runtime = {
  now: clock, status: () => ({ statusFieldId }),
  githubFetch: generationGitHub({ optionA: "race-option" }) as typeof fetch,
  submit: async (json: string) => { captures.push(json); },
};
const run = (handler: (req: Request) => Promise<Response>, body: object, headers: HeadersInit) =>
  handler(new Request("http://127.0.0.1/", { method: "POST", body: JSON.stringify(body), headers }));
const manual = createManualHandler(runtime);
const scheduled = createScheduledHandler(runtime);
strictEqual((await run(manual, { client_id: ids[0] }, { Authorization: "Bearer " + outsider })).status, 404);
strictEqual((await run(scheduled, {}, { "X-Scheduled-Secret": "wrong" })).status, 403);
strictEqual((await run(createManualHandler(), { client_id: ids[0], rollout: true }, { Authorization: "Bearer " + owner })).status, 409);

for (const id of ids) {
  const response = await run(manual, { client_id: id }, { Authorization: "Bearer " + owner });
  strictEqual(response.status, 200);
  deepStrictEqual(await response.json(), { status: "candidate_ready" });
}
const response = await run(scheduled, {}, { "X-Scheduled-Secret": "synthetic-scheduler" });
const result = await response.json();
strictEqual(response.status, 200);
strictEqual(result.drafts_created, 0);
strictEqual(result.auto_sent, 0);
strictEqual(result.errors.length, 0);
deepStrictEqual(result.details.sort((a: { client_id: string }, b: { client_id: string }) => a.client_id.localeCompare(b.client_id)),
  ids.map(client_id => ({ client_id, status: "candidate_ready" })));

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
console.log("PASS: actual Deno handlers with real Auth/PostgREST, equivalent isolated provider payloads for both scoped clients");
