# The SQL scenarios prepared one claim without granting a transport permit.
IFS='|' read -r attempt_agency attempt_client attempt_claim < <(
  db_sql -Atc "SELECT w.agency_id,w.client_id,e.claim_id
    FROM report_provenance_private.delivery_executions e
    JOIN report_provenance_private.delivery_claims d ON d.id=e.claim_id
    JOIN report_provenance_private.windows w ON w.id=d.window_id
    WHERE w.client_id='b3100000-0000-4000-8000-000000000002' AND w.window_end='2026-06-01 09:00+00'"
)
attempt_begin="SELECT public.begin_report_delivery_attempt('$attempt_agency','$attempt_client','$attempt_claim',
  'synthetic-mail-account',repeat('a',64));"
attempt_fifo="$stack/delivery-attempt-fifo"
mkfifo "$attempt_fifo"
db_sql -qAt < "$attempt_fifo" > "$stack/delivery-attempt-first" &
attempt_first_pid=$!
exec 8>"$attempt_fifo"
echo "SET application_name='cp2_attempt_first'; BEGIN; SET ROLE service_role; $attempt_begin" >&8
wait_for_backend "application_name='cp2_attempt_first' AND state='idle in transaction'"
db_sql -qAtc "SET application_name='cp2_attempt_second'; SET ROLE service_role; $attempt_begin" 8>&- > "$stack/delivery-attempt-second" &
attempt_second_pid=$!
wait_for_backend "application_name='cp2_attempt_second' AND wait_event_type='Lock' AND
  (SELECT pid FROM pg_stat_activity WHERE application_name='cp2_attempt_first')=ANY(pg_blocking_pids(pid))"
echo 'COMMIT;' >&8
exec 8>&-
wait "$attempt_first_pid"
wait "$attempt_second_pid"
grep -Fq '"status": "permitted"' "$stack/delivery-attempt-first"
test "$(cat "$stack/delivery-attempt-second")" = '{"code": "processing"}'
test "$(db_sql -Atc "SELECT count(*) FROM report_provenance_private.delivery_attempts WHERE claim_id='$attempt_claim'")" = 1
echo 'PASS: PostgreSQL observed overlapping workers; only one committed a transport permit'
