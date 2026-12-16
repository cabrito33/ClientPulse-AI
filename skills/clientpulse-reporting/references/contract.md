# Reporting Skill contract

This checkout-local Skill implements the reproducible synthetic portion of CP2-06 and DP-09. It reuses the Project 2 reporting functions. The application still establishes its own authenticated tenant context, board retrieval coverage, expected current revision and persistence transaction. [CP2-06](../../../docs/project-2/prd.md#cp2-06--run-the-reporting-skill-on-synthetic-data) · [DP-09](../../../docs/project-2/initial-backlog.md) · [ADR-04](../../../docs/project-2/architecture-decisions.md)

## Input and trust

The [synthetic fixture catalogue](../fixtures/scenarios.mjs) contains executable input examples. `evaluateReport(input, provider)` expects JSON-shaped fixture data. The CLI accepts only listed fixture and provider names and accepts no file paths or URLs.

| Field | Contract |
|---|---|
| `configVersionId`, `templateVersionId` | Exact synthetic configuration and template revision UUIDs. |
| `presentation` | Ordered unique `done`, `blockers` and `next_steps` sections, configured `pt` or `en` language, supported tone and detail. |
| `selection.scope`, `selection.selector`, `statusFieldId` | Synthetic agency, client and board namespace. Use stable selector-field and option IDs and an independent status field. |
| `selection.window` | UTC epoch milliseconds. The window is half-open, spans 168 hours and ends on a UTC hour. Output uses canonical UTC strings. |
| `selection.activeMappings` | Trusted current mappings for the same agency, board and selector field, including the requested client. |
| `selection.snapshot` | Normalized fields and tasks with types, statuses, activity instants and assignment entries. The scenario explicitly sets `complete`. |
| Policy versions | `cp2-eligibility-v1` and `cp2-claims-pg-v1`. |

The fixture author stipulates synthetic scope, policy and the snapshot's completeness. A true completeness flag is an assumption of that fixture. Live completeness and authorization must come from the trusted application retriever and agency context. The evaluator checks the fixture shape and limits before selection. The fixture cap is 1,000 items, 100 mappings, 32 fields, 100 options per field, 32 assignments per item and 2,048 UTF-16 code units per raw title. The shared policy applies its own tighter title, evidence and claim limits.

`selectClientItems` handles wrong scope, selector and mapping inconsistencies, incomplete retrieval, missing and ambiguous assignments, supported source types, and the half-open window. A separate shared projection reuses its stable source ordering to number minimized evidence. Only each eligible title, status and report-local ID reaches the provider. A source identity appears only within the internal fingerprint input. [Shared eligibility](../../../supabase/functions/_shared/client-eligibility.ts) · [Shared projection](../../../supabase/functions/_shared/report-selection.ts)

## Output and provider substitution

| Result | Meaning |
|---|---|
| `invalid_request` | Invalid fixture shape, bindings or policy identifier. The evaluation stops before selection or provider access. |
| `selection_invalid` | The shared selector rejected the snapshot and returns a bounded reason. Provider access stops. |
| `empty` | A valid selection with zero evidence. Counts and scope metadata remain available. No provider runs. |
| `evidence_not_persistable` or `provider_configuration_invalid` | Evidence or adapter preflight prevented a provider call. |
| `requires_semantic_review` | A structurally valid original draft that requires human factual review. |
| `fallback_requires_review` | The provider failed or its original candidate was rejected. `providerOutcome`, diagnostics and `fallbackReason` identify the failure while `draft` contains the separate deterministic fallback. |
| `invalid_candidate` or `provider_failure` | The original provider attempt failed and no safe fallback was available. `draft` is null. |

Eligible results carry the exact preview window, pinned configuration and template, presentation, safe exclusion counts, minimized evidence and preview fingerprint. Provider results additionally carry the prompt version, validation policy, provider ID, nullable simulated actual model, bounded diagnostics and draft. The executed prompt version was `cp2-p1.a7a1bda2e0dd62b5ba5aba73771208c3b5f814652fcefbaf` in both provider runs. A requested model never supplies a missing actual model. The `previewFingerprint` binds selection in memory. Durable evidence digests, revision IDs and effective approvals are created by the application's restricted persistence and approval operations.

Run `npm run skill:report -- valid-a provider-b` to substitute the second [in-memory adapter](../fixtures/providers.mjs) on the same input. A teammate can supply an additional trusted stub to `evaluateReport` by implementing the existing `CandidateProvider` signature with a local ID, requested model and async `submit` returning the existing response or failure envelope. Keep provider metadata synthetic. The shared implementation still constructs the versioned prompt, handles the outcome, validates candidates and decides fallback. Use the two bundled providers for a repeatable comparison. [Shared provider execution and validation](../../../supabase/functions/_shared/candidate-provenance.ts)

## Fixture expectations and observed outcomes

The evaluation passed all 24 scenario comparisons and six additional contract checks on Node.js 24.20.0. The expected and observed statuses were identical in this run.

| Scenarios | Expected and observed disposition |
|---|---|
| `valid-a`, `valid-b`, `substituted-wording`, `missing-assignment`, `ambiguous-assignment`, `missing-model`, `injection-like-title`, `unsupported-metric`, `insufficient-evidence` | `requires_semantic_review`. A and B have separate evidence. Missing and ambiguous assignments are counted and excluded. An absent actual model stays null. Injection-like text remains task data. |
| `incomplete`, `invalid-selector` | `selection_invalid` with `incomplete_retrieval` or `invalid_selector_metadata`. Neither invokes an adapter. |
| `empty` | `empty` with two exclusions at the end bound and zero adapter calls. |
| `missing-reference`, `invented-reference`, `foreign-reference`, `section-order`, `unsupported-section`, `malformed`, `forged-authority`, `oversized` | The original candidate is invalid. The separate deterministic draft is `fallback_requires_review`. |
| `provider-failure`, `no-safe-fallback` | An exception yields `fallback_requires_review` when valid direct statuses support a fallback. With only in-progress evidence, `provider_failure` returns no draft. |
| `forged-fixture-authority`, `malformed-fixture` | `invalid_request` before selection or provider access. |

The suite also compares equivalent reordered fixtures, checks redaction and local evidence numbering, tests explicit provider substitution, rejects an invalid adapter and incompatible evidence, and verifies that the proposed semantic labels remain outside the output. [Executable assertions](../tests/reporting-skill.test.mjs)

The application still executes its trusted context check, expected-target read and immutable append. A comparison against the [corrected PR #84 baseline](https://github.com/cabrito33/ClientPulse-AI/commit/2de80199a49b2f5c6e4db87ddfddaa1ee54536ad) passed for seven synthetic handler cases, with equal preview fingerprints, provider inputs, responses, RPC order and persistence arguments. The existing generation and preview integration suite remained part of the regression checks. All 32 browser scenarios passed, including the four desktop and mobile cases that first reproduced the stale-approval fault and then verified its correction.

## Human review

The proposed rubric has three labelled examples, all with structurally valid evidence references. A status-attributed completion statement is supported by the fixture. The assertion of an 80% reduction is unsupported because the snapshot contains no metric. Formal acceptance is insufficiently evidenced by the recorded completed status. All three require semantic review. These examples give an independent reviewer a way to challenge the rubric. Formal Product approval and real pilot accuracy measurements remain pending. DP-20 and DP-21 own the measurement work.

## Privacy and reproduction

The normal commands in [SKILL.md](../SKILL.md) use the bundled local providers and need no application configuration. The 30 tests also passed from a fresh archive with no `node_modules` and under Deno 2.9.9 with networking denied.

```sh
deno test --no-config --no-lock --node-modules-dir=none --cached-only --deny-net skills/clientpulse-reporting/tests/reporting-skill.test.mjs
```

Keep all inputs synthetic and omit production identifiers, addresses, URLs, credentials and raw upstream responses. The manual security review covered the fixture and adapter allowlists, input limits, minimized evidence, local reference scope and diagnostics. The automated Codex Security diff could not start because the Windows Python launcher did not find Python. The application keeps its existing context, retrieval, generation fencing and approval gates. DP-12 remains responsible for a durable claim over the approved revision, recipient and payload. DP-13 owns provider correlation, retries and reconciliation. The pilot also depends on live metadata authorization, provider and data-handling decisions, and verified delivery and academic evidence.
