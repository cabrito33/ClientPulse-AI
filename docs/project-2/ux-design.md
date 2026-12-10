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
