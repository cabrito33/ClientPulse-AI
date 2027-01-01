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

The migration adds persistence and service RPCs. The existing handlers and scheduler keep their DP-12 interfaces. Provider-specific evidence verification, background recovery and deliberate audited resends are separate release steps.

## Reproduction

Run `bash supabase/tests/run-tenant-stack-validation.sh clean` on a disposable Linux Docker host using the pinned tools in the [validation workflow](../../.github/workflows/delivery-claim-validation.yml). The runner exercises the DP-12 regressions, applies this migration over existing claims and approvals, and compares their snapshots. The [attempt scenarios](../../supabase/tests/report_delivery_attempts_test.sql) use synthetic provider observations and controlled timestamps. The [contention test](../../supabase/tests/report_delivery_attempt_contention.sh) holds competing PostgreSQL transactions open and checks that only one attempt is committed. Final comparisons verify preservation of Project 1 data and logs.
