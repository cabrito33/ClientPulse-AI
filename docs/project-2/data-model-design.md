# Data model design

Proposed schema and migration sequence for review. Names below describe logical contracts. This phase contains no executable migrations, database changes or deployed schema.

## Existing model and invariants

`agencies` establish ownership, `clients` carry board, frequency and presentation defaults, and `reports` hold generated markdown and state. `report_tasks`, `portal_tokens`, `delivery_logs`, `sprint_metrics` and audit records reference the workflow. The legacy schema uses independent references in places. Preserve historical content and its original meaning instead of filling guessed evidence or revision metadata. [Initial schema](../../supabase/migrations/001_initial_schema.sql) · [Complete schema](../../supabase/migrations/003_be_01_complete_schema.sql) · [Policies](../../supabase/migrations/004_be_02_rls_policies.sql)

```mermaid
erDiagram
  AGENCY ||--o{ CLIENT : owns
  AGENCY ||--o{ TEMPLATE_VERSION : owns
  CLIENT ||--o{ CONFIG_VERSION : configures
  TEMPLATE_VERSION ||--o{ CONFIG_VERSION : pinned_by
  CLIENT ||--o{ REPORT_WINDOW : schedules
  REPORT_WINDOW ||--o{ REPORT_REVISION : contains
  CONFIG_VERSION ||--o{ REPORT_REVISION : pins
  REPORT_REVISION ||--o{ EVIDENCE : scopes
  REPORT_REVISION ||--o{ CLAIM : states
  CLAIM ||--o{ CLAIM_EVIDENCE : references
  EVIDENCE ||--o{ CLAIM_EVIDENCE : supports
  REPORT_REVISION ||--o{ APPROVAL : reviewed
  REPORT_WINDOW ||--o{ DELIVERY_SLOT : claims
  APPROVAL ||--o{ DELIVERY_SLOT : authorizes
  DELIVERY_SLOT ||--o{ DELIVERY_ATTEMPT : records
```

## Proposed records and constraints

| Record | Minimum fields and invariant |
| --- | --- |
| Template version | `agency_id`, logical template ID, revision number, ordered allowlisted section types and presentation defaults. Version unique within the agency/template and immutable. No executable expressions. |
| Configuration version | `agency_id`, `client_id`, revision number, template-version FK, project ID, selector field and option IDs, language, tone, allowed detail and weekly policy, actor and timestamp. Use one atomic active pointer per client. For an enrolled shared board, normalize its active assignment mappings to one field and enforce that an option has at most one active client in the agency/project. Changing any setting appends a version. |
| Reporting window | `agency_id`, `client_id`, canonical weekly start/end and timezone policy version. Window identity is based on the canonical half-open bounds with a stable client/window identity. Config changes cannot split a window to permit another ordinary send. Retain the old timezone policy on historical windows. |
| Generation request | Scoped request key unique per agency/client and a fingerprint of its immutable inputs, `window_id`, configuration version, request origin and lifecycle. Replays with the same effective payload return the original request/revision. Payload mismatch rejects the replay. A bounded abandoned generation may be reconciled or ended before a new intentional generation. It has no send authority. |
| Report revision | Carry agency/client/window/configuration keys, predecessor, mode, evidence snapshot digest, validation status/diagnostic codes, actual adapter/model, prompt and validator versions, and the proposed deliverable fields. Published output uses a frozen recipient-safe projection, including subject and introduction if shown. Immutable revisions preserve previous activity. A current pointer on the report window uses a compare-and-set on expected revision. |
| Evidence and claims | Evidence uses a revision-local ID, an internal source item key, observed snapshot digest and time, bounded redacted fields and status. Claims are typed sections with statement text and a join to one or more eligible evidence rows. A composite revision-and-scope key on both relation edges prevents cross-revision, cross-client or cross-agency links. Later edits can re-use the same evidence snapshot by explicitly re-materializing scoped links under the new revision. |
| Approval | Scoped exact revision, approving user, validation policy version, client-facing render digest and timestamp. The server verifies required checks and actual reviewer authority. A new current revision clears the effective approval under the same lock. History is retained. The audience and intended recipient binding must match at dispatch. |
| Delivery slot and attempts | One ordinary slot unique per agency/client/window/channel, with approved revision, address reference or minimal sealed address snapshot, immutable render identity, state, and provider correlation. Store attempts separately with bounded retry timing and worker fencing token, sanitized failure codes and provider request key. Use separate audited resend attempts under the same logical slot; require explicit authorization and resolution of prior uncertainty. |

