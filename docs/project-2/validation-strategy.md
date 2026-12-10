# Validation strategy

Phase 1C proposal. The [Project 1 release](https://github.com/cabrito33/ClientPulse-AI/releases/tag/v1.0-project-1) records 90 passing Node tests, eight Chromium scenarios with simulated services, and 260 verified local documentation links and anchors at the preserved baseline. Keep the existing suites, including login, onboarding, report approval, protected navigation, failure states and the valid, invalid, expired and revoked portal cases. Evidence from Project 1 remains attributable to its recorded SHA and environment. It does not demonstrate Project 2 functionality, production isolation, accuracy, inbox delivery or real reporting cycles. [Existing checks](../TESTING.md) · [Final audit](../FINAL_AUDIT.md) · [Project 1 results register](../RESULTADOS.md)

## Environments and datasets

- **Local unit and browser** · Use the repository toolchain and fixture services, with isolated state, stubbed GitHub/Gemini/Resend calls and deterministic clocks. Exclude real sender and recipient settings. Block accidental outbound access to production endpoints. Seed approved test roles with synthetic identities and reset the environment for repeatable runs.
- **Edge Functions and database** · Use a pinned, supported Deno runtime and a disposable Supabase-compatible PostgreSQL stack with tracked migrations. Test a clean bootstrap and a representative Project 1 upgrade. Exercise anonymous, authenticated agency and service-side paths separately, and tear down fixtures after execution. Record tool versions and migration range. If the stack is unavailable, mark those layers unexecuted.
- **Shared synthetic board** · Two clients in one agency share a board and have distinct eligible work. Include another agency for boundary tests. Include unassigned, ambiguous, stale and out-of-period items, revoked and expired synthetic tokens, missing source references, evidence that contradicts a claim, historical reports without revision metadata, and cases spanning reporting and year boundaries. Include inert untrusted-metadata fixtures that an evaluator can use to verify the separation of task content and instructions. Do not retain prompts or raw fixture text in public logs.
- **Provider and concurrency fixtures** · Simulate pagination, missing permissions, temporary failures, acceptance followed by a timeout, duplicate or out-of-order status delivery, definitive rejection, and uncertain provider state beyond a retry window. Retain logical dispatch outcomes and counters in fixtures. Production data, credentials and email recipients are excluded from Phase 1C and all synthetic evaluations.
- **Authorized real pilot** · A later activity with separately approved environment, participants, recipients and operational controls. Keep the approved live evidence in a restricted ledger and publish only redacted summaries. Do not move real provider credentials or client records into test fixtures.

## Test layers

| Test ID | Layer | Proposed checks and evidence |
| --- | --- | --- |
| V01 | Unit tests | Preserve `npm test`. Exercise template and version compatibility, selector eligibility, evidence membership, invalid schema, stable weekly identity, retry policy and scoring helpers with deterministic inputs. |
| V02 | Type checking, lint and build | Run `npm run lint`, `npx tsc --noEmit`, `npm run check:use-server` and `npm run build` with isolated settings. Record the runtime and outcome. |
| V03 | Deno Edge Function validation | Type-check affected entry points and shared modules with Deno using the supported imports and configuration. Run isolated handler and shared-helper tests, including malformed output and optional provider fallback. This layer is separate from application TypeScript checks. |
| V04 | PostgreSQL and RLS isolation | Run the existing 15 SQL cases in `supabase/tests/rls_isolation_test.sql` and add approved ownership, reference integrity and token lifecycle cases. Test both authorized operations and denied cross-agency or cross-client paths. Record counts and roles. |
| V05 | API and service integration | Verify client and configuration scope, preview no-write behavior, evidence and revision contracts, stale approvals, response errors, and provider-independent status transitions. Run both manual and scheduled pathways with simulated services. |
| V06 | Desktop and mobile Playwright | Preserve the existing `npm run test:e2e` desktop and mobile suite. Add the configuration → preview → invalid claim → correction → approval journey and safe portal cases where in scope. Cover loading, empty and error states, keyboard navigation and readable evidence. Retain redacted traces or screenshots. |
| V07 | Dependency and tracking readiness | Run read-only `npm audit` and `npm audit --omit=dev`. Record severity, context, remediation status and residual decisions. Verify approved tracking compatibility with authorized simulated events in isolation. Keep dependency updates and any disposition of PR #62 subject to separate review. |
| V08 | Deterministic reference and data boundary validation | Require schema compliance and allowed evidence IDs for every factual claim. Confirm that out-of-scope task content is absent from model inputs, preview and client output. Treat untrusted task metadata as data and assert it cannot modify scope, validation or approval. Keep fixtures synthetic and compare only approved output and visibility contracts. |
| V09 | Human semantic accuracy and task coverage | Before evaluation, reviewers label eligible report-worthy tasks and acceptable factual evidence. Score claims as supported, unsupported or unverifiable. Record coverage and disagreements. Assess generated drafts and approved revisions separately. A resolved task reference does not prove that the claim is true. |
| V10 | Exact revision approval | Verify that only authorized reviewers approve the persisted revision after required checks. A later edit invalidates approval, and dispatch refuses stale or mismatched content. Include fallback and changed-configuration cases. |
| V11 | Concurrency, retries and reconciliation | Run controlled simultaneous dispatch through manual and scheduled paths. Assert one ordinary logical claim and simulated dispatch. Cover accepted-then-timeout, provider-window limits, permanent rejection, safe replay after reconciliation and audited explicit resend. Record the event sequence, counts and resulting persisted state. |
| V12 | Historical compatibility | Test original snapshots, compatible defaults, sent-only history and legacy report rendering before and after the planned data change. Verify prior report content stays unchanged when template versions or settings change. |
| V13 | Synthetic Skill evaluation | A second member runs the approved contract with synthetic fixtures and a stub or substitute provider. Check repeatable schema, reference and error decisions. Record run instructions and expected versus actual dispositions. |
| V14 | AARRR and manual comparison | Use fixture events to check deduplication, working cohort denominators, skipped and open windows, matching and attribution. Record active preparation time, accuracy, coverage and consented feedback using the agreed rubric. Keep agency, client and provider outcomes separate. |
| V15 | Authorized real reporting cycles | After live approval, record the eligible windows, revisions, genuine provider and recipient evidence permitted by the plan, retained agency/client activity, actual timing, human quality assessment and feedback. Document open windows, missing evidence and provider outcomes separately. |

### Accuracy rubric

The proposed thresholds follow the [PRD](prd.md#proposed-success-metrics): at least 90% supported generated factual claims, at least 80% coverage of the predefined eligible report-worthy tasks, and no known material unsupported claim left in an approved report. These are pilot targets for approval. Report assessed claim and task denominators and separate unsupported from unverifiable cases. For deterministic fixtures, every invalid or out-of-scope reference must be detected and blocked from the approval or send path. Use reviewers with access to authorized evidence and document adjudication when assessments disagree. Record injected or misleading metadata cases separately from factual accuracy so their counts remain interpretable.

## Requirements-to-tests traceability

| Story | Tests | Minimum evidence for its scoped claim |
| --- | --- | --- |
| CP2-01 · Versioned configurations | V01, V05, V12 | Reuse, amendment and original report rendering verified. |
| CP2-02 · Client filtering | V01, V03, V04, V05, V08 | Two clients on one board and a second tenant exercised. No out-of-scope data in approved model or report paths. |
| CP2-03 · Preview | V05, V06, V08 | Same eligibility as generation, safe error states and no write or send. |
| CP2-04 · Claim evidence | V01, V03, V08, V09 | Invalid references blocked, provenance recorded and semantic results independently evaluated. |
| CP2-05 · Exact approval | V05, V06, V10 | Stale approvals and unresolved checks prevent dispatch. |
| CP2-06 · Skill | V08, V13 | Repeatable, independent run with synthetic inputs and disabled live providers. |
| CP2-07 · Tenant integrity | V04, V05, V08, V12 | Positive and negative role tests, relationship integrity and compatible migration evidence. |
| CP2-08 · Idempotent delivery | V03, V05, V10, V11 | One logical claim and safe recovery under overlap and simulated failures. |
| CP2-09 · Account verification and recovery | V05, V06 | Authorized isolated inbox, valid and expired callback coverage, neutral failures. |
| CP2-10 · Link lifecycle | V04, V05, V06, V12 | Revoked and expired links denied, replacement behavior and legacy policy verified. |
| CP2-11 · Cadence | V01, V05, V11, V12 | Calendar, weekly compatibility and duplicate prevention across changed windows. |
| CP2-12 · Portal history | V04, V06, V12 | Authorized sent history including gaps and year changes. |
| CP2-13 · Feedback and clarification | V04, V05, V06 | Write authorization, recipient scope, denial and duplicate handling under approved identity policy. |
| CP2-14 · Pilot measurement | V06, V09, V13, V14, V15 | Reproducible method and fixtures. Live results recorded only for approved, observed windows. |
| CP2-15 · Sender domain | V05, V11, V15 | Verified sender and separately authorized acceptance, delivery, bounce or receipt evidence. |
| CP2-16 · Tracking and dependencies | V02, V03, V05, V06, V07 | Advisory dispositions, authorized tracking fixture results and material risk sign-off for affected exposure. |

V02 applies across code changes. Run all relevant Project 1 regressions before attributing a passing result to the Project 2 increment. For unselected secondary stories, mark the evidence as pending or outside the tested scope.

## Evidence record

For each run, capture the story and test IDs, commit SHA, date and timezone, environment class, tool and fixture versions, command or procedure, expected and actual behavior, counts, result and reviewer. Use structured summaries with redacted logs, traces or screenshots where useful. Allowed classifications are simulated, isolated provider test and authorized live. Allowed dispositions are pass, fail, blocked, skipped and not run, with a reason where applicable. For human review and the pilot, retain denominators, time window, rubric version and missingness. No Phase 1C document records implementation test results or participant outcomes.

## Release criteria

1. **Isolated demonstration** requires approved product, UX and architecture, plus scoped evidence for the two-client vertical slice, Project 1 compatibility, deterministic checks, independent Skill run, SQL boundaries, exact revision approval and reliable simulated dispatch. A partial demo must disclose any unverified capability.
2. **Live pilot** additionally requires a dated authorization for the environment and participants, authorized recipients, security validation and reliable dispatch, documented incident and pause procedures, relevant dependency and tracking dispositions, and applicable account, portal and sender gates. Use no live portal links without CP2-10 approval. Record whether each provider outcome is known or unresolved.
3. **Outcome claims** require real observations from approved reporting windows. Use the approved measurement rubric and accept a closed AARRR cohort only after its observation window and grace period. Fixture counts and provider acceptance are reported in their own categories. Incomplete real-cycle evidence remains pending. [Conditional release gates](moscow-prioritization.md#conditional-release-gates) · [Sprint feasibility](sprint-plan.md#real-cycle-feasibility-and-aarrr-windows)
