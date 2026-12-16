# UX design

Low-fidelity desktop and mobile proposals for agency operators. The existing sidebar, topbar, client detail and report-review patterns remain the starting point. Use the paper and sand surfaces, ink text, orange action accent, teal success and gold attention tones, Inter body and Fraunces headings from the current product. Check contrast before using an accent as text. Wireframe text is illustrative and in English for this document. The application keeps its existing UI language conventions pending copy review. [Current tokens](../../src/app/globals.css) · [Typography](../../src/app/layout.tsx) · [Current client detail](../UI/client-detail/DESIGN.md) · [Current review](../UI/report-review/DESIGN.md)

## Navigation and flow

Enter through **Dashboard → Client → Report configuration**. Keep the existing report route for generated revisions, review and delivery status. On mobile use a single-column route with a return link and a short action group. Existing client navigation and the client portal keep their distinct roles. Configuration saves are explicit; preview reads saved configuration. Unsaved fields remain local and are recoverable after a conflict. Any report draft change refreshes revision and validation details, and the approval confirmation always names the visible revision and intended recipient.

```mermaid
flowchart LR
  Client["Client detail"] --> Config["Save report configuration"]
  Config --> Preview["Preview eligible tasks"]
  Preview --> Generate["Generate draft"]
  Generate --> Evidence["Review claims and evidence"]
  Evidence --> Edit["Correct and save revision"]
  Edit --> Evidence
  Evidence --> Approve["Approve exact revision"]
  Approve --> Send["Request delivery"]
  Send --> Status["Track outcome or reconcile"]
  Preview --> Config
```

## Low-fidelity wireframes

Sample names, identifiers and content are synthetic. Each desktop sketch follows a two-column workspace layout. The corresponding mobile view stacks the same information and avoids horizontal interaction for essential actions.

### Configure and preview tasks

```text
DESKTOP                                MOBILE
Clients / Atlas / Reporting             ‹ Atlas       Reporting
+-------------------+----------------+  +----------------------+
| Configuration     | Preview        |  | Active config v3     |
| Template: v2      | Week: Dec 14–20 |  | Template v2          |
| Sections, detail  | 4 eligible     |  | Sections and detail  |
| Language, tone    | 2 unassigned   |  | Language and tone    |
| Board > option    | 1 ambiguous    |  | Board > selector     |
| Save configuration| Eligible list  |  | [Save configuration] |
| Active config v3  | [Refresh]      |  +----------------------+
|                   | [Generate]     |  | Week: Dec 14–20      |
+-------------------+----------------+  | 4 eligible · 3 excluded|
                                        | [View eligible tasks]|
                                        | [Refresh] [Generate] |
                                        +----------------------+
```

Show the running weekly period and active template/configuration versions. Enumerate exclusion reasons and safe counts. Support keyboard section ordering with explicit up/down controls. Show unsupported selectors and incomplete data before generation. Eligible task refresh replaces the preview with a newly authenticated selection. Disable generation while no current successful preview exists after a saved configuration or window change.

### Generate and inspect evidence

```text
DESKTOP                                 MOBILE
Atlas / Report / Draft r4                ‹ Reports       Draft r4
+-------------------+----------------+   +----------------------+
| Generate result   | Evidence       |   | Draft generation     |
| Draft r4          | Claim C1       |   | Ready for review     |
| Completed         | Source E1      |   | Validation summary   |
| C1 Ready to check | Bounded excerpt|   | Completed            |
| C2 Needs evidence | [Open source]  |   | C1 [Show evidence]   |
| [Correct draft]   | [Mark reviewed]|   | E1 bounded excerpt   |
+-------------------+----------------+   | [Mark reviewed]      |
                                         | C2 Needs evidence    |
                                         | [Correct draft]      |
                                         +----------------------+
```

While generating, show a stable progress area with status and a safe return path. On success, give the current revision focus through the page heading and announce its state without interrupting reading. Pair each factual claim with its evidence action, use disclosure sections on mobile and preserve focus when expanded or collapsed. A source badge distinguishes **reference resolves**, **needs evidence** and **reviewed for support**. Source access failures and fallback output produce a visible review reason, with approval gated until resolved.

