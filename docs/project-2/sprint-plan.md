# Sprint plan and engineering workflow

**Status** · Proposed on December 10, 2026

**Provisional deadline** · January 9, 2027

The supplied academic specification states **January 9, 2026**, which precedes this plan's start. January 9, 2027 is a planning assumption requiring confirmation from the course team. Confirm submission time and timezone as well. This plan records no completed ceremonies, assigned personnel or approved deployment.

## Capacity and allocation

Use the four documented Project 1 contributors as a staffing assumption, without assigning people or expecting four parallel streams throughout. As a starting availability scenario, use 8–12 hours per available person in each normal sprint and 2–4 hours during December 24–January 3, with no scheduled work on Christmas Day or New Year's Day. For four available contributors this implies 104–160 gross hours across the plan. Reserve about one quarter for review, integration, planning and presentation. Confirm actual availability and estimate confidence at Sprint Planning. The 48 provisional points below are a candidate queue, independent of clock hours and team velocity.

| Sprint | Dates, inclusive | Goal and proposed task allocation | Sprint Review evidence |
| --- | --- | --- | --- |
| S1 · Approve scope and establish safe foundations | Dec 10–16 | Confirm pilot, deadline, UX flows and architecture before implementation. Once approved, prepare configuration persistence and legacy defaults (DP-01), tenant references and SQL evidence (DP-10, DP-11), and review known tracking and dependencies (DP-24, DP-25). **13 points.** | Approved or still-pending design and architecture record, compatibility plan, and isolated tenant test results if executed. Record any unmet gates. |
| S2 · Personalize and validate drafts | Dec 17–23 | Integrate template options, client selection and preview (DP-02 to DP-04). Implement claim reference validation and provenance (DP-05, DP-06). Prepare pilot measures (DP-20). **15 points.** | Two clients with distinct eligible tasks on the same board, a read-only preview, and a synthetic draft with visible diagnostics. Compare with the recorded manual baseline method. |
| S3 · Holiday review and Skill | Dec 24–Jan 3 | Work only within confirmed availability. Focus on exact revision approval, review UX and the reusable Skill (DP-07 to DP-09). The Skill can start once its interfaces are stable. **9 points.** | A corrected draft is approved at a specific revision. An independent synthetic Skill run is captured. Record carryover and avoid assuming external approvals during holidays. |
| S4 · Reliable delivery, integration and presentation | Jan 4–9 | Complete atomic claim and reconciliation (DP-12, DP-13), run two simulated windows (DP-21) and collect end-to-end evidence (DP-26). Rehearse on Jan 8 if capacity permits. Use Jan 9 as the provisional submission and presentation buffer, rather than a build day. **11 points.** | Two-client walkthrough, isolated delivery and reconciliation evidence, regression results and an explicit list of real evidence still pending. Prepare the presentation, backup recording or screenshots, and commit and PR references. |

Secondary work DP-14–DP-19 and DP-23 is unallocated unless capacity or an approved environment promotes a release gate. DP-22 remains a gated live validation objective. Estimate these tasks separately if promoted, and replace lower-priority work instead of adding it to a full sprint. If the holiday sprint cannot sustain both review tasks, agree temporary pairing or carry review work into S4. Escalate any resulting delivery risk. A draft-and-review demonstration can be shown if necessary, with unmet simulated dispatch criteria explicitly reported.

## Critical path and release gates

