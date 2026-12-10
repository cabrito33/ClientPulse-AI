# ClientPulse AI 2.0 product requirements

**Status** · Phase 1A technically accepted as a planning draft. Phase 1B prioritization and measurement proposals are pending team approval.

**Baseline** · `7ca1a4ea37eb50bab40313d7bdb813da9d0e4b62`, [Project 1 release](https://github.com/cabrito33/ClientPulse-AI/releases/tag/v1.0-project-1)

## Executive summary

ClientPulse AI 2.0 would help delivery leads prepare client-specific updates that they can verify before sending. The recommended pilot takes one GitHub Projects board used by two clients, applies a different approved configuration to each, generates drafts with references to eligible source tasks, and requires a human to approve the exact version that can be delivered. A reusable reporting Skill would make the same workflow reviewable and repeatable on synthetic data. Tenant boundaries and delivery safeguards are part of the pilot scope.

The proposal builds on the Project 1 connector, client profiles, draft editor, provider adapters and read-only portal. It adds reusable configuration, a stricter review contract and evidence for measuring quality. Portal interaction, flexible scheduling, broader account changes and production sender setup are separate decisions. The team has approved the Project 1 baseline and Phase 1A documentation work. The product requirements below await approval.

## Problem, users and value

Delivery leads assembling recurring reports must find work relevant to each client, decide what can be disclosed, turn engineering notes into a readable update, and verify completed work and blockers. Shared boards make task selection consequential because a wrong match can expose another client's work. Fluent drafts can also create review work if they state outcomes unsupported by a task. The [research brief](market-and-problem-research.md) records the current evidence and the hypotheses about frequency, effort and willingness to switch.

| Persona hypothesis | Need | Proposed value |
| --- | --- | --- |
| Agency delivery lead, primary operator and buyer hypothesis | Prepare repeatable progress updates for several clients from GitHub Projects. | Reuse a client configuration, inspect selected tasks and confirm the draft's material claims before release. |
| Agency reviewer or consultant, secondary operator | Check what changed, where it came from and what is safe to share. | Trace claims to task evidence and detect unsupported statements quickly. This persona does not imply a new permissions role is required for the pilot. |
| Client stakeholder | Understand completed work, risks and expected next actions. | Receive an update relevant to their engagement without needing access to internal GitHub issues. |
| Agency administrator or operator | Keep tenant boundaries, sending and account administration reliable. | Diagnose delivery failures and prevent unauthorized disclosure or duplicate sends. |

These are working roles for research and stories. No team member has been assigned to a role in this phase.

## Existing product baseline

| Area | Project 1 implementation | Proposed Project 2 change |
| --- | --- | --- |
| Data and personalization | GitHub Projects v2 with a stored PAT, project selection, date window and status-column mapping. Client profiles provide language and tone. The generation API accepts per-run notes. | Reusable template revisions, per-client configuration versions, explicit task eligibility within a shared board, configurable sections and detail levels, and a read-only preview. |
| Drafting and review | Gemini generates three structured blocks with a deterministic fallback. Some task identifiers and the model used are persisted. The review flow edits report blocks. The API does not persist all UI subject and introduction edits. | Claim-level references, versioned prompt and validation policies, evidence checks, and approval bound to the exact rendered revision. |
| Delivery and security | Resend integration, manual approval, hourly scheduler for weekly slots, optional automatic send, delivery logs, JWT/RLS controls and portal token RPCs. The weekly lookup is not atomic. | Tenant reference integrity and SQL regressions, durable delivery claims, controlled retries, reconciliation and a separate decision on legacy tracking. |
| Client and account experience | Sign-up/login, a read-only portal showing the most recent sent report, history listing and progress charts. Registration can show a confirmation message based on the auth response. | Evaluate full history and clearer charts, separately authorize any client write, and complete dependable account verification and recovery where prioritized. |
| Measurement and workflow reuse | Operational counts, elapsed review time, edits, open indicators and scripted fixtures. | Explicit pilot measures for time, accuracy, coverage, activation and retention. A provider-neutral reporting Skill with a documented, testable contract. |

Evidence includes [Project 1 requirements](../PRD_EN.md), [architecture](../ARCHITECTURE.md), [database and policies](../DATABASE.md), [API contracts](../API.md), [GitHub connector](../../supabase/functions/_shared/github.ts), [Gemini helper](../../supabase/functions/_shared/gemini.ts), [manual generation](../../supabase/functions/generate-report/index.ts), [scheduled dispatch](../../supabase/functions/dispatch-scheduled-reports/index.ts), [test evidence](../TESTING.md), and the [final audit](../FINAL_AUDIT.md). Fixture results support implementation claims. Real inbox delivery, tenant isolation, AI accuracy and two real reporting cycles remain unvalidated.

## Product 2.0 vision and scope

The product should support a repeatable communication workflow from task selection to approved client update. Keep GitHub Projects v2 as the source for this phase, use the existing email and portal read paths for approved output, and separate draft validation from delivery. Demonstrate value on a small, end-to-end pilot before extending the number of integrations or channels.

| Scope | Recommendation |
| --- | --- |
| Core pilot | One reusable template family, bounded customizable sections, PT/EN and existing tones, concise and standard detail, pinned configuration versions, an allowlisted client selector on a shared board, a preview, claim references, review and approval, and a synthetic Skill evaluation. Preserve weekly cadence initially. |
| Prerequisites for a real pilot | Tenant integrity and local SQL isolation evidence, a reliable delivery path, confirmed authorization for the environment and recipients, and resolution or explicit containment of material risks affecting the pilot. Start with draft-only simulation. |
| Secondary candidates | Flexible frequency, full portal history and chart refinements, feedback and clarification requests, account verification and recovery, broader analytics, and the sender domain rollout. Evaluate those items separately against team capacity, pilot needs, and release dependencies. |
| Exclusions | Native apps, multiple additional project-management integrations, a billing platform, arbitrary template code, a general query language for filters, and unattended release of new evidence-backed drafts. |

A delivery-only refresh would reduce operational risk but would leave the main product hypothesis untested. A portal-first redesign would expose new authorization and moderation decisions before the report itself has demonstrated value. The proposed pilot prioritizes the shared-board narrative workflow and adds the controls it needs. Available sprint capacity, participant access and infrastructure permissions remain to be confirmed. If capacity is tight, keep one selector type, one template family, one evidence review flow and weekly operation. Defer the secondary candidates before reducing tenant or delivery safeguards.

Use the [Impact/Effort Matrix](impact-effort-matrix.md) for estimates and the [MoSCoW prioritization](moscow-prioritization.md) for the minimum demonstrable scope, dependency trade-offs and conditional live release gates. The [internal product critique](roast-my-project.md) records assumptions that may change the proposed scope.

## Functional requirements

| Area | Proposed behavior | Stories |
| --- | --- | --- |
| Configure and preview | Create and reuse a versioned template. Select sections and detail, retain language and tone, apply a validated client rule, and preview with eligible tasks without writing a report or sending. | CP2-01 to CP2-03 |
| Generate and verify | Use structured claims and report-local evidence IDs, validate their membership and shape, retain configuration, prompt and actual model identifiers, and show evidence during approval. | CP2-04 to CP2-05 |
| Reuse | Ship a documented Skill contract and reproducible synthetic evaluations. Keep task eligibility and claim validation outside provider-specific code where practical. | CP2-06 |
| Operate safely | Enforce ownership across references, claim each logical delivery atomically, distinguish provider acceptance from failure or unknown status, and reconcile before replay. Review legacy tracking and dependencies separately. | CP2-07 to CP2-08, CP2-16 |
| Accounts and portal | Evaluate confirmation, recovery, secure link lifecycle, history and progress charts. Restrict any feedback or clarification write to an approved identity and authorized report scope. | CP2-09 to CP2-10, CP2-12 to CP2-13 |
| Cadence and production sender | Retain weekly compatibility and evaluate flexible cadence separately. Prepare an approved custom sender domain and delivery evidence before any production rollout. | CP2-11, CP2-15 |
| Measure | Capture minimal operational events for the pilot and collect human evaluations across two approved real reporting cycles. Define the full AARRR framework in a later planning phase. | CP2-14 |

## Non-functional requirements

- **Isolation and least privilege.** Enforce agency and client ownership at data and application boundaries. Apply task scoping before model input, preview and publication. Test cross-agency reads and writes plus separation between two clients of the same agency. Restrict reviewer evidence to authorized managers and keep raw task excerpts and private links out of recipient views by default.
- **Privacy and retention.** Treat task titles, descriptions, notes and generated text as untrusted input. Minimize provider inputs, logs and pilot records. Store the minimum evidence needed to review claims under an agreed retention policy. Establish an authorized access path and a redaction policy before using real client data.
- **Compatibility and reproducibility.** Keep existing clients on compatible defaults unless deliberately enrolled. Preserve their current weekly schedule and status mapping. Render old reports using their stored content. Indicate where historical verification metadata is unavailable. A published report and its approved configuration remain immutable under later template changes.
- **Reliability and auditability.** Record revision, approval and dispatch outcomes using stable identifiers. Confirm an ambiguous provider outcome before retrying outside the documented deduplication window. Record correlation IDs and sanitized errors. Retain the ability to suspend new dispatch. Review race conditions and failure recovery before promotion.
- **Usability and accessibility.** Design the configuration, preview, evidence review and fallback/error states before implementation. Validate keyboard review, visible focus, meaningful labels, readable source references and desktop/mobile layouts. Measure filter preview and generation latency on a representative board before agreeing service-level thresholds.
- **Engineering evidence.** Prefer small, reviewable English-language PRs separated by capability and its tests. Design review, contributors, reviewers, formal role rotation, and delivery commitments are pending team confirmation. This draft records no Scrum ceremony outcomes.

## Proposed user stories

**Core** means recommended for the pilot. **Pilot gate** means required before relevant live activity. **Secondary** means subject to value, capacity and dependency review. These are preliminary priorities for discussion.

### CP2-01 · Reuse a versioned report configuration

- **Role and need.** A delivery lead wants recurring reports to reuse a client's preferred sections, detail, language and tone without re-entering settings.
- **Value.** Consistent output and less repetitive configuration.
- **Baseline and change.** Client tone, language and fixed report blocks exist. Reusable templates, section selection and ordering, detail presets and immutable versions are new.
- **Acceptance.** A lead can assign a template revision and save a client configuration with supported options. Editing a shared template creates a new revision. A different client and previously generated reports keep their original settings until explicitly updated. Legacy clients render with compatible defaults.
- **Dependencies and privacy.** Existing client and renderer contracts. Restrict templates to the owning agency, use bounded section types, and exclude executable content and secrets.
- **Validation and priority.** Configuration, revision and historical rendering fixtures. **Core.**

### CP2-02 · Select one client's tasks from a shared board

- **Role and need.** A delivery lead wants a report to include only the selected client's eligible work.
- **Value.** Less triage and reduced risk of disclosing unrelated work.
- **Baseline and change.** Project selection, date windows and status mapping exist. Per-client inclusion rules within one board are new.
- **Acceptance.** One approved metadata selector classifies two clients' work within the same board. Missing or ambiguous assignments exclude the affected items and produce a visible review reason. An empty result or invalid selector cannot silently fall back to all tasks. Manual and scheduled generation use the same eligibility rules.
- **Dependencies and privacy.** CP2-01 and CP2-07, stable GitHub metadata and connector field support. Apply filtering before model input and keep excluded task content out of the preview and logs for that client.
- **Validation and priority.** A shared-board fixture with separate, unassigned, ambiguous and out-of-period items, including an assertion that excluded task content never reaches the model. **Core.**

### CP2-03 · Preview configuration and task selection

- **Role and need.** A delivery lead wants to verify settings before creating a report.
- **Value.** Detect incorrect data scope and presentation while correction is cheap.
- **Baseline and change.** The review UI displays a generated draft. A pre-generation configuration preview is new.
- **Acceptance.** For a selected period, show the configuration revision, eligible task summary, section layout and clear validation errors. The preview creates no report or outbound delivery. With the same task snapshot and configuration, preview and generation agree on eligible IDs.
- **Dependencies and privacy.** CP2-01 and CP2-02. Authorize preview requests on the server and keep preview content private to the agency.
- **Validation and priority.** Browser scenarios for mixed, empty and invalid inputs and a no-write assertion. **Core.**

### CP2-04 · Trace factual claims to eligible source tasks

- **Role and need.** An agency reviewer wants to see the evidence for generated factual statements.
- **Value.** Faster verification and a clear route to correcting unsupported claims.
- **Baseline and change.** Gemini uses structured blocks and the app stores source task identifiers and a model value. Claim-to-task references, validation diagnostics and prompt versioning are new.
- **Acceptance.** Every generated factual claim carries one or more task references from the report's eligible snapshot. Schema violations, unknown or cross-client references and absent required references mark the draft as unverified. Record the actual model, prompt version, validation policy and configuration revision, including fallback status. A known task reference alone does not establish that it supports the claim.
- **Dependencies and privacy.** CP2-02 and an approved evidence schema. Use report-local identifiers in model responses and keep private links and unnecessary task text out of client-visible content.
- **Validation and priority.** Synthetic valid, missing, invented, cross-client and syntactically valid but unsupported cases. A human rubric checks semantic support. **Core.**

### CP2-05 · Review, correct and approve an exact revision

- **Role and need.** An agency reviewer wants to see unresolved checks, correct the draft and know which content is approved.
- **Value.** Preserve accountability from edit to delivery.
- **Baseline and change.** Editing and manual approval exist, with limited persisted fields and an automatic-send option. Evidence-aware review, persisted approval of all deliverable fields and revision invalidation are new.
- **Acceptance.** Surface fallback and validation reasons. Invalid output stays in review or takes a visibly labelled deterministic draft path, with no silent send. Apply the same evidence and approval rules to a fallback before it becomes eligible for delivery. Reject approval while required checks remain unresolved. Revalidate factual edits before approval. Capture actor, time and the exact deliverable revision, including introductory fields if enabled. A later edit invalidates that approval, and the pilot sends only the approved revision.
- **Dependencies and privacy.** CP2-01 and CP2-04. Enforce reviewer authority and minimize stored review data.
- **Validation and priority.** Browser and integration checks for failed generation, correction, approval and stale revisions. **Core.**

### CP2-06 · Run the reporting Skill on synthetic data

- **Role and need.** A maintainer wants a transferable workflow for producing and evaluating a verifiable draft.
- **Value.** Reproducible evaluation and reuse across team members.
- **Baseline and change.** Shared helpers and test fixtures exist. A documented, reusable Skill with an explicit contract is new.
- **Acceptance.** Document required inputs for a customer configuration revision, task snapshot, window and policy. Define outputs for structured draft, evidence references, version metadata and validation diagnostics. A second team member can run examples covering valid data, missing sources and invalid references. Provider substitution can change wording while preserving required validation outcomes.
- **Dependencies and privacy.** CP2-01, CP2-02 and CP2-04 contracts. The evaluation uses synthetic or scrubbed examples and stubbed providers, with no access to production credentials and no real email sending.
- **Validation and priority.** Contract checks, fixtures with expected dispositions and an independently repeated run. **Core.**

### CP2-07 · Enforce tenant and client reference integrity

- **Role and need.** An agency administrator wants report, client, task and token relationships to remain within the correct authorization boundary.
- **Value.** Prevent disclosure and protect report integrity.
- **Baseline and change.** Tenant RLS, profiles, RPCs and separate foreign keys exist. Consistent cross-reference enforcement and broader SQL negative-case evidence are new.
- **Acceptance.** Reject inconsistent cross-agency references and reads or writes outside the actor's scope. A client-scoped operation cannot use a different client's data. Check existing data before applying a compatible migration and document treatment of inconsistent rows. Confirm valid same-tenant workflows still pass.
- **Dependencies and privacy.** Isolated Supabase/PostgreSQL test environment and schema review. Tests use synthetic tenants and exercise normal roles plus service-side ownership checks.
- **Validation and priority.** Existing and additional SQL isolation cases in a disposable environment. **Pilot gate.**

### CP2-08 · Claim and reconcile each logical delivery

- **Role and need.** A delivery operator wants retries and overlapping dispatches to avoid duplicate email and recover from uncertain outcomes.
- **Value.** Reliable communications and a diagnosable delivery history.
- **Baseline and change.** Weekly lookup, sender integration and delivery logs exist. Durable atomic claims, a controlled retry path and reconciliation are new.
- **Acceptance.** Manual and scheduled delivery contend for the same logical send identity for a client, reporting window and channel. The claim pins the approved revision and recipient. Concurrent calls or repeated submissions produce one logical dispatch. A newer revision cannot create another ordinary send for the same window, or replace a payload with an unresolved provider outcome. Distinguish rejected, accepted and unknown outcomes. Retry safe failures with bounded attempts, reuse the provider key where applicable, and reconcile ambiguous outcomes before replay. An intentional resend requires an explicit audited action. Provider deduplication has a finite window. [Resend evidence S8](market-and-problem-research.md#source-register)
- **Dependencies and privacy.** CP2-05, CP2-07 and a controlled provider simulator. Limit recipient and payload access and redact logs.
- **Validation and priority.** Concurrent calls, timeout after provider acceptance, stale claims, safe retry and deliberate resend with a simulator. **Pilot gate.**

### CP2-09 · Verify and recover an agency account

- **Role and need.** An agency member wants to confirm account ownership and recover access safely.
- **Value.** Lower support load and fewer inaccessible accounts.
- **Baseline and change.** Sign-up, login and confirmation messaging exist. A verified end-to-end confirmation and recovery flow is new.
- **Acceptance.** Confirm an account with an approved callback. Issue a recovery request with a neutral response and handle valid, expired or reused links according to the agreed policy. A usable existing account can still sign in after rollout.
- **Dependencies and privacy.** Auth delivery configuration, approved redirects and an isolated inbox. Protect tokens and prevent account enumeration through the application's responses.
- **Validation and priority.** Test-mail and browser scenarios for success, expiry, replay and redirect handling. **Secondary**, with promotion if required for the pilot.

### CP2-10 · Govern client portal link lifecycle

- **Role and need.** An agency administrator wants to revoke access and issue a replacement without exposing past or future reports.
- **Value.** Control continued access to published client data.
- **Baseline and change.** Token-based read access, expiry and rotation exist. Consistent expiry, atomic rotation and narrower projections are new.
- **Acceptance.** Expired, revoked and out-of-scope access is denied. A replacement keeps its intended scope and disables the old link according to the approved rotation policy. Dispatch cannot reactivate a revoked token. Document an explicit transition policy for existing links, including missing expiry.
- **Dependencies and privacy.** CP2-07 and portal compatibility review. Exclude tokens and unnecessary client data from logs and responses.
- **Validation and priority.** SQL and browser tests for rotation, expiry, legacy links and simultaneous send. **Secondary**, required before expanded portal exposure.

### CP2-11 · Configure reporting cadence

- **Role and need.** A delivery lead wants to align reporting dates with a client's communication schedule.
- **Value.** Fewer manual exceptions and missed reporting windows.
- **Baseline and change.** Weekly UTC slots and persisted schedules exist. A complete editing workflow and additional bounded frequencies are new.
- **Acceptance.** Set an approved cadence and see the next effective run and time zone. Configuration changes affect future windows only. Define a stable window identity through clock changes, retries and schedule edits. Preserve the existing weekly behavior for clients that keep their defaults.
- **Dependencies and privacy.** CP2-01, CP2-08 and the approved cadence and time-zone policy. Only agency-authorized users can change a schedule.
- **Validation and priority.** Calendar boundary, time-zone, update and duplicate-run fixtures. **Secondary.**

### CP2-12 · Read published report history and progress

- **Role and need.** A client stakeholder wants to open and compare complete past updates.
- **Value.** Understand trends and recover context without requesting old emails.
- **Baseline and change.** The portal displays the latest report, a history list and basic progress charts. Complete historical views and clearer time-labelled comparisons are new.
- **Acceptance.** Open stored content for a previously sent report within the authorized client scope. Clearly distinguish periods across year boundaries and handle missing data. Drafts, private evidence and other clients' history stay inaccessible.
- **Dependencies and privacy.** CP2-07, CP2-10 and UX review. Limit responses to the client-facing projection.
- **Validation and priority.** Browser and SQL tests for historic records, year rollover, sent-only scope and empty periods. **Secondary.**

### CP2-13 · Give feedback or request clarification

- **Role and need.** A client stakeholder wants to respond to a particular published report or ask about an item.
- **Value.** Give the agency a specific follow-up linked to the communication.
- **Baseline and change.** The portal is read-only. Feedback and clarification requests are new.
- **Acceptance.** An authorized recipient can submit a bounded message tied to a sent report and see its outcome. Expired, revoked, unauthenticated or mismatched identities are denied according to the approved policy. Define ownership, visibility and handling before adding notifications.
- **Dependencies and privacy.** CP2-07, CP2-10, CP2-12 and an approved recipient identity model. A read-only bearer link by itself is insufficient for writes. Limit message collection and access, and define retention and abuse controls.
- **Validation and priority.** Authorized, unauthorized, cross-client, expired and duplicate-submission tests. **Secondary.**

### CP2-14 · Measure pilot outcomes over two reporting cycles

- **Role and need.** A product owner or reviewer wants credible evidence of value, accuracy and repeat usage.
- **Value.** Decide whether to proceed, narrow or stop based on observations.
- **Baseline and change.** Operational counts, open indicators and draft metrics exist. Comparable timing, cohort measures, accuracy and coverage scoring, recipient feedback and documented real cycles are new.
- **Acceptance.** Define the event and metric boundaries below and record an internally comparable baseline. For two explicitly approved cycles, track sample size, eligible work, preparation effort, coverage, errors and recipient feedback. Keep practice runs separate and record missing evidence as missing. Real sending remains conditional on approval and readiness.
- **Dependencies and privacy.** CP2-04 and CP2-05, consenting pilot participants, and CP2-07/08 for any live pilot using delivery. Collect only necessary operational metadata and redact examples.
- **Validation and priority.** Compare an instrumented fixture with expected events, then review the approved pilot records and evidence. **Core measurement**, with live execution gated.

### CP2-15 · Prepare a verified production sender

- **Role and need.** An agency or delivery operator wants authorized client email from an owned sender domain.
- **Value.** Establish a controlled route to real delivery.
- **Baseline and change.** Resend sending code exists. An approved custom sender domain and demonstrated inbox delivery are new to the scope of this planning draft.
- **Acceptance.** Confirm domain ownership and DNS authority, verify the sender using provider requirements, establish secret management, and test accepted, delivered and bounced states with authorized recipients. Record acceptance by the API separately from delivery. Require a reviewed rollout decision. [Resend evidence S7](market-and-problem-research.md#source-register)
- **Dependencies and privacy.** CP2-08, provider and DNS access, and owner approval. Keep credentials and real addresses out of documentation and fixtures.
- **Validation and priority.** Provider verification and an authorized isolated delivery test. **Secondary**, required for a live pilot using the new production sender.

### CP2-16 · Resolve tracking and dependency readiness

- **Role and need.** A maintainer wants a supported tracking boundary and an explicit decision on known dependency risks before release.
- **Value.** Reduce exposure and prevent misleading delivery evidence.
- **Baseline and change.** The legacy tracking function and signed Next webhook coexist. The [Phase 0 release](https://github.com/cabrito33/ClientPulse-AI/releases/tag/v1.0-project-1) records dependency advisories. Resolution of those risks and validation of tracking changes are new.
- **Acceptance.** Identify active tracking consumers, review [draft PR #62](https://github.com/cabrito33/ClientPulse-AI/pull/62) separately, and test approved compatibility and retirement behavior in isolation. Record which dependency advisories are relevant, choose compatible fixes or document the acceptance decision, and verify the resulting baseline. Treat opens as approximate signals and keep them separate from dispatch outcomes.
- **Dependencies and privacy.** Maintainer and deployment-owner review. Limit event payloads and exposure of identifiers. Review tracking changes and dependency remediation in separate focused PRs.
- **Validation and priority.** Tracking contract regressions and advisory recheck with the relevant build and browser tests after approved changes. **Pilot gate** for material exposure in the chosen environment.

## Proposed success metrics

Targets are draft decision thresholds for team review and initial measurement. Report numerator, denominator, cohort, window, and missing observations. A ratio with an empty denominator is unavailable. The existing [Project 1 results register](../RESULTADOS.md) contains historical measurement gaps.

| Client reporting measure | Definition and collection | Proposed decision signal |
| --- | --- | --- |
| Active preparation time | Active minutes per client and period from task selection through approval, including manual corrections. Measure first-time setup separately. Compare the same workflow against a saved GitHub view and manual update. Report wait time separately. | Repeat-cycle median below the manual baseline with no decline in factual accuracy or task coverage. Set a material improvement threshold after timing the baseline. |
| Factual accuracy | Supported factual claims / assessed factual claims. Review against the permitted snapshot and record unsupported and unverifiable claims separately. Report on generated and approved revisions separately. | Working pilot target of at least 90% supported generated claims, with no known material unsupported claim left in an approved report. A correct reference alone earns no credit. |
| Task coverage | Eligible report-worthy tasks faithfully represented / eligible report-worthy tasks, with the expected task set labelled before review. | Working pilot target of at least 80% coverage and no cross-client leakage in controlled evaluations. |
| Activation and retention | Activation is the first approved evidenced report among cohort clients that began setup. Retention is an approved report in the next eligible weekly window among activated pilot clients. Track distinct client cohorts and document skipped windows. | Observe both events across the first two eligible cycles. A small pilot supports qualitative findings, with percentage targets deferred. |
| Delivery and feedback | Record logical delivery, provider acceptance, known delivery or rejection, duplicate sends and recipient feedback separately. Collect a concrete usefulness or missing-information example per cycle where available. | Zero duplicate sends in concurrency and retry fixtures. A live result requires evidence for each approved send and explicit treatment of unknown outcomes. |

## AARRR product funnel

The [detailed AARRR funnel](aarrr-funnel.md) defines cohort rules, collection, status, validation, and minimal event payloads. Product adoption is measured per agency, with qualified sessions as the pre-signup acquisition unit. The client-level pilot measures above remain separate. The proposed events are planning contracts and actual Phase 1B funnel outcomes are unmeasured.

| Stage | Metric and unit | Proposed window and decision signal |
| --- | --- | --- |
| [Acquisition](aarrr-funnel.md#acquisition) | Count qualified landing sessions by recruitment channel. Signup conversion is qualifying sessions credited with a new agency signup divided by qualifying sessions. | Weekly session cohorts and seven-day signup attribution. Set targets after observing a baseline and verifying attribution coverage. |
| [Activation](aarrr-funnel.md#activation) | Agencies completing setup, generating a first draft, or approving a first evidence-backed revision, each divided by enrolled agencies that began setup. | 14 days from setup start. Report the three milestones separately. |
| [Retention](aarrr-funnel.md#retention) | Activated agencies with an approved evidenced report for their activation client in its next eligible weekly window divided by activated agencies whose relevant follow-up window and review grace period have closed. | Next eligible weekly window with a proposed seven-day review grace period. Observe both windows before setting a percentage target. |
| [Referral](aarrr-funnel.md#referral) | Eligible invitations accepted by a distinct agency divided by issued eligible invitations, conditional on an approved referral mechanism. | Proposed 30 days from issuance. Referral conversion is unavailable until a mechanism exists. |
| [Revenue](aarrr-funnel.md#revenue) | Sampled agencies stating willingness to pay divided by sampled agencies answering the same pricing scenario. Realized revenue is unmeasured and not applicable to this pilot. | One response per agency and scenario in an approved research round. Record missing responses and sample limitations. |

Use stable opaque identifiers, timestamps and allowlisted status codes. Keep raw task descriptions, report text, PATs, emails, portal tokens and other unnecessary personal data out of analytics. Trial with fixtures before any approved collection from pilot participants.

## Risks, dependencies and decisions for review

| Decision | Risk or dependency | Recommendation for team review |
| --- | --- | --- |
| Pilot segment and capacity | Access to representative shared boards, reviewers and consenting clients is unconfirmed. | Agree the pilot cohort, available sprint capacity and the minimum end-to-end scenario before committing scope. |
| Templates and eligible tasks | Untagged or ambiguous work will reduce coverage. Arbitrary filters and layouts make validation expensive. | Choose one initial selector, error behavior, allowed sections and whether the two detail levels are sufficient. |
| Evidence and approval | Valid references can support incorrect summaries. Review precision can increase effort and evidence can contain sensitive data. | Approve the claim rubric, evidence retention, permitted client projection and revised-draft approval rule. |
| Compatibility and operations | Existing reports and clients lack version metadata. Sender, scheduler and token boundaries have known limitations. | Agree enrollment and compatibility strategy, the retry/resend policy, legacy tracking disposition and the authorized environment or recipients. |
| Secondary capabilities | Portal writes, flexible cadence and account email each add dependencies and validation work. | Decide which secondary item, if any, enters the pilot. Review identity and data handling before permitting writes. |
| Academic and design workflow | Phase 1B prioritization, AARRR and the internal critique are drafted. Team roles, formal rotation, the operational backlog, external critique and UX design are pending. | Review Phase 1B decisions with the team. Review flows, states and architectural decisions before implementation, and track individual ownership and review in small PRs. |

Phases 1A and 1B provide planning evidence. Application implementation, user outcome measurement, UX design, the external challenge and Scrum ceremony evidence remain outside these artifacts.

## Change log

| Version | Date | Change |
| --- | --- | --- |
| 0.1 | 2026-12-10 | Initial Phase 1A draft. Recorded the preserved baseline, reviewed alternatives, recommended a core pilot and identified approval decisions. |
| 0.2 | 2026-12-10 | Phase 1B. Added AARRR definitions to the PRD and linked the proposed prioritization, minimum scope, release gates and critique. Preserved all story text and acceptance criteria. |
