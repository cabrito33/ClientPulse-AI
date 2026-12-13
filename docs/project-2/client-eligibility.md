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

## Phase 2C.2B.1 · Atomic shared-board assignments

This slice provides the database integrity foundation of [DP-03](initial-backlog.md) and [CP2-02](prd.md#cp2-02--select-one-clients-tasks-from-a-shared-board) under [ADR-03](architecture-decisions.md). The [incremental migration](../../supabase/migrations/20261213185138_atomic_report_assignments.sql) starts with empty private tables. The current public configuration pointer remains saved intent. Only a separate, owner-restricted database operation can create an active binding, and no existing client is enrolled automatically.

- The private board catalog records one approved field per agency and board. The private active table permits one binding per client and one owner per option within an agency and board. Identical option IDs on independent boards or under independent agencies are valid.
- Composite foreign keys tie the active row to the approved field, all selector components of the exact immutable configuration revision, and the same agency/client/version in the current pointer. The current-pointer constraint is deferred to commit so both references can move together. The catalog is provisioned only by the database owner and stores identifiers, with no board data or credentials.
- The public `save_report_configuration` keeps its DP-01 parameters, defaults and `40001` conflict contract. It calls the existing save logic, moved intact to a private invoker, inside its established client-row lock. For an active client, saving with the same selector can change presentation and repin atomically. An attempt to change the selector through the public RPC aborts with `42501`, including the candidate revision and pointer write.
- The internal binding operation takes the same expected revision and authorizes the scoped client and template with the existing authenticated identity lookup. It appends intent and creates or replaces the binding in one transaction. The unique index arbitrates competing clients across separate locks. A losing transaction rolls back its revision, pointer and binding. A cross-client swap is outside the operation.
- API roles have no schema usage, direct table access or private function execution, including `service_role`. RLS is enabled on both private tables with no API policies. The existing public wrapper is a `SECURITY DEFINER` with an empty search path and explicit execute for `authenticated` only. The wrapper always chooses the non-binding operation. The private tables and binding function are outside PostgREST's exposed schemas.

The migration preserves overlapping historical selector intent. A conflicting saved value is not proof of active ownership, so no backfill, repair or reassignment takes place. The approved field is not verified against a live board in this slice. Manual and scheduled integration, legacy-route cutover, live access approval and production enrollment remain future review gates.

### Reproduction and independent review

Run the [disposable stack runner](../../supabase/tests/run-tenant-stack-validation.sh) in separate `clean`, `upgrade-clean` and `upgrade-dirty` environments. The clean path compares regenerated public types before and after the migration, tests local Auth and PostgREST, and runs an [overlapping-session test](../../supabase/tests/report_assignment_concurrency.sh). The compatible upgrade compares all eleven legacy and four configuration table snapshots. The incompatible Project 1 fixture retains the original tenant-integrity rollback check.

A teammate can take an independent GitHub Projects task to reproduce the overlapping assignment attempts, record the blocking backend and losing SQLSTATE under their own account, or review the database grants. No delegation, ceremony or role-rotation exception is claimed here.

### Verified results

[Disposable validation](https://github.com/cabrito33/ClientPulse-AI/actions/runs/49150215863) passed at `cca2e5e` with Supabase CLI 3.6.0, PostgreSQL 17.12, pg_cron 1.6.4 and pg_net 0.20.4. The branch-only workflow was removed after the run. The runner uses local Auth and PostgREST, disables the Edge runtime and SMTP, blocks bridge egress and verifies the scheduler and HTTP queue. It needs no production credentials.

| Job | Evidence |
| --- | --- |
| [Clean](https://github.com/cabrito33/ClientPulse-AI/actions/runs/49150215863/job/151195180117) | All 18 migrations, existing SQL and HTTP regressions, and assignment constraints and permissions passed. PostgreSQL observed the second assignment backend waiting on the first. The first client committed. The other returned `23505` on `active_assignment_board_option_key` and left no revision or current pointer. The generated public type change was limited to the relationship becoming one-to-one, reflected in the tracked types. |
| [Compatible upgrade](https://github.com/cabrito33/ClientPulse-AI/actions/runs/49150215863/job/151195180316) | All 11 legacy and four configuration snapshots were preserved, including two overlapping historical selector intents. The migration created no active assignments or approved fields. |
| [Inconsistent upgrade](https://github.com/cabrito33/ClientPulse-AI/actions/runs/49150215863/job/151195180337) | The existing tenant migration rejected the historical mismatch with `23503`, kept all 11 legacy snapshots and rolled back the schema change. The new migration was never reached on this path. |

`bcfad4d` corrects the deadline in draft PR #73. All 19 selector, 21 eligibility, 8 GraphQL security and 5 rate-limit tests passed there. The final application checks passed ESLint, TypeScript, Server Action validation, the production build on loopback settings, 132 Node tests and 10 Playwright scenarios with local substitutes. `git diff --check` passed. Two initial clean runs passed SQL, Auth and the concurrency experiment, then stopped at the public type comparison. The generated relationship delta was inspected, applied and verified on the succeeding run.

Manual security review covered the relocated invoker, the narrow public wrapper, no direct API grants on private objects, empty search paths, scoped foreign keys and both race outcomes. Codex Security could not start because Windows selected the Microsoft Store Python alias. No machine-wide setting was changed. No live board, tenant enrollment, provider call or production change was performed.

## Phase 2C.2B.2 · Trusted generation context

The [read-only resolver](../../supabase/migrations/20261213190724_resolve_report_generation_context.sql) accepts the agency/client pair established by the trusted generation handler. Its `STABLE` SQL statement resolves the board, current pointer, exact immutable configuration and template, approved active binding, complete board mapping set, presentation and weekly slot in one PostgreSQL snapshot. The mapping set is ordered by client ID. The resolver returns no token, provider configuration, or contact details. Its `SECURITY DEFINER` has an empty search path and explicit execute for `service_role` only. Anonymous and authenticated JWTs cannot call it, and API roles retain no private-schema access. A missing or mismatched scope returns null.

| Route | Contract |
| --- | --- |
| `legacy` / `saved_intent` | Unmanaged client with or without saved configuration. Legacy settings remain authoritative. |
| `managed_unassigned` | The legacy board or saved board is governed by the catalog and there is no active assignment. Generation must stop. |
| `assignment_mismatch` | An active assignment conflicts with the client's board or current pin. Generation must stop. |
| `active` | The exact configuration and its scoped active mapping set are available. The separate rollout and selection checks still apply. |

[Resolver stack evidence](https://github.com/cabrito33/ClientPulse-AI/actions/runs/49151995595) passed clean replay of all 19 migrations and the compatible upgrade in disposable Supabase. Real Auth and PostgREST confirmed service-only execution and the legacy, saved-intent, managed-unassigned, cross-agency and active routes. Assignment concurrency and configuration regressions still passed. The generated public contract adds only the service RPC relative to DP-03B. The branch-only workflow was retired from this draft after validation.

### Shared handler integration and rollout

Both Edge handlers resolve the same scoped database context before reading board activity. The manual handler requires verified user Auth and an RLS-authorized client lookup. The registered cron continues to invoke the scheduled handler with its server secret. The manual endpoint no longer accepts a scheduler secret as user authorization. The scheduled handler derives scope from the selected database client row. Browser inputs cannot set the agency, assignment, revision, or rollout mode.

A managed shared board without a valid matching binding is blocked even if the Project 2 path is disabled. A database error or mismatched scope also blocks generation. Ordinary unmanaged clients, including those with saved intent, retain the legacy flow. The handler checks that its authorized board still matches the database. Both paths re-resolve context after board retrieval and before building provider input, including a legacy check in case the board became managed while it was being read.

The production entrypoints instantiate both handlers without the isolated candidate runtime. The only enabled path is trusted injection from the test process. It supplies simulated GitHub transport, a separate status field, a clock and a provider capture function. With an active binding, the shared pipeline uses only the authorized agency's valid integration and the pinned selector. Invalid status configuration, incomplete retrieval, a changed context or provider failure produces a bounded error with no legacy fallback. An empty selection produces an explicit outcome with no provider call. The candidate path returns before any legacy report, metrics, portal, auto-send or delivery action, including when a synthetic active client has auto-send enabled.

A candidate window is the most recently closed seven-day UTC interval ending at the pinned weekday and hour. The interval includes its start and excludes its end. At the same pinned slot, manual and scheduled modes use the same normalized board data and policy. A scheduled candidate additionally requires the server clock to be in the pinned hour. The existing scheduler still discovers rows using legacy scheduling columns, so it cannot discover all future active clients by their pinned slots. Server-side active discovery and a separate production enrollment and legacy-route cutover review are required before enabling the pilot.

The provider boundary carries a serialized JSON object with the window, pinned language, tone, detail and ordered sections, then eligible task titles and bounded statuses with report-local IDs such as `task-1`. External task IDs, mapping sets, board snapshots, PATs, user-supplied notes, descriptions, URLs and assignee fields are outside that object. The title projection removes ordinary URL forms and treats remaining text as untrusted. Semantics, arbitrary obfuscation, and user-entered personal information in title text still need approved provider input controls. The captured payload is test evidence. No model result is persisted.

Live single-select and independent status metadata still require confirmation on an authorized board. GitHub does not provide a transactional snapshot or historical ownership evidence here, and a database change after the final check can occur before a subsequent external operation. DP-04 preview, DP-05 claims, DP-06 provenance and DP-07 approval remain separate. A teammate can reproduce the manual-versus-scheduled payload capture and verify the scoped output under their own account. Record only actual GitHub Projects delegation, Agile ceremonies and versioned artifacts. Team-formation and primary-role exceptions remain unverified.

### Verified handler evidence

The [integration runner](https://github.com/cabrito33/ClientPulse-AI/actions/runs/49152743579) passed clean replay of all 19 migrations and the compatible upgrade with Supabase CLI 3.6.0 and PostgreSQL 17.12. The clean job passed the existing SQL and genuine overlapping assignment transactions, regenerated public type comparison, and real Auth/PostgREST role checks. The upgrade preserved 11 legacy and four configuration snapshots, including both overlapping saved intents.

The [clean job](https://github.com/cabrito33/ClientPulse-AI/actions/runs/49152743579/job/151203138696) executed the actual handler factories in Deno 2.9.9 with password-authenticated synthetic users and a network permission restricted to the disposable loopback API. Both clients shared the same synthetic board and received their own task in both entrypoints. The captured serialized JSON matched for manual and scheduled invocation on each client, including the versioned presentation and local evidence ID. A separate agency's JWT and an invalid scheduler secret were rejected. Reports, tasks, portal tokens, metrics and delivery tables were identical before and after the proof. GitHub and model traffic used only injected stubs.

The 16 targeted integration tests also cover stale assignment or managed-board changes during retrieval, malformed and forged inputs, invalid integration and status metadata, incomplete retrieval, valid empty sets, provider failure, rollout denial and legacy draft compatibility. `npm test` passed 148 tests, including the selector, GraphQL security and rate-limit suites. `npm run check`, strict Deno TypeScript checks, 10 Playwright scenarios with local substitutes, `npm run test:docs` and `git diff --check` passed. Manual requests keep the seven-day default and accept bounded numeric legacy periods from 1 to 31 days. Candidate requests accept a fixed seven-day period.

Manual security review checked the service-only database grant, user and scheduler entry boundaries, both board checks, the disabled candidate runtime, the minimal serialized payload and termination before persistence or delivery. Codex Security could not start because Windows selected the Microsoft Store Python alias. No machine setting was changed. The temporary workflow was retired. The earlier attempts corrected the test harness type formatting, the Deno dependency cache and provisioning of Auth test identities without changing the generation contract.

## Phase 2D.1 · Private read-only report preview

DP-04A delivers the backend of [CP2-03](prd.md#cp2-03--preview-configuration-and-task-selection) and [DP-04](initial-backlog.md), following the [API design](api-contracts-design.md) and [preview flow](ux-design.md). The browser acceptance criteria belong to the independently reviewable DP-04B slice.

`POST /functions/v1/preview-report` requires an authenticated agency manager. Supply only `clientId` and `configVersionId` as UUIDs and `window` as `latest_closed_week`. The handler verifies the user in Auth and reads the requested client with the caller's JWT under the existing agency-owner RLS policy. Only after that read succeeds does the service-role resolver use the agency, client and board from the database row. The privileged integration lookup uses this agency and requires a valid integration. Requests cannot supply credentials, mappings, scope or a rollout setting. Every JSON response uses `Cache-Control: no-store`.

| Success field | Meaning |
| --- | --- |
| `configVersionId`, `templateVersionId` | Exact pinned revision UUIDs. |
| `window.start`, `window.end` | ISO 8601 UTC bounds of the latest closed seven-day interval at the pinned weekday and hour. Start is inclusive and end is exclusive. |
| `presentation` | Effective `language`, `tone`, `detail` and ordered `sections`. |
| `tasks`, `eligibleTaskCount` | Minimized `{ evidenceId, title, status }` tasks and their count. `evidenceId` is report-local, such as `task-1`. |
| `exclusions` | Aggregate policy counts for missing, ambiguous or unknown assignment, unsupported item type, invalid activity, out-of-period activity and invalid item data. Other clients' assigned tasks are omitted. |
| `outcome`, `previewFingerprint` | `eligible` or complete `empty`, with a `v1.` fingerprint in both cases. |

Failures carry only a bounded `code`. Invalid request fields or UUIDs (`invalid_request`) and unsupported windows (`invalid_window`) return 400. Anonymous callers receive 401 `unauthenticated`, clients outside the user's scope or absent receive 404 `not_found`, and other methods receive 405 `method_not_allowed`. Conflicts return 409 with `managed_assignment_required`, `assignment_mismatch`, `assignment_changed`, `config_stale`, `selection_invalid`, `status_unavailable`, `integration_unavailable` or `rollout_disabled`. Failed or incomplete board reads return 503 `retrieval_failed`. Failed database routing and unexpected handler errors return 503 `routing_unavailable` or `preview_unavailable`. Invalid responses contain no tasks or raw diagnostics.

The [shared pipeline](../../supabase/functions/_shared/report-generation.ts) reads the complete board projection through the existing selector adapter and applies the same eligibility policy for preview and both generation modes. It checks the full trusted context again after the external read. Titles use the existing minimization and URL removal. The isolated provider receives exactly the preview's `window`, `presentation` and `tasks`. Descriptions, contact data, raw URLs, PATs and private board and mapping IDs are outside the response. Title text remains untrusted and may contain manually entered sensitive information. The preview has no provider or delivery dependency, persistence path or cache. The selector performs fixed GraphQL queries. Invalid and complete-empty selections cannot produce unrestricted model input.

### Fingerprint and manual verification

`previewFingerprint` is SHA-256 over an ordered JSON tuple, encoded as `v1.` followed by 64 lowercase hexadecimal characters. The tuple includes a domain and encoding version, eligibility-policy version, agency/client, board and selector identity, status-field identity, immutable revision IDs, canonical UTC bounds, effective presentation, completeness and ordered aggregate counts. It includes the eligibility policy's sorted source identities with the exact minimized titles and statuses. Only the digest leaves the selection boundary. Excluded task content and credentials never enter the digest. Equivalent canonical input produces the same digest, even when the upstream item order changes.

The isolated manual candidate accepts `client_id`, `config_version_id`, `window`, `preview_fingerprint` and an optional numeric `period_days` of 7. A stale revision yields `config_stale` before board retrieval. A digest mismatch after fresh resolution, selection and context confirmation returns 409 `preview_stale` before any model input. Refresh the preview before retrying. Candidate-specific request fields cannot cause a request to fall through to legacy generation. Ordinary unmanaged requests keep their legacy contract. Scheduled candidates continue to derive scope and window on the server and require no human fingerprint.

The fingerprint detects stale canonical data. Auth, RLS and the resolver determine access. GitHub pagination and the final database read cannot guarantee a transactional upstream snapshot or prevent a change after the final check. The production preview and candidate entrypoints are disabled. Phase 2D.2 can build and independently review the manager UI for presenting settings and scoped evidence, distinguishing empty and invalid results, and refreshing stale previews. That team task and its browser coverage remain pending. Live metadata verification, pinned schedule discovery, the legacy-route cutover, production enrollment, formal academic exceptions and independent team review remain open.

### Phase 2D.1 validation evidence

The [disposable run](https://github.com/cabrito33/ClientPulse-AI/actions/runs/49154425608) validated implementation commit `8d7eba34fc4f3caf8a3ed87fae56127db0d1a415` with Supabase CLI 3.6.0, PostgreSQL 17.12, Deno 2.9.9, pg_cron 1.6.4 and pg_net 0.20.4. The temporary workflow was scoped to the feature branch and retired after the run. The runner disabled cron jobs and restricted Deno network access to the disposable loopback API. GitHub transport and provider capture used synthetic data. No production credentials or services were used.

| Job | Verified results |
| --- | --- |
| [Clean stack and actual Deno handlers](https://github.com/cabrito33/ClientPulse-AI/actions/runs/49154425608/job/151208524325) | All 19 migrations, existing SQL and HTTP regressions, configuration and assignment constraints, concurrent assignment resolution and tracked generated types passed. Real Auth and PostgREST rejected anonymous and foreign-agency previews and confirmed scoped tasks for two clients on the same board. Each client's preview matched its manual and scheduled provider input. Cross-client reuse of the digest returned `preview_stale` without reaching the provider. Row counts and contents were identical across 13 application tables before and after preview-only requests, and again after the isolated generation checks. |
| [Compatible upgrade](https://github.com/cabrito33/ClientPulse-AI/actions/runs/49154425608/job/151208524663) | The upgrade preserved 11 historical and four configuration snapshots, including both overlapping saved intents. Assignment and resolver SQL regressions passed. The Deno handler comparison ran in the clean job. |

Local verification passed 159 Node tests, including 27 preview and generation tests, 19 selector tests, 21 eligibility tests, 8 GraphQL security tests and 5 rate-limit tests. Strict Deno TypeScript checks passed for the Edge modules and integration test. `npm run check` passed ESLint, TypeScript, Server Action validation and the production build on loopback settings. `npm run test:e2e` passed 10 existing desktop and mobile scenarios with local substitutes. `npm run test:docs` and `git diff --check` passed.

The focused manual review traced Auth and RLS before privileged reads, the scope of the PAT lookup, fail-closed routing, fixed read-only GraphQL operations, safe errors and projections, fingerprint scope and comparison order, and the absence of write and delivery paths. Codex Security could not start because Windows selected the Microsoft Store Python alias. Machine settings were left intact.
