import assert from "node:assert/strict";
import test from "node:test";
import { selectClientItems } from "../supabase/functions/_shared/client-eligibility.ts";
import { fetchSelectorSnapshot } from "../supabase/functions/_shared/github-selector.ts";
import { SELECTOR_QUERIES } from "../supabase/functions/_shared/github-selector-queries.ts";
import { executeGitHubGraphQL, SecurityError, validateGraphQLQuery } from "../supabase/functions/_shared/github.ts";

const agencyId = "test-agency";
const boardId = "test-board";
const fieldId = "client-field";
const statusFieldId = "status-field";
const pat = "SYNTHETIC_PAT_SENTINEL";
const selector = { boardId, fieldId, optionId: "opt-a" };
const config = { agencyId, selector, statusFieldId, columnMapping: { done: ["Delivered"] } };
const start = "2026-12-06T00:00:00Z";
const end = "2026-12-13T00:00:00Z";
const secret = "EXCLUDED_CLIENT_SENTINEL";
const page = (nodes, { next = false, cursor = nodes.length ? "default-end" : null, total = nodes.length } = {}) => ({
  nodes, totalCount: total, pageInfo: { hasNextPage: next, endCursor: cursor },
});
const single = id => ({ id, __typename: "ProjectV2SingleSelectField" });
const fields = nodes => ({ id: boardId, fields: page(nodes ?? [single(fieldId), single(statusFieldId)]) });
const fieldOptions = (id, opts) => ({ id, project: { id: boardId }, options: opts.map(([id, name]) =>
  name ? { id, name } : { id }) });
const value = (id, optionId, forField = fieldId) => ({
  id, __typename: "ProjectV2ItemFieldSingleSelectValue", optionId, field: { id: forField },
});
const task = (id, optionId, overrides = {}) => ({
  id, type: "ISSUE", updatedAt: end, fieldValues: page([value("value-" + id, optionId)]),
  content: { __typename: "Issue", title: "Title " + id, updatedAt: start, closedAt: null },
  ...overrides,
});
const boardItems = items => ({ id: boardId, items: page(items) });
const envelope = node => Response.json({ data: { node } });

function harness(overrides = {}) {
  const calls = [];
  const handlers = {
    fields: () => fields(),
    options: ({ id, withNames }) => {
      assert.equal(withNames, id !== fieldId);
      return id === fieldId ? fieldOptions(id, [["opt-a"], ["opt-b"]]) : fieldOptions(id, [["delivered", "Delivered"]]);
    },
    items: () => boardItems([]),
    values: () => assert.fail("Unexpected nested continuation"),
    ...overrides,
  };
  const fetchFn = async (url, init) => {
    assert.equal(url, "https://api.github.com/graphql");
    assert.equal(init.method, "POST");
    assert.equal(init.headers.Authorization, "Bearer " + pat);
    const { query, variables } = JSON.parse(init.body);
    const key = Object.keys(SELECTOR_QUERIES).find(name => SELECTOR_QUERIES[name] === query);
    assert.ok(key, "Only a fixed connector query may reach transport");
    calls.push({ key, variables });
    const result = await handlers[key](variables);
    return result instanceof Response ? result : envelope(result);
  };
  return {
    calls, fetchFn,
    run: (input = config) => fetchSelectorSnapshot(pat, input, { fetchFn, sleepFn: async () => {} }),
  };
}

function select(snapshot, optionId = "opt-a") {
  return selectClientItems({
    scope: { agencyId, clientId: optionId },
    selector: { ...selector, optionId },
    activeMappings: ["opt-a", "opt-b"].map(option => ({ ...selector, agencyId, clientId: option, optionId: option })),
    window: { startMs: Date.parse(start), endMs: Date.parse(end) },
    snapshot,
  });
}

async function invalid(promise, code) {
  await assert.rejects(promise, error => {
    assert.equal(error.code, code);
    assert.doesNotMatch(error.message + JSON.stringify(error), /SENTINEL|test-board|client-field/);
    assert.equal(error.cause, undefined);
    return true;
  });
}

