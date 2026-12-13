import { SELECTOR_QUERIES } from "../../supabase/functions/_shared/github-selector-queries.ts";

export const clock = () => new Date("2026-12-14T09:34:12Z");
export const windowStart = "2026-12-07T09:00:00.000Z";
export const windowEnd = "2026-12-14T09:00:00.000Z";
export const statusFieldId = "status-field";
export const secret = "EXCLUDED_CLIENT_SENTINEL";

export function generationGitHub({ optionA = "opt-a", empty = false, fault, titleA = "Client A work https://internal.example/hidden",
  cardA = "CARD_A_PRIVATE", end = windowEnd, statusA = "done", statusB = "done", transform = rows => rows, observe = () => {} } = {}) {
  const boardId = "shared-board";
  const fieldId = "client-field";
  const page = nodes => ({ nodes, totalCount: nodes.length, pageInfo: {
    hasNextPage: false, endCursor: nodes.length ? "finished" : null,
  } });
  const task = (id, value, title, updatedAt, status = "done") => ({
    id, type: "ISSUE", updatedAt,
    content: { __typename: "Issue", title, updatedAt, closedAt: null, bodyText: secret, url: "https://example.test/" + secret },
    fieldValues: page([
      { id: id + "-assignment", __typename: "ProjectV2ItemFieldSingleSelectValue", optionId: value, field: { id: fieldId } },
      { id: id + "-status", __typename: "ProjectV2ItemFieldSingleSelectValue", optionId: status, field: { id: statusFieldId } },
    ]),
  });
  return async (url, init) => {
    if (url !== "https://api.github.com/graphql" || init.headers.Authorization !== "Bearer fixture-pat") {
      throw new Error("Unexpected synthetic GitHub request");
    }
    const { query, variables } = JSON.parse(init.body);
    let node;
    if (query === SELECTOR_QUERIES.fields) {
      const fields = fault === "status" ? [fieldId] : [fieldId, statusFieldId];
      node = { id: boardId, fields: page(fields.map(id => ({ id, __typename: "ProjectV2SingleSelectField" }))) };
    } else if (query === SELECTOR_QUERIES.options) {
      node = { id: variables.id, project: { id: boardId }, options: variables.withNames
        ? [{ id: "done", name: "Done" }, { id: "blocked", name: "Blocked" }, { id: "in_progress", name: "In Progress" }]
        : [optionA, ...(fault === "selector" ? [] : ["opt-b"])].map(id => ({ id })) };
    } else if (query === SELECTOR_QUERIES.items) {
      observe();
      const items = page(transform(empty ? [] : [
        task(cardA, optionA, titleA, new Date(Date.parse(end) - 7 * 86_400_000).toISOString(), statusA),
        task("CARD_B_PRIVATE", "opt-b", "Client B work", new Date(Date.parse(end) - 1000).toISOString(), statusB),
        task("CARD_EXCLUDED", optionA, secret, end),
      ]));
      if (fault === "partial") items.pageInfo = { hasNextPage: true, endCursor: null };
      node = { id: boardId, items };
    } else throw new Error("Unexpected selector operation");
    return Response.json({ data: { node } });
  };
}
