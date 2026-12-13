// Selector-only operations. Keep identifiers outside the legacy allowlist unless an exact operation matches.
const connection = "totalCount pageInfo { hasNextPage endCursor }";
const values = `
  ${connection}
  nodes {
    __typename
    ... on ProjectV2ItemFieldSingleSelectValue {
      id optionId field { ... on ProjectV2SingleSelectField { id } }
    }
  }`;

export const SELECTOR_QUERIES = Object.freeze({
  fields: `query($id: ID!, $first: Int!, $after: String) {
    node(id: $id) {
      ... on ProjectV2 {
        id
        fields(first: $first, after: $after) {
          ${connection}
          nodes { __typename ... on ProjectV2FieldCommon { id } }
        }
      }
    }
  }`,
  options: `query($id: ID!, $withNames: Boolean!) {
    node(id: $id) {
      ... on ProjectV2SingleSelectField { id project { id } options { id name @include(if: $withNames) } }
    }
  }`,
  items: `query($id: ID!, $first: Int!, $after: String, $valuesFirst: Int!) {
    node(id: $id) {
      ... on ProjectV2 {
        id
        items(first: $first, after: $after) {
          ${connection}
          nodes {
            id type updatedAt
            fieldValues(first: $valuesFirst) { ${values} }
            content {
              __typename
              ... on Issue { title updatedAt closedAt }
              ... on PullRequest { title updatedAt closedAt }
              ... on DraftIssue { title updatedAt }
            }
          }
        }
      }
    }
  }`,
  values: `query($id: ID!, $first: Int!, $after: String) {
    node(id: $id) {
      ... on ProjectV2Item { id project { id } updatedAt fieldValues(first: $first, after: $after) { ${values} } }
    }
  }`,
});

export function isSelectorQuery(query: string) {
  return Object.values(SELECTOR_QUERIES).some(operation => operation === query);
}
