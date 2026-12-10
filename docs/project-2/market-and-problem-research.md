# Market and problem research

**Status** · Phase 1A desk research for team review, 2026-12-10

## Problem and target market

The proposed initial segment is small software agencies that already use GitHub Projects v2 and send recurring progress updates to multiple clients. The main buyer and operator hypothesis is an agency delivery lead who owns the client relationship and uses a shared board across engagements. A secondary segment is independent software consultants with multiple recurring engagements. The receiving stakeholder needs a clear account of progress, risks, and next steps, and may lack access to private engineering issues.

Project 1 documents identify task collection, translation into client-facing language, editing, and delivery as candidate sources of effort. Current code demonstrates that the existing workflow can generate and review a draft with fixtures. The magnitude and frequency of the problem, the suitability of shared-board metadata, and the time and effort saved are unmeasured. Estimates in the historical validation report remain hypotheses. [Original problem research](../RELATORIO_VALIDACAO.md) · [Project 1 results register](../RESULTADOS.md) · [Controlled test protocol](../TESTE_REAL.md)

The relevant workflow begins with selecting eligible work for a reporting period. A manager then verifies which activities can be disclosed, drafts the update, checks facts against the source, approves the final copy, and delivers it. The main discovery question is whether the effort and risk of those steps recur often enough to justify connecting a new service and configuring each client.

## Alternatives and competitive workflows

