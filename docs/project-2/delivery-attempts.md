# DP-13A delivery attempt foundation

DP-12 owns the immutable claim, its client/window/channel uniqueness and the exact approved revision, recipient binding and deliverable. The DP-12 handler can call a provider directly after claiming. A claim created through that interface may therefore represent an attempted or accepted delivery. DP-13A preserves those claims and does not enroll them.

## Service operations

| Operation | Contract |
| --- | --- |
| `prepare_report_delivery` | Calls DP-12 in the same transaction. A newly created claim receives an immutable execution row with a stable provider key, provider account/transport profile and a conservative verified deduplication duration in seconds. A previously claimed slot returns the DP-12 result and gains no execution row. Preparation provides no transport permit. |
| `read_report_delivery_work` | Returns the scoped frozen payload and latest attempt metadata. An execution with no attempt is `pending`. An overdue processing lease is shown as `lease_expired`, even before a mutation persists that result. An unenrolled claim is unavailable. Reading provides no transport permit. |
| `begin_report_delivery_attempt` | Serializes on the scoped execution row. On `permitted`, the committed attempt ID doubles as a fence, with a 60-second lease. A repeat while processing reports the existing state and never issues a second permit. Lost commit acknowledgements leave the caller without authority to submit. |
| `record_report_delivery_observation` | Records a bounded worker result, or a separately referenced reconciliation result after ambiguity. The attempt must still be the latest fence. Repeating the exact observation is harmless. Conflicting and older observations leave the recorded result intact. |

Only the service role can execute the public RPCs. The tables have RLS and no direct browser or service grants. Worker operations require matching agency, client and claim IDs. Preparation retains the existing DP-12 manual session and approval checks. The provider profile is an immutable server-selected account and transport configuration identifier, never a credential or a value from a browser request.

## Outcomes and retry policy

An attempt starts in `processing`. Before transport, the worker computes SHA-256 over the exact provider request body bytes and supplies that digest. The provider profile and stable key must also match on retries. The future adapter must render from the frozen claim, use the same bytes and key, respect the lease deadline, and only send when it receives a fresh committed permit.

| Observation | Resulting policy |
| --- | --- |
| `accepted` | Record a provider receipt or correlated acceptance reference and close ordinary dispatch. Receipt by the end recipient is a separate outcome. |
| `permanent_rejection` | Record a bounded provider rejection reference and close ordinary dispatch. |
| `retryable_not_accepted` | Record a bounded diagnostic or evidence reference that establishes non-acceptance and authorizes safe retry. |
| `unknown`, `timeout_after_possible_acceptance`, `lease_expired` | Persist the uncertainty and block retry pending reconciliation. Lease expiry is recorded by the next attempt or observation transaction. |

Reconciliation can close the attempt as accepted or permanently rejected, or establish that a retryable request was definitively not accepted. The trusted adapter must verify the observation against the pinned provider account and request key, then supply a bounded evidence reference. Missing events, an ambiguous transport timeout and elapsed time are insufficient evidence of non-acceptance. The original observation and reconciliation are stored separately.

The policy permits at most three attempts. A safe first failure waits 60 seconds and a safe second failure waits 300 seconds, measured from the recorded result or its reconciliation. The original deduplication deadline starts at the first attempt and never extends. A retry requires its entire lease to fit strictly within that window. The configured window is capped at 24 hours. An absent verified duration disables retry. These conservative values apply to the isolated workflow and carry no claim about a real provider's capabilities.

## DP-13B.1 isolated runtime

The [manual and scheduled handlers](../../supabase/functions/_shared/report-delivery.ts) prepare work through DP-13A and read the frozen claim through the scoped service RPC. The [runtime](../../supabase/functions/_shared/report-delivery-execution.ts) serializes the frozen projection deterministically and hashes the exact UTF-8 request bytes. A new, acknowledged permit must match the pinned provider key and attempt number and have an active lease. Retries reuse the same bytes and key. Preparation, work reads, and ambiguous RPC acknowledgements provide no transport authorization.

The scheduler also has an isolated recovery handler that accepts an authenticated, scoped agency/client/claim identity. One call records a verified observation, returns the current state, or requests a new permit when PostgreSQL allows it. After a successful negative reconciliation, a subsequent call is required to obtain a retry permit. PostgreSQL remains the authority for backoff, the attempt cap and deduplication expiry. An earlier DP-12-only claim has no execution row and cannot enter recovery.

The [simulator](../../supabase/functions/_shared/report-delivery-simulator.ts) verifies observations against its own ledger, binding the receipt or rejection reference to the provider account, key, attempt and exact request digest. A known ambiguous contact stays unresolved until the simulator has affirmative evidence. For an expired permit that never reached a live simulator account, that account can issue a negative certificate by sealing the attempt against any later submission. A new simulator instance has a different account profile, so losing its ledger gives no evidence about the old account. Worker recovery tests retain the simulator account while replacing the worker and losing RPC responses.

Both entrypoints and the recovery handler run in the disposable harness. [Deliberate audited resends](delivery-resends.md) use a separate authorization and transport permit. Live provider integration and automatic scheduling of recovery work remain release steps.

## Reproduction

Run `bash supabase/tests/run-tenant-stack-validation.sh clean` on a disposable Linux Docker host using the pinned tools in the [validation workflow](../../.github/workflows/delivery-claim-validation.yml). The runner exercises the DP-12 regressions, applies this migration over existing claims and approvals, and compares their snapshots. The [attempt scenarios](../../supabase/tests/report_delivery_attempts_test.sql) use synthetic provider observations and controlled timestamps. The [contention test](../../supabase/tests/report_delivery_attempt_contention.sh) holds competing PostgreSQL transactions open and checks that only one attempt is committed.

The [runtime integration scenarios](../../supabase/tests/report_delivery_edge_integration.ts) use real local Auth and PostgREST and inject lost acknowledgements around preparation, leasing and observation commits. They exercise contention, delayed and stale observations, timeout after acceptance, lost workers before and after simulated contact, verified negative reconciliation, retry bounds, expired deduplication and a missing provider ledger. A disposable clock fixture shifts only these synthetic attempts. The SQL assertions compare each simulator contact against its stored attempt ID, provider key, exact byte digest and approved payload. Final snapshots verify preservation of Project 1 data and logs.