### Correct, approve and recover delivery

```text
DESKTOP                                   MOBILE
Atlas / Report / Review                   ‹ Report     Review
+--------------------+----------------+   +----------------------+
| Edit subject/body  | Review r5      |   | Revision r5           |
| [Save revision]    | Evidence checks|   | Edit and save         |
| Saved revision r5  | Recipient intent|  | Review summary        |
|                    | [Approve r5]   |   | [Approve revision]    |
| Delivery timeline  | [Request send] |   | [Request send]        |
| Outcome unconfirmed| [Check status] |   | Delivery timeline     |
+--------------------+----------------+   | Outcome unconfirmed   |
                                          | [Check status]        |
                                          +----------------------+
```

Save creates a new revision. Ask the reviewer to approve the exact rendered content after its checks pass. Approval and send have separate actions and feedback. Confirm the recipient intent, with only necessary address details visible to authorized staff. A failed network response during send leads to status lookup using the existing request information. An unresolved provider result has contextual next steps and a reconciliation status, without a new-send shortcut. Explicit resend remains a separate authorized operation after a resolved outcome with a reason.

## States and recovery

| Stage | States and cues | Safe recovery |
| --- | --- | --- |
| Configuration | Loading skeleton with accessible status; empty setup points to field selection; inline validation for missing/ambiguous assignments, with no eligible preview. Saved confirmation names the version. | Preserve unsaved input on transient failure. On a stale conflict show latest active version and let the user compare or reapply edits. |
| Preview | Loading keeps labels stable. Empty preview specifies the period and reason. Distinguish incomplete board data, invalid selector and stale preview from a complete result. | Retry a read or choose a valid selector; changed data requires an explicit new preview. No report created here. |
| Generation | Pending/running shows request state; success names revision; failed generation exposes a safe message; fallback is labelled and remains under review. | Reload by request ID. Retry a failed generation only through the defined request/retry path. Preserve the previous draft for review. |
| Evidence and approval | Show missing evidence, unsupported statements and unresolved structural checks in text. Invalid or unreviewed output blocks approval. Approved success confirms exact revision; stale approval redirects to review. | Correct or omit unsupported claims, save a new revision and review again. Source-access denial leaves a claim unresolved when evidence cannot be checked. |
| Delivery | Show requested, processing, acceptance pending confirmation, delivered, definite failure, or outcome unknown. Empty status guides eligible reviewers to approve first. | Refresh the existing claim. Unknown allows reconciliation, not resubmission. Retry a confirmed safe failure only through the existing claim. An authorized deliberate resend requires explicit confirmation. |
| Access denied | No client details, counts, evidence links or recipient metadata are revealed. Distinguish session expiry from permitted role guidance where disclosure is safe. | Sign in again or return to an authorized agency page. Do not restore private data from an unauthorized previous response. |

## Accessibility and review plan

Use semantic headings, visible labels, keyboard reachability, 44 px touch targets as a design target, visible focus, and status text that does not rely on color. Announce loading and outcomes through a status region. Put error feedback next to inputs and keep focus clear of sticky action bars. Use dialogs only for deliberate confirmation, with a visible cancel action and focus restoration. Check zoom, text wrapping and reduced motion. At mobile size, stack the evidence under its claim and keep the active revision visible near the primary action.

Proposed review uses one 1440 px desktop and one 390 px mobile walkthrough, plus a narrow/zoom keyboard check. Cover valid and missing assignments, an incorrect claim with a resolved reference, a stale edit and an uncertain simulated send. Confirm terminology, reviewer authority and the disclosure model with the team before implementation. These wireframes have not been usability-tested. [Validation plan](validation-strategy.md) · [Proposed contract](api-contracts-design.md)

## Phase 2F.2 · Evidence review and exact approval

