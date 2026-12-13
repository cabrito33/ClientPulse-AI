import assert from "node:assert/strict";
import test from "node:test";
import { selectClientItems } from "../supabase/functions/_shared/client-eligibility.ts";

const startMs = Date.UTC(2026, 11, 6);
const endMs = Date.UTC(2026, 11, 13);
const agencyId = "agency-test";
const boardId = "board-test";
const fieldId = "assignment-field";
const optionIds = ["opt-a", "opt-b", "opt-unassigned"];
const [first, second] = optionIds.slice(0, 2).map((optionId, index) => ({
  agencyId, clientId: `client-${index}`, boardId, fieldId, optionId,
}));
const assignment = (optionId) => ({ fieldId, optionId });
const item = (id, optionId, overrides = {}) => ({
  id, type: "issue", title: `Fixture ${id}`, statusCategory: "done",
  updatedAtMs: startMs + 1, closedAtMs: null, assignments: [assignment(optionId)],
  ...overrides,
});

const request = (items = [], wanted = first) => ({
  scope: { agencyId, clientId: wanted.clientId },
  selector: { boardId, fieldId, optionId: wanted.optionId },
  window: { startMs, endMs },
  activeMappings: [first, second],
  snapshot: { agencyId, boardId, complete: true, fields: [{ id: fieldId, kind: "single_select", optionIds }], items },
});
const invalid = (input, reason) => assert.deepEqual(selectClientItems(input), { outcome: "invalid", reason });
const ids = result => result.items.map(row => row.sourceItemId);

test("two clients on one board receive disjoint eligible sets by stable assignment", () => {
  const items = [item("item-b", second.optionId), item("item-a", first.optionId)];
  assert.deepEqual(ids(selectClientItems(request(items))), ["item-a"]);
  assert.deepEqual(ids(selectClientItems(request(items, second))), ["item-b"]);
});

test("missing and unrelated fields cannot assign an item to a client", () => {
  const items = [
    item("missing", first.optionId, { assignments: [] }),
    item("same-option-other-field", first.optionId, { assignments: [{ fieldId: "other", optionId: first.optionId }] }),
  ];
  const result = selectClientItems(request(items));
  assert.equal(result.outcome, "empty");
  assert.deepEqual(result.items, []);
  assert.equal(result.exclusions.missing_assignment, 2);
});

test("conflicting and repeated values for the same field are ambiguous", () => {
  const items = [
    item("conflict", first.optionId, { assignments: [assignment(first.optionId), assignment(second.optionId)] }),
    item("duplicate", first.optionId, { assignments: [assignment(first.optionId), assignment(first.optionId)] }),
  ];
  const result = selectClientItems(request(items));
  assert.equal(result.outcome, "empty");
  assert.equal(result.exclusions.ambiguous_assignment, 2);
});

test("an unknown selector field invalidates the entire result", () => {
  const input = request([item("otherwise-eligible", first.optionId)]);
  invalid({ ...input, selector: { ...input.selector, fieldId: "renamed-display-label" } }, "unknown_selector_field");
});

test("an unknown configured option invalidates the entire result", () => {
  const input = request([item("otherwise-eligible", first.optionId)]);
  invalid({ ...input, selector: { ...input.selector, optionId: "removed-option" } }, "unknown_selector_option");
});

test("a known field of the wrong type invalidates the selector", () => {
  const input = request();
  const fields = [{ ...input.snapshot.fields[0], kind: "text" }];
  invalid({ ...input, snapshot: { ...input.snapshot, fields } }, "unsupported_selector_type");
});

test("inconsistent field metadata invalidates selection", () => {
  const input = request();
  const field = input.snapshot.fields[0];
  invalid({ ...input, snapshot: { ...input.snapshot, fields: [field, field] } }, "invalid_selector_metadata");
  invalid({
    ...input, snapshot: { ...input.snapshot, fields: [{ ...field, optionIds: [...optionIds, optionIds[0]] }] },
  }, "invalid_selector_metadata");
});

test("unsupported items are excluded and all three supported types are admitted", () => {
  const items = ["issue", "pull_request", "draft_issue", "redacted"].map(type => item(type, first.optionId, { type }));
  const result = selectClientItems(request(items));
  assert.deepEqual(ids(result), ["draft_issue", "issue", "pull_request"]);
  assert.equal(result.exclusions.unsupported_item_type, 1);
});

test("unknown item assignments and unavailable activity are excluded", () => {
  const items = [
    item("stale-option", "removed-item-option"),
    item("missing-time", first.optionId, { updatedAtMs: null }),
    item("invalid-time", first.optionId, { updatedAtMs: Infinity, closedAtMs: startMs }),
  ];
  const result = selectClientItems(request(items));
  assert.equal(result.outcome, "empty");
  assert.equal(result.exclusions.unknown_assignment_option, 1);
  assert.equal(result.exclusions.invalid_activity, 2);
});

test("stale work is excluded regardless of status", () => {
  const items = ["done", "in_progress", "blocked"].map(statusCategory =>
    item(statusCategory, first.optionId, { statusCategory, updatedAtMs: startMs - 1 }));
  const result = selectClientItems(request(items));
  assert.equal(result.outcome, "empty");
  assert.equal(result.exclusions.out_of_period, 3);
});

