# API contracts design

Proposed versioned contracts for review. Operation names describe logical server operations, not published URLs. The Next.js Server Actions remain the UI entry point and pass authorized context to the reporting Edge boundary. Use existing sessions and PostgreSQL transactions. The [Project 1 API reference](../API.md) remains authoritative for existing clients.

## Trust and request rules

- Authenticate the user at the Edge boundary, resolve agency and enforce client/role authorization server-side. Do not accept agency membership, reviewer identity, evidence content or destination address as caller assertions. Use user-scoped access where practical. Narrow privileged transactions require explicit scope checks and restricted grants. Scheduler authentication is separate and can generate a draft or drain claims under its own assigned authority. It cannot grant human approval.
- Validate identifiers, schemas, text length, section types and supported configurations before use. Treat task data, generated text and user edits as untrusted. Execute no content as instructions or scripts. Return structured error codes and a safe correlation ID; keep provider responses, tokens and raw text out of diagnostic fields.
- Use server-computed half-open reporting windows and a pinned configuration revision, with current activation and version conflict checks for new requests. Protect scoped responses from shared caching. Legacy contracts stay in place for non-enrolled clients. Enrolled legacy writes must deny or route through the new checks.

## Proposed operations

| Operation and caller | Request | Result and invariants |
| --- | --- | --- |
| `listAssignmentOptions` · manager | `clientId`, selected board ID | Authorized and sanitized options for the supported selector type. Board association and integration must belong to this client/agency. An unsupported or incomplete board response is an explicit error. |
| `activateConfiguration` · manager | `clientId`, `expectedActiveVersionId`, approved template version ID, selector and presentation settings | New immutable version and active pointer. Reject incompatible assignments and stale writes. This operation updates configuration only. |
| `previewSelection` · manager | `clientId`, `configVersionId`, supported window reference | Effective settings, window bounds, selection summary, eligible subset, exclusion counts by reason and `previewFingerprint`. Read-only against PostgreSQL and GitHub. No persisted preview, draft, queue row, model call, recipient lookup or send. Excluded task content is omitted. |
| `requestDraft` · manager | `clientId`, `configVersionId`, window, `previewFingerprint`, `requestId` | `requestId`, `state` and optional revision ID. Resolve selection again before model access. If board content changes, request a new preview. Same request key with matching input returns its progress/result. An intentional new generation uses a new request key and cannot silently supersede a reviewed revision. |
| `requestScheduledDraft` · scheduler | Server-resolved client, active configuration and due window | Same selection and draft pipeline, with a stable scheduler request identity for the same client/window. No human preview input and no automatic send for enrolled clients. Keep one due-window owner. |
| `readDraft` / `readDraftRequest` · authorized manager | `clientId` and scoped revision or request ID | Request state or authorized reviewer projection with candidate text, bounded evidence, provenance, structural checks and review status. Distinguish `queued`, `running`, `reviewable`, `needs_review` and `failed`. New drafts remain unapproved. |
| `saveRevision` · reviewer | Window identity, `expectedRevisionId`, bounded edited client-facing fields and permitted evidence references | New immutable revision after rechecking scope and evidence. A refreshed version invalidates the previous effective approval. Conflict errors preserve the client's unsaved edits for deliberate reconciliation. |
| `approveRevision` · reviewer | `clientId`, `expectedRevisionId`, presented `renderDigest`, and explicit confirmation of reviewed claims and displayed recipient intent | Approval ID, revision and server timestamp. Transaction verifies current revision, actor, rendering and required validation/human review indicators. A repeated identical approval can return the existing valid approval. No provider call. |
| `requestDelivery` · authorized sender | `clientId`, window, `approvalId`, approved revision ID, channel | Claim ID, effective revision and state. Resolve intended recipient from authorized configuration and compare against approved intent. A changed destination requires renewed review. Logical slot checks and immutable bindings prevent another ordinary dispatch. No caller-supplied recipient address. |
| `readDelivery` / `requestReconciliation` · authorized manager or operator | Scoped claim ID and permitted action; reconciliation requires an operational reason | Status, last update and allowed next actions. Reconciliation checks trusted provider state. Unknown does not enable a new send. A deliberate resend is distinct, permissioned and audited, with resolved previous outcome, approved content and recipient binding. |

