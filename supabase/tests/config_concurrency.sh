# Sourced by the clean runner after the authenticated HTTP fixture.
# Keep the winner open until PostgreSQL confirms the second backend is waiting.
IFS='|' read -r actor client expected template < <(db_sql -Atc \
  'SELECT created_by, client_id, id, template_version_id FROM public.report_config_versions WHERE revision=1')
test -n "$template"
save="SET ROLE authenticated;
SET request.jwt.claim.sub = '$actor';
SELECT public.save_report_configuration('$client','$expected','$template','en','formal','brief',0,9);"
mkfifo "$stack/writer"
db_sql -At < "$stack/writer" > "$stack/winner" &
winner=$!
exec 3>"$stack/writer"
echo "SET application_name='dp01_first'; BEGIN; $save" >&3
wait_for_backend() {
  for _ in {1..60}; do
    if [[ "$(db_sql -Atc "SELECT count(*) FROM pg_stat_activity WHERE $1")" = 1 ]]; then return; fi
    sleep 0.2
  done
  echo "Expected database session state not observed" >&2
  return 1
}
wait_for_backend "application_name='dp01_first' AND state='idle in transaction'"
db_sql -v VERBOSITY=verbose -c "SET application_name='dp01_second'; $save" 3>&- > "$stack/loser" 2>&1 &
loser=$!
wait_for_backend "application_name='dp01_second' AND wait_event_type='Lock' AND cardinality(pg_blocking_pids(pid))>0"
echo 'COMMIT;' >&3
exec 3>&-
wait "$winner"
if wait "$loser"; then echo "Both writers succeeded" >&2; exit 1; fi
grep '40001:.*Stale configuration' "$stack/loser"
test "$(db_sql -Atc "SELECT count(*) FROM public.report_config_versions WHERE client_id='$client'")" = 2
current=$(db_sql -Atc "SELECT version_id FROM public.report_config_current WHERE client_id='$client'")
grep -Fxq "$current" "$stack/winner"
echo 'PASS: independent sessions, observed blocking, one commit, stale loser and exactly two revisions'
