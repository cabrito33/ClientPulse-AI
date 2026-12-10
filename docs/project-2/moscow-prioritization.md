# MoSCoW prioritization

Phase 1B proposal for team review. The [PRD](prd.md#proposed-user-stories) owns story acceptance criteria. The [Impact/Effort Matrix](impact-effort-matrix.md) estimates relative value and effort. MoSCoW defines the scope and release decisions for the proposed academic pilot.

## Must Have

| Story | Requirement and reason | Dependencies | Consequence of deferral |
| --- | --- | --- | --- |
| CP2-01 | Versioned configurations make reuse and historical reproduction demonstrable. | Client and renderer contracts | The pilot cannot demonstrate repeatable, compatible configuration. |
| CP2-02 | Client-specific filtering is the shared-board requirement and a disclosure safeguard. | CP2-01, CP2-07, stable GitHub metadata and connector support | A shared-board pilot cannot safely demonstrate client separation. |
| CP2-03 | A configuration and task preview allows a lead to catch scope errors before generation. | CP2-01, CP2-02 | Users must generate a draft to detect scope or setup errors. The pre-generation check would be missing. |
| CP2-04 | Claim-level evidence is central to the verifiable-reporting hypothesis. | CP2-02, approved evidence schema | The draft cannot substantiate the proposed verification workflow. |
| CP2-05 | Exact revision approval connects corrections and assurance to the deliverable. | CP2-01, CP2-04 | Evidence and sign-off cannot safely authorize the content that is sent. |
| CP2-06 | A reusable reporting Skill follows an explicit professor recommendation and is an adopted proposed product requirement for reproducible evaluation. The written Project 2 specification does not list the Skill as a mandatory artifact. | CP2-01, CP2-02 and CP2-04 contracts | The reusable workflow and independent synthetic evaluation would remain undelivered. |
| CP2-07 | Enforce ownership across tenant and client references. | Isolated Supabase/PostgreSQL and schema review | A live pilot with real data is blocked and the isolation requirement remains open. |
| CP2-08 | Idempotent delivery and reconciliation protect against ambiguous retries and duplicates. | CP2-05, CP2-07, provider simulator | Block live dispatch. Draft-only validation can continue with an explicit delivery limitation. |
| CP2-14 | Pilot measurement tests repeat use and report quality. Define comparable measures and demonstrate collection. | CP2-04, CP2-05, consenting participants and CP2-07/08 for live delivery | The project can demonstrate implementation, with quality, value and repeat use unproven. Isolated runs do not fulfill the real-cycle criterion. |
| CP2-16 | Tracking and dependency readiness address known exposure and unreliable evidence. | Maintainer and deployment-owner review | Material risk remains unresolved. Restrict demonstration to the approved isolated scope if affected behavior cannot be made safe for live use. |

## Should Have

| Story | Requirement and reason | Dependencies | Consequence of deferral |
| --- | --- | --- | --- |
| CP2-09 | Account verification and recovery improve onboarding dependability and continuity. | Auth delivery configuration, approved redirects, isolated inbox | Existing account behavior persists. Select a controlled account cohort, or block the live pilot when verification or recovery is required. |
| CP2-12 | Complete portal history and progress comparisons add client value after safe access is confirmed. | CP2-07, CP2-10, UX review | Retain the existing read-only view where authorized. The pilot cannot demonstrate browsing complete earlier reports. |
| CP2-15 | A verified sender domain creates a controlled path to production sending. | CP2-08, provider and DNS access, owner approval | Sender readiness and inbox outcomes must remain unverified for the new sender. Block live use of that sender. |

## Could Have

| Story | Requirement and reason | Dependencies | Consequence of deferral |
| --- | --- | --- | --- |
| CP2-11 | Additional reporting frequencies serve cadence exceptions after weekly reporting proves useful. | CP2-01, CP2-08, cadence and time-zone policy | Keep the supported weekly pilot schedule. Clients requiring other frequencies are outside the pilot. |
| CP2-13 | Feedback and clarification requests are valuable if a client wants to respond inside the portal. | CP2-07, CP2-10, CP2-12, recipient identity model | Collect feedback manually through approved channels. The portal remains read-only. |

## Conditional release gates

| Gate | When mandatory | Dependencies and consequence of deferral |
| --- | --- | --- |
| **CP2-10 · Secure portal link lifecycle** | Before using or expanding portal functionality in an authorized live pilot. | Requires CP2-07 and a compatibility review. If deferred, exclude the portal from that live pilot, including portal links in its delivery messages. CP2-12 and CP2-13 remain gated. |
| **CP2-09 · Account verification and recovery** | When the selected environment or cohort requires verified self-service accounts or recovery. | The Auth configuration, callbacks and mailbox flow must be validated. An unmet gate blocks the affected live onboarding. |
| **CP2-15 · Verified sender domain** | Before the pilot uses the proposed production sender domain, or when the chosen sending environment requires it. | Provider/DNS ownership and approvals are required. An unmet gate blocks delivery through that sender. |
| **Live delivery and reporting cycles** | Before contacting any real recipient or making a real-cycle claim. | Require authorized recipients and environment, CP2-05 exact revision approval, CP2-07 isolation evidence, CP2-08 reliable dispatch, relevant CP2-16 risk resolution or approved containment, and other operational safeguards required by that environment. Validate any delivery path that omits portal links before using it. If gates cannot be met, demonstrate using isolated fixtures and simulated delivery, then record real outcomes as unmeasured. |

## Won’t Have in Project 2

| Exclusion | Trade-off |
| --- | --- |
| Native mobile applications | Validate the web flow on mobile and desktop. Native builds would add separate development and verification effort. |
| More Jira, Trello or Notion integrations | Keep GitHub Projects v2 as the pilot source. Teams relying on those platforms remain outside the pilot. |
| Full billing platform | Use qualitative pricing research. Payments and revenue reporting are outside this scope. |
| Arbitrary executable report templates | Use approved sections and bounded settings. Custom code would require a separate execution and review model. |
| Unattended delivery of new evidence-backed reports | Require approval of the exact revision in the pilot. Automated retries of an approved logical send remain subject to dispatch safeguards. |

## Minimum demonstrable vertical slice

1. Use one GitHub Projects board fixture, two clients, one supported selector type, one template family with a small section set, inherited language and tone options, one demonstrated detail preset, and a single weekly cadence. Establish compatible defaults for legacy data. Preserve acceptance criteria by agreeing any further simplification in team review.
2. Save versioned client configurations and show a read-only preview. Verify which work is excluded when metadata is missing, ambiguous or assigned to the other client. Demonstrate the tenant boundary with isolated database tests.
3. Generate one draft per client through the reusable Skill contract. Include synthetic invalid references and fallback cases, evidence inspection and exact-revision approval.
4. Deliver the approved revision through a provider simulator. Demonstrate one logical send, a safe retry and reconciliation after an ambiguous response. Review tracking dependencies and relevant advisory exposure separately.
5. Demonstrate the measurement method on two synthetic windows, labelling the results as fixture evidence. Measure two real cycles only after the release gates and participation approvals are satisfied. If time is short, narrow settings breadth before considering changes to isolation, evidence validation, approval, or dispatch safeguards.

The pilot scope and estimated capacity remain subject to team review. The [internal critique](roast-my-project.md) records the assumptions that could justify narrowing the proposal.
