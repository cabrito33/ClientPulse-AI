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
