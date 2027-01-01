# Independent Validation Report — Reporting Skill (DP-09 / Issue #92)

This report records an independent synthetic validation of the reusable ClientPulse AI 2.0 reporting Skill packaged in [SKILL.md](../../skills/clientpulse-reporting/SKILL.md) and documented in [contract.md](../../skills/clientpulse-reporting/references/contract.md).

All runs used bundled synthetic fixtures and in-memory stub providers only. No real AI providers, customer data, production credentials, databases, or email dispatches were used.

## 1. Metadata and Environment

| Field | Value |
|---|---|
| Repository | `cabrito33/ClientPulse-AI` |
| Task / Issue | DP-09 / [Issue #92](https://github.com/cabrito33/ClientPulse-AI/issues/92) (CP2-06) |
| Base PR / branch | [PR #85](https://github.com/cabrito33/ClientPulse-AI/pull/85) / `docs/cp2-06-reporting-skill` |
| Analyzed commit | `86ffbba579642a343595c6bdc4bd63b030907e5d` |
| Validation branch | `test/cp2-06-independent-skill-validation` |
| Reviewer GitHub account | `joaosarreira` |
| Execution timestamp (UTC) | `Fri Jan  1 08:20:26 PM UTC 2027` |
| OS / kernel | `Linux 6.18.65 x86_64` |
| Node.js runtime | `v24.24.0` (installed via `nvm` for this run) |
| npm version | `11.21.3` |
| Application dependencies | None installed (no `node_modules`) |

## 2. Commands Executed and Baseline Results

All required commands were executed against commit `86ffbba579642a343595c6bdc4bd63b030907e5d` from the repository root using Node.js `v24.24.0`. Every command exited with status `0`.

| Command | Exit | Key observed outcome |
|---|---|---|
| `npm run test:skill` | `0` | 30 tests, 30 passed, 0 failed, 0 skipped, 0 cancelled, 0 todo (`duration_ms 335.60733`) |
| `npm run skill:report -- valid-a provider-a` | `0` | `requires_semantic_review`, `actualModel: "fixture/actual-provider-a"`, `diagnostics: []` |
| `npm run skill:report -- valid-a provider-b` | `0` | `requires_semantic_review`, `actualModel: "fixture/actual-provider-b"`, `diagnostics: []` |
| `npm run skill:report -- incomplete` | `0` | `selection_invalid`, `selection.reason: "incomplete_retrieval"`, no draft or provider output |
| `npm run skill:report -- foreign-reference` | `0` | `fallback_requires_review`, `providerOutcome: "invalid_candidate"`, `diagnostics: ["unknown_evidence"]` |

Two additional factual-rubric CLI commands were executed to inspect the generated drafts directly:

| Command | Exit | Key observed outcome |
|---|---|---|
| `npm run skill:report -- unsupported-metric` | `0` | `requires_semantic_review` with claim `"A atualização reduziu os incidentes em 80%."` citing `["task-2"]` |
| `npm run skill:report -- insufficient-evidence` | `0` | `requires_semantic_review` with claim `"A equipa aceitou formalmente o resultado da atualização."` citing `["task-2"]` |

Note: Node.js emitted `[MODULE_TYPELESS_PACKAGE_JSON]` on every run because `package.json` omits `"type": "module"` while importing TypeScript modules via `--experimental-strip-types`. This warning is non-fatal and did not affect test outcomes.

## 3. Provider Comparison (`valid-a`: `provider-a` vs `provider-b`)

Both runs produced byte-identical selection metadata, evidence arrays, fingerprints, prompt versions, and policy versions. Only wording and provider/model provenance differed:

| Field | `provider-a` | `provider-b` |
|---|---|---|
| `status` | `requires_semantic_review` | `requires_semantic_review` |
| `providerOutcome` | `requires_semantic_review` | `requires_semantic_review` |
| `requiresSemanticReview` | `true` | `true` |
| `configVersionId` | `53000000-0000-4000-8000-000000000001` | `53000000-0000-4000-8000-000000000001` |
| `templateVersionId` | `53000000-0000-4000-8000-000000000003` | `53000000-0000-4000-8000-000000000003` |
| `window` | `2026-12-07T09:00:00.000Z` to `2026-12-14T09:00:00.000Z` | `2026-12-07T09:00:00.000Z` to `2026-12-14T09:00:00.000Z` |
| `presentation` | `pt`, `formal`, `brief`, `["done","blockers","next_steps"]` | `pt`, `formal`, `brief`, `["done","blockers","next_steps"]` |
| `selection.evidence` | `task-1` (blocked: `Rever a lista de exemplos`), `task-2` (done: `Atualizar o índice de exemplos`) | Identical |
| `previewFingerprint` | `v1.a05f68148b88742593c7850a1a10c314d74629fd98a99a1eb5533f1348781571` | Identical |
| `eligibilityPolicyVersion` | `cp2-eligibility-v1` | `cp2-eligibility-v1` |
| `validationPolicyVersion` | `cp2-claims-pg-v1` | `cp2-claims-pg-v1` |
| `provenance.promptVersion` | `cp2-p1.a7a1bda2e0dd62b5ba5aba73771208c3b5f814652fcefbaf` | Identical |
| `provenance.actualModel` | `fixture/actual-provider-a` | `fixture/actual-provider-b` |
| `provenance.fallbackReason` | `null` | `null` |
| `draft.sections[done]` | `"O quadro assinala a conclusão da tarefa «Atualizar o índice de exemplos»."` (`["task-2"]`) | `"Consta como concluída no quadro a tarefa «Atualizar o índice de exemplos»."` (`["task-2"]`) |
| `draft.sections[blockers]` | `"O quadro assinala um bloqueio na tarefa «Rever a lista de exemplos»."` (`["task-1"]`) | `"Consta como bloqueada no quadro a tarefa «Rever a lista de exemplos»."` (`["task-1"]`) |
| `draft.sections[next_steps]` | `[]` | `[]` |

## 4. Evidence Consistency and Cross-Client Rejection

- **Local evidence numbering and isolation:** For Client A (`valid-a`), `task-1` maps to `Rever a lista de exemplos` (`blocked`) and `task-2` maps to `Atualizar o índice de exemplos` (`done`), excluding Client B's `Check the sample navigation`. For Client B (`foreign-reference` input), only `task-1` (`Check the sample navigation`, `done`) is eligible, with a distinct fingerprint (`v1.516589f709c48e5595bd2cd2b17f6b523081b8d98154dcbc77f8ef148b4eda76`).
- **Incomplete retrieval gate:** `incomplete` stops at `selection_invalid` (`incomplete_retrieval`) before any projection or provider call.
- **Cross-snapshot reference rejection:** In `foreign-reference`, Client B's stub returns `evidenceIds: ["task-2"]` (which belongs only to Client A's projection). Structural validation rejects the candidate with `providerOutcome: "invalid_candidate"` and `provenance.diagnostics: ["unknown_evidence"]`. `generateProvenance` substitutes the deterministic English fallback (`"Task marked as complete on the board: «Check the sample navigation»."` citing `["task-1"]`) with `status: "fallback_requires_review"` and `fallbackReason: "invalid_candidate"`.
- **Source identity redaction:** Raw source identifiers (`item-south`, `item-mid`, `item-north`), agency/client/board IDs, and selector options are excluded from provider inputs and outputs.

## 5. Independent Evaluation of Factual Rubric Examples

The three proposed labels in `semanticExamples` ([scenarios.mjs](../../skills/clientpulse-reporting/fixtures/scenarios.mjs)) were checked against the frozen evidence (`task-2`: title `"Atualizar o índice de exemplos"`, status `"done"`):

| Scenario | Draft claim (section `done`, citing `task-2`) | Proposed label | Independent assessment |
|---|---|---|---|
| `valid-a` | `"O quadro assinala a conclusão da tarefa «Atualizar o índice de exemplos»."` | `supported` | **Agree.** Faithfully attributes completion to the board record without inventing metrics, dates, or approvals. |
| `unsupported-metric` | `"A atualização reduziu os incidentes em 80%."` | `unsupported` | **Agree.** The evidence contains only a title and status; no incident metric exists. Structural validation returns `requires_semantic_review`, confirming semantic review is necessary. |
| `insufficient-evidence` | `"A equipa aceitou formalmente o resultado da atualização."` | `insufficient_evidence` | **Agree.** A `done` status does not prove formal acceptance. Structural validation returns `requires_semantic_review`, keeping final approval human-gated. |

No disagreement with the proposed rubric labels was found on these three synthetic examples.

## 6. Findings, Limitations, and Additional Test Scenarios

### Real gaps and defects identified

1. **UTF-16 surrogate-pair truncation defect (reproduced):** [client-eligibility.ts](../../supabase/functions/_shared/client-eligibility.ts) truncates titles with `.slice(0, 160)`. When a valid Unicode emoji/surrogate pair straddles index 159–160 (for example, `"a".repeat(159) + "😀"`), truncation leaves a lone high surrogate (`\uD83D`). [candidate-provenance.ts](../../supabase/functions/_shared/candidate-provenance.ts) (`compatibleText`) then rejects the entire selection with `evidence_not_persistable`, blocking the provider call even though the source title was valid Unicode. Existing provenance tests checked `"📦".repeat(80)` (160 units) and `"📦".repeat(81)` (162 units), neither of which splits a surrogate pair during selection.
2. **Inherent local-ID collision limitation (reproduced):** Because evidence IDs are report-local (`task-1`, `task-2`, ...), structural validation rejects `task-2` on Client B (`foreign-reference`) only because Client B has a single item. If Client A's provider cites `"task-1"` while fabricating wording about Client B's task, structural validation returns `requires_semantic_review` with `diagnostics: []`. Semantic review remains mandatory to catch content-to-evidence mismatches.
3. **Diagnostic collapsing for malformed provider envelopes (observed):** In `generateProvenance`, `readProviderOutcome`'s `"malformed_response"` reason (for example, an `actualModel` containing spaces) is collapsed into `diagnostics: ["provider_failed"]`, making it harder to distinguish adapter contract bugs from upstream runtime failures.
4. **Missing standalone Skill regression coverage (addressed below):** The bundled Skill test suite did not directly exercise raw source-ID citations (`invalid_evidence_id`), URL claims (`invalid_schema`), malformed provider envelopes, `AbortSignal` delivery, URL-only title redaction (`"[title withheld]"`), surrogate-pair truncation, or colliding local IDs.
5. **Other minor observations / limitations:**
   - Node.js prints `[MODULE_TYPELESS_PACKAGE_JSON]` on every CLI/test invocation due to missing `"type": "module"` in `package.json`.
   - `evaluate.mjs` always constructs a synthetic provider stub even for `incomplete` and `empty`, though `evaluateReport` correctly avoids calling it.
   - Because `compatibleText` rejects lone surrogates and URLs in `buildFallback`, a valid task whose truncated title contains a lone surrogate receives no draft at all rather than a redacted fallback.
   - The standalone Skill does not measure semantic precision/recall on real prompts, multi-item cross-section mismatches (for example, citing a `done` task inside `blockers`), or live GitHub/database authorization, which remain scoped to DP-12, DP-13, DP-20, and DP-21.

### Useful additional test scenarios for future work

- Fix `selectClientItems` to truncate titles on Unicode code-point boundaries (avoiding split surrogate pairs), then flip the new regression assertion from `evidence_not_persistable` to `requires_semantic_review`.
- Separate `malformed_response` from `provider_failed` in provenance diagnostics (if desired by observability/DP-13 contracts).
- Add a fixture where a `done` task is cited inside the `blockers` section (wrong-section semantic mismatch) for human-rubric calibration in DP-20/DP-21.
- Add multi-task `valid-b` provider substitution tests and `incompatible_mappings` / `scope_mismatch` tests at the `evaluateReport` boundary.
- Verify offline Deno execution in CI alongside Node.js 24.

## 7. Regression Tests Added

Four targeted regression tests were added to [reporting-skill.test.mjs](../../skills/clientpulse-reporting/tests/reporting-skill.test.mjs) without altering production code under `supabase/functions/_shared/` or existing CLI scenarios:

1. `cross-client raw source IDs, URL claims and malformed provider envelopes trigger safe fallback` — asserts `invalid_evidence_id` fallback on raw source ID `"item-north"` (with no leak of source ID or foreign title), `invalid_schema` fallback on a URL claim, `provider_failure` fallback with `actualModel: null` on a malformed envelope, and `AbortSignal` delivery to `submit`.
2. `URL-only titles are redacted and excluded item titles do not reach the provider` — asserts URL-only titles become `"[title withheld]"` and excluded Client B titles do not appear in provider input.
3. `a surrogate pair split at the 160-unit title cap triggers evidence_not_persistable` — pins the reproduced UTF-16 truncation defect without invoking the provider.
4. `a colliding report-local evidence ID still passes structural checks and requires semantic review` — pins the structural validation boundary when a mismatched claim cites an existing local ID.

### Post-addition verification

`npm run test:skill` was re-run on Node.js `v24.24.0` after adding the four regression tests:

- **Result:** Exit `0` — 34 tests, 34 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo (`duration_ms 179.322556`).
