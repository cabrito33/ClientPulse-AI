# Impact/Effort Matrix

Phase 1B proposal for team review. The [PRD stories](prd.md#proposed-user-stories) define the work. Scores reflect the recommended one-board, two-client weekly pilot and the existing [Project 1 evidence](../FINAL_AUDIT.md). They are relative estimates, with no measured effort, time commitments or approved release decisions implied.

## Scoring method

Rate each component from 1 to 5. Values 2 and 4 indicate intermediate judgments.

| Component | 1 | 3 | 5 |
| --- | --- | --- | --- |
| U · User value | Peripheral benefit | Useful in a recurring workflow | Essential to preparing or trusting a client report |
| A · Academic and technical value | Minor extension of proven behavior | Exercises a distinct design or validation concern | Central to demonstrating new complexity, rigorous evaluation or a required academic outcome |
| R · Risk reduction | Little effect on material risk | Addresses a known quality or operational risk | Prevents a material disclosure, unverified claim or duplicate delivery |
| B · Build effort | Localized change with straightforward reuse | Several components or a bounded contract change | Cross-cutting persistence, concurrency or provider integration work |
| T · Testing effort | Focused fixtures or checks | Multiple test layers or backward compatibility cases | Coordinated isolation, failure recovery or cross-provider validation |
| D · Dependencies and uncertainty | Stable inputs and few dependencies | Known cross-component dependencies | Unproven assumptions or external access and integration dependencies |

**Impact** = round(0.50 × U + 0.25 × A + 0.25 × R). **Effort** = round(0.50 × B + 0.30 × T + 0.20 × D). Round halves up. High means 4–5 and low means 1–3 on either axis. Effort confidence is **High** for understood paths and stable assumptions, **Medium** where some integration or scope questions remain, and **Low** where pilot data, permissions, policy or provider behavior could materially change the estimate.

## Quadrant matrix

| Impact ↓ / Effort → | Low effort · 1–3 | High effort · 4–5 |
| --- | --- | --- |
| **High impact · 4–5** | **Quick Wins** · CP2-03, CP2-06, CP2-12 | **Major Projects** · CP2-01, CP2-02, CP2-04, CP2-05, CP2-07, CP2-08, CP2-10, CP2-14, CP2-16 |
| **Low impact · 1–3** | **Fill-ins** · CP2-09 | **Low-priority investments** · CP2-11, CP2-13, CP2-15 |

## Story assessments

Component tuples follow the scoring order above. Dependencies summarize the existing PRD. Operational release conditions are specified in [MoSCoW](moscow-prioritization.md#conditional-release-gates).

| Story | Feature | U/A/R | Impact | B/T/D | Effort | Quadrant | Justification | Dependencies | Confidence |
| --- | --- | --- | ---: | --- | ---: | --- | --- | --- | --- |
| CP2-01 | Versioned report configurations | 5/4/3 | 4 | 4/4/3 | 4 | Major Projects | Reuse removes repeat setup. Versioning and rendering existing clients require compatibility checks. | Client and renderer contracts | Medium |
| CP2-02 | Client-specific task filtering | 5/5/5 | 5 | 4/5/4 | 4 | Major Projects | Core shared-board safeguard. Two-client fixtures and consistent selection across entry points drive effort. | CP2-01, CP2-07, stable GitHub metadata and connector field support | Low |
| CP2-03 | Configuration and task preview | 4/3/4 | 4 | 3/3/2 | 3 | Quick Wins | Reuses eligible tasks and configuration rules to detect mistakes before generation. Includes UI and no-write checks. | CP2-01, CP2-02 | Medium |
| CP2-04 | Claim-level evidence | 5/5/5 | 5 | 4/5/4 | 4 | Major Projects | Central to verifiability. Reference validation, provenance and human evaluation require different checks. | CP2-02, approved evidence schema | Low |
| CP2-05 | Exact revision approval | 5/4/5 | 5 | 4/4/4 | 4 | Major Projects | Protects the integrity of what is approved and sent, including edit and fallback cases. | CP2-01, CP2-04 | Medium |
| CP2-06 | Reusable reporting Skill | 4/5/3 | 4 | 3/3/3 | 3 | Quick Wins | A bounded contract and synthetic fixtures deliver academic evidence once upstream contracts settle. | CP2-01, CP2-02 and CP2-04 contracts | Medium |
| CP2-07 | Tenant integrity | 5/5/5 | 5 | 4/5/5 | 5 | Major Projects | Ownership failures can expose client data. Existing records, constraints, role tests and compatibility require coordinated work. | Isolated Supabase/PostgreSQL and schema review | Low |
| CP2-08 | Idempotent delivery | 5/5/5 | 5 | 5/5/4 | 5 | Major Projects | Once-only logical claims and safe recovery need concurrency, timeout and ambiguous-outcome tests. | CP2-05, CP2-07, provider simulator | Low |
| CP2-09 | Account verification and recovery | 3/3/4 | 3 | 3/3/4 | 3 | Fill-ins | Reuse existing Auth for an important account path. Environment policy can promote it to a release gate. | Auth delivery configuration, approved redirects, isolated inbox | Medium |
| CP2-10 | Secure portal link lifecycle | 4/4/5 | 4 | 4/5/4 | 4 | Major Projects | Portal access depends on revocation and expiry working across old links, rotation and sending. | CP2-07, portal compatibility review | Low |
| CP2-11 | Additional reporting frequencies | 2/3/2 | 2 | 4/4/4 | 4 | Low-priority investments | Weekly cadence answers the initial product question. More frequencies add calendar and duplicate-run cases. | CP2-01, CP2-08, cadence and time-zone policy | Medium |
| CP2-12 | Complete portal history and progress | 4/3/3 | 4 | 3/3/3 | 3 | Quick Wins | Uses stored reports and existing charts. The portal authorization gate precedes broader access. | CP2-07, CP2-10, UX review | Medium |
| CP2-13 | Client feedback and clarification requests | 3/3/3 | 3 | 4/4/4 | 4 | Low-priority investments | The pilot can gather manual feedback. In-product writes need identity, authorization and retention decisions. | CP2-07, CP2-10, CP2-12, recipient identity model | Low |
| CP2-14 | Pilot measurement and validation | 5/5/4 | 5 | 4/4/5 | 4 | Major Projects | Tests the value proposition. Cohort definition, matched measurements, reviewers and two eligible windows add uncertainty. | CP2-04, CP2-05, consenting participants, CP2-07 and CP2-08 for live delivery | Low |
| CP2-15 | Verified sender domain | 3/2/4 | 3 | 3/4/4 | 4 | Low-priority investments | A readiness step for live delivery with the new sender. Lower incremental impact in a simulator. DNS approval and delivery evidence drive uncertainty. | CP2-08, provider/DNS access, owner approval | Low |
| CP2-16 | Tracking and dependency readiness | 4/4/5 | 4 | 4/5/5 | 5 | Major Projects | Tracking retirement and dependency changes reduce exposure and need compatibility checks plus separate reviewed PRs. | Maintainer and deployment-owner review | Low |

## Reading the results

Quick Wins still depend on upstream contracts. In particular CP2-12 is a Should Have behind the portal gate, and CP2-03 and CP2-06 follow the requirements they exercise. CP2-10 is a conditional release gate because safe portal exposure is mandatory when the chosen pilot uses it. CP2-09 and CP2-15 can also become gates based on pilot policy and environment. These decisions are governed by scope and safety rather than the quadrant alone.

Rescore the rows once team capacity, board metadata, evidence design, test environment and pilot permissions are known. Compare with the [PRD](prd.md) and [MoSCoW trade-offs](moscow-prioritization.md) before committing capacity.
