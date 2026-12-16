const supportedItemTypes = new Set(["issue", "pull_request", "draft_issue"]);
const reportStatuses = ["done", "in_progress", "blocked", "other"] as const;
export const eligibilityPolicyVersion = "cp2-eligibility-v1";
type ReportStatus = typeof reportStatuses[number];

type Scope = { agencyId: string; clientId: string };
type Selector = { boardId: string; fieldId: string; optionId: string };
type ReportingWindow = { startMs: number; endMs: number };

type BoardItem = {
  id: string;
  type: string;
  title: string;
  statusCategory: string;
  updatedAtMs: number | null;
  closedAtMs: number | null;
  assignments: readonly { fieldId: string; optionId: string }[];
};

export type ClientEligibilityInput = {
  scope: Scope;
  selector: Selector;
  window: ReportingWindow;
  // All current mappings for the trusted agency and board, including the requested client.
  activeMappings: readonly (Scope & Selector)[];
  snapshot: {
    agencyId: string;
    boardId: string;
    // The retriever proved complete item, field, option and item-assignment coverage.
    complete: boolean;
    fields: readonly { id: string; kind: string; optionIds: readonly string[] }[];
    items: readonly BoardItem[];
  };
};

export type EligibleItem = { sourceItemId: string; title: string; status: ReportStatus };

type Exclusion = "missing_assignment" | "ambiguous_assignment" | "unknown_assignment_option"
  | "unsupported_item_type" | "invalid_activity" | "out_of_period" | "invalid_item_data";

type InvalidReason = "scope_mismatch" | "invalid_selector" | "invalid_window" | "incomplete_retrieval"
  | "unknown_selector_field" | "invalid_selector_metadata" | "unsupported_selector_type"
  | "unknown_selector_option" | "incompatible_mappings" | "invalid_snapshot_items";

export type ClientEligibilityResult =
  | { outcome: "invalid"; reason: InvalidReason }
  | { outcome: "empty" | "eligible"; items: EligibleItem[]; exclusions: Record<Exclusion, number> };

const validId = (id: string) => typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);
const validInstant = (value: number | null): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && Math.abs(value) <= 8.64e15;

function invalid(reason: InvalidReason): ClientEligibilityResult {
  return { outcome: "invalid", reason };
}

function mappingsAgree({ scope, selector, activeMappings }: ClientEligibilityInput, options: Set<string>) {
  const clients = new Set<string>();
  const assignedOptions = new Set<string>();
  let requestedMatch = false;

  for (const mapping of activeMappings) {
    if (mapping.agencyId !== scope.agencyId || mapping.boardId !== selector.boardId ||
        mapping.fieldId !== selector.fieldId || !validId(mapping.clientId) || !options.has(mapping.optionId) ||
        clients.has(mapping.clientId) || assignedOptions.has(mapping.optionId)) return false;

    clients.add(mapping.clientId);
    assignedOptions.add(mapping.optionId);
    if (mapping.clientId === scope.clientId) requestedMatch = mapping.optionId === selector.optionId;
  }
  return requestedMatch;
}

// Consistency check for a server-authorized snapshot. Callers must establish authorization and coverage.
export function selectClientItems(input: ClientEligibilityInput): ClientEligibilityResult {
  const { scope, selector, snapshot, window } = input;
  if (!validId(scope.agencyId) || !validId(scope.clientId) ||
      scope.agencyId !== snapshot.agencyId || selector.boardId !== snapshot.boardId) return invalid("scope_mismatch");
  if (![selector.boardId, selector.fieldId, selector.optionId].every(validId)) return invalid("invalid_selector");
  if (!validInstant(window.startMs) || !validInstant(window.endMs) || window.startMs >= window.endMs) {
    return invalid("invalid_window");
  }
  if (snapshot.complete !== true) return invalid("incomplete_retrieval");

  const fields = snapshot.fields.filter(field => field.id === selector.fieldId);
  if (!fields.length) return invalid("unknown_selector_field");
  if (fields.length !== 1) return invalid("invalid_selector_metadata");
  const [field] = fields;
  if (field.kind !== "single_select") return invalid("unsupported_selector_type");
  const options = new Set(field.optionIds);
  if (options.size !== field.optionIds.length || !field.optionIds.every(validId)) return invalid("invalid_selector_metadata");
  if (!options.has(selector.optionId)) return invalid("unknown_selector_option");
  if (!mappingsAgree(input, options)) return invalid("incompatible_mappings");

  const exclusions: Record<Exclusion, number> = {
    missing_assignment: 0, ambiguous_assignment: 0, unknown_assignment_option: 0,
    unsupported_item_type: 0, invalid_activity: 0, out_of_period: 0, invalid_item_data: 0,
  };
  const items: EligibleItem[] = [];
  const seen = new Set<string>();
  const inWindow = (time: number | null) => time !== null && time >= window.startMs && time < window.endMs;

  for (const item of snapshot.items) {
    if (typeof item.id !== "string" || !item.id.trim() || seen.has(item.id)) return invalid("invalid_snapshot_items");
    seen.add(item.id);

    const assignments = item.assignments.filter(assignment => assignment.fieldId === selector.fieldId);
    if (!assignments.length) {
      exclusions.missing_assignment++;
      continue;
    }
    if (assignments.length !== 1) {
      exclusions.ambiguous_assignment++;
      continue;
    }
    const optionId = assignments[0].optionId;
    if (!options.has(optionId)) {
      exclusions.unknown_assignment_option++;
      continue;
    }
    if (optionId !== selector.optionId) continue;

    if (!supportedItemTypes.has(item.type)) {
      exclusions.unsupported_item_type++;
      continue;
    }

    const activity = [item.updatedAtMs, item.closedAtMs].filter(time => time !== null);
    if (!activity.length || !activity.every(validInstant)) {
      exclusions.invalid_activity++;
      continue;
    }
    if (!activity.some(inWindow)) {
      exclusions.out_of_period++;
      continue;
    }

    const status = reportStatuses.find(candidate => candidate === item.statusCategory);
    const title = typeof item.title === "string" ? item.title.trim().replace(/\s+/g, " ").slice(0, 160) : "";
    if (!status || !title) {
      exclusions.invalid_item_data++;
      continue;
    }
    items.push({ sourceItemId: item.id, title, status });
  }
  items.sort((a, b) => a.sourceItemId < b.sourceItemId ? -1 : a.sourceItemId > b.sourceItemId ? 1 : 0);
  return { outcome: items.length ? "eligible" : "empty", items, exclusions };
}
