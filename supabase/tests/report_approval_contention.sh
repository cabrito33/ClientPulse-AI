# Use the existing synthetic owner and client; each ordering gets its own fresh canonical window.
approval_actor=a3000000-0000-4000-8000-000000000001
approval_session=a3200000-0000-4000-8000-000000000001
approval_client="$provenance_client"
db_sql -c "INSERT INTO auth.sessions(id,user_id,created_at,updated_at)
  VALUES ('$approval_session','$approval_actor',now(),now());"
report_review() {
  db_sql -Atc "SELECT public.read_report_approval('$approval_actor','$approval_client',
    '$approval_start','$approval_end',NULL) $1"
}

for ordering in approve-approve approve-edit edit-approve approve-address address-approve; do
  case "$ordering" in
    approve-approve) approval_start='2026-02-02 09:00+00'; approval_end='2026-02-09 09:00+00' ;;
    approve-edit) approval_start='2026-02-09 09:00+00'; approval_end='2026-02-16 09:00+00' ;;
    edit-approve) approval_start='2026-02-16 09:00+00'; approval_end='2026-02-23 09:00+00' ;;
    approve-address) approval_start='2026-02-23 09:00+00'; approval_end='2026-03-02 09:00+00' ;;
    address-approve) approval_start='2026-03-09 09:00+00'; approval_end='2026-03-16 09:00+00' ;;
  esac
  approval_revision=$(db_sql -Atc "SELECT public.persist_report_revision('$approval_client',
    public.resolve_report_generation_context('$provenance_agency','$approval_client'),
    '$approval_start','$approval_end',NULL,'scheduled',
    '{\"outcome\":\"fallback_requires_review\",\"provider\":\"synthetic\",\"fallbackReason\":\"provider_failed\",
      \"promptVersion\":\"fixture-v1\",\"validationPolicyVersion\":\"cp2-claims-pg-v1\"}',
    '[{\"evidenceId\":\"task-1\",\"title\":\"Synthetic fallback evidence\",\"status\":\"done\"}]',
    '{\"sections\":[{\"type\":\"done\",\"claims\":[{\"text\":\"Board marks the task done\",\"evidenceIds\":[\"task-1\"]}]}]}');")
  approval_render=$(report_review "->>'renderDigest'")
  approval_binding=$(report_review "#>>'{approval,recipientIntent,binding}'")
  test -n "$approval_binding"
  approve="SET ROLE service_role; SELECT public.approve_report_revision('$approval_actor','$approval_session','$approval_client',
    '$approval_start','$approval_end','$approval_revision','$approval_render','$approval_binding',
    '{\"version\":\"review-v1\",\"claimIds\":[\"1.1\"],\"claimsReviewed\":true,\"deliverableConfirmed\":true,\"recipientConfirmed\":true}');"
  edit="SET ROLE service_role; SELECT public.correct_report_revision('$approval_actor','$approval_client',
    '$approval_start','$approval_end','$approval_revision',
    '{\"sections\":[{\"type\":\"done\",\"claims\":[{\"text\":\"Board marks the task done\",\"evidenceIds\":[\"task-1\"]}]}]}');"
  address="UPDATE public.clients SET email='$ordering+Reviewed@Example.test' WHERE id='$approval_client';"
  case "$ordering" in
    approve-approve) first="$approve"; second="$approve"; records=1; expected=effective ;;
    approve-edit) first="$approve"; second="$edit"; records=1; expected=ineffective ;;
    edit-approve) first="$edit"; second="$approve"; records=0; expected=revision_conflict ;;
    approve-address) first="$approve"; second="$address"; records=1; expected=ineffective ;;
    address-approve) first="$address"; second="$approve"; records=0; expected=recipient_changed ;;
  esac
  fifo="$stack/approval-$ordering"
  mkfifo "$fifo"
  db_sql -At < "$fifo" > "$stack/approval-first" &
  first_pid=$!
  exec 8>"$fifo"
  echo "SET application_name='cp2_approval_first'; BEGIN; $first" >&8
  wait_for_backend "application_name='cp2_approval_first' AND state='idle in transaction'"
  db_sql -Atc "SET application_name='cp2_approval_second'; $second" 8>&- > "$stack/approval-second" &
  second_pid=$!
  wait_for_backend "application_name='cp2_approval_second' AND wait_event_type='Lock' AND
    (SELECT pid FROM pg_stat_activity WHERE application_name='cp2_approval_first')=ANY(pg_blocking_pids(pid))"
  echo 'COMMIT;' >&8
  exec 8>&-
  wait "$first_pid"
  wait "$second_pid"
  test "$(db_sql -Atc "SELECT count(*) FROM report_provenance_private.approvals WHERE revision_id='$approval_revision'")" = "$records"
  effective=$(report_review "#>>'{approval,effectiveApproval,approvalId}'")
  if [[ "$expected" == effective ]]; then
    test -n "$effective"
    grep -Fq "$effective" "$stack/approval-first"
    grep -Fq "$effective" "$stack/approval-second"
    idempotent_start="$approval_start"
    idempotent_end="$approval_end"
    idempotent_approval="$approve"
    idempotent_binding="$approval_binding"
    original_address=$(report_review "#>>'{approval,recipientIntent,destination}'")
  else
    test -z "$effective"
    if [[ "$expected" != ineffective ]]; then grep -Fq "$expected" "$stack/approval-second"; fi
  fi
  if [[ "$ordering" == *address* ]]; then
    test "$(report_review "#>>'{approval,recipientIntent,destination}'")" = "$ordering+Reviewed@Example.test"
  fi
  echo "PASS: PostgreSQL observed overlapping $ordering transactions; verified $expected and $records approval rows"
done

# Address changes actually committed during the preceding cases. Restoring it cannot revive the old approval.
approval_start="$idempotent_start"
approval_end="$idempotent_end"
db_sql -c "UPDATE public.clients SET email='$original_address' WHERE id='$approval_client';"
test -z "$(report_review "#>>'{approval,effectiveApproval,approvalId}'")"
db_sql -Atc "$idempotent_approval" | grep -q 'recipient_changed'
restored_binding=$(report_review "#>>'{approval,recipientIntent,binding}'")
db_sql -c "UPDATE public.clients SET email=email WHERE id='$approval_client';"
test "$(report_review "#>>'{approval,recipientIntent,binding}'")" = "$restored_binding"
db_sql -Atc "${idempotent_approval//$idempotent_binding/$restored_binding}" | grep -q 'approvalId'
test -n "$(report_review "#>>'{approval,effectiveApproval,approvalId}'")"
for invalid in "" "name@example.test,other@example.test"; do
  db_sql -c "UPDATE public.clients SET email='$invalid' WHERE id='$approval_client';"
  test "$(report_review "#>>'{approval,blockingReasons,0}'")" = "invalid_recipient"
  db_sql -Atc "$idempotent_approval" | grep -q 'invalid_recipient'
done
echo 'PASS: blank and malformed recipients block approval, no-op updates preserve the binding, and restored addresses cannot revive an earlier approval'