test("actual queries traverse item, field and nested pages before projecting disjoint client sets", async () => {
  const first = task("card-a", "opt-a", {
    fieldValues: page([value("a-status", "delivered", statusFieldId),
      ...Array.from({ length: 14 }, () => ({ __typename: "ProjectV2ItemFieldTextValue" })),
    ], { next: true, cursor: "value-1", total: 16 }),
    content: { __typename: "Issue", id: "ignored-content-id", title: "Task for A", updatedAt: start, closedAt: null },
  });
  const second = task("card-b", "opt-b", {
    content: { __typename: "Issue", title: secret, updatedAt: start, closedAt: null,
      description: secret, url: "https://example.test/" + secret, labels: [secret] },
  });
  const h = harness({
    fields: ({ after }) => ({ id: boardId, fields: after
      ? page([single(fieldId)], { cursor: "field-2", total: 2 })
      : page([single(statusFieldId)], { next: true, cursor: "field-1", total: 2 }) }),
    items: ({ after }) => ({ id: boardId, items: after
      ? page([second], { cursor: "item-2", total: 2 })
      : page([first], { next: true, cursor: "item-1", total: 2 }) }),
    values: ({ id, after, first }) => {
      assert.equal(id, "card-a");
      assert.equal(after, "value-1");
      assert.equal(first, 15);
      return { id, project: { id: boardId }, updatedAt: end,
        fieldValues: page([value("a-assignment", "opt-a")], { cursor: "value-2", total: 16 }) };
    },
  });
  const snapshot = await h.run();
  assert.equal(snapshot.complete, true);
  assert.deepEqual(snapshot.fields, [{ id: fieldId, kind: "single_select", optionIds: ["opt-a", "opt-b"] }]);
  assert.deepEqual(snapshot.items[0].assignments, [{ fieldId, optionId: "opt-a" }]);
  const a = select(snapshot);
  const b = select(snapshot, "opt-b");
  assert.deepEqual(a.items, [{ sourceItemId: "card-a", title: "Task for A", status: "done" }]);
  assert.deepEqual(b.items, [{ sourceItemId: "card-b", title: secret, status: "other" }]);
  assert.doesNotMatch(JSON.stringify(a), /SENTINEL|card-b|ignored-content-id|delivered/);
  assert.doesNotMatch(JSON.stringify(b), /Task for A|card-a/);
  assert.doesNotMatch(JSON.stringify(snapshot), /description|https:|labels|ignored-content-id/);
  assert.deepEqual(h.calls.filter(call => call.key === "fields").map(call => call.variables.after), [null, "field-1"]);
  assert.deepEqual(h.calls.filter(call => call.key === "items").map(call => call.variables.after), [null, "item-1"]);
});

test("absence is classified only after terminal nested coverage", async () => {
  const noAssignment = task("card-a", "opt-a", {
    fieldValues: page([{ __typename: "ProjectV2ItemFieldTextValue" }], { next: true, cursor: "value-1", total: 2 }),
  });
  const h = harness({
    items: () => boardItems([noAssignment]),
    values: () => ({ id: "card-a", project: { id: boardId }, updatedAt: end,
      fieldValues: page([value("status", "delivered", statusFieldId)], { cursor: "value-2", total: 2 }) }),
  });
  const result = select(await h.run());
  assert.equal(result.outcome, "empty");
  assert.equal(result.exclusions.missing_assignment, 1);
});

test("missing and repeated cursors, bad totals and truncated values fail closed", async () => {
  const first = task("card-a", "opt-a", {
    fieldValues: page([value("value-a", "opt-a")], { next: true, cursor: "value-1", total: 2 }),
  });
  for (const fieldValues of [
    page([value("value-b", "opt-b")], { cursor: "value-1", total: 2 }),
    page([], { next: true, cursor: null, total: 2 }),
    page([], { total: 2 }),
    page([value("value-b", "opt-b")], { cursor: "value-2", total: 3 }),
  ]) {
    const h = harness({
      items: () => boardItems([first]),
      values: () => ({ id: "card-a", project: { id: boardId }, updatedAt: end, fieldValues }),
    });
    await invalid(h.run(), "incomplete_retrieval");
  }
  for (const key of ["fields", "items"]) {
    const h = harness({ [key]: () => ({ id: boardId, [key]: page([single(fieldId)], { next: true, cursor: null, total: 2 }) }) });
    await invalid(h.run(), "incomplete_retrieval");
  }
});

