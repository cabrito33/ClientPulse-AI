# Phase 2A database integrity and tenant isolation

Scope is CP2-07, DP-10 and DP-11. The parent revision is the [approved Phase 1D commit](https://github.com/cabrito33/ClientPulse-AI/commit/5f1b803cb6a776b6c4c844c4c7bba1717f8a502d). The approved upgrade policy is to abort and preserve all existing data on an inconsistent reference. Any correction or quarantine of historical rows requires a separate human decision.

## Baseline and security review

The audit used the reconstructed PostgreSQL catalogue after migrations `001` through `013` and both November 17 hardening migrations. It checked the source and effective relation definitions, unique keys, indexes, policies and grants. The read paths checked included the signed and legacy tracking paths, portal RPCs, tenant-filtered metrics sync, and user-scoped and privileged report writers. The migrations additionally install Auth onboarding, updated-at and audit triggers, metrics recalculation and view permissions, PAT column restrictions, and portal lifecycle and projection controls. Scheduler extension activation and hosted authorization were outside the reconstructed runtime. [Original migrations](../../supabase/migrations) · [Threat model](threat-model.md)

| Area | Effective baseline and disposition |
| --- | --- |
| Agency and client | **Already protected for ownership.** A client references an existing agency. Existing agency-owner RLS restricts ordinary reads and writes. The single client identifier did not enforce agency equality when a child row also stored its own agency. |
| Reports and tasks | **Confirmed catalogue gap.** Reports referenced client and agency separately. Task RLS derives agency from the parent report. Independent task references did not require the task's client to match that report, including two clients of the same agency. The new composite keys protect ordinary and privileged writers. |
| Portal tokens and sprint metrics | **Confirmed catalogue gap.** Existing client and agency FKs were independent. Token-based public RPC reads, sent-only visibility and the agency check on metrics sync are existing controls. The storage layer now requires the client and agency to match. Token rotation, expiry and the legacy token representation remain separate lifecycle concerns. |
| Delivery logs | **Confirmed catalogue gap.** Client, agency and optional report were independent. New constraints require a valid client/agency pair and matching report/client when a report is present. Reports themselves now enforce client/agency consistency, so the delivery agency also matches the report transitively. |
| Table privileges | **Confirmed under reconstructed Supabase defaults.** Table-level grants can include operations outside row policies. Remove anonymous and PUBLIC grants on the protected tables and explicitly deny authenticated table-wide truncate, references, trigger and maintain capabilities. Existing authorized application DML and scoped portal RPC grants are preserved. No new role grants or permission model were introduced. [Supabase Data API grants](https://supabase.com/docs/guides/api/securing-your-api) |
| Related records and operations | **Already protected or outside this relationship boundary.** GitHub integrations have a unique agency FK and column grants for PAT reads. The ownership paths reviewed derive agency from `agencies.user_id`; a profile association was not found to authorize the application paths in scope. Audit entities are polymorphic by design and may refer to deleted records. Their agency and optional actor FKs stay unchanged. `service_role` can still bypass RLS, but cannot bypass the new foreign keys in ordinary SQL operations. |

This review establishes schema properties and local behavior. It makes no claim that historical production data contains bad references or that a viable application intrusion path was observed.

## Migration and compatibility

[The incremental migration](../../supabase/migrations/20261210160004_enforce_tenant_reference_integrity.sql) validates six composite FKs in one transaction. Two parent unique indexes on `clients(id, agency_id)` and `reports(id, client_id)` provide exact FK targets. The existing child indexes begin with the relevant globally unique client or report identifier, so no additional child indexes were introduced. The local upgrade test verified the index inventory. Lock time and behavior under production load were not measured.

Existing deletion semantics are retained for these relationships. Deleting a report removes its tasks and clears only `delivery_logs.report_id`, preserving the delivery's client, agency and status. A delivery without a report still requires a consistent client/agency pair. The existing single-column `reports_client_id_fkey` stays in place for the approval handler's `clients:client_id` PostgREST embed. The [TypeScript relationship metadata](../../src/types/database.types.ts) was regenerated for the five affected tables from PostgreSQL / `pg_constraint`. No row, insert or update columns changed. The Phase 2A-V follow-up below records the schema-cache and HTTP embedding checks that remained pending at the end of Phase 2A. [PostgREST resource embedding](https://docs.postgrest.org/en/stable/references/api/resource_embedding.html)

If existing data violates a new relationship, the migration raises an FK error and PostgreSQL rolls back the DDL and all prior work in that migration. There is no rewrite, reassignment, deletion, or deferred validation of inconsistent rows. The name of the failing constraint identifies which relationship needs review. Before any separately authorized deployment, scan all affected relationships, review any mismatches and assess migration locking. Do not retry on dirty data until the owner has approved a resolution.

## Phase 2A validation and limits

| Check | Result |
| --- | --- |
| Baseline catalogue and focused security diff review | Checked FK targets, default grants, RLS/privileged write boundaries, cascade semantics and the existing hinted relation. The new suite failed before the patch because the first composite FK was absent. The final source diff was reviewed locally. |
| Clean relational replay | PostgreSQL 17.5 in disposable PGlite 0.3.16. Replayed all 16 migration files with the scheduler-only `pg_net`/`pg_cron` statements excluded and a minimal local Auth schema and platform grants. All six new constraints were validated in the PostgreSQL catalogue. |
| Existing and new PostgreSQL suites | All 15 existing assertions and 11 new test groups passed. The new suite uses two synthetic agencies, two clients in one agency and a third in the other, real SQL roles, actual constraints, RLS, and RPCs. The existing test teardown now relies on its enclosing rollback, preserving all assertions and avoiding a pre-existing audit-trigger failure on agency cascade deletion. |
| Compatible Project 1 upgrade | Seeded the [upgrade fixture](../../supabase/tests/fixtures/tenant_integrity_upgrade.sql) on the first 15 migration files. Upgraded and compared complete JSON row snapshots of seven tables, including historical reports, tokens and a delivery with no report. They matched. Exactly two unique indexes were added. |
| Inconsistent Project 1 upgrade | Seeded a historical task linked to the wrong sibling client. The upgrade rejected the fixture with SQLSTATE `23503` on `report_tasks_report_client_fkey`. Verified unchanged snapshots, prior indexes and rollback of earlier DDL. |
| App regressions | `npm test` passed (90 Node tests), ESLint and TypeScript passed, production build passed, and Playwright passed all eight scenarios with local substitutes. Browser tests do not exercise the database migration or the PostgREST schema cache. |
| Documentation and diff | `npm run test:docs` and `git diff --check` passed. |
| Complete Supabase stack replay, scheduler extensions and real PostgREST | **Not run.** Docker and WSL were unavailable on the Windows host. The alternatives above execute relational checks in PostgreSQL. They do not verify untouched scheduler extension activation, hosted ACL configuration or HTTP schema-cache behavior. |

The baseline audit-trigger issue on deleting entire agencies remains outside this phase. Removing redundant cleanup from the rollback-only test avoids exercising deletion as teardown. Direct report deletion and retention of historical delivery logs are covered by the new SQL test. Other residual risks include wider `service_role` authority, hosted configurations that grant extra privileges, older portal token lifecycle differences and legacy tracking. These need separate validation or remediation under their respective gates.

## Complete-stack rerun

Use a fresh disposable Supabase stack with PostgreSQL 17 and the repository's existing `pg_net` and `pg_cron` extensions. Confirm every connection points to loopback and disable real scheduler/provider configuration. Skip the repository seed if it is not needed. Run both SQL files with the local `psql` client's `ON_ERROR_STOP` enabled. Repeat in two independent disposable databases at the pre-Phase 2A revision. Seed the compatible fixture in one database. For the other, set `clientpulse.synthetic_dirty_upgrade` to `on` in the fixture session. Compare records and indexes before applying the migration, then verify preservation after successful upgrade or rollback after `23503`. Refresh the local PostgREST schema cache and verify the existing `clients:client_id` embed with a synthetic owned report. Do not run these operations against a hosted or production database.

No hosted instances, previous pull requests, provider configuration, customer data or real email recipients were used for this implementation.

## Phase 2A-V complete-stack verification

The Windows workstation has Supabase CLI 3.6.0 through npm, but no Docker or Podman executable, no installed WSL distribution, and no native PostgreSQL executable. A local `supabase status` returned `StatusDbInspectError` because Docker and Podman were unavailable. No migrations were run on that workstation for 2A-V.

The separately authorized [temporary validation workflow](https://github.com/cabrito33/ClientPulse-AI/blob/a7b4b9927773d070945060143e4c38f57e3ef296/.github/workflows/tenant-integrity-validation.yml) used three independent Ubuntu 24.04 runners for `clean`, `upgrade-clean`, and `upgrade-dirty`. The [disposable stack runner](../../supabase/tests/run-tenant-stack-validation.sh) starts Supabase CLI 3.6.0 with PostgreSQL 17 in a temporary directory, copies no linked state or project seed, and disables Edge Functions and SMTP. The Docker bridge publishes only loopback ports. An egress rule blocks new connections forwarded out of the bridge, with IPv6 disabled. The runner checks for active scheduler jobs and queued HTTP requests before and after the migration and test workload. The HTTP test client accepts only the disposable loopback gateway and rejects redirects. The workflow was removed after capture of the evidence. The linked revision and reusable local runner preserve the execution recipe.

On a disposable Linux host with local Docker, permission to install and remove the temporary `DOCKER-USER` rule via `sudo iptables`, and the pinned CLI in `PATH`, the equivalent commands are:

```bash
bash supabase/tests/run-tenant-stack-validation.sh clean
bash supabase/tests/run-tenant-stack-validation.sh upgrade-clean
bash supabase/tests/run-tenant-stack-validation.sh upgrade-dirty
```

The added [SQL UPDATE and grants test](../../supabase/tests/tenant_integrity_update_test.sql) checks authenticated ownership, rejection of foreign and sibling-client relationships, durable FK enforcement under `service_role`, and effective role privileges on all seven tables. The [Auth and PostgREST test](../../supabase/tests/tenant_integrity_postgrest_test.mjs) creates synthetic, confirmed local accounts without an email flow, signs in by password, runs the exact selection read from the approval handler, and exercises the authorized portal RPCs. It does not invoke the approval handler or the email flow.

The existing agency-delete audit-trigger failure remains separate technical debt. No trigger change or data repair is part of 2A-V.

### Observed results

The [successful GitHub Actions run](https://github.com/cabrito33/ClientPulse-AI/actions/runs/48604313823) tested commit `a7b4b9927773d070945060143e4c38f57e3ef296`. The stack used Docker Engine 28.0.4, Supabase CLI 3.6.0, PostgreSQL 17.12 (image tag `17.12.0.006`), `pg_net` 0.20.4, `pg_cron` 1.6.4, GoTrue 2.199.0, PostgREST 16.7 and Kong 2.8.1.

| Validation | Observed result |
| --- | --- |
| Clean replay | All 16 original migration files executed by local `psql -X -v ON_ERROR_STOP=1`, with no statements excluded. All six composite FKs and both unique indexes were validated. The 15 original RLS assertions, 11 tenant integrity groups and three UPDATE and grant groups passed. [Clean job log](https://github.com/cabrito33/ClientPulse-AI/actions/runs/48604313823/job/149358868817) |
| Consistent upgrade | A separate stack applied the 15 predecessors, seeded synthetic history, and applied the 16th migration. Complete ordered row snapshots matched across 11 tables, including Auth users, agencies and profiles. Both unique indexes, the six FKs and the three SQL suites passed. [Compatible upgrade log](https://github.com/cabrito33/ClientPulse-AI/actions/runs/48604313823/job/149358868080) |
| Inconsistent upgrade | A third stack applied the 15 predecessors and seeded a wrong sibling-client relationship. The 16th migration raised `23503` on `report_tasks_report_client_fkey`. The before/after constraint, index, ACL and 11 data snapshots matched, confirming rollback without data repair. [Inconsistent upgrade log](https://github.com/cabrito33/ClientPulse-AI/actions/runs/48604313823/job/149358869054) |
| Real Auth, PostgREST and portal | Two real local password sign-ins passed. The owner query used the exact `clients:client_id` projection and returned the expected client without ambiguity or extra fields. The other agency received no row. Anonymous direct access was denied. Authorized portal RPCs returned the scoped sent report, hid drafts and raw GitHub input, and accepted an open only for the matching client. The Edge handler and sender did not run. |
| Application regressions | On a disposable Windows copy, `npm run check` passed (ESLint, TypeScript, Server Actions, 90 Node tests and a production build) and `npm run test:e2e` passed all eight scenarios with local substitutes. `npm run test:docs`, Bash and Node syntax checks, and `git diff --check` passed. |
| Diff security review | Reviewed branch-only triggers, read-only checkout permissions, loopback and network isolation, disabled email and Edge providers, scheduler checks, and the fixture-only inputs and logged fields. No production service or data was exercised. The scope does not include production isolation, delivery, load or scheduler-operation claims. |

Two earlier runs helped isolate harness failures. The [first run](https://github.com/cabrito33/ClientPulse-AI/actions/runs/48592888447) could not reach the published PostgreSQL port on a Docker internal network. The [second run](https://github.com/cabrito33/ClientPulse-AI/actions/runs/48593622802) passed both upgrades and reached the owner PostgREST query, but its projection field assertion failed. The final test matches the application's PostgREST client whitespace normalization. It passed without a change to the approval handler or to any migration.
