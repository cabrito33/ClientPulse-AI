SELECT set_config('clientpulse.resend_proof', :'resend_proof', false) IS NOT NULL;
DO $test$
DECLARE
    expected jsonb := current_setting('clientpulse.resend_proof')::jsonb;
    proof jsonb;
    saved record;
BEGIN
    IF jsonb_array_length(expected->'submissions')<>3 OR
        (SELECT count(*) FROM report_provenance_private.delivery_resends)<>5 OR
        (SELECT count(*) FROM report_provenance_private.delivery_resend_observations)<>3 THEN
        RAISE EXCEPTION 'Unexpected number of resend audits, permits or observations';
    END IF;
    FOR proof IN SELECT value FROM jsonb_array_elements(expected->'submissions') LOOP
        SELECT r.*,o.outcome,a.revision_id,a.destination,a.recipient_binding,a.render_digest
        INTO STRICT saved FROM report_provenance_private.delivery_resends r
            JOIN report_provenance_private.delivery_resend_observations o ON o.resend_id=r.id
            JOIN report_provenance_private.approvals a ON a.id=r.approval_id
        WHERE r.id=(proof#>>'{ticket,attemptId}')::uuid;
        IF saved.request_body IS DISTINCT FROM proof->>'body'
            OR saved.request_digest IS DISTINCT FROM proof#>>'{ticket,requestDigest}'
            OR 'cp2-resend-v1-' || saved.id::text IS DISTINCT FROM proof#>>'{ticket,providerKey}'
            OR saved.revision_id::text IS DISTINCT FROM saved.request_body::jsonb->>'revisionId'
            OR saved.destination IS DISTINCT FROM saved.request_body::jsonb->>'destination'
            OR saved.recipient_binding IS DISTINCT FROM saved.request_body::jsonb->>'recipientBinding'
            OR saved.render_digest IS DISTINCT FROM saved.request_body::jsonb->>'renderDigest' THEN
            RAISE EXCEPTION 'Resend transport input differs from its approval or immutable permit';
        END IF;
    END LOOP;
    IF NOT EXISTS (SELECT FROM report_provenance_private.delivery_resends r
            WHERE r.id=(expected->>'lostId')::uuid AND NOT EXISTS (
                SELECT FROM report_provenance_private.delivery_resend_observations o WHERE o.resend_id=r.id))
        OR (SELECT count(*) FROM report_provenance_private.delivery_resend_observations WHERE outcome='accepted')<>2
        OR (SELECT count(*) FROM report_provenance_private.delivery_resend_observations WHERE outcome='timeout_after_possible_acceptance')<>1 THEN
        RAISE EXCEPTION 'Resend outcomes did not retain the lost or uncertain permit';
    END IF;
    RAISE NOTICE 'PASS: provider contacts match the persisted resend bytes, digest, separate key and approved binding';
END
$test$;