test("the shared transport budget stops pages with more data remaining", async () => {
  let index = 0;
  const h = harness({ items: () => {
    index++;
    return { id: boardId, items: page([task("card-" + index, "opt-a")], { next: true, cursor: "item-" + index, total: 500 }) };
  } });
  await invalid(h.run(), "budget_exhausted");
  assert.equal(h.calls.length, 100);
});

test("duplicate item identities across pages invalidate even a matching assignment", async () => {
  const h = harness({ items: ({ after }) => ({ id: boardId, items: after
    ? page([task("duplicate", "opt-b")], { cursor: "item-2", total: 2 })
    : page([task("duplicate", "opt-a")], { next: true, cursor: "item-1", total: 2 }) }) });
  await invalid(h.run(), "duplicate_item");
});

test("wrong board on metadata, item or continuation pages invalidates retrieval", async () => {
  for (const overrides of [
    { fields: () => ({ ...fields(), id: "wrong-board" }) },
    { options: ({ id }) => ({ ...fieldOptions(id, [["opt-a"]]), project: { id: "wrong-board" } }) },
    { items: () => ({ ...boardItems([]), id: "wrong-board" }) },
    {
      items: () => boardItems([task("card-a", "opt-a", {
        fieldValues: page([value("a1", "opt-a")], { cursor: "v1", total: 2, next: true }),
      })]),
      values: () => ({ id: "card-a", updatedAt: end, project: { id: "wrong-board" }, fieldValues: page([]) }),
    },
  ]) await invalid(harness(overrides).run(), "scope_mismatch");
});

test("nested continuation must belong to the same unchanged card", async () => {
  const items = () => boardItems([task("card-a", "opt-a", {
    fieldValues: page([value("a1", "opt-a")], { cursor: "v1", total: 2, next: true }),
  })]);
  for (const [id, updatedAt, reason] of [
    ["other-card", end, "scope_mismatch"], ["card-a", start, "incomplete_retrieval"],
  ]) {
    const h = harness({ items, values: () => ({ id, project: { id: boardId }, updatedAt, fieldValues: page([]) }) });
    await invalid(h.run(), reason);
  }
});

test("unknown fields and options, duplicate options and unsupported fields fail before item reads", async () => {
  for (const [overrides, reason] of [
    [{ fields: () => fields([single("unknown")]) }, "unknown_field"],
    [{ options: ({ id }) => fieldOptions(id, [["other"]]) }, "unknown_option"],
    [{ options: ({ id }) => fieldOptions(id, [["opt-a"], ["opt-a"]]) }, "invalid_selector"],
    [{ fields: () => fields([{ id: fieldId, __typename: "ProjectV2Field" }]) }, "unsupported_field"],
  ]) {
    const h = harness(overrides);
    await invalid(h.run(), reason);
    assert.ok(h.calls.every(call => call.key !== "items"));
  }
});

test("out of contract config is rejected and never sent to transport", async () => {
  const h = harness();
  for (const input of [
    { ...config, selector: { ...selector, optionId: "not-an id" } },
    { ...config, statusFieldId: fieldId },
  ]) await invalid(h.run(input), "invalid_selector");
  assert.deepEqual(h.calls, []);
});

