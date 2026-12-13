# Clean isolated runner only. The first client retains its transaction while another
# client attempts to reserve the same scoped option on an independent connection.
db_sql < "$repo/supabase/tests/fixtures/report_assignment_fixture.sql"
assign_actor=a3000000-0000-4000-8000-000000000001
assign_a=a3100000-0000-4000-8000-000000000001
assign_b=a3100000-0000-4000-8000-000000000002
assign_template=$(db_sql -Atc "SELECT id FROM public.report_template_versions WHERE created_by='$assign_actor'")
test -n "$assign_template"

claim_assignment() {
  cat <<SQL
SET request.jwt.claim.sub = '$assign_actor';
SELECT report_assignment_private.save_configuration(true,'$1',null,'$assign_template',
    'en','formal','brief',1,9,'shared-board','client-field','race-option');
SQL
}

mkfifo "$stack/assignment-writer"
db_sql -At < "$stack/assignment-writer" > "$stack/assignment-winner" &
assignment_winner=$!
exec 4>"$stack/assignment-writer"
echo "SET application_name='cp2_assignment_first'; BEGIN;" >&4
claim_assignment "$assign_a" >&4
wait_for_backend "application_name='cp2_assignment_first' AND state='idle in transaction'"
db_sql -v VERBOSITY=verbose -c "SET application_name='cp2_assignment_second'; $(claim_assignment "$assign_b")" \
  4>&- > "$stack/assignment-loser" 2>&1 &
assignment_loser=$!
wait_for_backend "application_name='cp2_assignment_second' AND wait_event_type='Lock' AND
  (SELECT pid FROM pg_stat_activity WHERE application_name='cp2_assignment_first') = ANY(pg_blocking_pids(pid))"
echo 'PASS: independent assignment transactions overlapped and the second backend waited on the first'
echo 'COMMIT;' >&4
exec 4>&-
wait "$assignment_winner"
if wait "$assignment_loser"; then echo "Both assignment writers succeeded" >&2; exit 1; fi
grep -q '23505:.*active_assignment_board_option_key' "$stack/assignment-loser"
test "$(db_sql -Atc "SELECT count(*) FROM report_assignment_private.active_assignments WHERE selector_option_id='race-option'")" = 1
test "$(db_sql -Atc "SELECT count(*) FROM public.report_config_versions WHERE client_id='$assign_b'")" = 0
test "$(db_sql -Atc "SELECT count(*) FROM public.report_config_current WHERE client_id='$assign_b'")" = 0
assign_pinned=$(db_sql -Atc "SELECT a.version_id FROM report_assignment_private.active_assignments a
 JOIN public.report_config_current c USING (agency_id,client_id,version_id) WHERE a.client_id='$assign_a'")
test -n "$assign_pinned"
grep -Fxq "$assign_pinned" "$stack/assignment-winner"
echo 'PASS: one active assignment committed, loser returned 23505, and losing revision and pointer rolled back'
