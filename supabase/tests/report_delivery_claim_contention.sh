# Sourced by the disposable stack runner after DP-07 persistence checks.
delivery_approval=$(node -p "require(process.argv[1]).current" "$stack/approval-proof.json")
test "$delivery_approval" != null
IFS='|' read -r delivery_agency delivery_client delivery_start delivery_end delivery_revision delivery_actor delivery_session < <(
  db_sql -Atc "SELECT w.agency_id,w.client_id,w.window_start,w.window_end,a.revision_id,a.approved_by,s.id
    FROM report_provenance_private.approvals a JOIN report_provenance_private.windows w ON w.id=a.window_id
    JOIN auth.sessions s ON s.user_id=a.approved_by WHERE a.id='$delivery_approval' ORDER BY s.created_at DESC LIMIT 1"
)
delivery_scope="'$delivery_agency','$delivery_client','$delivery_start','$delivery_end','email'"
delivery_manual="$delivery_scope,'manual','$delivery_actor','$delivery_session','$delivery_revision','$delivery_approval'"
delivery_scheduled="$delivery_scope,'scheduled',NULL,NULL,NULL,NULL"
delivery_rpc='public.claim_report_delivery'

db_sql -v signature="$delivery_rpc(uuid,uuid,timestamptz,timestamptz,text,text,uuid,uuid,uuid,uuid)" <<'SQL'
SELECT set_config('clientpulse.delivery_rpc', :'signature', false) IS NOT NULL;
DO $test$
DECLARE
    signature text := current_setting('clientpulse.delivery_rpc');