test("all documented supported types normalize by enum and content discriminator", async () => {
  const items = [
    task("pr", "opt-a", { type: "PULL_REQUEST", content: { __typename: "PullRequest", title: "PR", updatedAt: start, closedAt: start } }),
    task("draft", "opt-a", { type: "DRAFT_ISSUE", content: { __typename: "DraftIssue", title: "Draft", updatedAt: start } }),
    task("issue", "opt-a"),
  ];
  const snapshot = await harness({ items: () => boardItems(items) }).run();
  assert.deepEqual(snapshot.items.map(item => item.type), ["pull_request", "draft_issue", "issue"]);
  assert.deepEqual(select(snapshot).items.map(item => item.sourceItemId), ["draft", "issue", "pr"]);
  await invalid(harness({ items: () => boardItems([task("unknown", "opt-a", { type: "UNKNOWN" })]) }).run(), "unsupported_item_type");
  await invalid(harness({ items: () => boardItems([task("wrong", "opt-a", { type: "DRAFT_ISSUE" })]) }).run(), "invalid_response");
});

test("null, inaccessible and malformed data cannot produce a snapshot", async () => {
  for (const overrides of [
    { fields: () => null },
    { items: () => boardItems([null]) },
    { items: () => boardItems([task("null-content", "opt-a", { content: null })]) },
    { items: () => boardItems([task("redacted", "opt-a", { type: "REDACTED", content: null })]) },
    { items: () => boardItems([task("null-value", "opt-a", { fieldValues: page([null]) })]) },
  ]) await invalid(harness(overrides).run(), "inaccessible_data");

  for (const items of [
    () => ({ id: boardId, items: { bad: "shape" } }),
    () => boardItems([task("missing-values", "opt-a", { fieldValues: undefined })]),
    () => boardItems([task("bad-value", "opt-a", { fieldValues: page([value("value", null)]) })]),
  ]) await invalid(harness({ items }).run(), "invalid_response");
});

test("partial, malformed and raw GraphQL errors never expose upstream detail", async () => {
  for (const errors of [[{ message: secret + pat }], { message: secret }, null]) {
    const h = harness({ items: () => Response.json({ data: { node: boardItems([task("hidden", "opt-a")]) }, errors }) });
    await invalid(h.run(), "upstream_failure");
  }
  const h = harness({ items: () => new Response(secret + pat, { status: 500 }) });
  await invalid(h.run(), "upstream_failure");
  await assert.rejects(executeGitHubGraphQL(pat, SELECTOR_QUERIES.items, {}, {
    fetchFn: async () => Response.json({ message: secret + pat }, { status: 500 }),
  }), { message: "Invalid selector GraphQL response." });
  const legacyQuery = "query { viewer { login } }";
  await assert.rejects(executeGitHubGraphQL(pat, legacyQuery, {}, {
    fetchFn: async () => Response.json({ data: { viewer: { login: "fixture" } }, errors: [{ message: "partial" }] }),
  }), /GitHub GraphQL Error: partial/);
  const response = await executeGitHubGraphQL(pat, legacyQuery, {}, {
    fetchFn: async () => Response.json({ data: { viewer: { login: "fixture" } } }),
  });
  assert.equal(response.viewer.login, "fixture");
});

test("persistent rate limiting is bounded and retains its safe classification", async () => {
  const h = harness({ items: () => new Response(secret + pat, { status: 429, headers: { "Retry-After": "1" } }) });
  await invalid(h.run(), "rate_limited");
  assert.equal(h.calls.filter(call => call.key === "items").length, 3);
});

test("the window uses the content update or close instant, never a card update substitute", async () => {
  const content = (updatedAt, closedAt) => ({ __typename: "Issue", title: "Fixture", updatedAt, closedAt });
  const items = [
    task("at-start", "opt-a"), task("at-end", "opt-a", { updatedAt: start, content: content(end, null) }),
    task("closed", "opt-a", { content: content("2026-12-05T23:59:59Z", "2026-12-12T23:59:59.9999Z") }),
  ];
  const snapshot = await harness({ items: () => boardItems(items) }).run();
  assert.equal(snapshot.items[2].closedAtMs, Date.parse(end) - 1);
  assert.deepEqual(select(snapshot).items.map(item => item.sourceItemId), ["at-start", "closed"]);
  for (const timestamp of ["December 6, 2026", "2026-02-29T00:00:00Z", null, "2026-12-06T24:00:00Z"]) {
    const h = harness({ items: () => boardItems([task("bad", "opt-a", { content: content(timestamp, null) })]) });
    await invalid(h.run(), "invalid_timestamp");
  }
});