Use composite keys over `agency_id` and `client_id` on all client-owned references and include revision and window identity as needed. Template scope is agency-only. Use tenant and client FKs in addition to actor-scoped RLS. For workflow state, allow reads only through the authorized scope and restrict writes to reviewed transaction entry points. Both RLS and scoped FK rules matter, including on privileged paths. Child tables cannot infer valid membership from independently valid identifiers. New sensitive records never join public portal reads or analytics.

## Delivery and reconciliation

- **Atomic request.** Lock the report-window row shared by edit and approval. Verify the current approval and revision, recipient intent and dispatch eligibility. Claim the ordinary slot under a database unique constraint and store its immutable payload identity in the same transaction. Repeat requests return the existing slot for that same binding. Conflicts return a safe status. No external call takes place inside the transaction.
- **Edit race.** The edit and claim operations have a defined order under the scoped row lock. If the edit wins, the old revision cannot be claimed. Once a slot is claimed, prevent replacement of the pinned content while execution is in flight or unknown. A pending attempt may be cancelled only when the system has positive evidence no provider call has started. After that point, the frozen approved revision is the dispatch authority. Corrections can create a new draft after the send is settled without triggering another ordinary delivery.
- **Worker ownership.** Acquire one processing lease and fencing token with an atomic transition before attempting dispatch. Persist a stable provider key and attempt record before the external call. A stale worker cannot complete a newer lease. Lease expiry with any possible external call is ambiguous and moves to reconciliation, not automatic takeover for a fresh send.
- **State and outcomes.** Use `pending`, `processing`, `retry_wait`, `unknown`, `accepted`, `delivered`, `failed` and `cancelled`. Definitive transient failures may use bounded retries with the same provider key and byte-equivalent payload while safe. Acceptance without receipt remains `accepted`. Verified correlated evidence resolves `unknown`. A webhook deduplication key and monotonic outcome rules prevent repeated or older events from reopening dispatch. Lack of a provider event is insufficient proof of non-delivery. Keep unresolved cases paused beyond provider deduplication limits. Link subscriptions or correlators only after verifying the provider's actual capabilities. [Provider research](market-and-problem-research.md#source-register)

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> processing
  pending --> cancelled
  processing --> retry_wait: definitive transient outcome
  retry_wait --> processing: safe scheduled retry
  processing --> unknown: possible acceptance or lost lease
  processing --> accepted: provider confirms acceptance
  processing --> failed: definitive failure
  unknown --> accepted: verified reconciliation
  unknown --> failed: verified definitive failure
  accepted --> delivered: verified delivery
  accepted --> failed: verified bounce or rejection