DP-08 implements the manager interface for CP2-05. From a client's reporting settings, ask for a task preview and open the review for the exact UTC window shown there. The workspace uses the persisted current review target, when available. Predecessor links use revision IDs returned by the authorized read and open in the same scoped window. The desktop layout puts claims and evidence beside the recipient projection. Mobile uses the same content in one column, with keyboard-accessible evidence disclosures and individually labelled checks. [CP2-05](prd.md#cp2-05--review-correct-and-approve-an-exact-revision) · [DP-08](initial-backlog.md) · [ADR-04 and ADR-05](architecture-decisions.md)

The reviewer uses the frozen evidence titles and recorded status. Opening evidence leaves the human check clear. The reviewer can explicitly mark an unsupported claim and leave it unapproved while correcting or removing it. The editor supports text, removal, and evidence references from that exact snapshot, within the pinned section order. A successful correction loads the committed revision and clears the factual, content and recipient confirmations even when the new digest matches the old one. Empty content and diagnostic attempts have explicit states. The approval controls use server eligibility and require every ordered claim ID, the displayed content and the exact e-mail destination. The recipient panel renders the persisted projection as text. Evidence and operational provenance stay in the reviewer view.

The workspace serializes reads and writes. Scope navigation aborts in-flight reads and prevents obsolete replies from updating another client. Failed authorization removes private data and in-memory edits. Conflicts prompt a fresh read and keep unsaved text available for deliberate comparison when access still holds. An uncertain write is followed by an authorized status read before further mutations. The UI confirms approval once the effective approval is present for the expected binding. Temporary review choices are held in memory.

The Next.js request boundary verifies the Supabase session and resolves the client through user-scoped RLS. It forwards only the authenticated token and bounded contract fields to the isolated DP-07 handler. The server requires a loopback Supabase environment and a configured loopback reviewer port. The production-facing route reports the unavailable state when that isolation is absent. Responses use private no-store caching and safe Portuguese errors. The service key stays with the isolated Deno handler.

The PR starts at the DP-07B head `4440351c8c2a5c2e6eb2f8e2a950eab8830e02a5`. GitHub allows squash and rebase and disables merge commits. Squash can leave the original PR head outside Main ancestry, while rebase can rewrite commit IDs. A later integration phase must reconcile the full stack before relying on dependent PR diffs, reviews, migration order or deployment checks.

An independent teammate can test the mobile keyboard path, review Portuguese accessibility labels or judge a factual claim against its frozen evidence. Product decisions about the review rubric and recipients remain pending, as do the academic and pilot validations. DP-09 packaging and the DP-12/DP-13 frozen delivery and reconciliation contracts remain separate work.

The desktop and mobile captures show the running interface with explicitly labelled synthetic records. The viewport widths are 1440 px and 390 px. The browser checks use the real Next.js application and an HTTP substitute for the backend. [Desktop capture](evidence/dp08-desktop.png) · [Mobile capture](evidence/dp08-mobile.png) · [Browser scenarios](../../tests/e2e/report-review.spec.ts)

All 28 Playwright cases passed, including 10 reviewer cases across both layouts and the existing dashboard, settings and Project 1 regressions. The reviewer cases exercised keyboard disclosure, inert markup, scoped navigation, exact confirmations, recipient and configuration conflicts, identical-text correction, unsaved corrections, empty content, delayed reads and simulated uncertain writes. The local Node checks, TypeScript, ESLint, production build and documentation checks passed.

A separate disposable Supabase matrix passed at `38278bff7f7a3e1990462ada14a3187927b3efd7`. The real Next.js request boundary used SSR Auth and scoped PostgREST against the real Deno handler for authorized reads, correction and approval. The integration also verified anonymous and cross-agency denials and started a separate Next.js instance with the isolated runtime disabled. Clean replay and both upgrade regressions passed, alongside the existing correction and approval transactions. The manual security review covered authorization, payload bounds, output allowlists, state invalidation, no-store responses and production gating. Codex Security could not start because the Windows Python launcher did not find Python. [Disposable integration results](https://github.com/cabrito33/ClientPulse-AI/actions/runs/49782631005) · [Next.js integration fixture](../../tests/fixtures/report-review-stack.mjs)
