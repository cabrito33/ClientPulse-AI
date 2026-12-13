import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

const config = JSON.parse(await readFile(process.argv[2], "utf8"));
const api = new URL(config.API_URL);
assert.equal(api.origin, "http://127.0.0.1:54321");
assert.equal(api.href, "http://127.0.0.1:54321/");
const anonKey = config.ANON_KEY;
const adminKey = config.SERVICE_ROLE_KEY;
if (!anonKey || !adminKey) throw new Error("Missing disposable local stack keys");

async function request(path, { method = "GET", token = anonKey, key = anonKey, body, accept, prefer, schema } = {}) {
  const url = new URL(path, api);
  assert.equal(url.origin, api.origin);
  const headers = { apikey: key, Authorization: "Bearer " + token };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (accept) headers.Accept = accept;
  if (schema) headers[method === "GET" ? "Accept-Profile" : "Content-Profile"] = schema;
  if (prefer) headers.Prefer = prefer;
  const response = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  const payload = await response.text();
  return { status: response.status, ok: response.ok, data: payload ? JSON.parse(payload) : null };
}

function expectOk(label, response) {
  if (!response.ok) {
    throw new Error(label + ": HTTP " + response.status + " (" + (response.data?.code ?? "no error code") + ")");
  }
  return response.data;
}

function expectFields(label, record, expected) {
  const actual = Object.keys(record);
  const missing = expected.filter(field => !actual.includes(field));
  const extra = actual.filter(field => !expected.includes(field));
  if (missing.length || extra.length) {
    throw new Error(label + " fields differ: missing " + missing.join(",") + "; extra " + extra.join(","));
  }
}

async function authFixture() {
  const email = randomUUID() + "@example.test";
  const password = randomUUID() + "!Aa1";
  // An admin creates an already-confirmed local identity. No verification mail is needed.
  const user = expectOk("Create synthetic Auth user", await request("/auth/v1/admin/users", {
    method: "POST",
    key: adminKey,
    token: adminKey,
    body: { email, password, email_confirm: true },
  }));
  const session = expectOk("Real password sign-in", await request("/auth/v1/token?grant_type=password", {
    method: "POST",
    body: { email, password },
  }));
  assert.equal(session.user.id, user.id);
  if (!session.access_token) throw new Error("Local Auth did not issue a user access token");
  return session.access_token;
}

async function insert(table, token, body) {
  const rows = expectOk("Insert into " + table, await request("/rest/v1/" + table, {
    method: "POST",
    token,
    prefer: "return=representation",
    body,
  }));
  assert.equal(rows.length, 1);
  return rows[0];
}

async function rpc(name, body) {
  return expectOk(name, await request("/rest/v1/rpc/" + name, { method: "POST", body }));
}

