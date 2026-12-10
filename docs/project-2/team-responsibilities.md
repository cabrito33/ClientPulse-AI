# Team responsibilities and contribution workflow

Phase 1C proposal. The original team continues the product. Project 1 recorded two contributors in backend and two in frontend. This history supports planning for four contributors, subject to availability confirmation. The areas below describe work and review responsibilities. Individual ownership, GitHub account mapping, formal role rotation and backups remain pending team confirmation. [Project 1 Agile evidence](../AGILE_EVIDENCE.md) · [Project 1 final audit](../FINAL_AUDIT.md)

| Area | Proposed implementation ownership | Proposed review and collaboration |
| --- | --- | --- |
| Product and UX | Maintain pilot boundaries, shortlist use cases, design configuration, preview and review flows, define metric semantics and prepare the comparison workflow and presentation. | Review client-facing acceptance and accessibility with Frontend, evidence and fallback contract wording with Backend and AI, and pilot measures and collection limits with QA and DevOps. |
| Backend and AI | Own versioning, selectors, scope enforcement, claim validation and provenance, approval and dispatch contracts, and the synthetic reporting Skill. | Review provider and persistence changes across ownership boundaries. Agree error states and input/output contracts with Frontend. Pair with QA and DevOps on SQL, rollback, concurrency, recovery and reproducibility. |
| Frontend | Own the configuration, preview and evidence review experience, accessible states, and approved secondary account or portal work. | Review workflows against approved UX, test client-facing projection with Backend and AI, and review desktop/mobile behaviors with QA and DevOps. |
| QA and DevOps | Own reproducible isolated environments, fixtures, CI evidence, risk checks, regression, release-readiness evidence and sanitized demo artifacts. | Review test scope, isolation, logging and evidence quality with the implementing area. Confirm privacy and collection controls with Product and UX. Escalate unresolved release gates to the team. |

These are areas of responsibility. One member may cover several areas, and paired work is welcome. Architecture and data boundaries require review across Product and UX, Backend and AI, Frontend, and QA and DevOps. At Sprint Planning, capture the actual task owner, a distinct reviewer, any specialist reviewers and an agreed backup. Pending responsibility areas are not GitHub assignments. Discuss rotation based on learning goals, prerequisites and availability, including who facilitates and records ceremonies. Obtain team confirmation before treating a rotation as agreed.

## Contribution workflow

1. After backlog approval, each member uses their own GitHub account and accepts identifiable tasks with acceptance criteria and an agreed review partner. Keep status and evidence linked to the task. This phase prepares identifiers and branch suggestions only.
2. The person who performs the work commits it and opens the focused PR using their own account. Pairing is recorded truthfully through actual co-authorship or a short PR credit where appropriate. Avoid artificial commit splitting, borrowed accounts and attribution for work a person did not perform.
3. If AI assists, the human task owner reviews and understands the change, verifies inputs and outputs, runs the checks and can explain design decisions, risks and results. Keep credentials, client data and confidential task text out of tools, logs and public artifacts.
4. A different team member reviews each PR. Use subject-area review for security, data, AI and UX boundaries where relevant. Check the acceptance criteria, traceability and regressions, and request changes when evidence is missing. A CI pass does not replace human review.
5. Link the actual issue, PR, commit and evidence in sprint records. Keep examples and logs sanitized. A closed issue or merged PR is implementation evidence only within its tested scope. Record follow-up gaps explicitly. Do not invent historical contributions, approvals, assignments or ceremony records.

Use the [backlog](initial-backlog.md) for proposed task ownership and the [sprint plan](sprint-plan.md) for readiness and review gates.
