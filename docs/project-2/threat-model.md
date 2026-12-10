# Threat model

Phase 1D repository threat model for the source at `605e54d0785e9dfd101de414bd314e2d7132cba7` and the explicitly proposed design. Observations below refer to source paths or recorded Project 1 evidence. Proposed controls and risk scenarios require validation in isolation. No production scope, exploit execution or security certification is implied.

## Actors, assets and trust boundaries

Agency managers and reviewers are authenticated users with scoped authority. A user from another agency, an agency user targeting a different client's data, an unauthenticated visitor, a holder of a portal link, a GitHub contributor who can edit task metadata, a provider event producer and a failed or repeated worker invocation exercise different boundaries. Build/release operators and the scheduler have privileged responsibilities. Membership and role enforcement have to be verified server-side rather than inferred from the UI.

| Boundary | Assets crossing it | Enforcement |
| --- | --- | --- |
| Agency browser → Next.js → Edge | Session, client and revision identifiers, project settings, draft edits and decisions | Server session validation, tenant/client/role checks, bounded parsing and restricted responses. Next.js routing is not a substitute for authorization in the Edge handler. |
| Edge and scheduler → PostgreSQL | Tenant data, evidence, approval and dispatch state, privileged service authority | User RLS where applicable, scoped transaction procedures, composite references and service-role guards. Scheduler can prepare drafts and process authorized claims. |
| GitHub → connector → model adapter | PAT, board metadata and selected evidence | Narrow server-side PAT, approved project and selector, complete read checks, data minimization before model input. Treat all text as untrusted. |
| Model → application | Candidate claims and local evidence identifiers | Bounded schema and membership validation, escaped rendering, human semantic review. Model output has no write, approval or delivery authority. |
| Dispatch worker ↔ provider | Approved payload, recipient, dispatch correlation and status | Durable claim and immutable payload, provider verification, secure credential storage, outcome reconciliation. |
| Portal caller → public read boundary | Bearer token and intended publishable content | Token expiry, revocation and client-scope check in a narrow RPC. Published projection only. Authorization for writes requires an additional identity decision. |
| Logs, analytics and artifacts | Operational status and testing evidence | Allowlisted codes and opaque IDs, redaction, restricted access and retention. Keep credentials, raw provider payloads, recipient details and task text out of diagnostic channels. |

```mermaid
flowchart LR
  Browser["Agency users"] --> Auth["Session and authorization boundary"]
  Auth --> App["Edge workflow"]
  Timer["Authorized scheduler"] --> App
  App --> Data[("Scoped PostgreSQL and RLS")]
  GitHub["Untrusted GitHub content"] --> Filter["Selector and minimizer"]
  App --> Filter
  Filter --> Model["External model or simulator"]
  Model --> Check["Schema and evidence checks"]
  Check --> App
  Data --> Worker["Claim and reconciliation boundary"]
  Worker --> Provider["Email provider or simulator"]
  Provider --> Verify["Verified event boundary"]
  Verify --> Data
  Link["Portal link holder"] --> RPC["Public token projection"]
  Data --> RPC
```

## Threats and validation

Priority indicates consequence and relevance to the proposed pilot, subject to team review.

