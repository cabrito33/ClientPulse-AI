import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServerClient } from "@supabase/ssr";

const [statusFile, authFile, generationFile] = process.argv.slice(2);
const { API_URL, ANON_KEY } = JSON.parse(await readFile(statusFile, "utf8"));
const { owner, outsider } = JSON.parse(await readFile(authFile, "utf8"));
const history = JSON.parse(await readFile(generationFile, "utf8"));
assert.equal(API_URL, "http://127.0.0.1:54321");
const generated = history.find(row => row.id === history[1].id && row.status === "fallback_requires_review");
assert.ok(generated);
const scope = { clientId: generated.id, windowStart: generated.window.start, windowEnd: generated.window.end };
const read = { ...scope, operation: "readRevision" };
const nextCli = "node_modules/next/dist/bin/next";
const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: API_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON_KEY,
  NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3100", NEXT_PUBLIC_USE_MOCK: "false",
  NEXT_DIST_DIR: ".next-check", NEXT_TELEMETRY_DISABLED: "1" };

async function cookiesFor(token) {
  let cookies = [];
  const client = createServerClient(API_URL, ANON_KEY, { cookies: {
    getAll: () => cookies,
    setAll: values => { cookies = values; },
  } });
  const { error } = await client.auth.setSession({ access_token: token, refresh_token: "unused-disposable-refresh" });
  assert.equal(error, null);
  assert.ok(cookies.length);
  return cookies.map(cookie => `${cookie.name}=${encodeURIComponent(cookie.value)}`).join("; ");
}

async function request(port, body, cookie, expected) {
  const res = await fetch(`http://127.0.0.1:${port}/api/report-review`, { method: "POST",
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  const value = await res.json();
  assert.equal(res.status, expected, JSON.stringify(value?.code ?? "Unexpected status"));
  return value;
}

async function ready(port, process) {
  for (let count = 0; count < 60 && process.exitCode === null; count++) {
    const response = await fetch(`http://127.0.0.1:${port}/api/report-review`, {
      method: "POST", signal: AbortSignal.timeout(2000),
    }).catch(() => null);
    if (response?.status === 400) return;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw new Error("Next route did not become ready");
}

const build = spawn(process.execPath, [nextCli, "build"], { env, stdio: "inherit" });
assert.equal((await once(build, "exit"))[0], 0);
const servers = [3100, 3101].map((port, index) => spawn(process.execPath,
  [nextCli, "start", "--hostname", "127.0.0.1", "--port", String(port)],
  { env: { ...env, CLIENTPULSE_REVIEW_PORT: index ? "" : "54328" }, stdio: "inherit" }));
try {
  await Promise.all(servers.map((server, index) => ready(3100 + index, server)));
  const [ownerCookie, outsiderCookie] = await Promise.all([cookiesFor(owner), cookiesFor(outsider)]);
  assert.deepEqual(await request(3101, read, ownerCookie, 503), { code: "rollout_disabled" });
  assert.deepEqual(await request(3100, read, null, 401), { code: "unauthenticated" });
  assert.deepEqual(await request(3100, read, outsiderCookie, 404), { code: "not_found" });
  const displayed = (await request(3100, read, ownerCookie, 200)).revision;
  assert.ok(displayed.approval.effectiveApproval);
  const saved = await request(3100, { ...scope, operation: "saveRevision", expectedRevisionId: displayed.revisionId,
    candidate: { sections: displayed.sections } }, ownerCookie, 200);
  const revised = (await request(3100, read, ownerCookie, 200)).revision;
  assert.equal(revised.revisionId, saved.revisionId);
  assert.equal(revised.renderDigest, displayed.renderDigest);
  assert.equal(revised.approval.effectiveApproval, null);
  const approved = await request(3100, { ...scope, operation: "approveRevision", expectedRevisionId: revised.revisionId,
    renderDigest: revised.renderDigest, recipientBinding: revised.approval.recipientIntent.binding,
    confirmation: { version: "review-v1", claimIds: revised.approval.requiredConfirmations.claimIds,
      claimsReviewed: true, deliverableConfirmed: true, recipientConfirmed: true } }, ownerCookie, 200);
  assert.deepEqual((await request(3100, read, ownerCookie, 200)).revision.approval.effectiveApproval, approved);
  console.log("PASS: actual Next review route uses real SSR Auth, scoped PostgREST and the real Deno handler; disabled runtime, correction and approval verified");
} finally {
  for (const server of servers) server.kill();
}