1. Confirm deadline, approved pilot scope, UX states, architecture and isolated environments. Agree a single selector, template family, weekly window and evidence contract.
2. Establish client and tenant reference integrity and configuration/version contracts. Rehearse legacy handling and verify SQL boundaries before relying on shared-board filtering.
3. Connect selector, preview and draft generation, then validate references and provenance. Complete exact revision approval and ensure edited content requires renewed approval. The Skill can proceed alongside review once interfaces and fixtures are stable.
4. Connect approved revisions to one logical dispatch claim and reconcile uncertain outcomes. Validate overlap between manual and scheduled pathways. Repeat the two-client flow and run regressions before claiming the minimum slice.
5. Open any live path only after environmental approvals, authorized recipients, security validation and reliable delivery evidence. Apply portal lifecycle, account and sender gates as required, and resolve or contain relevant tracking and dependency risks. See [MoSCoW gates](moscow-prioritization.md#conditional-release-gates) and [validation](validation-strategy.md#release-criteria).

If capacity falls, keep weekly cadence, one selector, one template family, bounded configuration, simulated providers and read-only portal scope. Prefer a narrower but verifiable vertical slice. Keep security, privacy, evidence verification and approval gates intact. If they cannot be satisfied for a feature, withhold that live path and record what the isolated demonstration covered.

## Real-cycle feasibility and AARRR windows

Two real cycles should **not** be committed against the provisional deadline. Under proposed Monday–Sunday pilot windows, the last pair that can finish both report windows and the seven-day retention review grace period by Jan 9 is **Dec 14–20 and Dec 21–27**, with timely enrollment, activation and the second window's grace ending Jan 3. That would require approved live readiness ahead of the S4 dispatch work. The next pair, **Dec 21–27 and Dec 28–Jan 3**, has a retention grace period ending **Jan 10**, after the provisional deadline. Early approval could yield some outcome evidence, while the full denominator would remain open. Holiday availability, authorized participation and provider approvals add further uncertainty.

Activation cohorts need 14 days from setup start before final ratios. Acquisition needs seven days for signup attribution. Any late cohorts may still be open at submission, and optional referral's proposed 30-day observation remains separate from the minimum slice. Use the actual eligibility calendar and dates, close only mature cohorts, and report incomplete evidence and open windows. Two fixture cycles in S4 can validate the measurement method and dispatch behavior. They do not establish two real reporting cycles, delivery or client adoption. [AARRR definitions](aarrr-funnel.md#units-and-cohort-rules)

## Definition of Ready

- The story, small task boundary, acceptance cases, PR dependency and test data are agreed.
- The team has approved the necessary product decisions, UX flows and architecture before application implementation, and confirmed the human task owner and reviewer.
- Relevant permissions and environment are available. Any real data, recipients or production activity require separate approval.
- The scope fits confirmed capacity, or a smaller independently reviewable task has been selected. Risks, dependencies and unknowns are visible on the backlog.

## Definition of Done

- Acceptance criteria are demonstrated for the actual commit, with test commands, evidence class and limitations recorded. Project 1 regressions and applicable new tests pass or the task remains open with an explicit gap.
- A different team member reviews the scoped PR, the owner understands AI-assisted changes, and required checks and security or release gates are satisfied for the claimed environment.
- Documentation is in English. Implementation PRs link the task and evidence, omit credentials and personal data, and record compatibility and failure handling.
- Evidence describes actual work and outcomes. A simulated result, an open observation window or an unresolved live gate is explicitly marked.

## Review and ceremony records

At each Sprint Review, show the current artifact or working flow, acceptance evidence, stakeholder feedback actually received, unfinished work and changed assumptions. Use the same evidence labels as the [validation strategy](validation-strategy.md). Distinguish propose, carry over, or accept decisions. For the final presentation, prepare the problem and manual comparison, two-client demo, one invalid-claim and delivery-retry example, a summary of actual evidence, open limitations, and contributors' actual work.

Copy this blank record for each actual session. Leave a field pending until evidence exists.

| Session | Fields to record |
| --- | --- |
| Common header | Sprint, ceremony type, date and timezone, actual attendees, facilitator, recorder, applicable artifact revisions or links |
| Sprint Planning | Goal, confirmed availability, selected stories and estimates, actual owners and reviewers, dependencies, readiness checks, risks and contingencies |
| Sprint Review | Demonstrated increment and SHA, acceptance evidence and environment, attendees' actual feedback, decisions, unfinished work and follow-ups |
| Sprint Retrospective | Observations backed by examples, what helped, impediments, agreed improvement action, actual owner, due date and follow-up measure |

## GitHub Projects working view

The read-only inspection on Dec 10 found [GitHub Project 1](https://github.com/users/cabrito33/projects/1) with 49 items, 44 Done and 5 Backlog. The repository returned 6 open and 42 closed issues. These describe different scopes. Reviewed open issues include API tests [#38](https://github.com/cabrito33/ClientPulse-AI/issues/38), E2E [#39](https://github.com/cabrito33/ClientPulse-AI/issues/39), and pitch [#41](https://github.com/cabrito33/ClientPulse-AI/issues/41). Closed [#37](https://github.com/cabrito33/ClientPulse-AI/issues/37) has no comments attesting to real-cycle results. Reconcile existing work before creating issues and preserve the Project 1 record.

Propose a table view named **Project 2 · Unfinished**. After team approval of the project and marker, apply a Project 2 scope filter such as `label:project-2` and exclude completed items with `-status:Done`. Group by Iteration and then inspect Status. Display task/story ID, title, Priority, Estimate, Iteration and actual Assignees. Use the existing status options Backlog, To do, In progress, Review and Done. Keep an unassigned group visible so incomplete planning is apparent. The view and label are proposals.

## Stacked PR integration

The current [GitHub Actions workflow](../../.github/workflows/ci.yml) runs for pushes to `Main` and PRs targeting `Main`. The [Phase 1B PR #66](https://github.com/cabrito33/ClientPulse-AI/pull/66) targets the Phase 1A branch. Its Vercel Preview succeeded, and no GitHub Actions run was listed for its head SHA. A preview is separate from application CI. This Phase 1C PR also targets a planning branch. Use local documentation checks and compare against each immediate parent until retargeted.

1. After approval, review and integrate [PR #65](https://github.com/cabrito33/ClientPulse-AI/pull/65) into `Main` first. Preserve parent branches while descendants still target them.
2. If the merge preserves ancestry, confirm Phase 1A's head is reachable from `Main`, then retarget #66 to `Main`. Inspect the file list and rerun checks before integrating. Repeat for Phase 1C after #66, confirming the Phase 1B head is reachable.
3. If a parent is squash-merged and its original head is absent from `Main` ancestry, capture the old parent and child SHAs. Replay only the child's approved delta on a fresh successor branch from updated `Main`, using the direct child commit or the range after its original parent. Resolve and review conflicts. Open a linked successor PR if preserving the current PR would require rewriting a published branch. Repeat for Phase 1C using the original Phase 1B SHA `88fec5792362096d6dce8bd0edb55abc2dc30bd3` as the cut point after the Phase 1B changes are integrated. Verify that each proposed diff contains only its own documentation changes.
4. Obtain required reviews and fresh checks on each `Main`-targeting PR and confirm the resulting `Main` checks. Preserve the Project 1 tag. Leave any later superseded PR closure or branch cleanup to separate approval.

This sequence is proposed only. Phase 1C does not merge, retarget, close or delete any PR or branch.
