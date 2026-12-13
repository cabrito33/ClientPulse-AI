# The assignment concurrency fixture already pinned the first synthetic client.
provenance_client=a3100000-0000-4000-8000-000000000001
provenance_agency=$(db_sql -Atc "SELECT agency_id FROM public.clients WHERE id='$provenance_client'")
[[ "$provenance_agency" =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ ]]

append_provenance() {
  cat <<SQL
SET ROLE service_role;
SELECT public.persist_report_revision('$provenance_client',public.resolve_report_generation_context('$provenance_agency','$provenance_client'),
   '2026-11-30 09:00+00','2026-12-07 09:00+00',NULL,'scheduled',
   '{"outcome":"requires_semantic_review","provider":"synthetic","promptVersion":"concurrency-v1","validationPolicyVersion":"fixture-v1"}',
   '[{"evidenceId":"task-1","title":"Synthetic contention evidence","status":"done"}]',
   '{"sections":[{"type":"done","claims":[{"text":"Synthetic contention claim","evidenceIds":["task-1"]}]}]}');
SQL
}

mkfifo "$stack/provenance-writer"
db_sql -At < "$stack/provenance-writer" > "$stack/provenance-winner" &
provenance_winner=$!
exec 6>"$stack/provenance-writer"
echo "SET application_name='cp2_provenance_first'; BEGIN;" >&6
append_provenance >&6
wait_for_backend "application_name='cp2_provenance_first' AND state='idle in transaction'"
db_sql -v VERBOSITY=verbose -c "SET application_name='cp2_provenance_second'; $(append_provenance)" \
  6>&- > "$stack/provenance-loser" 2>&1 &
provenance_loser=$!
wait_for_backend "application_name='cp2_provenance_second' AND wait_event_type='Lock' AND
  (SELECT pid FROM pg_stat_activity WHERE application_name='cp2_provenance_first') = ANY(pg_blocking_pids(pid))"
echo 'PASS: independent provenance sessions overlapped and PostgreSQL observed the second session waiting'
echo 'COMMIT;' >&6
exec 6>&-
wait "$provenance_winner"
if wait "$provenance_loser"; then echo 'Both revisions won the same expected-current CAS' >&2; exit 1; fi
grep -q '40001:.*Report review revision changed' "$stack/provenance-loser"
test "$(db_sql -Atc "SELECT count(*) FROM report_provenance_private.revisions WHERE client_id='$provenance_client'")" = 1
test "$(db_sql -Atc "SELECT count(*) FROM report_provenance_private.claim_evidence")" = 1
provenance_current=$(db_sql -Atc "SELECT current_revision_id FROM report_provenance_private.windows WHERE client_id='$provenance_client'")
test -n "$provenance_current"
grep -Fxq "$provenance_current" "$stack/provenance-winner"
echo 'PASS: one append committed, the same-window loser returned 40001 and no losing records survived'