async function validate() {
  const source = await readFile(new URL("../functions/approve-and-send/index.ts", import.meta.url), "utf8");
  const projection = source.match(/\.from\('reports'\)\s*\.select\(`([\s\S]*?)`\)/)?.[1];
  if (!projection) throw new Error("Missing approval handler report projection");

  const owner = await authFixture();
  const outsider = await authFixture();
  console.log("PASS: real GoTrue password sign-in with two synthetic identities");

  let agencies;
  for (let attempt = 0; attempt < 12; attempt++) {
    agencies = await request("/rest/v1/agencies?select=id", { token: owner });
    if (agencies.data?.code !== "PGRST205") break;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  const ownerAgencies = expectOk("Owner agencies", agencies);
  const outsiderAgencies = expectOk("Other agency", await request("/rest/v1/agencies?select=id", { token: outsider }));
  assert.equal(ownerAgencies.length, 1);
  assert.equal(outsiderAgencies.length, 1);
  const agencyId = ownerAgencies[0].id;
  assert.notEqual(agencyId, outsiderAgencies[0].id);

  const client = await insert("clients", owner, {
    agency_id: agencyId,
    name: "Synthetic approved client",
    email: "approved-client@example.test",
    github_project_id: "fixture-board",
    github_project_owner: "fixture-owner",
    github_project_title: "Synthetic board",
  });
  const sibling = await insert("clients", owner, {
    agency_id: agencyId,
    name: "Synthetic sibling",
    email: "sibling@example.test",
    github_project_id: "fixture-board",
    github_project_owner: "fixture-owner",
  });
  const report = await insert("reports", owner, {
    agency_id: agencyId,
    client_id: client.id,
    status: "sent",
    period_start: "2026-11-09",
    period_end: "2026-11-15",
    summary_done: "Published synthetic content",
    summary_blockers: "None",
    summary_next_steps: "Continue",
    raw_github_data: { marker: "private-fixture-input" },
    sent_at: new Date().toISOString(),
  });
  await insert("reports", owner, {
    agency_id: agencyId,
    client_id: client.id,
    status: "draft",
    period_start: "2026-11-16",
    period_end: "2026-11-22",
    summary_done: "Private synthetic draft",
    summary_blockers: "None",
    summary_next_steps: "Continue",
  });
  const expiresAt = new Date(Date.now() + 3600000).toISOString();
  const portal = await insert("portal_tokens", owner, {
    agency_id: agencyId, client_id: client.id, token: client.portal_token, expires_at: expiresAt,
  });
  const siblingPortal = await insert("portal_tokens", owner, {
    agency_id: agencyId, client_id: sibling.id, token: sibling.portal_token, expires_at: expiresAt,
  });

  if (process.argv[3] === "config") {
    const save = (name, token, body) => request("/rest/v1/rpc/" + name, { method: "POST", token, body });
    const settings = { p_language: "en", p_tone: "formal", p_detail: "brief" };
    const template = { ...settings, p_template_id: null, p_sections: ["done", "blockers"] };
    const version = expectOk("Template RPC", await save("save_report_template", owner, template));
    const args = { ...settings, p_client_id: client.id, p_expected_version_id: null,
      p_template_version_id: version, p_weekly_day: 5, p_weekly_hour_utc: 9 };
    const name = "save_report_configuration";
    const first = expectOk("Config RPC", await save(name, owner, args));
    assert.equal((await save(name, outsider, args)).status, 403);
    assert.equal((await save(name, owner, args)).data.code, "40001");
    const path = "/rest/v1/report_config_versions";
    assert.deepEqual(expectOk("Foreign config read", await request(path, { token: outsider })), []);
    assert.equal((await request(path)).ok, false);
    assert.equal((await request(path, { token: owner, method: "POST", body: {} })).status, 403);
    const rows = expectOk("Owner history", await request(path, { token: owner }));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, first);
    assert.equal(rows[0].template_version_id, version);
    console.log("PASS: configuration Auth, RPC, stale initial write, RLS and direct write denial");
  }

  if (process.argv[3] === "dp02") {
    const save = (name, token, body) => request("/rest/v1/rpc/" + name, { method: "POST", token, body });
    const create = { p_language: "en", p_tone: "formal", p_detail: "brief",
      p_template_id: null, p_sections: ["next_steps", "done"] };
    const template = expectOk("Owner template", await save("save_report_template", owner, create));
    const foreign = expectOk("Other agency template", await save("save_report_template", outsider, create));
    const configure = args => save("save_report_configuration", owner, args);
    const original = { p_client_id: client.id, p_template_version_id: template, p_expected_version_id: null,
      p_language: "pt", p_tone: "casual", p_detail: "detailed", p_weekly_day: 5, p_weekly_hour_utc: 9 };
    const reports = () => request("/rest/v1/reports?select=id,status,summary_done,summary_blockers,summary_next_steps", { token: owner });
    const before = expectOk("Historical reports before settings writes", await reports());
    assert.equal((await save("save_report_configuration", outsider, original)).status, 403);
    assert.equal((await save("save_report_configuration", anonKey, original)).ok, false);
    assert.equal((await configure({ ...original, p_template_version_id: foreign })).status, 403);
    assert.equal((await configure({ ...original, p_tone: "arbitrary" })).data.code, "23514");
    const first = expectOk("Save first revision", await configure(original));
    const siblingVersion = expectOk("Reuse exact template", await configure({ ...original, p_client_id: sibling.id }));
    const second = expectOk("Append a configuration", await configure({ ...original, p_expected_version_id: first, p_language: "en" }));
    assert.notEqual(first, second);
    assert.equal((await configure({ ...original, p_expected_version_id: first })).data.code, "40001");
    const path = "/rest/v1/report_config_versions?select=id,revision,language,tone,detail,template_version_id";
    assert.deepEqual(expectOk("Foreign configuration reads", await request(path, { token: outsider })), []);
    assert.deepEqual(expectOk("Foreign template reads", await request("/rest/v1/report_template_versions?id=eq." + template,
      { token: outsider })), []);
    const rows = expectOk("Unchanged versions", await request(path, { token: owner }));
    assert.equal(rows.length, 3);
    assert.deepEqual(rows.find(item => item.id === first), { id: first, revision: 1, language: "pt",
      tone: "casual", detail: "detailed", template_version_id: template });
    assert.equal(rows.find(item => item.id === second)?.revision, 2);
    assert.equal(rows.find(item => item.id === siblingVersion)?.template_version_id, template);
    const stored = expectOk("Pinned template", await request("/rest/v1/report_template_versions?id=eq." + template,
      { token: owner }))[0];
    const replacement = expectOk("Append template revision", await save("save_report_template", owner,
      { ...create, p_template_id: stored.template_id, p_sections: ["blockers"] }));
    assert.notEqual(replacement, template);
    assert.deepEqual(stored.sections, ["next_steps", "done"]);
    assert.equal(stored.language, "en");
    assert.deepEqual(expectOk("Historical reports are unchanged", await reports()), before);
    console.log("PASS: DP-02 real Auth and PostgREST owner scope, invalid input, exact reuse, appends, CAS and historical content");
  }

  if (process.argv[3] === "assignments") {
    const save = (functionName, token, body, key, schema) => request("/rest/v1/rpc/" + functionName, {
      method: "POST", token, key, body, schema,
    });
    const settings = { p_language: "en", p_tone: "formal", p_detail: "brief" };
    const template = expectOk("Owner template", await save("save_report_template", owner, {
      ...settings, p_template_id: null, p_sections: ["done"],
    }));
    const name = "save_report_configuration";
    const original = {
      ...settings, p_client_id: client.id, p_template_version_id: template, p_expected_version_id: null,
      p_weekly_day: 1, p_weekly_hour_utc: 9, p_project_id: "fixture-board",
      p_selector_field_id: "fixture-field", p_selector_option_id: "same-saved-intent",
    };
    const first = expectOk("Save selector intent", await save(name, owner, original));
    expectOk("Save overlapping sibling intent", await save(name, owner, { ...original, p_client_id: sibling.id }));
    assert.equal((await save(name, owner, original)).data.code, "40001");
    assert.equal((await save(name, outsider, original)).status, 403);
    assert.deepEqual(expectOk("Foreign active intent read", await request("/rest/v1/report_config_current", {
      token: outsider,
    })), []);

    for (const [token, key] of [[anonKey, anonKey], [owner, anonKey], [outsider, anonKey], [adminKey, adminKey]]) {
      const privateCall = await save("save_configuration", token, { ...original, p_bind_assignment: true }, key,
        "report_assignment_private");
      assert.equal(privateCall.data.code, "PGRST106");
      assert.equal((await save(name, token, { ...original, p_bind_assignment: true }, key)).ok, false);
      assert.equal((await request("/rest/v1/active_assignments", { token, key, schema: "report_assignment_private" })).ok, false);
      assert.equal((await request("/rest/v1/report_config_current", {
        token, key, method: "POST", body: { agency_id: agencyId, client_id: client.id, version_id: first },
      })).ok, false);
    }
    assert.equal((await save(name, anonKey, original)).ok, false);
    assert.equal((await save(name, adminKey, original, adminKey)).ok, false);
    console.log("PASS: real Auth/PostgREST accepts saved intent, rejects foreign and direct mutations, and exposes no binding RPC");
  }

  if (process.argv[3] === "resolver") {
    const resolve = (p_agency_id, p_client_id, token = adminKey, key = adminKey) =>
      request("/rest/v1/rpc/resolve_report_generation_context", {
        method: "POST", token, key, body: { p_agency_id, p_client_id },
      });
    for (const token of [owner, outsider, anonKey]) {
      assert.equal((await resolve(agencyId, client.id, token, anonKey)).ok, false);
    }
    const legacy = expectOk("Server-only legacy context", await resolve(agencyId, client.id));
    assert.deepEqual(legacy, { route: "legacy", agencyId, clientId: client.id, boardId: "fixture-board" });
    assert.equal(expectOk("Cross-agency context", await resolve(outsiderAgencies[0].id, client.id)), null);
    const settings = { p_language: "en", p_tone: "formal", p_detail: "brief" };
    const write = (name, body) => request("/rest/v1/rpc/" + name, { method: "POST", token: owner, body });
    const version = expectOk("Template creation", await write("save_report_template", {
      ...settings, p_template_id: null, p_sections: ["done"],
    }));
    expectOk("Saved intent", await write("save_report_configuration", {
      ...settings, p_client_id: client.id, p_template_version_id: version, p_expected_version_id: null,
      p_weekly_day: 5, p_weekly_hour_utc: 9, p_project_id: "fixture-board",
      p_selector_field_id: "client-field", p_selector_option_id: "opt-a",
    }));
    assert.equal(expectOk("Intent does not enroll", await resolve(agencyId,client.id)).route, "saved_intent");

    const activeId = "a3100000-0000-4000-8000-000000000001";
    const siblingId = "a3100000-0000-4000-8000-000000000002";
    const [activeClient] = expectOk("Synthetic active scope", await request("/rest/v1/clients?id=eq." + activeId,
      { token: adminKey, key: adminKey }));
    const active = expectOk("Active server context", await resolve(activeClient.agency_id,activeId));
    assert.equal(active.route, "active");
    assert.equal(active.selector.optionId, "race-option");
    assert.equal(active.activeMappings.length, 1);
    assert.equal(active.activeMappings[0].clientId, activeId);
    assert.equal(expectOk("Managed client without binding", await resolve(activeClient.agency_id,siblingId)).route,
      "managed_unassigned");
    assert.doesNotMatch(JSON.stringify(active), /pat_token|portal_token|password|email/);
    console.log("PASS: real Auth/PostgREST isolates the resolver, preserves legacy and saved-intent routes, and restricts active context");
  }

  if (process.argv[3] === "provenance") {
    const activeId = "a3100000-0000-4000-8000-000000000001";
    const service = { key: adminKey, token: adminKey };
    const [active] = expectOk("Read disposable bound client", await request("/rest/v1/clients?select=agency_id&id=eq." + activeId, service));
    const context = expectOk("Resolve bound provenance fixture", await request("/rest/v1/rpc/resolve_report_generation_context", {
      ...service, method: "POST", body: { p_client_id: activeId, p_agency_id: active.agency_id },
    }));
    const call = (body, identity = service) => request("/rest/v1/rpc/persist_report_revision", { ...identity, method: "POST", body });
    const body = {
      p_client_id: activeId, p_expected_context: context, p_expected_revision_id: null,
      p_window_start: "2026-11-23T09:00:00Z", p_window_end: "2026-11-30T09:00:00Z", p_mode: "scheduled",
      p_provenance: { outcome: "requires_semantic_review", provider: "synthetic", promptVersion: "http-fixture-v1", validationPolicyVersion: "fixture-v1" },
      p_evidence: [{ evidenceId: "task-1", title: "Synthetic scoped evidence", status: "done" }],
      p_candidate: { sections: [{ type: "done", claims: [{ text: "Synthetic scoped claim", evidenceIds: ["task-1"] }] }] },
    };
    for (const token of [owner, outsider, anonKey]) {
      assert.equal((await call(body, { token })).ok, false);
      assert.equal((await call({ ...body, p_client_id: client.id }, { token })).ok, false);
    }
    for (const identity of [{ token: owner }, { token: outsider }, { token: anonKey }, service]) {
      for (const table of ["revisions", "evidence", "claims", "claim_evidence"]) {
        assert.equal((await request("/rest/v1/" + table, { ...identity, schema: "report_provenance_private" })).ok, false);
        assert.equal((await request("/rest/v1/" + table, { ...identity, schema: "report_provenance_private", method: "POST", body: {} })).ok, false);
      }
    }
    const revision = expectOk("Service-role atomic append", await call(body));
    assert.match(revision, /^[a-f0-9-]{36}$/);
    const failed = await call({ ...body, p_expected_revision_id: revision,
      p_candidate: { sections: [{ type: "done", claims: [{ text: "CONFIDENTIAL_SENTINEL", evidenceIds: ["task-42"] }] }] },
    });
    assert.equal(failed.data?.code, "23503");
    assert.doesNotMatch(JSON.stringify(failed.data), /CONFIDENTIAL_SENTINEL|task-42|Synthetic scoped evidence/);
    console.log("PASS: actual Auth/PostgREST role denial, service append, sanitized FK failure and private provenance schema");
  }

  // PostgrestQueryBuilder.select removes whitespace outside quoted identifiers.
  const route = "/rest/v1/reports?" + new URLSearchParams({
    select: projection.replace(/\s+(?=(?:[^"]*"[^"]*")*[^"]*$)/g, ""),
    id: "eq." + report.id,
  });
  const single = "application/vnd.pgrst.object+json";
  const approvalRead = expectOk("Exact approval embed", await request(route, { token: owner, accept: single }));
  assert.equal(approvalRead.id, report.id);
  assert.equal(approvalRead.agency_id, agencyId);
  assert.equal(approvalRead.client_id, client.id);
  expectFields("Approval report", approvalRead, [
    "id", "agency_id", "client_id", "status", "period_start", "period_end",
    "summary_done", "summary_blockers", "summary_next_steps", "original_summary",
    "created_at", "review_opened_at", "clients",
  ]);

  const associated = Array.isArray(approvalRead.clients) ? approvalRead.clients[0] : approvalRead.clients;
  if (Array.isArray(approvalRead.clients)) assert.equal(approvalRead.clients.length, 1);
  assert.deepEqual(associated, {
    id: client.id,
    name: client.name,
    email: client.email,
    company_name: client.company_name,
    language: client.language,
    portal_token: client.portal_token,
    github_project_title: client.github_project_title,
  });
  console.log("PASS: exact approve-and-send projection resolves the correct client without FK ambiguity");

  assert.deepEqual(expectOk("Cross-agency report query", await request(route, { token: outsider })), []);
  const blocked = await request(route, { token: outsider, accept: single });
  assert.equal(blocked.status, 406);
  assert.equal(blocked.data?.code, "PGRST116");
  assert.equal(blocked.data?.clients, undefined);
  const anonymous = await request(route, { accept: single });
  assert.equal(anonymous.ok, false);
  console.log("PASS: other agency and anon cannot read the report or embedded client");

  assert.equal(await rpc("check_portal_token_status", { p_token: portal.token }), "valid");
  const portalData = await rpc("get_portal_data_by_token", { p_token: portal.token });
  assert.equal(portalData.client.id, client.id);
  assert.deepEqual(portalData.reports.map(item => item.id), [report.id]);
  assert.equal(portalData.reports[0].summary_done, "Published synthetic content");
  assert.equal(portalData.reports[0].raw_github_data, undefined);
  assert.equal(portalData.client.portal_token, undefined);
  assert.equal(JSON.stringify(portalData).includes("private-fixture-input"), false);
  assert.equal(JSON.stringify(portalData).includes(sibling.email), false);
  assert.equal(await rpc("get_portal_data_by_token", { p_token: randomUUID() }), null);
  assert.equal(await rpc("record_portal_report_open", { p_token: siblingPortal.token, p_report_id: report.id }), null);
  assert.equal(typeof (await rpc("record_portal_report_open", { p_token: portal.token, p_report_id: report.id })).opened_at, "string");
  console.log("PASS: anonymous authorized portal RPCs retain client scope and the published projection");
}

try {
  await validate();
} catch (error) {
  // Assertion diffs may contain throwaway portal keys. Emit their location only.
  console.error(error.code === "ERR_ASSERTION"
    ? error.stack.split("\n").find(line => line.includes(" at validate"))
    : error.message);
  process.exitCode = 1;
}
