# Phase 2C.1 · Client eligibility policy

DP-03A implements the deterministic selection portion of [CP2-02](prd.md#cp2-02--select-one-clients-tasks-from-a-shared-board) and [DP-03](initial-backlog.md), following [ADR-03](architecture-decisions.md) and the [selection contract](api-contracts-design.md#selection-and-version-contract). The [policy](../../supabase/functions/_shared/client-eligibility.ts) runs against synthetic, normalized inputs. Product approval of the selector and verification against real GitHub metadata remain pending.

## Synthetic contract

- A trusted server supplies the authorized agency and client, the configured board, field and option IDs, and the complete active mapping set for that agency and board. It also supplies a scoped board snapshot with validated field metadata and assignment pairs. IDs are opaque and case-sensitive. Only the configured field ID is considered. The selected field must represent a single-select field and contain the selected option.
- Every active mapping must use the same validated field on that board. Each option can belong to at most one client and each client can appear only once. The requested mapping must be present and match. Before enrollment, enforce these rules atomically in the database with the active pointer update. This policy checks one supplied snapshot and cannot prevent concurrent conflicting writes.
- The retriever attests completeness after checking board identity, response integrity, all item pages, field and option coverage, and the configured field values on every item. The policy requires a positive attestation. Duplicate item IDs invalidate the snapshot. A server querying on behalf of a client must resolve ownership and board access independently. The policy compares scope claims within trusted inputs and does not authenticate callers or establish coverage on its own.
- Issues, pull requests and draft issues can qualify. A task qualifies by activity if either its update or close instant lies in the server-computed half-open UTC window `[startMs, endMs)`. The contract uses integer epoch milliseconds. The start is included and the end excluded. Missing or invalid activity is excluded. No status bypasses the window. Status categorization stays separate and uses the existing bounded categories, including `other`.

## Results and privacy

| Outcome | Meaning |
| --- | --- |
| `invalid` | Returns a fixed reason code and no items. Scope mismatch, an invalid window or selector, inconsistent mappings, and incomplete or duplicate-item snapshots invalidate the whole result. |
| `empty` | The selection is valid and complete, with zero eligible tasks. |
| `eligible` | Contains only matching tasks in stable item-ID order. Each entry contains an internal source item ID, a whitespace-normalized title limited to 160 UTF-16 code units and a bounded status category. |

Missing assignments, multiple values for the same field, unknown item option IDs, unsupported item types, out-of-period work and invalid item data can only exclude items. Aggregate reason counts omit identifiers and content. Items assigned to another known option are omitted without a count. Keep the aggregate diagnostics in the authorized manager workflow. The projection omits every description, label, assignee and URL, plus the titles of excluded items. Titles from eligible items remain untrusted. Before invoking a model, the future adapter must replace internal IDs with report-local references and apply the approved minimization and input controls. The policy neither logs nor calls providers.

## Legacy paths and DP-03B

The [current connector](../../supabase/functions/_shared/github.ts) extracts status by display name. Its task shape omits stable assignment field and option IDs, and it does not report whether the ten-page item cap or the 15-value per-item slice truncated results. Its query lacks reliable coverage evidence for assignment values. It extracts update and close times, using the card update time when content has none. It computes a cutoff but currently groups by status without applying that cutoff.

DP-03B must approve and validate real metadata and date semantics, adopt a fixed minimal query subject to allowlist review, attest coverage and board ownership, and feed the same policy into manual and scheduled generation before any model payload is built. Verify both paths against provider stubs with a shared board, reject incomplete retrieval and keep the existing paths for non-enrolled clients. The existing connector, its query guard and the generation and scheduling paths remain unchanged.

## Evidence and academic context

Run `npm run test:eligibility` for the [synthetic fixtures](../../scripts/test-client-eligibility.mjs). They cover distinct clients, scope, selector and mapping failures, assignment ambiguity, item types, date boundaries, partial traversal, empty results, repeatability and confidential sentinels. An independent teammate can own a GitHub Projects task for a synthetic paginated fixture covering nested field-value truncation and verify the agreed completeness contract before DP-03B. Record evidence under their own account through the agreed ceremonies and versioned documentation.

Validation passed with 21 policy tests, 113 tests in the full Node suite, a separate strict TypeScript check of the Edge module, and the repository lint, type, Server Action and local production build checks. The documentation checker verified 456 local links and anchors. `git diff --check` passed. Browser E2E was outside this slice because no application caller or browser fixture changed.

The manual diff review checked scope consistency, incomplete and conflicting inputs, timestamp bounds, output minimization and the absence of provider calls or logging. Sentinels from excluded fixture items never appeared in the eligible projection or diagnostics. Codex Security could not start because Windows resolved its Python command to the Microsoft Store alias. Real board metadata, provider payloads and database-level enrollment concurrency remain DP-03B gates.

The requester confirmed the January 9, 2027 deadline, unchanged team composition and availability. Small PRs, genuine task delegation through GitHub Projects, Agile ceremonies and versioned documentation remain requirements. This slice records no completed ceremony, individual delegation, or verified team-formation or primary-role-rotation exception.

## Phase 2C.2A · Scoped GitHub retrieval

This slice implements the connector part of [DP-03](initial-backlog.md) for [CP2-02](prd.md#cp2-02--select-one-clients-tasks-from-a-shared-board) and [ADR-03](architecture-decisions.md). The [adapter](../../supabase/functions/_shared/github-selector.ts) takes the agency, board, assignment field and option already resolved by a trusted server, plus its GitHub credential. A separately supplied status field ID can reuse existing column categorization. The adapter verifies returned identities and hands the exact eligibility snapshot contract to server code. The eventual caller remains responsible for authorization, enrollment, and resolving the approved mapping and reporting window.

### Fixed GraphQL operations

| Operation | Scope and projection |
| --- | --- |
| `fields` | Page through the board's field IDs and type discriminators to locate the configured field. |
| `options` | Read the entire option list of each configured single-select field and verify its board. The assignment requested here uses option IDs only. The optional status field also requests option names for existing column categorization. |
| `items` | Page through card IDs, documented item types, card update time, the first nested value page, and the content title, type and update/close times. |
| `values` | Continue the nested value traversal for one card and verify the card, board and card update timestamp on each continuation. |

The [fixed operations](../../supabase/functions/_shared/github-selector-queries.ts) bind values as variables. The [existing guard](../../supabase/functions/_shared/github.ts) accepts `__typename`, `ProjectV2FieldCommon`, `ProjectV2Item`, `type`, `project`, `optionId` and `totalCount` only for an exact match to one of these operations. The source-code blocklist and the general allowlist stay intact. The selector executor path rejects partial data accompanied by errors or by a malformed error envelope. The adapter exposes bounded error codes and omits credentials, provider messages and payloads from those errors.

The four queries passed offline validation using GraphQL.js 16.11.0 against GitHub's published SDL, SHA-256 `2ac035457a29da13138c5172e38f66d8ab23b24170de7d8584dc7cb9af88d831`. GraphQL.js was used from a temporary directory, with no repository dependency added. Schema references cover [Projects types and connections](https://docs.github.com/en/graphql/reference/projects), [cursor pagination](https://docs.github.com/en/graphql/guides/using-pagination-in-the-graphql-api), [DateTime](https://docs.github.com/en/graphql/reference/other#datetime), and the [public SDL](https://docs.github.com/en/graphql/overview/public-schema). No authorized live synthetic board was identified. Live metadata, API visibility and product approval remain pending.

### Completeness and data boundaries

Field and item page sizes are 50. Item field-value pages use 15. All pages, including nested continuations and retries, share a limit of 100 HTTP attempts and one 30-second deadline for HTTP, response bodies and retry waits. Expiry cancels the active retry timer and prevents another request. A simulated-clock test verifies expiry during a real retry wait in the adapter. The adapter requires a terminal page, valid forward cursors and consistent totals on every connection. Missing or repeated cursors, repeated card or single-select value IDs, null nodes, redacted content, incorrect identities, partial errors or exhausted budgets yield no snapshot. An absent assignment is meaningful only after the nested traversal completes. A present assignment row with a null option ID is treated as an invalid response. Multiple distinct assignment rows are preserved for DP-03A to classify as ambiguous.

The stable identity is the board card ID. The content ID is unnecessary for this projection. Issues and pull requests qualify by content update or close time. Draft issues use content update time. UTC timestamps with `Z` are validated against the calendar and normalized to epoch milliseconds. Fractional seconds are truncated to milliseconds. The card update time only checks nested continuity and never substitutes for content activity. The existing policy evaluates the half-open reporting window. Current assignments provide no evidence of ownership during a historical window, and pagination with these consistency checks provides no transactional GitHub snapshot.

Descriptions, assignees, labels, URLs and unrelated option names are outside the queries. The server must keep the board snapshot private. The [integration tests](../../scripts/test-github-selector.mjs) pass the real adapter output through DP-03A and verify that the other client's sentinel content is absent from the result and diagnostic counts. Actual model payload minimization and production tenant boundaries remain unverified in this slice.

### Independent work and Phase 2C.2B

A teammate can independently reproduce the fixture with the assignment on item field-value page two, then remove its continuation cursor and record that the connector returns no snapshot. This is a proposed GitHub Projects task with versioned evidence. The original academic specification and original professor feedback remained unavailable for independent review. Earlier documented academic requirements and team-confirmed planning assumptions still apply.

After a separate review, Phase 2C.2B must approve and verify the selector on authorized metadata, resolve agency and board access and the canonical window, and call this same adapter and the DP-03A policy before any model input in manual and scheduled flows. It must test provider inputs with stubs and preserve the legacy path for non-enrolled clients. Unique active assignments must be enforced atomically before enrollment.

### Validation and security review

The final local checks passed with 17 connector tests, 21 eligibility tests, 8 GraphQL security tests and 5 rate-limit tests. The full Node suite passed 130 tests. `npm run check` passed lint, TypeScript, Server Action validation and the production build on loopback settings. Strict TypeScript validation of the affected Edge modules also passed. `npm run test:e2e` passed 10 desktop and mobile scenarios with local substitutes. `npm run test:docs` verified 463 local links and anchors. `git diff --check` passed.

The manual review traced the exact query gate, unchanged source-code prohibitions, bound variables, retry budget, refusal to follow redirects, identity and completeness checks, and safe error projection. It verified that selector HTTP and GraphQL failures cannot return the upstream error text through the adapter. Codex Security could not start because Windows selected the Microsoft Store Python alias. No machine-wide setting was changed.