test("updated or closed activity uses an inclusive start and exclusive end", () => {
  const items = [
    item("start-update", first.optionId, { updatedAtMs: startMs }),
    item("start-close", first.optionId, { updatedAtMs: startMs - 1, closedAtMs: startMs }),
    item("last", first.optionId, { updatedAtMs: endMs - 1 }),
    item("end-update", first.optionId, { updatedAtMs: endMs }),
    item("end-close", first.optionId, { updatedAtMs: startMs - 1, closedAtMs: endMs }),
  ];
  const result = selectClientItems(request(items));
  assert.deepEqual(ids(result), ["last", "start-close", "start-update"]);
  assert.equal(result.exclusions.out_of_period, 2);
});

test("invalid windows are rejected before selection", () => {
  const input = request();
  for (const window of [
    { startMs, endMs: startMs }, { startMs: endMs, endMs: startMs }, { startMs: NaN, endMs }, { startMs, endMs: Infinity },
  ]) invalid({ ...input, window }, "invalid_window");
});

test("duplicate or incompatible active mappings invalidate selection", () => {
  const input = request([item("otherwise-eligible", first.optionId)]);
  for (const activeMappings of [
    [first, first], [first, { ...second, optionId: first.optionId }],
    [first, { ...first, optionId: second.optionId }], [first, { ...second, fieldId: "other-field" }],
    [first, { ...second, boardId: "other-board" }], [first, { ...second, agencyId: "other-agency" }],
    [first, { ...second, optionId: "unknown-option" }], [second], [{ ...first, optionId: optionIds[2] }, second],
  ]) invalid({ ...input, activeMappings }, "incompatible_mappings");
});

test("incomplete or unproven retrieval cannot produce partial results", () => {
  const input = request([item("otherwise-eligible", first.optionId)]);
  for (const complete of [false, undefined, "true"]) {
    invalid({ ...input, snapshot: { ...input.snapshot, complete } }, "incomplete_retrieval");
  }
});

test("a complete traversal with no relevant items returns a valid empty outcome", () => {
  for (const items of [[], [item("other-client", second.optionId)]]) {
    const result = selectClientItems(request(items));
    assert.equal(result.outcome, "empty");
    assert.deepEqual(result.items, []);
    assert.ok(Object.values(result.exclusions).every(count => count === 0));
  }
});

test("board and agency scope must match the trusted request", () => {
  const input = request();
  invalid({ ...input, snapshot: { ...input.snapshot, boardId: "other-board" } }, "scope_mismatch");
  invalid({ ...input, snapshot: { ...input.snapshot, agencyId: "other-agency" } }, "scope_mismatch");
  invalid({ ...input, scope: { ...input.scope, clientId: "" } }, "scope_mismatch");
});

test("repeated board item IDs invalidate even when their assignments differ", () => {
  const items = [item("same-card", first.optionId), item("same-card", second.optionId)];
  invalid(request(items), "invalid_snapshot_items");
});

test("results repeat in ID order even when retrieval order changes", () => {
  const items = Object.freeze([
    item("z", first.optionId), item("a", first.optionId), item("b", second.optionId),
    item("missing", first.optionId, { assignments: [] }),
  ]);
  const result = selectClientItems(request(items));
  assert.equal(result.outcome, "eligible");
  assert.deepEqual(ids(result), ["a", "z"]);
  assert.deepEqual(selectClientItems(request(items)), result);
  assert.deepEqual(selectClientItems(request([...items].reverse())), result);
  assert.equal(items[0].id, "z");
});

test("eligible output and diagnostics omit confidential content and surplus fields", () => {
  const confidential = {
    title: "SENTINEL_PRIVATE_TITLE", description: "SENTINEL_PRIVATE_DESCRIPTION",
    url: "https://example.test/SENTINEL_PRIVATE_URL",
  };
  const shared = [
    item("SENTINEL_HIDDEN_ID", second.optionId, confidential),
    item("unassigned", first.optionId, { ...confidential, assignments: [] }),
    item("ambiguous", first.optionId, { ...confidential, assignments: [assignment(first.optionId), assignment(second.optionId)] }),
    item("too-old", first.optionId, { ...confidential, updatedAtMs: startMs - 1 }),
    item("safe", first.optionId, { description: confidential.description, url: confidential.url, labels: ["omitted"] }),
  ];
  const result = selectClientItems(request(shared));
  assert.deepEqual(result.items, [{ sourceItemId: "safe", title: "Fixture safe", status: "done" }]);
  assert.equal(result.exclusions.missing_assignment, 1);
  assert.equal(result.exclusions.ambiguous_assignment, 1);
  assert.equal(result.exclusions.out_of_period, 1);
  assert.doesNotMatch(JSON.stringify(result), /SENTINEL|assignment-field|board-test|opt-b|agency-test/);
});

test("selector IDs must match the bounded storage vocabulary", () => {
  const input = request();
  invalid({ ...input, selector: { ...input.selector, optionId: "Display name" } }, "invalid_selector");
});

test("matching items require a valid status and a bounded nonempty title", () => {
  const items = [
    item("valid", first.optionId, { title: "  Long\n title " + "x".repeat(180), statusCategory: "blocked" }),
    item("invalid-status", first.optionId, { statusCategory: "raw column label" }),
    item("empty-title", first.optionId, { title: " " }),
  ];
  const result = selectClientItems(request(items));
  assert.deepEqual(result.items, [{ sourceItemId: "valid", title: "Long title " + "x".repeat(149), status: "blocked" }]);
  assert.equal(result.exclusions.invalid_item_data, 2);
});