| ID and priority | Exposure and source evidence | Required design control | Isolated evidence and remaining live concern |
| --- | --- | --- | --- |
| TM-01 · High · cross-tenant access | The existing role policies scope agencies and reports, while browser and privileged paths reach the database through different clients. [RLS policies](../../supabase/migrations/004_be_02_rls_policies.sql) · [Edge clients](../../supabase/functions/_shared/supabaseClient.ts) | Check tenant/client membership on every operation. Use explicit RLS and narrowly granted transaction entry points. Treat service role as privileged and validate scope independently. | Exercise two agency roles and privileged worker operations with synthetic records. Live requires effective policy, grant and deployment verification. |
| TM-02 · High · inconsistent client and revision references | Existing FKs do not generally prove that every independently referenced member has the same tenant/client. Shared work makes accidental cross-client association consequential. [Baseline schema](../../supabase/migrations/001_initial_schema.sql) | Composite FKs for scoped references, transaction ownership checks and claim/evidence joins constrained by revision. Validate approved selectors for overlapping assignment, missing fields and incomplete board reads. | Test referential rejection and compare preview, model input and recipient projection for two clients sharing one board. Live requires reviewed findings on existing relationships and board metadata. |
| TM-03 · High · untrusted GitHub instructions | Task descriptions are sanitized before use and the Gemini helper sets a structured output schema. Sanitization and schema do not grant instructions authority. [Connector](../../supabase/functions/_shared/github.ts) · [Gemini helper](../../supabase/functions/_shared/gemini.ts) | Isolate metadata as data. Use bounded selected snippets, strict schema and evidence membership, escaped rendering and review. The model receives no execution tools, credentials or delivery authority. | Use synthetic inert metadata examples to verify that selection, data visibility and approval remain unchanged. Live requires approved redaction and monitoring for unsupported output or unexpected data. |
| TM-04 · High · information sent to the model | Project 1 builds prompts from task fields and client context. A board can contain sensitive descriptions or unrelated work. | Filter before the adapter. Use local evidence IDs and the minimum facts, avoid private links and personal identifiers by default, and reject partial board reads. Confirm retention and provider data handling before allowed use. | Inspect simulated adapter inputs and error logs for excluded fields. Live requires authorized datasets, provider terms and a defined retention/deletion policy. |
| TM-05 · High · stale approval and content drift | Existing block updates and sending are combined. Subject and introduction edits are outside the current block update contract. [Existing API](../API.md) · [Approval handler](../../supabase/functions/approve-and-send/index.ts) | Bind approval to the current exact revision, validated version, frozen render and intended recipient. Serialize edits and claims under one scoped lock. Reject stale actions and preserve effective approval history. | Test concurrent edit/approve/claim orders and changed recipient. Live requires reviewer authorization policy and compatibility validation. |
| TM-06 · High · duplicate or uncertain dispatch | Existing manual and scheduler paths use a non-atomic weekly lookup and may call the provider before final persistence. [Week lookup](../../supabase/functions/_shared/idempotency.ts) · [Dispatcher](../../supabase/functions/dispatch-scheduled-reports/index.ts) | Use one logical ordinary slot, durable attempts, worker fencing and immutable provider payloads. Treat a lost response as unknown. Reconcile before replay and block enrolled legacy bypasses. | Run concurrent simulated dispatch, expiry and reconciliation. Live requires verified provider behavior, approved pause/incident procedure and a safe cutover across all paths. |
| TM-07 · High · credentials and personal data | PAT restriction and encryption are part of the existing design. Service credentials, issuer tokens, portal URLs and recipient data remain sensitive across providers and logs. [PAT grants](../../supabase/migrations/010_restrict_pat_access.sql) · [Crypto helper](../../supabase/functions/_shared/crypto.ts) · [Privacy](../PRIVACY.md) | Keep credentials in authorized server-side stores and fixtures synthetic. Limit user/service grants and PAT scope. Separate recipient projection, protected recipient reference and redacted events. Fence production credentials from the Skill. | Assert fixtures cannot reach real providers and inspect sanitized logs. Live requires approved secrets access, rotation, incident policy and operational redaction. |
| TM-08 · High · webhook and tracking integrity | The Next webhook checks signature and timestamp. Legacy Edge tracking has a different privileged write boundary. A genuine open event does not establish human reading. [Signed webhook](../../src/app/api/webhooks/resend/route.ts) · [Legacy handler](../../supabase/functions/email-tracking/index.ts) · [PR #62](https://github.com/cabrito33/ClientPulse-AI/pull/62) | Verify trusted origin, freshness and scope, deduplicate event identities and prevent status regression. Keep open observations separate. Review or contain legacy exposure independently. | Simulate expected authenticated events and duplicates without invoking hosted handlers. Live requires a consumer inventory and approved disposition or containment of affected tracking. |
| TM-09 · High when live portal is enabled · bearer disclosure | The public portal uses token-scoped reads. Existing expiry and rotation details need a compatibility review. [Token RPC](../../supabase/migrations/20261117201502_secure_rpc_portal_and_privileges.sql) | Use minimum published projection, consistent expiry/rotation, no credential-bearing logs, and no new write authority from a bearer read link. Isolated draft emails omit actual portal links. | Run synthetic valid, wrong-client, expired and revoked token regressions. Real portal use requires CP2-10 validation. Otherwise omit links and portal access from the live pilot. |
| TM-10 · Medium · output integrity and service pressure | Report text is derived from outside input. Large boards, rate limits and provider latency can affect completeness. Valid references may still support a false narrative. | Bound inputs and pagination, escape output, surface incomplete states, and require human review. Keep actionable status separate from factual quality metrics. | Evaluate the semantic rubric and outage fixtures, including an apparently correct reference attached to an unsupported claim. Live requires acceptable quality and measured operating limits for pilot data. |

## Demonstration and live release gates

**Isolated demonstration** requires synthetic agencies, clients, board metadata, evidence and recipients, and simulated provider outcomes. Disable actual dispatch credentials. Verify scoped read/write behavior, fail-closed filtering, minimal adapter input, required validation and exact approval, HTML-safe recipient projection, atomic ordinary claim and unknown-state recovery. Exercise both entry points. A static design or UI-only demo does not satisfy those security claims.

**Additional real pilot conditions** include authorized recipients, environment, participant consent and data handling, review of advisory and legacy tracking exposure, provider correlation and sender readiness, recorded SQL isolation and rollout/rollback controls, client-safe logging, and validated portal and account gates when used. Define who may suspend dispatch and who can resolve an uncertain send before launch. The archived results and historical metrics do not satisfy these gates.

No protection against semantic hallucinations is guaranteed. Unknown outcomes, untested conditions and unresolved exposure stay visible in the pilot record. [Validation](validation-strategy.md) · [Data design](data-model-design.md) · [Release decisions](moscow-prioritization.md#conditional-release-gates)
