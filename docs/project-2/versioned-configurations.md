# Phase 2B.1 · Versioned report configuration

[DP-01](initial-backlog.md) covers persistence for [CP2-01](prd.md#cp2-01--reuse-a-versioned-report-configuration). [Draft PR #70](https://github.com/cabrito33/ClientPulse-AI/pull/70) builds on [PR #69](https://github.com/cabrito33/ClientPulse-AI/pull/69) at `19b5f8d397203be9e85d89e6e4206c193303bbdd`. The [17th migration](../../supabase/migrations/20261210190000_versioned_report_configurations.sql) is additive and transactional. Apply only in a disposable stack for this review.

## Storage and access

- An agency owns a logical `report_templates` row. Call `save_report_template(p_template_id, p_sections, p_language, p_tone, p_detail)` with a null ID to create a family and revision 1 atomically. The returned UUID identifies the revision. Read its `template_id` from `report_template_versions` to append another revision. The family lock serializes numbering. Each client pins an exact revision and inherits its ordered sections. Presentation defaults can be overridden explicitly at configuration save.
- Call `save_report_configuration(p_client_id, p_expected_version_id, p_template_version_id, p_language, p_tone, p_detail, p_weekly_day, p_weekly_hour_utc, p_project_id?, p_selector_field_id?, p_selector_option_id?)`. Supply null for the expected UUID on first save only. Subsequent edits require the current UUID. The RPC locks the owned client even on first save, checks the expected ID, appends to `report_config_versions` and moves `report_config_current` in the same transaction. On SQLSTATE `40001`, reload the current settings and reconcile before retrying. Do not silently resubmit with a new expected ID.
- Read current settings by client and follow `version_id`, then `template_version_id`. Read history by client or family ordered by revision. Authenticated owners have SELECT under RLS. Both definer RPCs use an empty search path and derive agency and author from the authenticated identity. Missing or foreign scope returns `42501`. The existing agency owner is the sole writer. No team model is implied.
- Composite keys bind agency to template family, agency to template revision, client to agency and pointer to the exact client revision. Unique indexes enforce the revision sequences and support scoped reads. The additional template index supports reverse lookups. Revision triggers reject updates and deletes with `55000`. No API role has direct writes, including service_role. The database administrator remains trusted. Author UUIDs and timestamps are recorded on creation.

## Compatibility and open decisions

The storage vocabulary uses ordered, distinct subsets of `done`, `blockers`, `next_steps`, existing languages `pt/en` and tones `formal/executive/casual`, and provisional `brief/detailed` presets. Weekly slots mirror Project 1 with Sunday 0 through Saturday 6 and UTC hours 0–23. The optional project, field and option identifiers are all absent or all present with bounded syntax. No board membership, uniqueness of active assignments or real selector behavior is asserted. Product labels, supported presets, renderer semantics and mapping approval remain pending.

A current pointer records saved intent only. No enrollment state, scheduler change, legacy-path cutover, portal projection, report mutation, retroactive approval or backfill is introduced. Existing clients still use their original settings. Configured records and authors acquire restrictive history references. Decide retention and account deletion rules before rollout. The separate [agency deletion trigger issue](tenant-integrity-implementation.md) remains open. Require legacy generation, approval and dispatch safeguards before any enrollment.

## Reproduction

Run the [isolated Linux runner](../../supabase/tests/run-tenant-stack-validation.sh) once per fresh host with the [2A-V prerequisites](tenant-integrity-implementation.md). The original 16-migration recipe is preserved at the base commit.

```bash
bash supabase/tests/run-tenant-stack-validation.sh clean
bash supabase/tests/run-tenant-stack-validation.sh upgrade-clean
bash supabase/tests/run-tenant-stack-validation.sh upgrade-dirty
```

The [SQL tests](../../supabase/tests/config_versions_test.sql) exercise owner writes, sibling and foreign references, legacy grants, immutable revisions and malformed options. The [HTTP test](../../supabase/tests/tenant_integrity_postgrest_test.mjs) uses synthetic local Auth accounts. The [two-session test](../../supabase/tests/config_concurrency.sh) requires observed lock contention before committing the winner. No production authorization, provider integration or delivery is tested.


## Security review and validation history

The manual diff review traced agency ownership from `auth.uid()` through the existing helper, RPC locks and predicates, composite references, trigger errors, grants and read policies. It also checked the temporary branch filter, read-only checkout, disabled SMTP and Edge runtime, bridge egress rule, scheduler checks, loopback-only HTTP client and type-only output. No new production caller uses the tables. The Codex Security host resolved a Windows Store Python alias and could not checkpoint or complete its automated review. Manual review and executed role tests are the available evidence.

The [first run](https://github.com/cabrito33/ClientPulse-AI/actions/runs/48669488697) exposed an ambiguous fixture variable. The [second run](https://github.com/cabrito33/ClientPulse-AI/actions/runs/48669686054) passed concurrency before CLI type generation rejected a network flag. The [third run](https://github.com/cabrito33/ClientPulse-AI/actions/runs/48669890110) generated local types but the extractor expected formatted output. These corrections affected the harness only.


## Verified stack

[All three jobs](https://github.com/cabrito33/ClientPulse-AI/actions/runs/48670104764) passed at [7962419](https://github.com/cabrito33/ClientPulse-AI/commit/79624190dc348430f3d734bbca640a384cd94f20) with Supabase CLI 3.6.0, PostgreSQL 17.12, pg_net 0.20.4 and pg_cron 1.6.4. The temporary workflow is preserved in that commit and removed from the delivery diff.

| Job | Evidence |
| --- | --- |
| [Clean](https://github.com/cabrito33/ClientPulse-AI/actions/runs/48670104764/job/149593579283) | All 17 migrations unchanged. The 15 RLS assertions, 11 tenant groups, three UPDATE/grant groups and DP-01 SQL suite passed. Real password sign-in, protected reads, write denial, approval embedding and portal RPCs passed. Two independent PostgreSQL sessions contended for the same client. One committed, the other returned 40001 and exactly two revisions remained including the original. |
| [Compatible upgrade](https://github.com/cabrito33/ClientPulse-AI/actions/runs/48670104764/job/149593576678) | Seeded Project 1 after migration 15, applied 16 and 17, compared all 11 ordered table snapshots and confirmed empty template and configuration history before running all four SQL suites. |
| [Inconsistent upgrade](https://github.com/cabrito33/ClientPulse-AI/actions/runs/48670104764/job/149593576461) | The sibling mismatch stopped migration 16 with 23503, preserving the schema and 11 data snapshots. Migration 17 was deliberately unreachable on this path. |

The clean runner generated public TypeScript definitions from loopback. Only the four new tables and two RPCs were merged into the [existing type contract](../../src/types/database.types.ts). The CLI omits nullable input semantics, so the two required first-save IDs explicitly accept null. Generated Insert and Update shapes describe schema structure and confer no write privileges.


Local checks passed. `npm run check` ran ESLint, TypeScript, Server Action validation, Node tests and the production build against loopback settings. `npm test` confirmed 90 passing tests. `npm run test:e2e` passed eight desktop and mobile scenarios with local substitutes. `npm run test:docs` verified 446 local links and anchors. `git diff --check` passed. These checks do not demonstrate production isolation, real board selection, delivery or a rendered DP-02 configuration.

## Phase 2B.2 · Manager settings and deterministic rendering

[DP-02](initial-backlog.md) implements the supported presentation options in [CP2-01](prd.md#cp2-01--reuse-a-versioned-report-configuration) on top of DP-01. In the client dashboard, an agency owner can open report settings, select an exact template revision or create one, and save a new configuration revision. Sections are a non-empty ordered subset of `done`, `blockers` and `next_steps`. Changes to sections or ordering belong to a new template revision. Reusing an existing revision preserves its sections. The form starts from the saved client overrides, or from the selected template defaults when choosing a revision. The user can set `pt/en`, `formal/executive/casual`, and `brief/detailed` before saving. Template families are identified by their ID prefix and revision number under the existing data model.

The server checks the signed-in user and scopes each operation to their owned agency and the requested client. It validates UUIDs, exact payload keys and bounded options before calling the existing RPCs. The database enforces tenant scope, immutable history, and the expected-version check. The app preserves any previously saved selector and weekly settings, or copies the existing client schedule for the first configuration. A stale save displays the current revision, retains the local draft and requires the user to explicitly choose the new base and save again.

The saved configuration shows the pinned revision, effective overrides and a deterministic example using fictional data and shared report section rendering. Language determines headings and sample copy. Tone determines the fixed introduction, and detailed examples include the example period. The example uses only selected sections in their saved order. Existing report Markdown serialization and stored report content retain their current behavior. Manual and scheduled generation, portal and delivery still use their existing paths. Task selection, eligible-task preview and model-generated presentation require future phases.

### Evidence and independent review

The [disposable stack run](https://github.com/cabrito33/ClientPulse-AI/actions/runs/49104063636) used Supabase CLI 3.6.0 and PostgreSQL 17.12. Real Auth and PostgREST verified cross-agency read and write denial, unauthenticated write denial, rejection of foreign templates and invalid values, first and subsequent saves, revision reuse, stale writes and unchanged historical reports. The SQL suites and the two-session concurrency check also passed. The temporary branch-only workflow was removed from the delivery diff.

Local verification passed with `npm run check` (ESLint, TypeScript, Server Action validation, Node and the production build on loopback settings), `npm test` (92 tests), `npm run test:e2e` (10 scenarios across desktop and mobile), `npm run test:docs` (448 local links and anchors), and `git diff --check`.

The manual security review covered tenant derivation from the authenticated user, the scoped template and current-revision reads, RLS and RPC checks, rejection of extra or out-of-range input, the expected-version comparison, and the fields returned to the browser. The form actions have no path to provider calls, report changes or delivery. Codex Security did not start because the Windows Python command resolved to the Microsoft Store alias. The manual review and disposable stack results are the available security evidence.

A teammate can independently run the desktop and mobile settings scenario, select a template, change its presentation and review the reloaded saved example. Another reviewer can use two independent browser sessions with the same synthetic agency owner to verify stale-version recovery, and a second synthetic owner to verify the access boundary. Record actual evidence on the draft from individual accounts. The Playwright suite uses local service substitutes. The stack run tests the database and HTTP authorization boundary directly.

The submission date of January 9, 2027, unchanged four-person team and confirmed availability were supplied by the requester. The focus on small pull requests and genuine individual contributions comes from the requester’s account of professor feedback. The original Project 2 specification and the professors’ original feedback were unavailable for independent verification.
