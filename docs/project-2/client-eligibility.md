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
