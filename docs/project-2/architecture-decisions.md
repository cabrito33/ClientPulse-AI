# Architecture decisions and delivery feasibility

All decisions below are proposed for Phase 1D review. The approved Phase 1C tree anchors the [PRD](prd.md), [backlog](initial-backlog.md) and [validation plan](validation-strategy.md). This document proposes changes in execution order and responsibility without changing story acceptance criteria, backlog records, allocations or commitments.

## Decision records

| Record | Proposed decision | Alternative and trade-off | Approval and evidence pending |
| --- | --- | --- | --- |
| ADR-01 · Incremental enrollment | Keep Next.js and the existing Supabase/PostgreSQL and provider integrations. Add an explicit server-side per-client workflow boundary and preserve historical readers. | A system rewrite or platform migration adds rollout and regression risk without solving the product hypothesis. A global switch would couple all clients to untested compatibility. | Confirm enrollment authority, legacy routing guards and suspension/rollback behavior. |
| ADR-02 · Immutable scoped versions | Pin a template revision and config version for a reporting window. Store immutable report revisions with separate public projections and enforce composite scope keys plus RLS. | Overwriting one mutable report is narrower to build but loses provenance and approved-content history. A fully event-sourced system adds cost beyond the needed state and audit. | Confirm compatibility defaults, uniqueness, authorization and data retention in isolated fixtures. |
| ADR-03 · Shared selector and read-only preview | Share a deterministic eligibility policy across manual, preview and scheduler paths. Evaluate one project single-select assignment field with stable IDs. Recompute fingerprint on generation. | Persisting full board snapshots at preview adds writes and private data. Separate filters could diverge. Manual client scopes are a fallback for dedicated boards only if Product approves narrowing the pilot. | Confirm field coverage, duplicate assignment behavior, date/field semantics and acceptable preview latency with authorized samples. |
| ADR-04 · Evidence and Skill | Use an adapter-independent contract, report-local references and deterministic schema/scope checks, then a human semantic review. Evaluate the Skill on synthetic data. | Provider-specific structured output alone does not establish factual support. A model search or multi-agent pipeline adds data and failure boundaries without a demonstrated need. | Confirm allowed client-facing fields, evidence retention, human rubric, review authority, fallback behavior and the Skill owner/reviewer workflow. |
| ADR-05 · Exact approval and durable dispatch | Separate approval from dispatch. Serialize approval/edit/claim operations in PostgreSQL and use a durable slot plus attempts with bounded reconciliation. Use existing scheduling and provider adapters. | Synchronous best-effort sending and provider-only deduplication lose the durable result around a timeout. An additional queue is unwarranted until measured constraints justify it. | Prove concurrency, old-path exclusion, delivery correlation and byte-equivalent retry bounds in the simulator. Establish live provider capabilities and recipient policy separately. |
| ADR-06 · Optional surfaces stay gated | Core simulation omits live portal links and unattended dispatch. Account recovery, portal history/feedback, cadence and sender expansion remain under their existing priorities and gates. | Pulling these into the minimum slice shifts work away from shared-board evidence and delivery safety, and broadens access and operations risk. | Decide pilot exposure, account policy, sender ownership, portal lifecycle and tracking disposition before authorizing any live access. |

## Workload and sequencing proposal

The Phase 1C scheduled queue is **48 points**, with **29 Backend and AI, 7 Frontend, 10 QA and DevOps, and 2 Product and UX**. Points are relative and exclude explicit effort for architecture review and UX design. Make both design reviews visible in Sprint Planning as readiness milestones, with owners and reviewers still to be confirmed. Reserve capacity before accepting the implementation queue. Keep the existing backlog and point totals as the baseline for comparison.

| Problem | Proposed adjustment for human review |
| --- | --- |
| Backend concentration | Give Product and UX first-pass ownership of the Skill procedure and rubric (DP-09, 3 points), with Backend and AI preserving the adapter/validation review. Give QA and DevOps first-pass ownership of the tracking evidence and readiness review (DP-24, 2 points), with Backend and AI reviewing the privilege boundaries. If both moves are accepted without re-estimation, the illustrative ownership split is **24 / 7 / 12 / 5**. The moves change ownership of planned work, not the technical review effort or team availability. Review the extra load on QA. |
| Frontend and QA blocked on backend completion | Product and UX specify the configuration/review states and acceptance examples first. Once contract examples are approved, Frontend can use safe mock responses for layout and state flows. QA develops the synthetic board, SQL checks, evidence labels and provider simulator fixtures while backend interfaces are finalized. Integrate in small PRs against those approved contracts. |
| S3 holiday concentration | Bring the Skill contract and synthetic execution design forward into S2 once DP-01/03/05 interfaces stabilize. Start the mock review UX against agreed contracts before the holiday and reserve S3 for independent checks and bounded integration. Keep exact approval enforcement in the critical path and leave part of the holiday capacity uncommitted. Confirm any schedule change and re-estimate each affected task. |
| Dispatch in S4 and real-cycle feasibility | Pull forward claim contract, state and simulator scenarios as design work. Keep dispatch implementation and reconciliation gated by exact approval and SQL evidence. Commit only to the scoped simulated flow if capacity is confirmed. With the current readiness dates and the retention grace window, do not commit to two complete real cycles by the provisional deadline. Record real evidence as pending unless live gates and observation dates are met. |

