# DP-12 ordinary delivery claim

The database reserves one ordinary email delivery for each persisted reporting window. The window identifies the client and exact UTC period. Manual and scheduled requests share the same unique key on the window and channel, regardless of the requesting path or revision.

The service-only `claim_report_delivery` RPC locks the client, agency, assignment and window in the same order as approval. A manual request supplies the authenticated owner, session and the expected revision and approval IDs. The trusted scheduler supplies the agency, client and exact window. It uses the current owner's effective approval. Both paths use the approval projection under the locks, including its current recipient version, exact address, render digest and validation policy. The immutable claim references the scoped approval for those bindings and stores the approved recipient projection. The service caller receives the projection only when a new claim is committed.

A repeat for the same binding returns the original claim ID with `already_claimed`. A later revision or a different approval is rejected with `delivery_already_claimed`. A changed recipient before the first claim requires a new approval. Address changes after the claim leave its frozen binding intact. Browser roles cannot execute the RPC. The private table has RLS enabled and grants no direct application access.

The claim is consumed even if the caller loses its acknowledgement. Retry, provider reconciliation and explicit resends belong to DP-13. This database change leaves existing Project 1 reports, pending drafts and delivery logs in place. The scheduled job and real transport remain subject to the Project 2 release gates.

## DP-12 isolated delivery paths

The current isolated runtime builds on this contract through [persistent attempts and reconciliation](delivery-attempts.md#dp-13b1-isolated-runtime).

The [handler factory](../../supabase/functions/_shared/report-delivery.ts) provides a manual POST handler and a scheduled POST handler with an injected provider. The manual path verifies the Supabase session and authorized client before claiming the exact revision and approval. The scheduler requires its own secret and a trusted job's agency, client and exact window. Both pass the frozen payload to the adapter only when the RPC returns a newly committed claim. The adapter receives the stable claim ID and an abort signal. A lost provider acknowledgement leaves the claim consumed. Responses expose bounded status codes and claim IDs.

The factory has no deployed entrypoint. A future release needs an authorized transport and cutover that excludes legacy delivery for enrolled clients. The Project 1 dashboard and scheduler still use their current functions and tables.

## Verification

Run `bash supabase/tests/run-tenant-stack-validation.sh clean` on a disposable Linux Docker host with the project's pinned Supabase and Deno CLI versions. The runner compares approval data before and after the migration, verifies role privileges, holds the manual claim transaction open while the scheduled transaction waits, and checks the committed result and replay. It also approves a later revision of the same window and verifies that the original claim remains unique and immutable. The [GitHub workflow](../../.github/workflows/delivery-claim-validation.yml) exercises this case and the existing compatible and incompatible tenant upgrade fixtures.

The [simulator integration](../../supabase/tests/report_delivery_edge_integration.ts) uses real local Supabase Auth and PostgREST with an in-memory provider. It checks both paths as the first claimant, duplicate submissions during an active provider call, missing authorization or approval, invalid scope and a provider exception after acceptance becomes uncertain. A SQL assertion compares every simulated provider input with the stored claim and verifies the row count. The runner also compares the Project 1 tables before and after the simulation.