```

## Migration and compatibility proposal

| Step | Proposed work | Gate and fallback |
| --- | --- | --- |
| M0 · Catalogue and dry-run | Inspect actual constraints, RLS/grants and duplicates. Compare tenant/client relationships and report periods on sanitized or synthetic Project 1 data. Choose a token expiry and historical sent-state policy separately. | Misaligned rows block enabling constraints on affected records. Quarantine or repair only with a reviewed correction policy. Keep historical content intact. |
| M1 · Add structures and policies | Add version/revision, provenance and delivery structures alongside existing tables. Create constrained FK targets, minimal indexes for scope, window and due claims, and explicit read/write grants plus RLS. Validate checks in an isolated schema and on an upgrade fixture. | Test same-tenant wrong-client references, cross-revision links and direct role writes first. Keep feature enrollment disabled until the effective database and all handlers pass. |
| M2 · Compatible onboarding | Derive version-zero defaults from current settings when enrolling a client. Require explicit selector confirmation on shared boards. Old reports keep their original rows and renderer with an unavailable-evidence marker where relevant. Add a read adapter only where needed for the approved published projection. | No synthetic backfill of evidence or approval. Keep legacy schedules and paths for non-enrolled clients only. Prevent double dispatch across old and new implementations. |
| M3 · Rehearse release mechanics | Add constraints to legacy paths only after resolving inconsistencies and confirming migration locking and access impact. Rehearse a switch-off and incident procedure. Review bounded data retention, deletion and immutability exceptions. | Disable future sends and freeze enrolled writes on fallback. Keep historical rows and preserve delivery slots during rollback to avoid replay. No destructive cleanup is part of the pilot proposal. |

Review timezone anchor, hash canonicalization, evidence retention, recipient snapshot storage, service-role RPC exposure and deployed legacy routing before approval. [API contracts](api-contracts-design.md) · [Threat model](threat-model.md)

## Phase 2E.2A · Immutable draft provenance

DP-06A implements the CP2-04 persistence foundation alongside Project 1. It adds five RLS-enabled tables in `report_provenance_private`. The service-only append function is the sole API entry point. The legacy report, renderer, portal, approval and delivery paths continue to use their existing tables. The migration adds the exact template FK target on the existing configuration versions and creates no historical revisions or active assignments. [CP2-04](prd.md#cp2-04--trace-factual-claims-to-eligible-source-tasks) · [DP-06](initial-backlog.md) · [ADR-02 and ADR-04](architecture-decisions.md) · [Migration](../../supabase/migrations/20261213211431_immutable_report_provenance.sql)

| Record | Implemented identity and content |
| --- | --- |
| `windows` | Agency and client bound by FK. The client and UTC window end identify a half-open seven-day slot. The append rejects an overlapping slot and requires the pinned weekday and hour, a finite timestamp and a closed interval. This slice supports one UTC policy. Per-window timezone policy metadata is deferred until a second policy is needed. |
| `revisions` | Scoped window, exact configuration and its pinned template, previous review target, generation mode, database recording timestamp, outcome and bounded provenance. The composite window FK carries the agency and client. The configuration FK binds the exact template alongside the configuration. Both the predecessor and the current pointer must reference a revision in the same window. |
| `evidence` | Revision and local ID, minimized title and bounded status. Scope is inherited solely from the revision. The implementation omits the proposed raw source identity and keeps only the existing minimized projection. |
| `claims` | Revision and ordered section and claim positions identify each claim. The writer enforces the pinned layout. Empty sections remain represented by the immutable template layout. |
| `claim_evidence` | Composite claim and evidence FKs share one revision ID. Their combined primary key rejects duplicate links. A claim can cite several entries and several claims can cite one entry. |

### Atomic append and review target

`public.persist_report_revision` accepts the client, the server's previously resolved generation context, the canonical window, an expected current revision, the mode, bounded metadata, minimized evidence and an optional candidate. It derives the agency from the locked client, locks the active binding and compares the complete current resolver result with the expected context. It then locks the scoped window and applies compare-and-set. Pass a null expected revision for a first review target. A changed context, overlapping window or stale expected pointer returns `40001`. The window stores the exact previous review target by ID. The client lock uses the same order as the existing configuration and assignment save. [PostgreSQL locking](https://www.postgresql.org/docs/17/explicit-locking.html)

The function writes evidence and claims, checks their links and seals the revision by inserting its parent row last. Deferred parent FKs require the parent at commit. Triggers reject additions after sealing and block update, deletion and truncation of revision history. The call returns the revision UUID and commits all rows and any pointer move together. Constraint failures return bounded messages with the SQLSTATE and roll back the append. Only a structurally valid candidate or a validated deterministic fallback advances the review pointer. Diagnostic-only attempts retain their predecessor and leave the review target in place. The schema grants no approval or dispatch authority. DP-07 will add exact-revision approval. [PostgreSQL foreign keys](https://www.postgresql.org/docs/17/ddl-constraints.html)

The context comparison checks the target binding and the resolver's current board mapping set. The target's configuration and binding are held through the transaction. A sibling change can follow the resolver read, and a GitHub item can change after the earlier retrieval. The transaction preserves the trusted evidence supplied for this generation and provides no external snapshot lock. DP-06B must retain and submit the originally resolved context with the result, handle conflicts and keep provider work outside the transaction. Generation-request idempotency, automatic retries and approval fencing are separate work.

### Evidence digest and persisted outcomes

`evidence-v1.` prefixes the lowercase SHA-256 digest of `evidence-v1` plus an LF byte, followed by the persisted evidence entries in PostgreSQL `C` collation order by local ID. Each entry contributes the local ID, title and status in that order. Encode each field as its decimal UTF-8 byte length, an ASCII colon, and the original bytes. Concatenate the length-prefixed fields and entries directly. This commits to the persisted minimized evidence, including exact title bytes, and is stable under input reordering. The preview fingerprint remains an independent stale-data detector over a broader, private selection context. A manual append requires that fingerprint as a provenance field. A scheduled append can omit it. The writer verifies freshness through the locked resolver. Authorization comes from the service credential and the scoped database lookup and locks. [PostgreSQL byte conversion and hashing](https://www.postgresql.org/docs/17/functions-binarystring.html)

| Outcome | Content and provenance |
| --- | --- |
| `requires_semantic_review` | Structurally checked claims with scoped references and no diagnostic failure. Provider and policy versions are recorded. The actual model is optional when unavailable. |
| `invalid_candidate` | Bounded DP-05 diagnostics and the evidence snapshot. The rejected candidate contributes no stored claims. |
| `provider_failure` | Bounded `provider_failed` diagnostic and an identified provider. Actual model remains null. |
| `fallback_requires_review` | A structurally checked fallback supplied by the trusted server, with an explicit bounded reason. On provider failure the actual model remains null. The migration produces no fallback text. |
| `failed` | Bounded `no_safe_candidate` diagnostic with no trusted claims. |

The database preserves the DP-05 claim count, reference count, UTF-16 text bounds and local ID vocabulary. It additionally rejects conventional URLs in retained titles and statements. Its separate size limit for the normalized JSONB candidate is 64 KiB, which allows JSONB formatting overhead after the DP-05 provider-wire limit of 32 KiB. Evidence input is bounded to 9,999 entries and 8 MiB of normalized JSONB. The database stores relational projections rather than request JSON, raw model failures or internal board assignments. The trusted adapter will remain responsible for accurate provider metadata and for minimizing untrusted content.

Anonymous and authenticated roles have no schema, table or writer privileges, including authenticated owners. `service_role` can call the empty-search-path writer and has no direct access to private tables. The writer derives scope in PostgreSQL. There is no reviewer or recipient read projection in this phase. Evidence titles and claim text remain untrusted. Immutable history leaves retention, erasure and account deletion unresolved. Existing clients have no linked provenance at migration time. Once history is recorded for a future client, the FK restricts deleting that client until an approved retention and erasure policy exists. [Supabase function privileges](https://supabase.com/docs/guides/database/functions#function-privileges) · [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security)

### DP-06A validation evidence

The authorized branch-only run at `4ac094f4900cfa2af15d62bf3aff7e500de3532a` used an egress-restricted disposable Linux runner with Supabase CLI 3.6.0, PostgreSQL 17.12, Deno 2.9.9, pg_cron 1.6.4 and pg_net 0.20.4. The temporary workflow was retired. [Validation run](https://github.com/cabrito33/ClientPulse-AI/actions/runs/49165811304)

| Job | Verified results |
| --- | --- |
| [Clean stack](https://github.com/cabrito33/ClientPulse-AI/actions/runs/49165811304/job/151244958974) | All 20 migrations, configuration and assignment SQL and HTTP regressions, revision-scope and digest checks, and historical portal and approval projections passed. The unknown-reference test failed after evidence and claim inserts with SQLSTATE `23503` and left all five table counts unchanged. Actual Auth and PostgREST rejected anonymous and authenticated calls and private-schema access. The service RPC accepted a synthetic append and returned a sanitized FK error for an invalid link. PostgreSQL observed an independent writer blocked on the winning transaction. The loser then returned `40001` with no losing rows. |
| [Compatible upgrade](https://github.com/cabrito33/ClientPulse-AI/actions/runs/49165811304/job/151244958876) | Eleven historical table snapshots, including reports, tasks, portal tokens and delivery logs, and four configuration snapshots were unchanged. Existing saved intents and the new SQL provenance tests passed. |
| [Inconsistent upgrade](https://github.com/cabrito33/ClientPulse-AI/actions/runs/49165811304/job/151244958641) | The existing tenant migration rejected the inconsistent historical reference with SQLSTATE `23503`. Schema and row snapshots confirmed rollback before the provenance migration. |

Regenerated public declarations matched the existing schema plus the new service RPC. The tracked TypeScript signature allows a null expected revision, a first-write case exercised through PostgREST. The initial validation run passed the SQL, HTTP and contention checks and then stopped at the type comparison because the generated argument names were quoted. The comparator was corrected and all three jobs passed. The unchanged Deno preview and generation handlers also passed with real Auth, PostgREST and synthetic providers. Their requests caused no changes in the existing application tables checked by the runner.

Local verification passed 198 Node tests, ESLint, TypeScript, the Server Action checks and the loopback-configured production build through `npm run check`. The documentation link check and `git diff --check` passed. Manual security review covered the RLS and grants, the migration-owned definer with an empty search path, the composite FKs, scoped locks, immutable writes and bounded metadata and diagnostics. Codex Security could not start because Windows selected the Microsoft Store Python alias. Machine settings were left intact.

DP-06B must integrate the unchanged isolated adapter with the scoped append, pass actual provider metadata, map outcomes, build deterministic fallback and handle expected-revision and context conflicts. DP-07 approval, reviewed retention and account deletion, live GitHub metadata, pinned schedule discovery and legacy cutover remain pending. A teammate can independently reproduce one denied cross-revision link and verify all five table counts after rollback. This records no independent review, team assignment or formal academic exception. [SQL coverage](../../supabase/tests/report_provenance_test.sql) · [Contention harness](../../supabase/tests/report_provenance_concurrency.sh)
