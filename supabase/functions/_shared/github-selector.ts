import type { ClientEligibilityInput } from "./client-eligibility.ts";
import { categorizeTaskStatus, executeGitHubGraphQL, GitHubRateLimitError,
  type ColumnMappingConfig, type GraphQLRequestOptions } from "./github.ts";
import { SELECTOR_QUERIES } from "./github-selector-queries.ts";

type Snapshot = ClientEligibilityInput["snapshot"];
type BoardItem = Snapshot["items"][number];
type BoardScope = Pick<ClientEligibilityInput, "selector"> & {
  agencyId: string;
  statusFieldId?: string;
  columnMapping?: ColumnMappingConfig;
};
type Transport = Pick<GraphQLRequestOptions, "fetchFn" | "sleepFn">;
type Row = Record<string, unknown>;
type Failure = "invalid_selector" | "unknown_field" | "unsupported_field" | "unknown_option" | "scope_mismatch"
  | "invalid_response" | "inaccessible_data" | "incomplete_retrieval" | "duplicate_item" | "unsupported_item_type"
  | "invalid_timestamp" | "budget_exhausted" | "rate_limited" | "upstream_failure" | "status_unavailable";

export class SelectorRetrievalError extends Error {
  readonly code: Failure;

  constructor(code: Failure) {
    super(`GitHub selector retrieval failed: ${code}`);
    this.name = "SelectorRetrievalError";
    this.code = code;
  }
}

const PAGE_SIZE = 50;
const VALUE_PAGE_SIZE = 15;
const MAX_HTTP_REQUESTS = 100;
const REQUEST_DEADLINE_MS = 30_000;
const itemTypes = [
  { enumValue: "ISSUE", contentType: "Issue", type: "issue" },
  { enumValue: "PULL_REQUEST", contentType: "PullRequest", type: "pull_request" },
  { enumValue: "DRAFT_ISSUE", contentType: "DraftIssue", type: "draft_issue" },
] as const;

function fail(code: Failure): never {
  throw new SelectorRetrievalError(code);
}

function record(value: unknown): Row {
  if (value === null) fail("inaccessible_data");
  if (typeof value !== "object" || !value || Array.isArray(value)) fail("invalid_response");
  return value as Row;
}

function identifier(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 256) fail("invalid_response");
  return value;
}

function uniqueRows(rows: Row[], reason: Failure): Map<string, Row> {
  const byId = new Map<string, Row>();
  for (const row of rows) {
    const id = identifier(row.id);
    if (byId.has(id)) fail(reason);
    byId.set(id, row);
  }
  return byId;
}

async function allPages(first: unknown, size: number, next: (after: string) => Promise<unknown>) {
  const rows: Row[] = [];
  const seen = new Set<string>();
  let count: number | undefined;
  let raw = first;

  while (true) {
    const page = record(raw);
    const info = record(page.pageInfo);
    const { nodes, totalCount } = page;
    const { hasNextPage, endCursor } = info;
    if (!Array.isArray(nodes) || nodes.length > size || typeof totalCount !== "number" ||
        !Number.isSafeInteger(totalCount) || totalCount < 0 || typeof hasNextPage !== "boolean") fail("invalid_response");
    if (count !== undefined && count !== totalCount) fail("incomplete_retrieval");
    count = totalCount;
    rows.push(...nodes.map(record));

    if (endCursor !== null && (typeof endCursor !== "string" || !endCursor.trim() ||
        endCursor.length > 4096 || seen.has(endCursor))) fail("incomplete_retrieval");
    if (nodes.length > 0 && endCursor === null) fail("incomplete_retrieval");
    if (!hasNextPage) {
      if (rows.length !== count) fail("incomplete_retrieval");
      return rows;
    }
    if (typeof endCursor !== "string" || !nodes.length || rows.length >= count) fail("incomplete_retrieval");
    seen.add(endCursor);
    raw = await next(endCursor);
  }
}

function timestamp(value: unknown): number {
  const match = typeof value === "string" && /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/.exec(value);
  if (!match) fail("invalid_timestamp");
  const normalized = `${match[1]}.${(match[2] ?? "").padEnd(3, "0").slice(0, 3)}Z`;
  const time = Date.parse(normalized);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== normalized) fail("invalid_timestamp");
  return time;
}

type ReadNode = (query: string, id: string, variables?: Row) => Promise<Row>;

function createReader(pat: string, transport: Transport) {
  const signal = AbortSignal.timeout(REQUEST_DEADLINE_MS);
  const fetchFn = transport.fetchFn ?? fetch;
  let requests = 0;
  const checkDeadline = () => { if (signal.aborted) fail("budget_exhausted"); };
  const read: ReadNode = async (query, id, variables) => {
    let data: unknown;
    try {
      data = await executeGitHubGraphQL(pat, query, { ...variables, id }, {
        signal,
        sleepFn: transport.sleepFn,
        fetchFn: (url, init) => {
          checkDeadline();
          if (requests >= MAX_HTTP_REQUESTS) fail("budget_exhausted");
          requests++;
          return fetchFn(url, { ...init, redirect: "error" });
        },
      });
    } catch (error) {
      checkDeadline();
      if (error instanceof SelectorRetrievalError) throw error;
      fail(error instanceof GitHubRateLimitError ? "rate_limited" : "upstream_failure");
    }
    checkDeadline();
    if (data === undefined) fail("invalid_response");
    const node = record(record(data).node);
    if (node.id !== id) fail("scope_mismatch");
    return node;
  };
  return { read, checkDeadline };
}

