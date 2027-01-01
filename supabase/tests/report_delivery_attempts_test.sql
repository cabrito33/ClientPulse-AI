CREATE FUNCTION pg_temp.expect_delivery(result jsonb, field text, expected text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    IF result->>field IS DISTINCT FROM expected THEN
        RAISE EXCEPTION 'Expected %=%; received %', field, expected, result;
    END IF;
END;
$$;

DO $test$
DECLARE
    client constant uuid := 'b3100000-0000-4000-8000-000000000002';
    sibling constant uuid := 'b3100000-0000-4000-8000-000000000001';
    profile constant text := 'synthetic-mail-account';
    request_digest constant text := repeat('a',64);
    agency uuid;
    actor uuid;
    session_id uuid;
    context jsonb;
    sections jsonb;
    window_end timestamptz;
    window_start timestamptz;
    revision uuid;
    review jsonb;
    approval jsonb;
    prepared jsonb;
    claim uuid;
    previous_claim uuid;
    permit jsonb;
    attempt uuid;
    first_attempt uuid;
    provider_key text;
    dedup_until text;
    scenario integer;
    signature text;
    relation text;
BEGIN
    FOREACH signature IN ARRAY ARRAY[
        'public.prepare_report_delivery(uuid,uuid,timestamptz,timestamptz,text,text,uuid,uuid,uuid,uuid,text,integer)',
        'public.read_report_delivery_work(uuid,uuid,uuid)',
        'public.begin_report_delivery_attempt(uuid,uuid,uuid,text,text)',
        'public.record_report_delivery_observation(uuid,uuid,uuid,uuid,text,text,text,text)'
    ] LOOP
        IF has_function_privilege('anon',signature,'EXECUTE') OR has_function_privilege('authenticated',signature,'EXECUTE')
            OR NOT has_function_privilege('service_role',signature,'EXECUTE')
            OR NOT EXISTS (SELECT FROM pg_proc WHERE oid=signature::regprocedure
                AND prosecdef AND proowner='postgres'::regrole AND 'search_path=""'=ANY(proconfig)) THEN
            RAISE EXCEPTION 'Invalid execution privileges for %', signature;
        END IF;
    END LOOP;
    FOREACH signature IN ARRAY ARRAY['report_provenance_private.lock_delivery_execution(uuid,uuid,uuid)',
        'report_provenance_private.expire_delivery_lease(uuid,timestamptz)'] LOOP
        IF has_function_privilege('service_role',signature,'EXECUTE') THEN
            RAISE EXCEPTION 'Private helper is callable by service role';
        END IF;
    END LOOP;
    FOREACH relation IN ARRAY ARRAY['report_provenance_private.delivery_executions','report_provenance_private.delivery_attempts'] LOOP
        IF NOT EXISTS (SELECT FROM pg_class WHERE oid=relation::regclass AND relrowsecurity)
            OR has_table_privilege('anon',relation,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
            OR has_table_privilege('authenticated',relation,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
            OR has_table_privilege('service_role',relation,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN
            RAISE EXCEPTION 'Excessive privileges on %', relation;
        END IF;
    END LOOP;

    SELECT c.agency_id,a.user_id INTO STRICT agency,actor FROM public.clients c JOIN public.agencies a ON a.id=c.agency_id
        WHERE c.id=client;
    SELECT id INTO STRICT session_id FROM auth.sessions WHERE user_id=actor ORDER BY created_at DESC LIMIT 1;
    -- Replay the exact DP-12 binding, including when the UI has already approved a later revision.
    SELECT w.window_start,w.window_end,a.revision_id,a.id INTO STRICT window_start,window_end,revision,previous_claim
    FROM report_provenance_private.delivery_claims d
    JOIN report_provenance_private.windows w ON w.id=d.window_id
    JOIN report_provenance_private.approvals a ON a.id=d.approval_id WHERE w.client_id=client;
    prepared := public.prepare_report_delivery(agency,client,window_start,window_end,'email','manual',actor,session_id,
        revision,previous_claim,profile,3600);
    PERFORM pg_temp.expect_delivery(prepared,'status','already_claimed');
    previous_claim := (prepared->>'claimId')::uuid;
    PERFORM pg_temp.expect_delivery(public.begin_report_delivery_attempt(agency,client,previous_claim,profile,request_digest),'code','not_found');
    IF public.read_report_delivery_work(agency,client,previous_claim) IS NOT NULL THEN
        RAISE EXCEPTION 'Previously simulated DP-12 delivery was enrolled';
    END IF;

    context := public.resolve_report_generation_context(agency,client);
    SELECT jsonb_agg(jsonb_build_object('type',section,'claims',CASE WHEN section='done'
        THEN '[{"text":"The fixture marks this task complete.","evidenceIds":["task-1"]}]'::jsonb
        ELSE '[]'::jsonb END) ORDER BY position) INTO sections
    FROM jsonb_array_elements_text(context#>'{presentation,sections}') WITH ORDINALITY AS s(section,position);

    FOR scenario IN 0..8 LOOP
        window_end := '2026-06-01 09:00+00'::timestamptz + scenario * interval '168 hours';
        window_start := window_end - interval '168 hours';
        revision := public.persist_report_revision(client,context,window_start,window_end,NULL,'scheduled',
            '{"outcome":"fallback_requires_review","provider":"synthetic-delivery","fallbackReason":"provider_failed",
              "promptVersion":"fixture-v1","validationPolicyVersion":"cp2-claims-pg-v1"}',
            '[{"evidenceId":"task-1","title":"Synthetic evidence for attempts","status":"done"}]',
            jsonb_build_object('sections',sections));
        review := public.read_report_approval(actor,client,window_start,window_end,revision);
        approval := public.approve_report_revision(actor,session_id,client,window_start,window_end,revision,
            review->>'renderDigest',review#>>'{approval,recipientIntent,binding}',jsonb_build_object('version','review-v1',
                'claimIds',review#>'{approval,requiredConfirmations,claimIds}',
                'claimsReviewed',true,'deliverableConfirmed',true,'recipientConfirmed',true));
        IF approval->>'approvalId' IS NULL THEN RAISE EXCEPTION 'Fixture approval failed: %', approval; END IF;
        prepared := public.prepare_report_delivery(agency,client,window_start,window_end,'email','manual',actor,session_id,
            revision,(approval->>'approvalId')::uuid,profile,CASE scenario WHEN 6 THEN 1 WHEN 7 THEN NULL ELSE 3600 END);
        PERFORM pg_temp.expect_delivery(prepared,'status','prepared');
        claim := (prepared->>'claimId')::uuid;
        PERFORM pg_temp.expect_delivery(public.prepare_report_delivery(agency,client,window_start,window_end,
            'email','scheduled',NULL,NULL,NULL,NULL,'different-profile',10),'claimId',claim::text);
        review := public.read_report_delivery_work(agency,client,claim);
        PERFORM pg_temp.expect_delivery(review,'status','pending');
        PERFORM pg_temp.expect_delivery(review,'providerProfile',profile);
        PERFORM pg_temp.expect_delivery(review,'revisionId',revision::text);
        PERFORM pg_temp.expect_delivery(review,'destination','generation-b@example.test');
        IF review->'deliverable' IS DISTINCT FROM
            public.read_report_approval(actor,client,window_start,window_end,revision)->'deliverable' THEN
            RAISE EXCEPTION 'Work differs from the frozen approved projection';
        END IF;
        IF scenario=0 THEN CONTINUE; END IF; -- The shell test runs two overlapping transactions against this claim.

        PERFORM pg_temp.expect_delivery(public.begin_report_delivery_attempt(agency,sibling,claim,profile,request_digest),'code','not_found');
        IF public.read_report_delivery_work(gen_random_uuid(),client,claim) IS NOT NULL THEN
            RAISE EXCEPTION 'Wrong agency could read work';
        END IF;
        permit := public.begin_report_delivery_attempt(agency,client,claim,profile,request_digest);
        PERFORM pg_temp.expect_delivery(permit,'status','permitted');
        PERFORM pg_temp.expect_delivery(permit,'attemptNumber','1');
        attempt := (permit->>'attemptId')::uuid;
        first_attempt := attempt;
        provider_key := permit->>'providerKey';
        dedup_until := permit->>'dedupUntil';
        PERFORM pg_temp.expect_delivery(public.record_report_delivery_observation(gen_random_uuid(),client,claim,attempt,
            profile,'worker','accepted','wrong-agency'),'code','not_found');
        PERFORM pg_temp.expect_delivery(public.begin_report_delivery_attempt(agency,client,claim,profile,request_digest),'code','processing');

        CASE scenario
        WHEN 1 THEN -- Provider accepted and returned a receipt.
            PERFORM pg_temp.expect_delivery(public.record_report_delivery_observation(agency,client,claim,attempt,
                profile,'worker','accepted','accepted-receipt'),'status','recorded');
            PERFORM pg_temp.expect_delivery(public.record_report_delivery_observation(agency,client,claim,attempt,
                profile,'worker','accepted','accepted-receipt'),'status','already_recorded');
            PERFORM pg_temp.expect_delivery(public.begin_report_delivery_attempt(agency,client,claim,profile,request_digest),'code','delivery_closed');
        WHEN 2 THEN -- The simulated provider accepted, then the transport timed out before returning its receipt.
            PERFORM pg_temp.expect_delivery(public.record_report_delivery_observation(agency,client,claim,attempt,
                profile,'worker','timeout_after_possible_acceptance',NULL),'status','recorded');
            PERFORM pg_temp.expect_delivery(public.begin_report_delivery_attempt(agency,client,claim,profile,request_digest),'code','reconciliation_required');
            PERFORM pg_temp.expect_delivery(public.record_report_delivery_observation(agency,client,claim,attempt,
                profile,'reconciliation','retryable_not_accepted',NULL),'code','invalid_observation');
            PERFORM pg_temp.expect_delivery(public.record_report_delivery_observation(agency,client,claim,attempt,
                profile,'reconciliation','accepted','simulator-acceptance-receipt'),'status','recorded');
            PERFORM pg_temp.expect_delivery(public.record_report_delivery_observation(agency,client,claim,attempt,
                profile,'reconciliation','accepted','simulator-acceptance-receipt'),'status','already_recorded');
            PERFORM pg_temp.expect_delivery(public.record_report_delivery_observation(agency,client,claim,attempt,
                profile,'reconciliation','retryable_not_accepted','conflicting-observation'),'code','state_conflict');
            IF NOT EXISTS (SELECT FROM report_provenance_private.delivery_attempts
                WHERE id=attempt AND outcome='timeout_after_possible_acceptance' AND reconciled_outcome='accepted') THEN
                RAISE EXCEPTION 'Reconciliation erased the original timeout';
            END IF;
            PERFORM pg_temp.expect_delivery(public.begin_report_delivery_attempt(agency,client,claim,profile,request_digest),'code','delivery_closed');
        WHEN 3 THEN -- The process disappeared without an outcome, even if it crashed before invoking transport.
            UPDATE report_provenance_private.delivery_attempts
                SET opened_at=opened_at-interval '61 seconds', lease_until=lease_until-interval '61 seconds' WHERE id=attempt;
            PERFORM pg_temp.expect_delivery(public.begin_report_delivery_attempt(agency,client,claim,profile,request_digest),'code','reconciliation_required');
            PERFORM pg_temp.expect_delivery(public.record_report_delivery_observation(agency,client,claim,attempt,
                profile,'worker','retryable_not_accepted','stale-worker'),'code','state_conflict');
            IF NOT EXISTS (SELECT FROM report_provenance_private.delivery_attempts WHERE id=attempt AND outcome='lease_expired') THEN
                RAISE EXCEPTION 'Expired lease was not persisted';
            END IF;
        WHEN 4 THEN -- Provider permanently rejected the request.
            PERFORM pg_temp.expect_delivery(public.record_report_delivery_observation(agency,client,claim,attempt,
                profile,'worker','permanent_rejection','invalid-address'),'status','recorded');
            PERFORM pg_temp.expect_delivery(public.begin_report_delivery_attempt(agency,client,claim,profile,request_digest),'code','delivery_closed');
        WHEN 5 THEN -- The transport positively established non-acceptance before submitting.
            FOR attempt_index IN 1..3 LOOP
                PERFORM pg_temp.expect_delivery(public.record_report_delivery_observation(agency,client,claim,attempt,
                    profile,'worker','retryable_not_accepted','no-connection-opened'),'status','recorded');
                IF attempt_index=3 THEN EXIT; END IF;
                PERFORM pg_temp.expect_delivery(public.begin_report_delivery_attempt(agency,client,claim,profile,request_digest),'code','retry_wait');
                PERFORM pg_temp.expect_delivery(public.begin_report_delivery_attempt(agency,client,claim,'other-profile',request_digest),'code','invalid_binding');
                PERFORM pg_temp.expect_delivery(public.begin_report_delivery_attempt(agency,client,claim,profile,repeat('b',64)),'code','invalid_binding');
                -- Advance past backoff without a wall-clock wait.
                UPDATE report_provenance_private.delivery_attempts SET outcome_at=clock_timestamp()-interval '301 seconds' WHERE id=attempt;
                permit := public.begin_report_delivery_attempt(agency,client,claim,profile,request_digest);
                PERFORM pg_temp.expect_delivery(permit,'status','permitted');
                PERFORM pg_temp.expect_delivery(permit,'attemptNumber',(attempt_index+1)::text);
                PERFORM pg_temp.expect_delivery(permit,'providerKey',provider_key);
                PERFORM pg_temp.expect_delivery(permit,'dedupUntil',dedup_until);
                attempt := (permit->>'attemptId')::uuid;
                PERFORM pg_temp.expect_delivery(public.record_report_delivery_observation(agency,client,claim,first_attempt,
                    profile,'worker','accepted','stale-receipt'),'code','stale_attempt');
            END LOOP;
            PERFORM pg_temp.expect_delivery(public.begin_report_delivery_attempt(agency,client,claim,profile,request_digest),'code','attempt_limit');
        WHEN 6 THEN -- The provider request may have been accepted and deduplication has now expired.
            PERFORM pg_temp.expect_delivery(public.record_report_delivery_observation(agency,client,claim,attempt,
                profile,'worker','unknown',NULL),'status','recorded');
            UPDATE report_provenance_private.delivery_attempts SET dedup_until=clock_timestamp()-interval '1 second' WHERE id=attempt;
            PERFORM pg_temp.expect_delivery(public.begin_report_delivery_attempt(agency,client,claim,profile,request_digest),'code','reconciliation_required');
            PERFORM pg_temp.expect_delivery(public.record_report_delivery_observation(agency,client,claim,attempt,
                profile,'reconciliation','retryable_not_accepted','verified-not-accepted'),'status','recorded');
            PERFORM pg_temp.expect_delivery(public.begin_report_delivery_attempt(agency,client,claim,profile,request_digest),'code','dedup_expired');
        WHEN 7 THEN -- Without a verified deduplication window, there is no retry permit.
            PERFORM pg_temp.expect_delivery(public.record_report_delivery_observation(agency,client,claim,attempt,
                profile,'worker','retryable_not_accepted','no-connection-opened'),'status','recorded');
            PERFORM pg_temp.expect_delivery(public.begin_report_delivery_attempt(agency,client,claim,profile,request_digest),'code','dedup_unavailable');
        WHEN 8 THEN -- Authoritative reconciliation can establish a safe retry within the original window.
            PERFORM pg_temp.expect_delivery(public.record_report_delivery_observation(agency,client,claim,attempt,
                profile,'worker','unknown',NULL),'status','recorded');
            PERFORM pg_temp.expect_delivery(public.begin_report_delivery_attempt(agency,client,claim,profile,request_digest),'code','reconciliation_required');
            PERFORM pg_temp.expect_delivery(public.record_report_delivery_observation(agency,client,claim,attempt,
                profile,'reconciliation','retryable_not_accepted','definitive-provider-rejection'),'status','recorded');
            PERFORM pg_temp.expect_delivery(public.begin_report_delivery_attempt(agency,client,claim,profile,request_digest),'code','retry_wait');
            UPDATE report_provenance_private.delivery_attempts SET reconciled_at=clock_timestamp()-interval '61 seconds' WHERE id=attempt;
            permit := public.begin_report_delivery_attempt(agency,client,claim,profile,request_digest);
            PERFORM pg_temp.expect_delivery(permit,'status','permitted');
            PERFORM pg_temp.expect_delivery(permit,'attemptNumber','2');
            PERFORM pg_temp.expect_delivery(permit,'providerKey',provider_key);
            PERFORM pg_temp.expect_delivery(permit,'dedupUntil',dedup_until);
        END CASE;
        IF (SELECT count(*) FROM report_provenance_private.delivery_attempts WHERE claim_id=claim)
            <> (CASE scenario WHEN 5 THEN 3 WHEN 8 THEN 2 ELSE 1 END) THEN
            RAISE EXCEPTION 'Unexpected number of attempts for scenario %', scenario;
        END IF;
    END LOOP;
    RAISE NOTICE 'PASS: fresh enrollment, tenant scope, acceptance, timeout, lost worker, permanent rejection, bounded safe retries and expired deduplication';
END
$test$;