Recommended order: approve Product/UX and architecture → freeze data, authorization and UI contracts → validate SQL boundaries and build configuration/selection → compose evidence-backed drafts and exercise reviewer states → integrate exact approval and isolated delivery claims → run the two-client simulation and record evidence. The [approved Phase 1C draft](sprint-plan.md) remains the reference until any update is accepted.

## Stacked PR review and integration

Repository settings read during Phase 1D show squash merge enabled, merge commits disabled and rebase merge enabled. An enabled rebase merge does not guarantee original commit ancestry, because commit identities can be rewritten. Keep [#65](https://github.com/cabrito33/ClientPulse-AI/pull/65), [#66](https://github.com/cabrito33/ClientPulse-AI/pull/66) and [#67](https://github.com/cabrito33/ClientPulse-AI/pull/67) intact while this draft depends on them.

After separate approval, integrate in parent order: Phase 1A, 1B, 1C, 1D. Before retargeting any child, verify whether its original base is an ancestor of the new `Main`. If it is not, replay only that child's approved delta on a fresh successor branch from the updated base and open a linked successor PR. Confirm the file list and fresh checks before any integration. A successful Vercel Preview is separate from application CI. The current workflow targets `Main`. This phase only publishes its stacked draft and does not change the predecessors. [Phase 1C workflow plan](sprint-plan.md#stacked-pr-integration)

## Story and task traceability

The story and its exact acceptance criteria remain in the [PRD](prd.md#proposed-user-stories). Task definitions, dependencies and proposed validation remain in the [backlog](initial-backlog.md). Test IDs below refer to the unchanged [validation matrix](validation-strategy.md#requirements-to-tests-traceability).

| Story | Existing tasks | Design coverage and disposition | Test IDs |
| --- | --- | --- | --- |
| CP2-01 · Versioned configuration | DP-01, DP-02 | ADR-02, immutable template/config versions and client defaults | V01, V05, V12 |
| CP2-02 · Client filtering | DP-03 | ADR-03, scoped eligibility, safe missing/ambiguous handling | V01, V03, V04, V05, V08 |
| CP2-03 · Preview | DP-04 | ADR-03, read-only preview and freshness conflict semantics | V05, V06, V08 |
| CP2-04 · Claim evidence | DP-05, DP-06 | ADR-04, structured references, provenance and diagnostics | V01, V03, V08, V09 |
| CP2-05 · Exact approval | DP-07, DP-08 | ADR-05, review UI, approval and revision conflict handling | V05, V06, V10 |
| CP2-06 · Reporting Skill | DP-09 | ADR-04, adapter-independent workflow and safe synthetic contract | V08, V13 |
| CP2-07 · Tenant integrity | DP-10, DP-11 | ADR-02, composite scope, RLS and migration rehearsal | V04, V05, V08, V12 |
| CP2-08 · Idempotent delivery | DP-12, DP-13 | ADR-05, one claim, pinned payload, retry and reconciliation | V03, V05, V10, V11 |
| CP2-09 · Account and recovery | DP-14, DP-15 | ADR-06, separate conditional account gate and authorization review | V05, V06 |
| CP2-10 · Portal lifecycle | DP-16 | ADR-06, gate all live portal links on token validation | V04, V05, V06, V12 |
| CP2-11 · Cadence | DP-17 | ADR-03/06, weekly pilot and compatibility with future policy review | V01, V05, V11, V12 |
| CP2-12 · Portal history | DP-18 | ADR-02/06, published projection and historical reads; secondary | V04, V06, V12 |
| CP2-13 · Feedback | DP-19 | ADR-06, separate write authority and identity decision; secondary | V04, V05, V06 |
| CP2-14 · Measurement | DP-20, DP-21, DP-22, DP-26 | ADR-04/06, synthetic journeys, quality evidence and live observation gate | V06, V09, V13, V14, V15 |
| CP2-15 · Sender | DP-23 | ADR-05/06, simulated adapter first and verified sender when authorized | V05, V11, V15 |
| CP2-16 · Tracking and dependencies | DP-24, DP-25 | ADR-01/06, verified status boundary, review legacy tracking and advisories separately | V02, V03, V05, V06, V07 |

Before implementation, obtain approval for the architecture decisions, selectors, data lifecycle, operation contracts, UX flows, review authority, sequencing and staffing. No personal assignments, team approvals or empirical outcomes are recorded here.
