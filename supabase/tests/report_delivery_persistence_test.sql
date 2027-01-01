SELECT set_config('clientpulse.delivery_proof', :'delivery_proof', false) IS NOT NULL;
DO $test$
DECLARE
    expected jsonb := current_setting('clientpulse.delivery_proof')::jsonb;
    proof jsonb;
    body jsonb;
    persisted jsonb;
    permit record;
    fixture_attempts integer;
BEGIN
    IF jsonb_array_length(expected)<>11
        OR (SELECT count(DISTINCT value#>>'{ticket,attemptId}') FROM jsonb_array_elements(expected))<>11 THEN
        RAISE EXCEPTION 'Unexpected number of simulator contacts or reused attempt permits';
    END IF;
    FOR proof IN SELECT value FROM jsonb_array_elements(expected) LOOP
        body := (proof->>'body')::jsonb;
        SELECT jsonb_build_object('claimId',d.id,'approvalId',a.id,'revisionId',a.revision_id,
            'channel',d.channel,'destination',a.destination,'recipientBinding',a.recipient_binding,
            'renderDigest',a.render_digest,'deliverable',d.deliverable)
        INTO STRICT persisted
        FROM report_provenance_private.delivery_claims d
        JOIN report_provenance_private.approvals a ON (a.window_id,a.id,a.channel)=(d.window_id,d.approval_id,d.channel)
        WHERE d.id=(body->>'claimId')::uuid;
        SELECT t.request_digest,e.provider_key INTO STRICT permit
        FROM report_provenance_private.delivery_attempts t
        JOIN report_provenance_private.delivery_executions e ON e.claim_id=t.claim_id
        WHERE (t.claim_id,t.id)=((body->>'claimId')::uuid,(proof#>>'{ticket,attemptId}')::uuid);
        IF persisted IS DISTINCT FROM body OR permit.provider_key IS DISTINCT FROM proof#>>'{ticket,providerKey}'
            OR permit.request_digest IS DISTINCT FROM proof#>>'{ticket,requestDigest}'
            OR permit.request_digest IS DISTINCT FROM encode(sha256(convert_to(proof->>'body','UTF8')),'hex') THEN
            RAISE EXCEPTION 'Simulator inputs differ from the committed claim or attempt';
        END IF;
    END LOOP;

    SELECT count(*) INTO fixture_attempts FROM report_provenance_private.delivery_attempts t
        JOIN report_provenance_private.delivery_claims d ON d.id=t.claim_id
        JOIN report_provenance_private.windows w ON w.id=d.window_id
        WHERE w.client_id='b3100000-0000-4000-8000-000000000002'
            AND w.window_end BETWEEN '2026-08-03 09:00+00' AND '2026-10-26 09:00+00';
    IF fixture_attempts<>12 OR
        (SELECT count(DISTINCT (value->>'body')::jsonb->>'claimId') FROM jsonb_array_elements(expected))<>10 THEN
        RAISE EXCEPTION 'The lost permit must remain recorded without a simulator call';
    END IF;
    RAISE NOTICE 'PASS: PostgreSQL retained the frozen claim and exact byte digest for every simulated contact, plus the unused lost permit';
END
$test$;