async function readOptions(read: ReadNode, boardId: string, fields: Map<string, Row>, id: string, withNames: boolean) {
  const field = fields.get(id);
  if (!field) fail("unknown_field");
  if (field.__typename !== "ProjectV2SingleSelectField") fail("unsupported_field");
  const node = await read(SELECTOR_QUERIES.options, id, { withNames });
  if (record(node.project).id !== boardId) fail("scope_mismatch");
  if (!Array.isArray(node.options)) fail("invalid_selector");
  const options = uniqueRows(node.options.map(record), "invalid_selector");
  for (const [optionId, option] of options) {
    if (!validSelectorId(optionId) || (withNames && typeof option.name !== "string")) fail("invalid_selector");
  }
  return options;
}

const validSelectorId = (id: string) => typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);

async function normalizeItem(
  read: ReadNode, row: Row, id: string, scope: BoardScope, statusOptions: Map<string, Row>,
): Promise<BoardItem> {
  if (row.type === "REDACTED") fail("inaccessible_data");
  const itemType = itemTypes.find(candidate => candidate.enumValue === row.type);
  if (!itemType) fail("unsupported_item_type");
  const content = record(row.content);
  if (content.__typename !== itemType.contentType || typeof content.title !== "string") fail("invalid_response");
  const updatedAtMs = timestamp(content.updatedAt);
  const closedAtMs = itemType.type === "draft_issue" || content.closedAt === null ? null : timestamp(content.closedAt);
  timestamp(row.updatedAt);

  const values = await allPages(row.fieldValues, VALUE_PAGE_SIZE, async after => {
    const node = await read(SELECTOR_QUERIES.values, id, { after, first: VALUE_PAGE_SIZE });
    if (record(node.project).id !== scope.selector.boardId) fail("scope_mismatch");
    if (node.updatedAt !== row.updatedAt) fail("incomplete_retrieval");
    return node.fieldValues;
  });
  for (const value of values) identifier(value.__typename);
  const singles = uniqueRows(values.filter(value => value.__typename === "ProjectV2ItemFieldSingleSelectValue"),
    "incomplete_retrieval");
  const assignments: BoardItem["assignments"][number][] = [];
  const statuses: unknown[] = [];
  for (const value of singles.values()) {
    const fieldId = identifier(record(value.field).id);
    if (fieldId === scope.selector.fieldId) {
      assignments.push({ fieldId, optionId: identifier(value.optionId) });
    } else if (fieldId === scope.statusFieldId) {
      statuses.push(value.optionId);
    }
  }
  const statusName = statuses.length === 1 && typeof statuses[0] === "string" ? statusOptions.get(statuses[0])?.name : undefined;
  return {
    id, type: itemType.type, title: content.title, updatedAtMs, closedAtMs, assignments,
    statusCategory: typeof statusName === "string" ? categorizeTaskStatus(statusName, scope.columnMapping) : "other",
  };
}

/** Fetch a scoped snapshot after the server has authorized the agency, board and selector. */
export async function fetchSelectorSnapshot(pat: string, scope: BoardScope, transport: Transport = {}): Promise<Snapshot> {
  const { agencyId, selector, statusFieldId } = scope;
  const { boardId, fieldId, optionId } = selector;
  if (![agencyId, boardId, fieldId, optionId].every(validSelectorId) ||
      (statusFieldId !== undefined && (!validSelectorId(statusFieldId) || statusFieldId === fieldId))) {
    fail("invalid_selector");
  }
  const { read, checkDeadline } = createReader(pat, transport);
  const readFields = async (after: string | null) => (await read(SELECTOR_QUERIES.fields, boardId, { after, first: PAGE_SIZE })).fields;
  const fields = uniqueRows(await allPages(await readFields(null), PAGE_SIZE, readFields), "invalid_selector");
  const options = await readOptions(read, boardId, fields, fieldId, false);
  if (!options.has(optionId)) fail("unknown_option");
  const statusOptions = statusFieldId ? await readOptions(read, boardId, fields, statusFieldId, true).catch(error => {
    if (error instanceof SelectorRetrievalError && ["unknown_field", "unsupported_field", "invalid_selector"].includes(error.code)) {
      fail("status_unavailable");
    }
    throw error;
  }) : new Map<string, Row>();

  const readItems = async (after: string | null) => (await read(SELECTOR_QUERIES.items, boardId, {
    after, first: PAGE_SIZE, valuesFirst: VALUE_PAGE_SIZE,
  })).items;
  const fetched = uniqueRows(await allPages(await readItems(null), PAGE_SIZE, readItems), "duplicate_item");
  const items: BoardItem[] = [];
  for (const [id, row] of fetched) items.push(await normalizeItem(read, row, id, scope, statusOptions));
  checkDeadline();
  return { agencyId, boardId, complete: true, fields: [{ id: fieldId, kind: "single_select", optionIds: [...options.keys()] }], items };
}