| Workflow | Documented capabilities | Implication for ClientPulse AI |
| --- | --- | --- |
| Manual email or document using a saved GitHub Projects view | GitHub supports saved views with filters based on item metadata and project fields. Project visibility and repository permissions govern what a recipient can read. A manager can select work in a saved view and manually prepare an external update. [S1](#source-register) · [S2](#source-register) | This is the primary comparison. It is a credible workflow where the update is short or the customer mix changes often. The pilot should measure configuration and fact-checking time as well as writing time. |
| Asana Smart Status | Asana documents AI-assisted drafting for projects, portfolios, and goals. In the project workflow a user selects a date span, can add guidance, edits the draft, and publishes it. [S3](#source-register) | Editable AI summaries are an established alternative for teams operating in Asana. ClientPulse AI should demonstrate value for a team whose working data stays in GitHub Projects. |
| Screenful with GitHub | Screenful documents importing GitHub Projects or repositories, creating reports from charts and text, report templates and an AI assistant, and distributing reports via email, Slack, or shared links. Its scheduling guide also describes an archive of past scheduled reports. [S4](#source-register) · [S5](#source-register) · [S6](#source-register) | This is the closest documented overlap. GitHub connectivity, templates, scheduled reports and report history provide weak differentiation by themselves. Compare the work required to prepare and verify a narrative for two clients sharing one board. |
| An internal script and an email template | A team could combine its existing GitHub access, client tags, and delivery tooling into a custom workflow. This is a plausible substitute, with cost and prevalence still unknown. | A reusable reporting Skill is valuable only if the workflow is repeatable by a second team member and cheaper to maintain than their existing process. |

## Product differentiation to test

The proposed differentiator is a single workflow that limits a shared board to each client's eligible tasks, uses a specific version of that client's report configuration, and lets the manager trace each generated factual claim to the evidence used. Approved content can then be delivered without granting the recipient access to private GitHub issues. The differentiator concerns the combined workflow and its measurable value. The comparison above establishes overlapping capabilities from published documentation. A feature absent from those pages remains unknown.

| Hypothesis | What would support it | What would weaken it |
| --- | --- | --- |
| Client-level selection is a recurring problem. | Both pilot clients have separable work on a shared board, a manager can express the separation using stable fields, and manual filtering consumes observable time. | Work is usually on separate boards, or the board lacks dependable labels or fields. A generic selector could then add configuration without improving reporting. |
| References improve review. | Managers find unsupported or misstated claims using references, with comparable or lower active review time and equal or better coverage of eligible work. | Reviewers rarely use the references, cannot access source tasks themselves, or spend longer reviewing drafts with no quality gain. |
| A reusable versioned workflow earns its setup cost. | A second delivery lead can reuse a template and run the same synthetic Skill cases without help. Repeat-cycle preparation improves after recording initial setup cost separately. | Templates require extensive per-report correction, review effort offsets writing gains, or a saved GitHub view and an email template work equally well. |
| The external update creates client value. | Recipients can identify completed work, a real risk, and the next action, and give concrete feedback about usefulness or missing context. | Recipients continue to ask for the same information through an existing channel, or they need charts and direct conversation more than a narrative. |

## Preliminary critical evaluation

The strongest critique is that ClientPulse AI could replace a short, familiar email process with board hygiene, another account, and a verification queue. Misclassified work from a shared board can expose irrelevant or confidential information. A link to a source issue can also create false confidence if the issue does not support a claimed completion, date, or impact. Vendor documentation already shows substantial overlap in drafting and delivery. A pilot should therefore compare the workflow against a saved GitHub view plus manual email, using the same two clients and matched reporting periods. Reviewers should record initial setup, active preparation, missed tasks, unsupported claims and recipient feedback separately.

If suitable pilot boards cannot reliably partition tasks, narrow the first pilot to dedicated client boards or clearly assigned subsets. If references do not help reviewers catch material errors, prioritize deterministic summaries and narrow the claims permitted in drafts. If the combined workflow offers no material improvement after two observed cycles, reassess which user and reporting job warrant further investment. This is a preliminary internal critique. The external Roast My Project challenge is pending.

## Source register

The repositories and vendor pages were accessed on 2026-12-10. Vendor documentation is primary evidence of described capabilities. It does not measure typical usage, outcomes, or suitability for the proposed segment.

| ID | Source | Evidence used | Access date |
| --- | --- | --- | --- |
| S1 | [GitHub Docs, Filtering projects](https://docs.github.com/en/issues/planning-and-tracking-with-projects/customizing-views-in-your-project/filtering-projects) | Saved filters based on metadata and project fields. | 2026-12-10 |
| S2 | [GitHub Docs, Managing visibility of your projects](https://docs.github.com/en/issues/planning-and-tracking-with-projects/managing-your-project/managing-visibility-of-your-projects) | Project visibility and repository permissions affect access separately. | 2026-12-10 |
| S3 | [Asana Help Center, Smart status](https://help.asana.com/s/article/smart-status) | AI-assisted drafting with a date range, guidance, editable output and manual publication. | 2026-12-10 |
| S4 | [Screenful Guide for GitHub](https://screenful.com/guide/github) | Imports and reporting based on GitHub Projects and repository data. | 2026-12-10 |
| S5 | [Screenful Guide, Creating a custom report](https://screenful.com/guide/creating-reports) | Report composition, templates and AI-assisted report creation. | 2026-12-10 |
| S6 | [Screenful Guide, Scheduling and sharing reports](https://screenful.com/guide/scheduling-and-sharing-reports) | Scheduled email and Slack, links and scheduled report archives. | 2026-12-10 |
| S7 | [Resend Docs, Verified Domains](https://resend.com/docs/dashboard/domains/introduction) | Production sending from an owned and verified domain. | 2026-12-10 |
| S8 | [Resend Docs, Idempotency Keys](https://resend.com/docs/dashboard/emails/idempotency-keys) | Documented 24-hour provider deduplication window. Durable application state is still required. | 2026-12-10 |
| R1 | [Project 1 market report](../RELATORIO_VALIDACAO.md), [measurement register](../RESULTADOS.md), and [final audit](../FINAL_AUDIT.md) | Historical hypotheses, existing test evidence, and remaining measurement gaps. | 2026-12-10 |

## Unvalidated assumptions and research limits

- Access to vendor documentation was available. Evidence from interviews, survey responses, account-level competitor trials, customer usage, willingness to pay, and statistically representative market sizing is missing.
- The segment relies on regular reporting, sufficient task descriptions, an authorized GitHub connection, and repeatable assignment of work to clients. The prevalence of those conditions and the cost of obtaining access are unknown.
- Current reports may omit valuable work, and client expectations may differ from the operator's definition of useful. The research does not establish accuracy, coverage, delivered email, or recipient satisfaction.
- The candidate products were selected as workflow comparisons. The review does not establish plan-by-plan availability, pricing, or the absence of undocumented features. No external product challenge, interviews, or pilot reporting cycles were conducted for this phase.

## Questions for user validation

1. Can the lead show the last update, the data it came from, and where time or rework accumulated?
2. How is work assigned to each client today? Which missing, renamed, or ambiguous fields would make a shared board unsafe to use?
3. What kinds of facts must be checked before approval? Which sources can the reviewer access and which fields must never appear in the client report?
4. Which sections, languages, and levels of detail recur? What must a client see in an archive, and which questions belong in their existing channel?
5. Who would own the GitHub connection, data handling, sender domain and delivery investigation? What would prevent the pilot from replacing the manual workflow?
6. After each of two approved real cycles, could the lead repeat the workflow independently, and could the recipient identify the progress, risk and next action they needed?
