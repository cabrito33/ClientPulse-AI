BEGIN;

DO $test$
<<fixture>>
DECLARE
    client constant uuid := 'b3100000-0000-4000-8000-000000000002';
    sibling constant uuid := 'b3100000-0000-4000-8000-000000000001';
    provider constant text := 'synthetic-resend-sql';
    reason constant text := 'Client requested another copy';
    request_id constant uuid := gen_random_uuid();
    agency uuid;
    actor uuid;
    session_id uuid;
    sample record;
    review jsonb;
    confirmation jsonb;
    approval jsonb;
    revision jsonb;
    result jsonb;
    resend uuid;
    signature text;
    relation text;
BEGIN
    FOREACH signature IN ARRAY ARRAY[
        'public.authorize_report_resend(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,text,text)',
        'public.record_report_resend_observation(uuid,uuid,uuid,text,text,text)'
    ] LOOP
        IF has_function_privilege('anon',signature,'EXECUTE') OR has_function_privilege('authenticated',signature,'EXECUTE')
            OR NOT has_function_privilege('service_role',signature,'EXECUTE') OR NOT EXISTS (
                SELECT FROM pg_proc WHERE oid=signature::regprocedure AND prosecdef AND proowner='postgres'::regrole
                    AND 'search_path=""'=ANY(proconfig)
            ) THEN RAISE EXCEPTION 'Invalid resend RPC privileges'; END IF;
    END LOOP;
    FOREACH relation IN ARRAY ARRAY['report_provenance_private.delivery_resends','report_provenance_private.delivery_resend_observations'] LOOP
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

    FOR sample IN
        SELECT d.id,d.approval_id,w.window_start,w.window_end FROM report_provenance_private.delivery_claims d
        JOIN report_provenance_private.windows w ON w.id=d.window_id
        WHERE w.client_id=client AND w.window_end IN ('2026-06-01 09:00+00','2026-06-08 09:00+00','2026-06-15 09:00+00','2026-06-22 09:00+00')
        ORDER BY w.window_end IN ('2026-06-08 09:00+00','2026-06-15 09:00+00'),w.window_end
    LOOP
        review := public.read_report_approval(actor,client,sample.window_start,sample.window_end,NULL);
        confirmation := jsonb_build_object('confirmed',true,'approvalId',review#>>'{approval,effectiveApproval,approvalId}',
            'revisionId',review->>'revisionId','recipientBinding',review#>>'{approval,recipientIntent,binding}',
            'renderDigest',review->>'renderDigest');
        IF sample.window_end IN ('2026-06-01 09:00+00','2026-06-22 09:00+00') THEN
            IF public.authorize_report_resend(agency,client,sample.id,actor,session_id,gen_random_uuid(),
                confirmation,reason,provider) IS DISTINCT FROM '{"code":"original_unsettled"}' THEN
                RAISE EXCEPTION 'An active or uncertain ordinary attempt was eligible for a resend';
            END IF;
            CONTINUE;
        END IF;
        IF sample.window_end='2026-06-08 09:00+00' THEN
            IF public.authorize_report_resend(agency,client,sample.id,actor,session_id,request_id,
                confirmation,'   ',provider) IS DISTINCT FROM '{"code":"invalid_request"}'
                OR public.authorize_report_resend(agency,client,sample.id,actor,session_id,request_id,
                confirmation-'confirmed',reason,provider) IS DISTINCT FROM '{"code":"confirmation_required"}'
                OR public.authorize_report_resend(agency,client,sample.id,actor,gen_random_uuid(),request_id,
                confirmation,reason,provider) IS DISTINCT FROM '{"code":"reviewer_session_required"}'
                OR public.authorize_report_resend(agency,client,sample.id,gen_random_uuid(),session_id,request_id,
                confirmation,reason,provider) IS DISTINCT FROM '{"code":"not_found"}'
                OR public.authorize_report_resend(gen_random_uuid(),client,sample.id,actor,session_id,request_id,
                confirmation,reason,provider) IS DISTINCT FROM '{"code":"not_found"}'
                OR public.authorize_report_resend(agency,sibling,sample.id,actor,session_id,request_id,
                confirmation,reason,provider) IS DISTINCT FROM '{"code":"not_found"}' THEN
                RAISE EXCEPTION 'Invalid or out-of-scope authorization did not fail closed';
            END IF;
            result := public.authorize_report_resend(agency,client,sample.id,actor,session_id,request_id,confirmation,reason,provider);
            resend := (result->>'resendId')::uuid;
            IF result->>'status' IS DISTINCT FROM 'permitted' OR result->>'providerKey' IS DISTINCT FROM 'cp2-resend-v1-' || resend::text
                OR (result->>'requestBody')::jsonb->>'destination' IS DISTINCT FROM 'generation-b@example.test'
                OR NOT EXISTS (SELECT FROM report_provenance_private.delivery_resends r WHERE r.id=resend
                    AND r.requested_by=actor AND r.reason=fixture.reason AND r.confirmation=fixture.confirmation
                    AND r.approval_id=sample.approval_id AND r.original_outcome='accepted') THEN
                RAISE EXCEPTION 'The authorized resend did not pin the original approval and actor';
            END IF;
            result := public.authorize_report_resend(agency,client,sample.id,actor,session_id,request_id,confirmation,reason,provider);
            IF result IS DISTINCT FROM jsonb_build_object('status','already_requested','resendId',resend,'outcome','processing')
                OR public.authorize_report_resend(agency,client,sample.id,actor,session_id,gen_random_uuid(),
                confirmation,reason,provider) IS DISTINCT FROM '{"code":"resend_limit"}'
                OR public.authorize_report_resend(agency,client,sample.id,actor,session_id,request_id,confirmation,
                'Changed request reason',provider) IS DISTINCT FROM '{"code":"request_conflict"}' THEN
                RAISE EXCEPTION 'Replay or duplicate yielded a second permit';
            END IF;
            IF public.record_report_resend_observation(gen_random_uuid(),client,resend,provider,'accepted','synthetic-receipt')
                IS DISTINCT FROM '{"code":"not_found"}'
                OR public.record_report_resend_observation(agency,client,resend,provider,'accepted','synthetic-receipt')
                IS DISTINCT FROM '{"status":"recorded"}'
                OR public.record_report_resend_observation(agency,client,resend,provider,'accepted','synthetic-receipt')
                IS DISTINCT FROM '{"status":"already_recorded"}'
                OR public.record_report_resend_observation(agency,client,resend,provider,'unknown',NULL)
                IS DISTINCT FROM '{"code":"state_conflict"}' THEN
                RAISE EXCEPTION 'Invalid observation handling';
            END IF;
        ELSE
            -- The original was reconciled as accepted. Changing the recipient invalidates the old approval.
            IF public.authorize_report_resend(agency,client,sample.id,actor,session_id,request_id,confirmation,reason,provider)
                IS DISTINCT FROM '{"code":"request_conflict"}' THEN RAISE EXCEPTION 'Request identity was reused'; END IF;
            UPDATE public.clients SET email='new-generation-b@example.test' WHERE id=client;
            IF public.authorize_report_resend(agency,client,sample.id,actor,session_id,gen_random_uuid(),confirmation,reason,provider)
                IS DISTINCT FROM '{"code":"approval_required"}' THEN RAISE EXCEPTION 'Stale recipient was accepted'; END IF;

            revision := public.correct_report_revision(actor,client,sample.window_start,sample.window_end,(review->>'revisionId')::uuid,
                jsonb_build_object('sections',review->'sections')::text);
            review := public.read_report_approval(actor,client,sample.window_start,sample.window_end,NULL);
            IF review->>'revisionId' IS DISTINCT FROM revision->>'revisionId' OR
                public.authorize_report_resend(agency,client,sample.id,actor,session_id,gen_random_uuid(),confirmation,reason,provider)
                IS DISTINCT FROM '{"code":"approval_required"}' THEN RAISE EXCEPTION 'Stale revision was accepted'; END IF;
            approval := public.approve_report_revision(actor,session_id,client,sample.window_start,sample.window_end,
                (review->>'revisionId')::uuid,review->>'renderDigest',review#>>'{approval,recipientIntent,binding}',
                jsonb_build_object('version','review-v1','claimIds',review#>'{approval,requiredConfirmations,claimIds}',
                    'claimsReviewed',true,'deliverableConfirmed',true,'recipientConfirmed',true));
            confirmation := jsonb_build_object('confirmed',true,'approvalId',approval->>'approvalId',
                'revisionId',review->>'revisionId','recipientBinding',review#>>'{approval,recipientIntent,binding}',
                'renderDigest',review->>'renderDigest');
            result := public.authorize_report_resend(agency,client,sample.id,actor,session_id,gen_random_uuid(),confirmation,reason,provider);
            IF result->>'status' IS DISTINCT FROM 'permitted'
                OR (result->>'requestBody')::jsonb->>'destination' IS DISTINCT FROM 'new-generation-b@example.test'
                OR (result->>'requestBody')::jsonb->>'revisionId' IS DISTINCT FROM revision->>'revisionId'
                OR (SELECT approval_id FROM report_provenance_private.delivery_claims WHERE id=sample.id) IS DISTINCT FROM sample.approval_id THEN
                RAISE EXCEPTION 'New binding did not require a separate effective approval';
            END IF;
        END IF;
    END LOOP;
    IF (SELECT count(*) FROM report_provenance_private.delivery_resends)<>2
        OR (SELECT count(*) FROM report_provenance_private.delivery_resend_observations)<>1 THEN
        RAISE EXCEPTION 'Unexpected audit history';
    END IF;
    BEGIN
        UPDATE report_provenance_private.delivery_resends SET reason='Rewritten history';
        RAISE EXCEPTION 'The resend authorization was mutable';
    EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
    END;
    BEGIN
        DELETE FROM report_provenance_private.delivery_resend_observations;
        RAISE EXCEPTION 'The resend observation was mutable';
    EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
    END;
    RAISE NOTICE 'PASS: owner, confirmation, immutable audit, settled original, exact current approval, replay limit and tenant isolation';
END
$test$;
ROLLBACK;