BEGIN
    IF has_function_privilege('anon',signature,'EXECUTE')
        OR has_function_privilege('authenticated',signature,'EXECUTE')
        OR NOT has_function_privilege('service_role',signature,'EXECUTE')
        OR NOT EXISTS (SELECT FROM pg_proc WHERE oid=signature::regprocedure
            AND prosecdef AND proowner='postgres'::regrole AND 'search_path=""'=ANY(proconfig)) THEN
        RAISE EXCEPTION 'Invalid delivery RPC privileges';
    END IF;
    IF NOT EXISTS (SELECT FROM pg_class WHERE oid='report_provenance_private.delivery_claims'::regclass AND relrowsecurity)
        OR has_table_privilege('anon','report_provenance_private.delivery_claims','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
        OR has_table_privilege('authenticated','report_provenance_private.delivery_claims','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
        OR has_table_privilege('service_role','report_provenance_private.delivery_claims','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN
        RAISE EXCEPTION 'Invalid delivery table privileges';
    END IF;
END
$test$;
SQL

test "$(db_sql -Atc "SET ROLE service_role; SELECT $delivery_rpc(${delivery_manual/$delivery_session/00000000-0000-0000-0000-000000000001})->>'code'" | tail -1)" = reviewer_session_required
test "$(db_sql -Atc "SET ROLE service_role; SELECT $delivery_rpc(${delivery_manual/$delivery_agency/00000000-0000-0000-0000-000000000001})->>'code'" | tail -1)" = not_found
test "$(db_sql -Atc "SET ROLE service_role; SELECT $delivery_rpc(${delivery_manual/$delivery_approval/00000000-0000-0000-0000-000000000001})->>'code'" | tail -1)" = approval_conflict
test "$(db_sql -qAtc "BEGIN; UPDATE public.clients SET email='changed@example.test' WHERE id='$delivery_client';
    SET ROLE service_role; SELECT $delivery_rpc($delivery_manual)->>'code'; ROLLBACK;")" = approval_required
test "$(db_sql -Atc 'SELECT count(*) FROM report_provenance_private.delivery_claims')" = 0

delivery_fifo="$stack/delivery-claims-fifo"
mkfifo "$delivery_fifo"
db_sql -At < "$delivery_fifo" > "$stack/delivery-manual" &
delivery_manual_pid=$!
exec 8>"$delivery_fifo"
echo "SET application_name='cp2_delivery_manual'; BEGIN; SET ROLE service_role; SELECT $delivery_rpc($delivery_manual);" >&8
wait_for_backend "application_name='cp2_delivery_manual' AND state='idle in transaction'"
db_sql -Atc "SET application_name='cp2_delivery_scheduled'; SET ROLE service_role; SELECT $delivery_rpc($delivery_scheduled);" 8>&- > "$stack/delivery-scheduled" &
delivery_scheduled_pid=$!
wait_for_backend "application_name='cp2_delivery_scheduled' AND wait_event_type='Lock' AND
  (SELECT pid FROM pg_stat_activity WHERE application_name='cp2_delivery_manual')=ANY(pg_blocking_pids(pid))"
echo 'COMMIT;' >&8
exec 8>&-
wait "$delivery_manual_pid"
wait "$delivery_scheduled_pid"
db_sql -Atc "SET ROLE service_role; SELECT $delivery_rpc($delivery_manual);" > "$stack/delivery-replay"
node --input-type=module - "$stack" "$delivery_revision" "$delivery_approval" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const [stack, revisionId, approvalId] = process.argv.slice(2);
const result = name => JSON.parse(readFileSync(stack + "/delivery-" + name, "utf8")
  .split("\n").find(line => line.startsWith("{")));
const initial = result("manual");
assert.equal(initial.status, "claimed");
assert.equal(initial.revisionId, revisionId);
assert.equal(initial.approvalId, approvalId);
assert.equal(initial.channel, "email");
assert.equal(initial.destination, "generation-b@example.test");
assert.equal(initial.deliverable.format, "report-text-v1");
for (const name of ["scheduled", "replay"]) {
  assert.deepEqual(result(name), { status: "already_claimed", claimId: initial.claimId });
}
JS

db_sql -v approval="$delivery_approval" -v session="$delivery_session" <<'SQL'
BEGIN;
SELECT set_config('clientpulse.delivery_approval', :'approval', true),
       set_config('clientpulse.delivery_session', :'session', true);
DO $test$
DECLARE
    a report_provenance_private.approvals%ROWTYPE;
    w report_provenance_private.windows%ROWTYPE;
    d report_provenance_private.delivery_claims%ROWTYPE;
    review jsonb;
    revised jsonb;
    approved jsonb;
    result jsonb;
    session_id uuid := current_setting('clientpulse.delivery_session')::uuid;
BEGIN
    SELECT * INTO STRICT d FROM report_provenance_private.delivery_claims;
    SELECT * INTO STRICT a FROM report_provenance_private.approvals WHERE id=d.approval_id;
    SELECT * INTO STRICT w FROM report_provenance_private.windows WHERE id=d.window_id;
    review := public.read_report_approval(a.approved_by,w.client_id,w.window_start,w.window_end,a.revision_id);
    IF d.approval_id IS DISTINCT FROM current_setting('clientpulse.delivery_approval')::uuid
        OR d.channel IS DISTINCT FROM a.channel OR d.claimed_via IS DISTINCT FROM 'manual'
        OR d.deliverable IS DISTINCT FROM review->'deliverable'
        OR report_provenance_private.render_digest(d.deliverable) IS DISTINCT FROM a.render_digest THEN
        RAISE EXCEPTION 'Stored claim does not pin the exact approved deliverable';
    END IF;
    revised := public.correct_report_revision(a.approved_by,w.client_id,w.window_start,w.window_end,a.revision_id,
        jsonb_build_object('sections',review->'sections')::text);
    review := public.read_report_approval(a.approved_by,w.client_id,w.window_start,w.window_end,NULL);
    approved := public.approve_report_revision(a.approved_by,session_id,w.client_id,w.window_start,w.window_end,
        (revised->>'revisionId')::uuid,review->>'renderDigest',review#>>'{approval,recipientIntent,binding}',a.confirmation);
    IF approved->>'approvalId' IS NULL OR approved->>'approvalId'=a.id::text THEN
        RAISE EXCEPTION 'Fixture could not approve the later revision';
    END IF;
    result := public.claim_report_delivery(w.agency_id,w.client_id,w.window_start,w.window_end,d.channel,'manual',a.approved_by,
        session_id,(revised->>'revisionId')::uuid,(approved->>'approvalId')::uuid);
    IF result IS DISTINCT FROM '{"code":"delivery_already_claimed"}'::jsonb OR
        (SELECT count(*) FROM report_provenance_private.delivery_claims)<>1 THEN
        RAISE EXCEPTION 'A later approved revision could create another ordinary claim';
    END IF;
    BEGIN
        UPDATE report_provenance_private.delivery_claims SET deliverable='{}';
        RAISE EXCEPTION 'Delivery claim was mutable';
    EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
    END;
END
$test$;
ROLLBACK;
SQL
echo 'PASS: overlapping manual and scheduled transactions committed one immutable ordinary delivery claim'
