# Technical architecture design

**Status** · Phase 1D proposal for human review

**Source baseline** · `605e54d0785e9dfd101de414bd314e2d7132cba7` ([PR #67](https://github.com/cabrito33/ClientPulse-AI/pull/67)). The application tree represents the preserved Project 1 implementation. This phase records a source audit and a proposed design. Implementation and acceptance evidence remain pending.

## Existing implementation audit

| Area | Observed in the source | Consequence for the design |
| --- | --- | --- |
| Routing, composition and state | The Next.js App Router renders the dashboard overview and dynamic client and report pages on the server. Client components, including the review editor, hold form/send state with React state and transitions. Server Actions call the data/API layer and revalidate affected routes. Supabase server/browser clients and middleware manage session context. | Extend the client detail and report review pages. Keep transient UI state local and load authoritative revisions and delivery status from the server. [Dashboard](../../src/app/dashboard) · [Review component](../../src/components/dashboard/report-review.tsx) · [Report actions](../../src/app/actions/reports.ts) · [Session middleware](../../src/lib/supabase/middleware.ts) |
| Data and authorization | PostgreSQL has agencies, clients, reports, report tasks, integrations, profiles, portal tokens and delivery/audit/metrics tables. RLS and RPC grants are versioned. Agency-scoped RLS does not by itself establish that independently referenced records have the same agency or client. Public portal reads go through a token-checked RPC. The Edge shared client supports user JWT and service role, which have different authority. | Enforce ownership across references in PostgreSQL and scope privileged operations explicitly. Confirm policy and grant behavior under actual SQL roles in an isolated database. [Schema](../../supabase/migrations/001_initial_schema.sql) · [RLS policies](../../supabase/migrations/004_be_02_rls_policies.sql) · [RPC hardening](../../supabase/migrations/20261117201502_secure_rpc_portal_and_privileges.sql) · [Edge clients](../../supabase/functions/_shared/supabaseClient.ts) |
| GitHub Projects and PulseBot | `github-sync` handles connection and board actions. The shared GraphQL connector uses a PAT, a query guard, paging, rate-limit handling, status mapping and description sanitization. The task query currently reads status-shaped single-select values and labels by name, without a verified stable client-assignment selector contract. PulseBot uses the onboarding Edge Function and fallback FAQ. PAT access is restricted at the database layer. | Reuse the connector and avoid changing onboarding for the demonstration. Validate the selected metadata shape, permission and completeness before enabling shared-board selection. [GitHub sync](../../supabase/functions/github-sync/index.ts) · [GitHub helper](../../supabase/functions/_shared/github.ts) · [PulseBot](../../supabase/functions/onboarding-chat/index.ts) · [PAT grants](../../supabase/migrations/010_restrict_pat_access.sql) |
| Manual and scheduled generation | `generate-report` accepts `client_id`, optional period and notes, and a bypass override. The dashboard invokes generation through a Server Action. The hourly dispatcher selects clients by schedule and duplicates some orchestration. Both handlers can send before completing report persistence. The shared week lookup documents that it is not an atomic claim. Gemini prompts and response schema produce three content blocks, with a fallback and model metadata. | Route enrolled clients into one draft-only workflow. Treat provider output as untrusted and retain validated, bounded provenance. An enrolled client must never reach either legacy bypass. [Manual generation](../../supabase/functions/generate-report/index.ts) · [Dispatcher](../../supabase/functions/dispatch-scheduled-reports/index.ts) · [Week helper](../../supabase/functions/_shared/idempotency.ts) · [Gemini helper](../../supabase/functions/_shared/gemini.ts) |
| Approval, delivery and tracking | `approve-and-send` accepts report ID and updated blocks and sends via the shared Resend adapter before writing final status. Subject and introduction edits are not part of that block update contract. The Next.js webhook verifies signatures for existing tracking, alongside a distinct pixel route and legacy privileged Edge Function. Open observations may include automated previews. | Separate approval of exact content from delivery. Reuse the renderer/adapter seam, distinguish acceptance from delivery, and leave the legacy tracking disposition to independent review. [Existing API](../API.md) · [Approve and send](../../supabase/functions/approve-and-send/index.ts) · [Resend adapter](../../supabase/functions/_shared/resend.ts) · [Signed webhook](../../src/app/api/webhooks/resend/route.ts) · [Pixel](../../src/app/api/track/open/route.ts) · [Legacy handler](../../supabase/functions/email-tracking/index.ts) |
| Portal | The token route obtains a projected payload through `src/lib/api.ts` and the RPC. It renders published content and a historical list. Portal views may record an open. Existing RPC treatment of missing expiry differs between views and recording an open. | Preserve the legacy read path for non-enrolled clients. The minimum simulation omits portal links in new delivery. Future live portal use requires lifecycle and projection validation. [Portal route](../../src/app/portal/%5Btoken%5D/page.tsx) · [API layer](../../src/lib/api.ts) · [Token RPC](../../supabase/migrations/20261117201502_secure_rpc_portal_and_privileges.sql) |
| Tests and deployment dependencies | Node scripts mix source-based and simulated assertions. Playwright runs the real Next.js app against local substitutes at desktop and mobile sizes. SQL isolation exists separately. GitHub Actions targets `Main` and does not run Playwright or SQL in the workflow. The Project 1 release records deployment drift in two hosted Edge bundles. | Retain these regressions. Add isolated database/concurrency and payload-contract tests before asserting the new behavior. No hosted bundle or runtime state was inspected again in this phase. [Node scripts](../../package.json) · [Playwright config](../../playwright.config.ts) · [SQL suite](../../supabase/tests/rls_isolation_test.sql) · [CI workflow](../../.github/workflows/ci.yml) · [Preserved release](https://github.com/cabrito33/ClientPulse-AI/releases/tag/v1.0-project-1) |

## Proposed architecture and rollout

Use the existing Next.js, Edge Functions, PostgreSQL, GitHub Projects, Gemini and Resend components. The same application shell opens two execution paths selected **server-side by explicit client enrollment**. The preserved path renders historical output and serves non-enrolled clients. The evidence-backed path adds immutable versions, a shared selection and validation workflow, and a PostgreSQL-backed delivery claim. No new runtime or dependency is proposed.

```mermaid
flowchart LR
  Browser["Agency browser"] --> Next["Next.js pages and Server Actions"]
  Next --> Entry["Authorized Edge entry points"]
  Cron["Existing cron boundary"] --> Entry
  Entry --> Select["Shared task selection and preview"]
  Select --> GH["GitHub Projects adapter"]
  Entry --> Draft["Draft composition and validation"]
  Select --> Draft
  Draft --> Model["Gemini or isolated adapter"]
  Draft --> DB[("PostgreSQL revisions, evidence and approvals")]
  Entry --> DB
  DB --> Claim["Claim and reconciliation worker"]
  Claim --> Sender["Resend or isolated simulator"]
  Sender --> Hook["Verified event intake, if enabled"]
  Hook --> Claim
  Portal["Existing client portal"] --> Read["Published projection"]
  DB --> Read
```

### Main workflow

1. **Configure.** An authorized user activates a client configuration version that pins a specific agency template version, the board/selector, presentation settings and a weekly policy. A template edit creates a new revision. Active configurations are never implicitly upgraded. Old reports render their stored representation. [Data model](data-model-design.md)
2. **Select and preview.** Resolve tenant and client from the authenticated request, read the configured board using the server-side PAT, and classify against one explicitly validated assignment field. Admit tasks with a clear client match and bounded period eligibility. Missing and ambiguous assignments are excluded. Incomplete pages, unsupported metadata or removed configured options prevent a usable preview or any generation. The preview reads only and returns scoped findings and a freshness fingerprint. [Contracts](api-contracts-design.md)
3. **Generate.** Manual generation recomputes selection and requires a matching preview fingerprint. The scheduler resolves the active configuration at the start of the weekly window and uses the same selector without requiring a browser preview. Use a stable window identity and reserve a scoped generation request before calling the adapter. Send only minimized eligible task data with local evidence IDs. Perform schema and evidence-membership checks in application logic before a revision becomes reviewable. The scheduler produces drafts only for enrolled clients.
4. **Review and approve.** Reviewer-only evidence includes bounded source excerpts or an authorized source link. Use a report-local identifier and distinguish resolved reference from verified factual support. A correction produces a new revision and repeats validation. Approval is atomic against the current revision, its validated provenance and the rendered client-facing content. It does not call the sender.
5. **Deliver.** An authorized action requests delivery of exactly the approved revision. Atomically claim the ordinary delivery slot once per client, reporting window and channel. Use the existing scheduler or an explicit approved operation to drain pending claims, with bounded processing and provider correlation. A lost provider response is an unknown outcome and attempts may only resume after the reconciliation rules permit it. The isolated path uses a simulator. [Delivery design](data-model-design.md#delivery-and-reconciliation)

### Skill boundary

The proposed Skill is a documented workflow over a frozen, synthetic configuration/window/task snapshot, plus a bounded draft and validation contract. It reuses selector, composition and deterministic validation logic independently of Gemini where practical. The adapter receives data and schema and returns a candidate plus model and outcome metadata. The Skill cannot approve, send, acquire credentials, or make production calls. A second member should run the same labelled cases with a stub or a substituted model and compare validation dispositions, allowing differences in drafted wording. The proposal does not add a second reporting runtime.

### Compatibility and cutover hazards

- Enroll synthetic clients explicitly. For enrolled clients, legacy generate, approve-and-send, resend, auto-send and scheduler paths must fail closed or route to the new authorization contract before enabling the pilot. If a hosted Edge bundle lacks that gate, do not enable enrollment. Review the existing parent and shared-module drift before releasing.
- Run one scheduling owner for each enrolled client/window. Validate partial deployment, duplicate manual/scheduler requests, legacy reports lacking revision metadata, and deactivation while claims are pending. A rollback suspends enrolled writes and sends while reads continue. Old dispatch paths must not pick up in-flight new deliveries.
- Maintain a separate published projection. Evidence IDs, raw excerpts, private GitHub links and recipient details stay within agency boundaries. Changes to live portal history and feedback remain separate scope decisions.

## Assumptions requiring validation

Confirm that the chosen GitHub workspace and PAT can read one stable project field and option identity across supported item types without broadening source access. Confirm the provider's idempotency and event correlation contract, the evidence retention/redaction policy, reviewer identity and authority, live sender and portal behavior, and acceptable request budgets on representative board data. Existing fixtures support source-level reasoning. No Deno, SQL, provider, or usability experiment was executed in this design phase. [Threat model](threat-model.md) · [Architecture decisions and traceability](architecture-decisions.md)