Asynchronous states describe durable status, not a new job service. Keep interactive work bounded and reuse the existing scheduler where needed. Return completion immediately when it finishes within approved bounds, or a request resource that can be read later. The error and state semantics remain the same for desktop and mobile.

### Selection and version contract

Proposed pilot selector is one GitHub project single-select assignment field with a verified stable field ID and an option ID assigned uniquely to that client in the board's pilot mapping. Reject unsupported item types and incompatible configurations explicitly. Confirm a fixed, narrowly allowlisted query for those identifiers and validate metadata and activity-date semantics against the real connector before approving this choice. Preserve existing status mapping as a separate concern. A complete retrieval can contain individual unassigned or ambiguous items, excluded with reason counts. An incomplete traversal or unusable selector invalidates the entire result.

Build the preview fingerprint on the server from the authenticated scope, board, active configuration, canonical window, selector and eligibility policy version, and ordered/minimized eligible evidence plus coverage metadata. Return it alongside the scoped preview. On generation, recompute using a fresh read and compare before consuming it. It is a stale-data detector, not authorization or a GitHub transaction snapshot. Reject mismatch and avoid merging two different dataset revisions. Freeze the resulting evidence snapshot for the generated revision.

### Validated evidence and delivery projections

| Contract | Illustrative fields | Authority |
| --- | --- | --- |
| Model input | Reporting window, locale/tone, bounded section types, eligible entries `{ evidenceId, conciseTitle, status, permittedFacts }` | Authority stays in the server selector. No external API tools, credentials, recipient addresses, agency identifiers, raw prompts in logs or internal URLs. |
| Model candidate | `{ sections: [{ type, claims: [{ text, evidenceIds }] }] }` | Untrusted. Reject unknown, missing, wrongly scoped or inconsistent references and unsupported shape. Model-supplied source identities are never authoritative. |
| Validation and provenance | `{ configVersionId, policyVersion, promptVersion, modelId, evidenceDigest, fallback, referenceStatus, diagnosticCodes }` | Filled by server/adapter. Structural pass means references resolve within scope. The reviewer determines semantic support. |
| Reviewer projection | Exact revision, client-facing render, evidence index, review outcomes, safe diagnostics and current delivery state | Agency-scoped and role-checked. Keep GitHub links optional and safely rendered. |
| Recipient projection | Frozen subject, introduction if supported, confirmed sections and approved delivery metadata | Render only the approved recipient-safe projection. No evidence excerpts, private GitHub links, processing diagnostics or platform secrets. The isolated path omits live portal URLs. |

### Error and status semantics

| Condition | Suggested response | User action |
| --- | --- | --- |
| Missing/expired authentication or denied role | `401 UNAUTHENTICATED` or `403 FORBIDDEN`. Return a consistent `404 NOT_FOUND` for inaccessible records where revealing existence is unsafe. | Sign in or contact the agency admin. |
| Unsupported or incomplete data | `422 SELECTOR_INVALID`, `422 WINDOW_INVALID`, or unavailable/retryable upstream error for incomplete reads | Fix configuration or retry preview. No draft or model call created by an invalid result. |
| Changed configuration, data, revision or request key binding | `409 PREVIEW_STALE`, `409 REVISION_STALE`, `409 CONFIG_STALE`, or `409 REQUEST_CONFLICT` | Refresh the appropriate state and review before repeating. |
| Invalid generated output or fallback | Durable draft result `needs_review` with diagnostics, or `failed` when no safe draft can be shown | Inspect evidence, correct/regenerate. Approval disabled until required checks pass. |
| Accepted work begins asynchronously | `202` with request/claim ID and status | Refresh boundedly or leave and return. Do not repeat the action with a new key to check progress. |
| Provider accepts, no receipt yet | Delivery `accepted` | Show acceptance, with delivery confirmation pending. |
| Lost response or unclear provider outcome | Delivery `unknown` | Reconcile first. No automatic replay beyond the verified safe window. |

The approved webhook contract, if selected for pilot delivery, must verify provider origin and freshness, deduplicate by external event identity, correlate only to the scoped attempt, and prevent state regression. Existing open events are separate from delivery evidence. [Delivery design](data-model-design.md#delivery-and-reconciliation) · [UX states](ux-design.md#states-and-recovery)