test("a complete board may produce an empty eligible result", async () => {
  const snapshot = await harness().run();
  assert.equal(snapshot.complete, true);
  assert.equal(select(snapshot).outcome, "empty");
  assert.deepEqual(select(snapshot).items, []);
});

test("only fixed queries gain the selector identifiers and source restrictions still apply", () => {
  for (const query of Object.values(SELECTOR_QUERIES)) {
    assert.doesNotThrow(() => validateGraphQLQuery(query));
    assert.doesNotMatch(query, /\b(repository|body|bodyText|assignees|labels|url|login)\b/);
  }
  assert.throws(() => validateGraphQLQuery("query { node(id: \"x\") { ... on ProjectV2Item { type } } }"), SecurityError);
  for (const forbidden of ["repository", "blob", "tree", "commits", "file"]) {
    assert.throws(() => validateGraphQLQuery(SELECTOR_QUERIES.items.replace("closedAt", forbidden)), SecurityError);
  }
});

test("conflicting assignment rows remain ambiguous and duplicate value identities fail closed", async () => {
  const ambiguous = task("ambiguous", "opt-a", {
    fieldValues: page([value("a-1", "opt-a"), value("a-2", "opt-b")]),
  });
  const result = select(await harness({ items: () => boardItems([ambiguous]) }).run());
  assert.equal(result.outcome, "empty");
  assert.equal(result.exclusions.ambiguous_assignment, 1);
  const duplicate = task("duplicate", "opt-a", {
    fieldValues: page([value("same-value", "opt-a"), value("same-value", "opt-b")]),
  });
  await invalid(harness({ items: () => boardItems([duplicate]) }).run(), "incomplete_retrieval");
});

test("the shared deadline interrupts a rate-limit wait before another request", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(AbortSignal, "timeout", ms => {
    assert.equal(ms, 30_000);
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("Deadline expired", "TimeoutError")), ms);
    return controller.signal;
  });

  const h = harness({ items: () => {
    t.mock.timers.tick(25_000);
    return new Response(null, { status: 429, headers: { "Retry-After": "10" } });
  } });
  const clearRetry = t.mock.method(globalThis, 'clearTimeout');
  let outcome;
  const completion = fetchSelectorSnapshot(pat, config, { fetchFn: h.fetchFn })
    .then(() => { outcome = "resolved"; }, error => { outcome = error.code; });
  try {
    await new Promise(setImmediate);
    assert.equal(h.calls.filter(call => call.key === "items").length, 1);
    assert.equal(outcome, undefined, "rate-limit wait has started");
    t.mock.timers.tick(5_000);
    await new Promise(setImmediate);
    assert.equal(outcome, "budget_exhausted", "the result must reject at the deadline, before retry time");
    assert.equal(clearRetry.mock.callCount(), 1, "the active retry timer is cleared");
  } finally {
    t.mock.timers.tick(10_000);
    await completion;
  }
  assert.equal(h.calls.filter(call => call.key === "items").length, 1);
});

test("the shared deadline also interrupts a stalled response body", async t => {
  const deadline = new AbortController();
  t.mock.method(AbortSignal, "timeout", () => deadline.signal);
  let stream;
  const h = harness({ items: () => new Response(new ReadableStream({ start(controller) { stream = controller; } })) });
  const result = invalid(h.run(), "budget_exhausted");
  try {
    await new Promise(setImmediate);
    assert.ok(stream, "response body consumption has started");
    deadline.abort(new DOMException("Deadline expired", "TimeoutError"));
    await result;
  } finally {
    stream?.close();
  }
  assert.equal(h.calls.filter(call => call.key === "items").length, 1);
});
