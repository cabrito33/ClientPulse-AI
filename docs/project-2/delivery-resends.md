# DP-13B.2 deliberate report resends

## Policy

- The current agency owner authorizes a resend from a verified, non-anonymous session. The request names the original ordinary claim, carries a caller-generated request UUID, includes a trimmed reason of 10 to 500 UTF-8 bytes, and expressly confirms the current approval ID, revision ID, recipient binding and render digest.
- The latest ordinary attempt must have confirmed acceptance or permanent rejection, including through reconciliation. An earlier DP-12-only claim, a pending or ambiguous result, and a retryable failure leave the original ineligible.
- The target is the currently effective approval for the original claim's exact reporting window and channel. Changing the recipient, revision or applicable approval context requires a current valid approval and a new confirmation. The original delivery continues to reference its original binding.
- Each ordinary claim can authorize one deliberate resend. Authorization consumes that allowance and creates one 60-second transport permit. Retries of the exact request return the audit identity and status. Reusing the request UUID with different inputs, or submitting a new UUID for the same original, cannot open another permit.
- The resend is single-attempt. An expired or lost permit and an ambiguous transport result leave its allowance consumed. The ordinary retry/reconciliation path cannot process a resend.

## Persistent contract

`authorize_report_resend` locks client, agency, assignment and window in the approval order, checks the active reviewer session, and reads the settled ordinary outcome and effective approval. It commits the actor, reason, request identity, original attempt and outcome, selected approval, and exact UTF-8 request body and digest in an immutable audit row. The row ID fences the sole attempt. Only the fresh result exposes the body, digest, lease and separate `cp2-resend-v1-` provider key to the service caller.

`record_report_resend_observation` verifies the agency, client, resend and provider profile, then appends one outcome. Exact observation replays are idempotent and conflicting outcomes are rejected. Both tables enable RLS and deny direct access to browser and service roles. Only the two public RPCs allow service execution. The original claim, attempt log and approval history stay intact.

The [isolated resend handler](../../supabase/functions/_shared/report-delivery.ts) uses the same verified Auth and tenant lookup as manual delivery. It accepts a POST with `clientId`, `claimId`, `requestId`, `reason` and `confirmation`. The latter contains `confirmed: true`, `approvalId`, `revisionId`, `recipientBinding` and `renderDigest`. The [runtime](../../supabase/functions/_shared/report-resend.ts) checks the fresh lease, exact payload and digest before calling the simulator and validates the simulator's outcome using its existing ledger. Outcome responses contain the resend ID and bounded status. Provider evidence, the reason and the recipient remain in the private records. The factory runs in the disposable harness.

## Reproduction

Run `bash supabase/tests/run-tenant-stack-validation.sh clean` on a disposable Linux Docker host with the project's pinned CLI versions. The runner seeds settled and ambiguous ordinary delivery states through the existing fixtures, checks required confirmation and ownership, exercises changed recipient and revision bindings, runs two overlapping authorization transactions, and compares ordinary delivery history and Project 1 data before and after the migration and tests. The SQL fixtures use synthetic report data.

The [handler integration](../../supabase/tests/report_delivery_resend_edge_integration.ts) uses local Auth and PostgREST for two competing requests, stale and renewed approvals, a lost permit acknowledgement, and a timeout after simulated acceptance. The persisted proof ties each simulator contact to the signed-off revision, recipient, exact request bytes and resend key.
