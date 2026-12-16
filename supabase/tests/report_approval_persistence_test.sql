SELECT set_config('clientpulse.approval_proof', :'approval_proof', false) IS NOT NULL;
DO $test$
DECLARE
    proof jsonb := current_setting('clientpulse.approval_proof')::jsonb;
    actor uuid := (proof->>'actor')::uuid;
    signature text;
    saved report_provenance_private.approvals%ROWTYPE;
    win report_provenance_private.windows%ROWTYPE;
    projection jsonb;
BEGIN
    FOREACH signature IN ARRAY ARRAY['public.read_report_approval(uuid,uuid,timestamptz,timestamptz,uuid)',
            'public.approve_report_revision(uuid,uuid,uuid,timestamptz,timestamptz,uuid,text,text,jsonb)'] LOOP
        IF has_function_privilege('authenticated',signature,'EXECUTE') OR has_function_privilege('anon',signature,'EXECUTE')
            OR NOT has_function_privilege('service_role',signature,'EXECUTE') OR NOT EXISTS (
                SELECT FROM pg_proc WHERE oid=signature::regprocedure AND prosecdef AND proowner='postgres'::regrole
                    AND 'search_path=""'=ANY(proconfig)
            ) THEN RAISE EXCEPTION 'Invalid approval RPC grants'; END IF;
    END LOOP;
    IF EXISTS (SELECT FROM pg_class WHERE oid IN ('report_provenance_private.approvals'::regclass,
                'report_provenance_private.recipient_versions'::regclass) AND NOT relrowsecurity)
        OR has_table_privilege('service_role','report_provenance_private.approvals','SELECT,INSERT,UPDATE,DELETE')
        OR has_table_privilege('service_role','report_provenance_private.recipient_versions','SELECT,INSERT,UPDATE,DELETE') THEN
        RAISE EXCEPTION 'Private approval-table privileges are excessive';
    END IF;
    IF (SELECT count(*) FROM report_provenance_private.approvals)<>2 THEN
        RAISE EXCEPTION 'Denied or replayed requests left unexpected approval rows';
    END IF;
    FOR saved IN SELECT * FROM report_provenance_private.approvals LOOP
        SELECT * INTO STRICT win FROM report_provenance_private.windows WHERE id=saved.window_id;
        projection := public.read_report_approval(actor,win.client_id,win.window_start,win.window_end,saved.revision_id);
        IF (saved.agency_id,saved.client_id) IS DISTINCT FROM (win.agency_id,win.client_id)
            OR saved.approved_by IS DISTINCT FROM actor
            OR saved.approved_at NOT BETWEEN
                (SELECT edited_at FROM report_provenance_private.revisions WHERE id=saved.revision_id) AND clock_timestamp()
            OR saved.validation_policy_version IS DISTINCT FROM 'cp2-claims-pg-v1'
            OR saved.destination IS DISTINCT FROM 'generation-b@example.test' OR saved.channel IS DISTINCT FROM 'email'
            OR saved.recipient_binding IS DISTINCT FROM proof->>'destination'
            OR saved.render_digest IS DISTINCT FROM proof->>'render'
            OR saved.render_digest IS DISTINCT FROM report_provenance_private.render_digest(projection->'deliverable')
            OR saved.confirmation IS DISTINCT FROM
                '{"version":"review-v1","claimIds":["1.1"],"claimsReviewed":true,"deliverableConfirmed":true,"recipientConfirmed":true}'::jsonb
            OR (saved.revision_id=win.current_revision_id) IS DISTINCT FROM (saved.id=(proof->>'current')::uuid)
            OR (saved.revision_id<>win.current_revision_id) IS DISTINCT FROM (saved.id=(proof->>'original')::uuid) THEN
            RAISE EXCEPTION 'Approval scope, actor, recipient, time, digest or coverage mismatch';
        END IF;
    END LOOP;
    SELECT * INTO STRICT saved FROM report_provenance_private.approvals WHERE id=(proof->>'current')::uuid;
    SELECT * INTO STRICT win FROM report_provenance_private.windows WHERE id=saved.window_id;
    BEGIN
        DELETE FROM report_assignment_private.active_assignments WHERE client_id=win.client_id;
        projection := public.read_report_approval(actor,win.client_id,win.window_start,win.window_end,NULL);
        IF projection#>>'{approval,blockingReasons,0}' IS DISTINCT FROM 'historical_context_changed'
            OR projection#>'{approval,effectiveApproval}' IS DISTINCT FROM 'null'::jsonb THEN
            RAISE EXCEPTION 'A removed assignment left an effective approval';
        END IF;
        RAISE SQLSTATE 'P7002';
    EXCEPTION WHEN SQLSTATE 'P7002' THEN NULL;
    END;
    BEGIN
        UPDATE report_provenance_private.approvals SET destination='rewritten@example.test';
        RAISE EXCEPTION 'Approval history is mutable';
    EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
    END;
    RAISE NOTICE 'PASS: SQL confirms exact approval rows, actor/time, coherent scope, assignment invalidation, immutable history and privilege restrictions';
END
$test$;
