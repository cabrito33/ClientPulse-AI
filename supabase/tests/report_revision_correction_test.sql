SELECT set_config('clientpulse.revision_proof', :'revision_proof', false) IS NOT NULL;
DO $test$
DECLARE
    proof jsonb := current_setting('clientpulse.revision_proof')::jsonb;
    actor uuid := (proof->>'actor')::uuid;
    edge text;
    written report_provenance_private.revisions%ROWTYPE;
    predecessor report_provenance_private.revisions%ROWTYPE;
    original report_provenance_private.revisions%ROWTYPE;
    win report_provenance_private.windows%ROWTYPE;
    signature text;
    projection jsonb;
    previous_projection jsonb;
    changed_sections jsonb;
BEGIN
    FOREACH signature IN ARRAY ARRAY['public.read_report_revision(uuid,uuid,timestamptz,timestamptz,uuid)',
            'public.correct_report_revision(uuid,uuid,timestamptz,timestamptz,uuid,text)'] LOOP
        IF has_function_privilege('authenticated',signature,'EXECUTE') OR has_function_privilege('anon',signature,'EXECUTE')
            OR NOT has_function_privilege('service_role',signature,'EXECUTE') OR NOT EXISTS (
                SELECT FROM pg_proc WHERE oid=signature::regprocedure AND prosecdef AND proowner='postgres'::regrole
                    AND 'search_path=""'=ANY(proconfig)
            ) THEN RAISE EXCEPTION 'Unexpected reviewer function privileges'; END IF;
    END LOOP;
    IF has_schema_privilege('service_role','report_provenance_private','USAGE') THEN
        RAISE EXCEPTION 'Service role acquired private schema usage';
    END IF;

    FOREACH edge IN ARRAY ARRAY['same','changed','empty','fallbackCorrected'] LOOP
        SELECT * INTO STRICT written FROM report_provenance_private.revisions WHERE id=(proof->>edge)::uuid;
        SELECT * INTO STRICT predecessor FROM report_provenance_private.revisions WHERE id=written.predecessor_id;
        SELECT * INTO STRICT original FROM report_provenance_private.revisions WHERE id=written.generation_revision_id;
        SELECT * INTO STRICT win FROM report_provenance_private.windows WHERE id=written.window_id;
        IF predecessor.id IS DISTINCT FROM (proof->>CASE edge WHEN 'same' THEN 'original'
            WHEN 'changed' THEN 'same' WHEN 'empty' THEN 'changed' ELSE 'fallback' END)::uuid
            OR original.id IS DISTINCT FROM (proof->>CASE WHEN edge='fallbackCorrected' THEN 'fallback' ELSE 'original' END)::uuid
            OR written.edited_by IS DISTINCT FROM actor OR written.edited_at NOT BETWEEN original.generated_at AND clock_timestamp()
            OR original.edited_by IS NOT NULL OR original.predecessor_id IS NOT NULL
            OR written.evidence_digest IS DISTINCT FROM original.evidence_digest
            OR written.correction_policy_version IS DISTINCT FROM 'cp2-claims-pg-v1'
            OR (to_jsonb(written)-ARRAY['id','predecessor_id','edited_by','edited_at','generation_revision_id','correction_outcome','correction_policy_version'])
                IS DISTINCT FROM
               (to_jsonb(original)-ARRAY['id','predecessor_id','edited_by','edited_at','generation_revision_id','correction_outcome','correction_policy_version'])
            OR EXISTS (
                (SELECT local_id,title,status FROM report_provenance_private.evidence WHERE revision_id=written.id
                    EXCEPT SELECT local_id,title,status FROM report_provenance_private.evidence WHERE revision_id=original.id)
                UNION ALL
                (SELECT local_id,title,status FROM report_provenance_private.evidence WHERE revision_id=original.id
                    EXCEPT SELECT local_id,title,status FROM report_provenance_private.evidence WHERE revision_id=written.id)
            ) THEN RAISE EXCEPTION 'Unexpected immutable correction lineage or evidence'; END IF;
        IF edge IN ('empty','fallbackCorrected') AND win.current_revision_id<>written.id THEN
            RAISE EXCEPTION 'Current pointer differs from the committed correction';
        END IF;
        IF (SELECT count(*) FROM report_provenance_private.claim_evidence WHERE revision_id=written.id)
            <> (CASE WHEN edge='empty' THEN 0 ELSE 1 END) THEN
            RAISE EXCEPTION 'Incorrect correction reference cardinality';
        END IF;
    END LOOP;

    SELECT * INTO STRICT win FROM report_provenance_private.windows
        WHERE current_revision_id=(proof->>'empty')::uuid;
    projection := public.read_report_revision(actor,win.client_id,win.window_start,win.window_end,(proof->>'changed')::uuid);
    previous_projection := public.read_report_revision(actor,win.client_id,win.window_start,win.window_end,(proof->>'same')::uuid);
    SELECT jsonb_agg(value ORDER BY ordinality DESC) INTO changed_sections
        FROM jsonb_array_elements(projection#>'{deliverable,sections}') WITH ORDINALITY;
    IF projection->>'renderDigest' IS DISTINCT FROM report_provenance_private.render_digest(projection->'deliverable')
        OR projection->>'renderDigest'=previous_projection->>'renderDigest'
        OR projection->>'renderDigest'=report_provenance_private.render_digest(
            jsonb_set(projection->'deliverable','{sections}',changed_sections))
        OR projection->>'renderDigest'=report_provenance_private.render_digest(
            jsonb_set(projection->'deliverable','{language}','"en"'))
        OR projection#>>'{deliverable,sections,0,claims,0}'<>'Unverified improvement of 300%. <b>literal text</b>'
        OR public.read_report_revision(gen_random_uuid(),win.client_id,win.window_start,win.window_end,NULL) IS NOT NULL THEN
        RAISE EXCEPTION 'Render digest, text or authorization mismatch';
    END IF;

    -- Removing the active pin alone blocks editing while preserving authorized historical reads.
    BEGIN
        DELETE FROM report_assignment_private.active_assignments WHERE client_id=win.client_id;
        BEGIN
            PERFORM public.correct_report_revision(actor,win.client_id,win.window_start,win.window_end,win.current_revision_id,'{}');
            RAISE EXCEPTION 'Unassigned window was editable';
        EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
        END;
        IF public.read_report_revision(actor,win.client_id,win.window_start,win.window_end,NULL)->>'outcome' <> 'no_content' THEN
            RAISE EXCEPTION 'Historical read was lost following assignment removal';
        END IF;
        RAISE SQLSTATE 'P7001';
    EXCEPTION WHEN SQLSTATE 'P7001' THEN NULL;
    END;
    RAISE NOTICE 'PASS: SQL confirms actor/time, immutable lineage and evidence, exact render changes, and fail-closed assignment changes';
END;
$test$;
