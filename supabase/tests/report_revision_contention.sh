# The earlier generation CAS fixture left one real scheduled revision on this window.
edit_actor=a3000000-0000-4000-8000-000000000001
edit_client="$provenance_client"
edit_previous="$provenance_current"
edit_call() {
  cat <<SQL
SELECT public.correct_report_revision('$edit_actor','$edit_client','2026-11-30 09:00+00','2026-12-07 09:00+00',
  '$edit_previous','{"sections":[{"type":"done","claims":[{"text":"Concurrent corrected claim","evidenceIds":["task-1"]}]}]}');
SQL
}

mkfifo "$stack/edit-writer"
db_sql -At < "$stack/edit-writer" > "$stack/edit-winner" &
edit_winner=$!
exec 7>"$stack/edit-writer"
echo "SET application_name='cp2_edit_first'; BEGIN; SET ROLE service_role;" >&7
edit_call >&7
wait_for_backend "application_name='cp2_edit_first' AND state='idle in transaction'"
db_sql -v VERBOSITY=verbose -c "SET application_name='cp2_edit_second'; SET ROLE service_role; $(edit_call)" \
  7>&- > "$stack/edit-loser" 2>&1 &
edit_loser=$!
wait_for_backend "application_name='cp2_edit_second' AND wait_event_type='Lock' AND
  (SELECT pid FROM pg_stat_activity WHERE application_name='cp2_edit_first') = ANY(pg_blocking_pids(pid))"
echo 'PASS: PostgreSQL observed a second correction transaction blocked by the first'
echo 'COMMIT;' >&7
exec 7>&-
if ! wait "$edit_winner"; then cat "$stack/edit-winner" >&2; exit 1; fi
if wait "$edit_loser"; then echo 'Both corrections won the same expected-current CAS' >&2; exit 1; fi
if ! grep -q '40001:.*Report review revision changed' "$stack/edit-loser"; then cat "$stack/edit-loser" >&2; exit 1; fi
edit_current=$(db_sql -Atc "SELECT current_revision_id FROM report_provenance_private.windows
  WHERE client_id='$edit_client' AND window_end='2026-12-07 09:00+00'")
if [[ -z "$edit_current" || "$edit_current" == "$edit_previous" ]] || ! grep -Fq "$edit_current" "$stack/edit-winner"; then
  echo 'The expected window does not point to the committed correction' >&2
  exit 1
fi
test "$(db_sql -Atc "SELECT count(*) FROM report_provenance_private.revisions
  WHERE predecessor_id='$edit_previous' AND edited_by='$edit_actor'")" = 1
echo 'PASS: one correction committed and the losing transaction returned SQLSTATE 40001'

# A valid local ID from another revision cannot be copied into the current snapshot.
db_sql -c "SELECT public.persist_report_revision('$edit_client',
  public.resolve_report_generation_context('$provenance_agency','$edit_client'),
  '2026-03-02 09:00+00','2026-03-09 09:00+00',NULL,'scheduled',
  '{\"outcome\":\"requires_semantic_review\",\"provider\":\"synthetic\",\"promptVersion\":\"fixture-v1\",\"validationPolicyVersion\":\"cp2-claims-pg-v1\"}',
  '[{\"evidenceId\":\"task-9\",\"title\":\"Different revision only\",\"status\":\"done\"}]',
  '{\"sections\":[{\"type\":\"done\",\"claims\":[]}]}');" >/dev/null
snapshot_tables "${private_tables[@]}" > "$stack/before-invalid-edit"
if db_sql -v VERBOSITY=verbose -c "SET ROLE service_role;
  SELECT public.correct_report_revision('$edit_actor','$edit_client','2026-11-30 09:00+00','2026-12-07 09:00+00',
    '$edit_current','{\"sections\":[{\"type\":\"done\",\"claims\":[
      {\"text\":\"First valid claim\",\"evidenceIds\":[\"task-1\"]},
      {\"text\":\"Other revision only\",\"evidenceIds\":[\"task-9\"]}]}]}');" > "$stack/invalid-edit" 2>&1; then
  echo 'Cross-revision reference was accepted' >&2
  exit 1
fi
if ! grep -q '22023:.*Invalid correction' "$stack/invalid-edit"; then cat "$stack/invalid-edit" >&2; exit 1; fi
snapshot_tables "${private_tables[@]}" > "$stack/after-invalid-edit"
cmp "$stack/before-invalid-edit" "$stack/after-invalid-edit"
echo 'PASS: cross-revision reference fails after a valid child insert and rolls back all five private tables'
