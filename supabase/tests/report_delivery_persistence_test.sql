SELECT set_config('clientpulse.delivery_proof', :'delivery_proof', false) IS NOT NULL;
DO $test$
DECLARE
    expected jsonb := current_setting('clientpulse.delivery_proof')::jsonb;
    proof jsonb;
    persisted jsonb;
    origin text;
BEGIN
    IF jsonb_array_length(expected)<>3 OR (SELECT count(*) FROM report_provenance_private.delivery_claims)<>4 THEN
        RAISE EXCEPTION 'Unexpected number of simulator calls or committed claims';
    END IF;
    FOR proof IN SELECT value FROM jsonb_array_elements(expected) LOOP
        SELECT jsonb_build_object('claimId',d.id,'approvalId',a.id,'revisionId',a.revision_id,
            'channel',d.channel,'destination',a.destination,'recipientBinding',a.recipient_binding,
            'renderDigest',a.render_digest,'deliverable',d.deliverable), d.claimed_via
        INTO STRICT persisted, origin
        FROM report_provenance_private.delivery_claims d
        JOIN report_provenance_private.approvals a ON (a.window_id,a.id,a.channel)=(d.window_id,d.approval_id,d.channel)
        WHERE d.id=(proof->>'claimId')::uuid;
        IF persisted IS DISTINCT FROM proof
            OR (CASE WHEN proof=expected->1 THEN 'scheduled' ELSE 'manual' END) IS DISTINCT FROM origin THEN
            RAISE EXCEPTION 'Simulator inputs differ from the committed claim';
        END IF;
    END LOOP;
    RAISE NOTICE 'PASS: PostgreSQL retained exactly one frozen claim per simulated window, including the unconfirmed provider call';
END
$test$;
