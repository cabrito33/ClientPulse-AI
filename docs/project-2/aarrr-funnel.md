# AARRR funnel

Phase 1B measurement proposal for team review. [CP2-14](prd.md#proposed-user-stories) covers pilot measurement. The definitions and windows are proposals. No acquisition, conversion, retention, referral or commercial outcome has been observed for this phase.

## Units and cohort rules

Use the **agency workspace** for product adoption, with a qualified session as the pre-signup acquisition unit. A workspace is counted once per agency cohort even if several members act or it reports for several clients. Use a separate **client within an agency and reporting window** for the CP2-14 operational measures. A client approval rate is never substituted for an agency conversion or retention rate.

Include only authorized and eligible pilot data in the analysis. Record eligibility and reasons for skipped windows before examining outcomes. Use UTC for event timestamps and an explicit, agreed weekly window definition for reporting. Use only cohorts with a closed observation window in finalized ratios. Show counts, exclusions, unattributed records and open windows alongside ratios. An empty denominator is unavailable. The first reporting window is the window covered by the first approved evidenced report, even when review takes place after that window closes.

## Acquisition

- **Business objective.** Determine whether recruitment channels reach delivery leads in the intended segment and lead to agency signups.
- **Proposed events.** `qualified_landing_visit`, `signup_completed`. Classify qualification using an approved recruitment path directed at the intended segment, or an explicit consented eligibility check. Record the qualification basis. A visit from a targeted channel is a segment proxy. Group channels with an allowlisted code such as `direct`, `pilot_recruitment`, `community`, or `unknown`.
- **Metrics and unit.** Qualified traffic is the number of distinct qualifying sessions per channel. If total eligible landing sessions can be counted under the same consent rules, qualification share is distinct qualifying sessions divided by those eligible landing sessions. Signup conversion is distinct qualifying sessions credited with at least one newly provisioned agency divided by distinct qualifying sessions. Credit each new agency to at most one qualifying session. Exclude returning workspaces from the numerator and report unmatched signups separately.
- **Cohort and window.** Group sessions by week and their channel at qualification. Attribute a successful signup to its last eligible qualifying session within seven days before confirmed workspace creation. Use exclusive credit and report late or unknown attribution separately.
- **Collection, privacy and validation.** Future consent-aware first-party session measurement and a confirmed server-side signup signal, or manual aggregate counts in an approved recruitment run. Use a short-lived pseudonymous session key and a coarse channel code. Exclude preview traffic, bots and test accounts where identifiable. Validate repeat visits, duplicates, unknown channels and delayed signup on synthetic data. Avoid raw referrers, full URLs, IP-derived identity and contact fields.
- **Status and threshold.** Project 1 has a landing page and signup. Qualified traffic and signup conversion instrumentation are proposed. Defer percentage targets until recruitment channels, consent coverage and a baseline are known.

## Activation

- **Business objective.** Determine whether a newly enrolled agency can progress from setup to a usable, approved evidence-backed report.
- **Proposed events.** `setup_started`, `configuration_saved`, `setup_completed`, `draft_generated`, and `draft_approved`. Setup completion requires the approved board, client configuration and a valid initial selector. A draft counts only after successful creation, with fallback and validation status tracked separately. Activation requires a persisted approval on an exact evidence-validated revision.
- **Metrics and unit.** Use three separate agency-level ratios over the same denominator of distinct enrolled agencies that began setup. Count agencies completing setup, creating a first draft, and approving a first evidence-backed report, respectively. Track first draft with a validation or fallback flag and time to first approval separately. Track the equivalent client-level counts within each agency for operational follow-up.
- **Cohort and window.** Group agencies by their first setup-start week and observe each for 14 days from that start. Count each agency once per milestone, even if it configures multiple clients or regenerates revisions.
- **Collection, privacy and validation.** Use proposed server-side confirmations for persisted milestones and manual pilot timestamps until instrumentation is approved. Use opaque agency, client and revision keys. Validate duplicate events, retries, incomplete setup, a draft that fails evidence checks, and rejected or stale approval. Record the stage achieved without collecting draft text or task evidence.
- **Status and threshold.** Project 1 records onboarding timestamps and report states. Evidence-backed activation and its cohort instrumentation are proposed. Aim to observe the milestones in the small pilot and defer percentage thresholds until the team has an eligible cohort and baseline.

## Retention

- **Business objective.** Determine whether agencies return to prepare a second client update in their next eligible weekly reporting window.
- **Proposed events.** `reporting_window_eligible` and `draft_approved`. Record the cohort's candidate windows independently of whether a draft gets made.
- **Metrics and unit.** Agency retention is agencies with an approved evidenced report in the next eligible weekly window for their activation client divided by activated agencies whose corresponding next eligible window and review grace period have closed. The activation client is the one associated with the first qualifying approval. A report for a different client does not count in this primary cohort measure. Separately report client-window completion, eligible-client count and skipped or suspended windows for operational follow-up.
- **Cohort and window.** Group agencies by first approved report window. Use the next eligible weekly window on the pre-agreed calendar, with a proposed seven-day review grace period after it closes. Carry pending windows separately and disclose agencies without an eligible follow-up. Record predeclared service pauses rather than omitting a missed eligible window after the fact.
- **Collection, privacy and validation.** Derive eligibility from the approved pilot calendar, and outcomes from persisted approvals or a minimal manual pilot ledger. Use an opaque window key scoped to the agency and client. Test cohort deduplication, skipped and missed windows, late approvals, timezone boundaries and agencies with multiple clients.
- **Status and threshold.** The current scheduler supports weekly slots and operational reporting counts. Cohort retention and two-cycle evidence remain unmeasured. Demonstrate the measurement method in fixtures, then observe both windows where live approval exists. Defer percentage targets for a small pilot.

## Referral

- **Business objective.** Determine whether agency users recommend the product to another eligible agency when an approved attribution mechanism exists.
- **Proposed future events.** `referral_invitation_issued`, `referral_invitation_accepted`. A qualifying acceptance is from a distinct eligible agency and can be linked to one invitation. A portal visit, email open or teammate invitation does not establish a product referral.
- **Metrics and unit.** Referral acceptance is distinct eligible issued invitations accepted within the window divided by distinct eligible issued invitations. Deduplicate replacing or retried invitations to the same eligible referral when the approved process allows it. Optionally report distinct eligible agencies referred as a count, separately from invitation acceptance.
- **Cohort and window.** Group by issue week. Use a proposed 30-day observation window after issuance and include only closed windows in the ratio.
- **Collection, privacy and validation.** Future invite instrumentation would use a pseudonymous invitation key and an attributed agency key. A consented pilot may record aggregate recommendation feedback separately. Never include contact addresses, invitation tokens or invitation text. Test replay, self-referral, workspace invitations, expiry and acceptance attribution before using the metric.
- **Status and threshold.** Referral instrumentation and a prerequisite referral feature are outside the current pilot commitment. Referral conversion is unavailable. Set a threshold only after the team approves a mechanism and records a baseline.

## Revenue

- **Business objective.** Understand willingness to pay and pricing constraints before considering commercialization.
- **Proposed evidence record.** `pricing_feedback_recorded` is a manual research record for a defined pricing scenario. It does not record a financial transaction.
- **Metrics and unit.** Stated willingness to pay is the number of distinct sampled agencies represented by a decision-maker who states willingness at the tested scenario divided by the number of distinct sampled agencies that answered after seeing that same scenario. Record counts of agencies approached, shown the scenario, and missing or undecided responses. Keep scenario results separate. Actual revenue uses denominated payment records if a billing system ever exists. Actual revenue is **not applicable and unmeasured** in this pilot.
- **Cohort and window.** Use one agency response per scenario per research round. Separate existing and prospective pilot agencies where sample size permits. Close the round on the agreed research date and record dates and sample coverage.
- **Collection, privacy and validation.** Use a consented, access-restricted manual research ledger and report aggregates. Record an opaque agency key, scenario code and a coarse response code. Avoid actual contacts, company names, verbatim comments, payment data and identifiers from other systems. Exercise the aggregation with duplicate, missing and undecided responses and verify that hypothetical answers cannot populate payment metrics.
- **Status and threshold.** Pricing research is proposed. Billing and realized revenue are outside Project 2. Defer willingness-to-pay thresholds until the team agrees a scenario and sufficient evidence to interpret the sample.

## Proposed event dictionary

These are logical event contracts for planning. They do not prescribe a vendor, new application route or deployed event collector. Common fields are `event_id` for idempotent collection, `event_name`, `schema_version`, and UTC `occurred_at`. Where needed use opaque `agency_key`, `client_key`, `revision_key` and `window_key`, with documented scope. Generate event identities for logical actions so transport retries can be deduplicated. A key must never be a token, credential, email address, GitHub item ID or a reversible encoding of contact information.

| Event | Producer and trigger | Additional minimal fields |
| --- | --- | --- |
| `qualified_landing_visit` | Consented first-party session classified as qualified | `session_key`, `channel_code`, `qualification_code` |
| `signup_completed` | New workspace provisioned and eligible for attribution | `agency_key`, optional permitted `session_key` |
| `setup_started` | First eligible setup action | `agency_key`, optional `client_key` |
| `configuration_saved` | Valid configuration version persisted | `agency_key`, `client_key`, `configuration_version_key` |
| `setup_completed` | Board, client and selector prerequisites satisfied | `agency_key`, `client_key` |
| `draft_generated` | Draft persisted with its generation result | `agency_key`, `client_key`, `window_key`, `revision_key`, `validation_status`, `fallback_flag` |
| `draft_approved` | Authorized approval of an exact revision persisted | `agency_key`, `client_key`, `window_key`, `revision_key`, `evidence_status` |
| `reporting_window_eligible` | Pilot calendar captures an eligible or skipped weekly window | `agency_key`, `client_key`, `window_key`, `eligibility_code` |
| `delivery_outcome_recorded` | A logical delivery changes operational state | `agency_key`, `client_key`, `window_key`, `delivery_key`, `outcome_code` |
| `pilot_feedback_recorded` | Approved pilot researcher records a categorized response | `agency_key`, `client_key`, `window_key`, `feedback_code` |
| `referral_invitation_issued` | Future approved referral mechanism issues an eligible invitation | `agency_key`, `invitation_key` |
| `referral_invitation_accepted` | Future mechanism confirms a qualifying acceptance | `invitation_key`, eligible referred `agency_key` |
| `pricing_feedback_recorded` | Approved manual research round captures a pricing response | `agency_key`, `scenario_code`, `research_round_key`, `response_code` |

Use allowlisted status codes and minimal keys. Agree access, retention, deletion and reporting scope before collection. Restrict joins between anonymous sessions and workspaces to the explicitly authorized attribution window. Exclude raw task descriptions, report text, PATs, emails, portal tokens, prompts, other credentials and unnecessary personal data. Keep detailed research records and any approved evidence samples in access-restricted systems outside the event stream.

## Existing metrics, pilot evidence and outcomes

| Layer | Evidence and limits |
| --- | --- |
| Existing operational metrics | Project 1 measures onboarding duration, report counts, edits, elapsed approval time, fallback and estimated opens. Elapsed approval time includes idle time. Opens can reflect automated previews. The implementation and past measurement gaps are documented in the [metrics view](../../supabase/migrations/011_be_29_success_metrics.sql) and [Project 1 results register](../RESULTADOS.md). |
| Proposed product analytics | Agency acquisition, activation and retention definitions above. CP2-14 can demonstrate their milestones in fixtures. Collection remains subject to instrumentation, privacy and pilot review. |
| Manually collected pilot measurements | At client/window level, compare active preparation time, factual accuracy, task coverage and consented recipient feedback with the manual workflow. Keep provider outcomes separate. Follow the [PRD measures](prd.md#proposed-success-metrics) and report denominators, missing outcomes and sample limitations. |
| Future instrumentation | Referral invites and acceptance are conditional. Acquisition attribution and broader collection need approval and a working instrumentation design. Pricing uses manual research. |
| Observed outcomes | Existing automated checks and historical operational evidence establish selected behaviors only. No Phase 1B conversion, retention, referral, willingness-to-pay or revenue results are recorded. Two live cycles remain pending. |
