# Reuse the terminal ordinary rejection from the DP-13A fixtures.
resend_original=$(db_sql -Atc "SELECT d.id FROM report_provenance_private.delivery_claims d
    JOIN report_provenance_private.windows w ON w.id=d.window_id
    WHERE w.client_id='$delivery_client' AND w.window_end='2026-06-29 09:00+00'")
resend_confirmation="(SELECT jsonb_build_object('confirmed',true,'approvalId',v#>>'{approval,effectiveApproval,approvalId}',
  'revisionId',v->>'revisionId','recipientBinding',v#>>'{approval,recipientIntent,binding}','renderDigest',v->>'renderDigest')
  FROM (SELECT public.read_report_approval('$delivery_actor','$delivery_client','2026-06-22 09:00+00','2026-06-29 09:00+00',NULL) AS v) review)"
resend_sql="SELECT public.authorize_report_resend('$delivery_agency','$delivery_client','$resend_original','$delivery_actor',
  '$delivery_session','b3400000-0000-4000-8000-000000000001',$resend_confirmation,'Client requested another copy','synthetic-resend-sql');"
resend_fifo="$stack/resend-fifo"
mkfifo "$resend_fifo"
db_sql -qAt < "$resend_fifo" > "$stack/resend-first" &
resend_first_pid=$!
exec 8>"$resend_fifo"
echo "SET application_name='cp2_resend_first'; BEGIN; SET ROLE service_role; $resend_sql" >&8
wait_for_backend "application_name='cp2_resend_first' AND state='idle in transaction'"
db_sql -qAtc "SET application_name='cp2_resend_second'; SET ROLE service_role; $resend_sql" 8>&- > "$stack/resend-second" &
resend_second_pid=$!
wait_for_backend "application_name='cp2_resend_second' AND wait_event_type='Lock' AND
  (SELECT pid FROM pg_stat_activity WHERE application_name='cp2_resend_first')=ANY(pg_blocking_pids(pid))"
echo 'COMMIT;' >&8
exec 8>&-
wait "$resend_first_pid"
wait "$resend_second_pid"
node --input-type=module - "$stack" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = name => JSON.parse(readFileSync(process.argv[2] + "/resend-" + name, "utf8"));
const first = read("first");
assert.equal(first.status, "permitted");
assert.equal(first.providerKey, "cp2-resend-v1-" + first.resendId);
assert.deepEqual(read("second"), { status: "already_requested", resendId: first.resendId, outcome: "processing" });
JS
test "$(db_sql -Atc "SELECT count(*) FROM report_provenance_private.delivery_resends WHERE original_claim_id='$resend_original' AND original_outcome='permanent_rejection'")" = 1
echo 'PASS: PostgreSQL observed overlapping deliberate resend requests and committed one permit after a settled rejection'
