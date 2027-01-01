# Pilot Ledger and Fixed Scoring Rubric (DP-20 / Issue #105)

This document defines the minimal pilot measurement ledger and fixed, deterministic scoring rubric (`cp2-pilot-rubric-v1`) for ClientPulse AI 2.0 ([CP2-14](prd.md#cp2-14--measure-pilot-outcomes-over-two-reporting-cycles) / [DP-20](initial-backlog.md)). It aligns with the [AARRR funnel](aarrr-funnel.md), [PRD success metrics](prd.md#proposed-success-metrics), [validation strategy](validation-strategy.md), and the independent DP-09 Skill validation in [reporting-skill-independent-validation.md](reporting-skill-independent-validation.md).

> **Synthetic scope notice:** All sample events, counts, and metrics below are **explicitly synthetic** fixtures created to verify the ledger schema and rubric math. No real pilot metrics, customer feedback, interviews, or production outcomes have been recorded. Live execution (DP-21) is out of scope for this document.

## 1. Units and Separation of Concerns

Agency-level adoption and client/window operational quality are **never mixed**:

| Level | Primary key | Purpose | Never used as |
|---|---|---|---|
| **Agency** | `agency_key` | Product adoption (`setup_completion_rate`, `first_draft_rate`, `activation_rate`, `retention_rate`). Each agency counts once per milestone regardless of client count or draft retries. | A substitute for client-level reporting accuracy or approval coverage. |
| **Client & window** | `(agency_key, client_key, window_key)` | Operational quality (`active_preparation_time`, `factual_accuracy`, `task_coverage`, `human_approval_rate`, `client_feedback_response_rate`). | A substitute for agency conversion or retention. |

All timestamps use UTC ISO 8601 strings ending in `Z`. Keys must be opaque (`[a-z0-9][a-z0-9_-]{0,63}`) and must **never** contain emails, GitHub item IDs, portal tokens, PATs, or reversible encodings of contact data.

## 2. Minimal Pilot Event Ledger

Every event carries four common fields: `event_id` (unique idempotency key), `event_name`, `schema_version` (`"1"`), and `occurred_at` (UTC ISO timestamp).

| Event name | Required scope | Additional minimal fields | Notes |
|---|---|---|---|
| `setup_started` | `agency_key` | optional `client_key` | First eligible setup action for the agency. |
| `configuration_saved` | `agency_key`, `client_key` | `configuration_version_key` | Valid configuration revision persisted. |
| `setup_completed` | `agency_key`, `client_key` | — | Board, client, and selector prerequisites satisfied. |
| `reporting_window_eligible` | `agency_key`, `client_key`, `window_key` | `window_index`, `eligibility_code` (`eligible` \| `skipped_predeclared` \| `paused_service`) | Recorded independently of whether a draft is created. |
| `draft_generated` | `agency_key`, `client_key`, `window_key` | `revision_key` | Counted once per agency for `first_draft_rate`. |
| `prep_session_recorded` | `agency_key`, `client_key`, `window_key` | `active_minutes`, `wait_minutes`, `setup_minutes` | Separates active human effort, idle wait, and first-time setup. |
| `claim_assessed` | `agency_key`, `client_key`, `window_key` | `stage` (`generated` \| `approved`), `label` (`supported` \| `unsupported` \| `insufficient_evidence`) | Human rubric judgment against frozen evidence. |
| `task_coverage_assessed` | `agency_key`, `client_key`, `window_key` | `eligible_tasks`, `covered_tasks` | Expected task set must be labelled before review. |
| `draft_approved` | `agency_key`, `client_key`, `window_key` | `window_index`, `revision_key`, `evidence_status` | Exact revision approval. First approval defines the agency's activation client. |
| `pilot_feedback_recorded` | `agency_key`, `client_key`, `window_key` | `feedback_code` (`useful` \| `missing_info` \| `inaccurate` \| `no_response` \| `declined`), `consented` (boolean) | Only categorized, consented responses count toward feedback response rate. |

### Privacy and data minimization

The validator in [score-pilot-ledger.mjs](../../scripts/score-pilot-ledger.mjs) explicitly rejects forbidden sensitive fields:
`email`, `recipient_email`, `draft_text`, `report_text`, `task_title`, `task_description`, `github_item_id`, `portal_token`, `pat`, `prompt`, `comment_text`, and `interview_notes`.

Detailed research evidence and any authorized live samples remain outside the event ledger in an access-restricted system.

## 3. Fixed Scoring Rubric and Formulas

Any ratio with a denominator of `0` returns `{ value: null, status: "unavailable" }`.

### Agency-level metrics

- **`setup_completion_rate`** = distinct agencies with `setup_completed` / distinct agencies with `setup_started`.
- **`first_draft_rate`** = distinct agencies with `draft_generated` / distinct agencies with `setup_started`.
- **`activation_rate`** = distinct agencies with `draft_approved` / distinct agencies with `setup_started`.
- **`retention_rate`** = distinct activated agencies with `draft_approved` for their **activation client** in `window_index = 2` / distinct activated agencies with an `eligible` window at `window_index = 2` for that same activation client.

### Client-and-window metrics

| Metric | Formula | Numerator / Denominator | Working pilot signal |
|---|---|---|---|
| **Active preparation time** | Median of `active_minutes` across eligible windows with `active_minutes > 0` | Separate `wait_minutes` and `setup_minutes` reported alongside | Repeat-cycle median below manual baseline with no accuracy/coverage drop |
| **Factual accuracy (generated)** | `supported / assessed` | `claim_assessed` (`stage = "generated"`): `supported` / (`supported` + `unsupported` + `insufficient_evidence`) | ≥ 90% supported (working target) |
| **Factual accuracy (approved)** | `supported / assessed` | `claim_assessed` (`stage = "approved"`): `supported` / (`supported` + `unsupported` + `insufficient_evidence`) | No known material unsupported claim left in an approved report |
| **Task coverage** | `sum(covered_tasks) / sum(eligible_tasks)` | Summed across `eligible` windows only | ≥ 80% coverage, zero cross-client leakage |
| **Human approval rate** | `approved_windows / eligible_windows` | Eligible windows with `draft_approved` / all `eligible` windows | Disclose missed and skipped/paused windows separately |
| **Client feedback response rate** | `consented_categorized_feedback / approved_windows` | Approved eligible windows with `consented = true` and `feedback_code` in `{useful, missing_info, inaccurate}` / approved eligible windows | Categorized usefulness/gap signal per cycle where available |

## 4. Evidence Classification Rules

Aligned with the three DP-09 `semanticExamples` verified in [reporting-skill-independent-validation.md](reporting-skill-independent-validation.md):

| Label | Definition | DP-09 synthetic example (`task-2`: `"Atualizar o índice de exemplos"`, status `"done"`) |
|---|---|---|
| `supported` | The claim accurately reflects the frozen evidence without inventing metrics, causes, dates, or formal approvals. | `"O quadro assinala a conclusão da tarefa «Atualizar o índice de exemplos»."` |
| `unsupported` | The claim asserts a fact, metric, or outcome absent from or contradicted by the frozen evidence. | `"A atualização reduziu os incidentes em 80%."` (no metric in snapshot) |
| `insufficient_evidence` | The evidence is related, but cannot establish the strength of the claim (e.g., inferring formal sign-off from status `done`). | `"A equipa aceitou formalmente o resultado da atualização."` |

Structural validation (valid schema and report-local `evidenceIds`) **never** assigns `supported`. All valid candidates remain `requires_semantic_review` until scored by a human reviewer.

## 5. Edge-Case Rules: Empty, Duplicate, and Missed/Skipped Windows

- **Duplicate events:** `deduplicateEvents` drops any repeated `event_id` and records `duplicate_events_dropped` in `event_totals`.
- **Empty windows / empty denominators:** An empty ledger or a metric with denominator `0` returns `value: null` and `status: "unavailable"` (never `0` or `NaN`).
- **Predeclared skipped / paused windows:** Windows with `eligibility_code` of `skipped_predeclared` or `paused_service` are counted in `window_counts.skipped_or_paused` and excluded from `eligible`, `missed`, and approval denominators.
- **Missed windows:** An `eligible` window without a `draft_approved` event stays in the denominator of `human_approval_rate` and increments `window_counts.missed`.

## 6. Synthetic Verification Sample and Double-Scoring Results

The labelled synthetic sample in [test-pilot-ledger.mjs](../../scripts/test-pilot-ledger.mjs) contains **25 raw events** (including **1 duplicate** `evt-002` → **24 accepted**):

- **Agency A (`syn-agency-a`):** completes setup, activates `syn-client-a1` in `syn-w1`, retains in `syn-w2`; `syn-client-a2` has 1 `skipped_predeclared` window.
- **Agency B (`syn-agency-b`):** starts setup, does not complete, has 1 eligible `missed` window.
- **Generated claims (4 total):** 2 `supported`, 1 `unsupported`, 1 `insufficient_evidence` (mirroring the DP-09 factual rubric examples).
- **Approved claims (3 total):** 3 `supported`, 0 `unsupported`, 0 `insufficient_evidence`.

Executing the scorer twice (`run1` and `run2`) with Node.js `v24.24.0` produced **byte-identical** results matching every expected value:

| Metric | Expected & observed (`run1` == `run2`) |
|---|---|
| `event_totals` | `raw_events: 25`, `accepted_events: 24`, `duplicate_events_dropped: 1` |
| `agency_metrics.started_agencies` | `2` |
| `agency_metrics.setup_completion_rate` | `1 / 2` (`0.5`, `ok`) |
| `agency_metrics.first_draft_rate` | `1 / 2` (`0.5`, `ok`) |
| `agency_metrics.activation_rate` | `1 / 2` (`0.5`, `ok`) |
| `agency_metrics.retention_rate` | `1 / 1` (`1`, `ok`) |
| `client_window_metrics.window_counts` | `eligible: 3`, `approved: 2`, `missed: 1`, `skipped_or_paused: 1` |
| `client_window_metrics.active_preparation_time` | `median_active_minutes: 10`, `median_wait_minutes: 30`, `total_active_minutes: 20`, `total_setup_minutes: 20`, `assessed_windows: 2` |
| `client_window_metrics.factual_accuracy_generated` | `2 / 4` (`0.5`, `ok`) |
| `client_window_metrics.factual_accuracy_approved` | `3 / 3` (`1`, `ok`) |
| `client_window_metrics.task_coverage` | `9 / 10` (`0.9`, `ok`) |
| `client_window_metrics.human_approval_rate` | `2 / 3` (`0.6667`, `ok`) |
| `client_window_metrics.client_feedback_response_rate` | `1 / 2` (`0.5`, `ok`) |

Run command:

```sh
node --test --test-reporter=spec scripts/test-pilot-ledger.mjs
```

## 7. Limitations and Non-Scope

- This rubric and sample are **synthetic only**; they do not establish live pilot accuracy, retention, time savings, or customer satisfaction.
- Semantic disagreements between two human reviewers must be adjudicated externally before emitting `claim_assessed` events.
- Delivery provider outcomes, referral invitations, and pricing research are tracked separately per [aarrr-funnel.md](aarrr-funnel.md).
- Live pilot instrumentation and execution (**DP-21**) are explicitly deferred and must not alter production code as part of DP-20.
