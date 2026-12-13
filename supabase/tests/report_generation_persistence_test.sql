-- The actual Deno handlers supplied only synthetic expectations. Inspect the database independently.
CREATE TEMP TABLE generation_proof (entries jsonb NOT NULL);
INSERT INTO generation_proof VALUES (:'fixture_proof'::jsonb);

DO $$
DECLARE
    expected jsonb;
    row report_provenance_private.revisions%ROWTYPE;
    slot report_provenance_private.windows%ROWTYPE;
    actual_evidence jsonb;
    actual_candidate jsonb;
    a constant uuid := 'b3100000-0000-4000-8000-000000000001';
    b constant uuid := 'b3100000-0000-4000-8000-000000000002';
    count_proof integer;
    lookup constant text := 'public.read_report_review_target(uuid,uuid,timestamptz,timestamptz,jsonb)';
BEGIN
    SELECT jsonb_array_length(entries) INTO STRICT count_proof FROM generation_proof;
    IF count_proof <> 8 OR (SELECT count(*) FROM report_provenance_private.revisions r WHERE r.client_id IN (a,b)) <> count_proof
        OR (SELECT count(*) FROM report_provenance_private.revisions r WHERE r.client_id IN (a,b) AND r.predecessor_id IS NOT NULL) <> 0
        OR (SELECT count(*) FROM report_provenance_private.windows w WHERE w.client_id IN (a,b)) <> count_proof THEN
        RAISE EXCEPTION 'Isolated generation added an unexpected revision or window';
    END IF;
    FOR expected IN SELECT jsonb_array_elements(entries) FROM generation_proof LOOP
        SELECT * INTO STRICT row FROM report_provenance_private.revisions r WHERE r.id=(expected->>'revisionId')::uuid;
        SELECT * INTO STRICT slot FROM report_provenance_private.windows w WHERE w.id=row.window_id;
        IF (row.client_id,row.config_version_id,row.template_version_id,row.mode,row.outcome,row.provider,row.actual_model,
            row.fallback_reason,row.prompt_version,row.validation_policy_version,row.preview_fingerprint,row.diagnostics,slot.window_start,slot.window_end)
            IS DISTINCT FROM ((expected->>'id')::uuid,(expected->>'configId')::uuid,(expected->>'templateId')::uuid,
                expected->>'mode',expected->>'status','synthetic'::text,expected->>'model',expected->>'reason',expected->>'promptVersion',
                'cp2-claims-pg-v1'::text,expected->>'previewFingerprint',
                CASE WHEN expected->>'diagnostic' IS NULL THEN ARRAY[]::text[] ELSE ARRAY[expected->>'diagnostic'] END,
                (expected#>>'{window,start}')::timestamptz,(expected#>>'{window,end}')::timestamptz) THEN
            RAISE EXCEPTION 'Unexpected persisted provenance, model identity, pinned scope or window';
        END IF;
        IF row.evidence_digest !~ '^evidence-v1[.][0-9a-f]{64}$' THEN RAISE EXCEPTION 'Missing durable digest'; END IF;
        SELECT jsonb_agg(jsonb_build_object('evidenceId',e.local_id,'title',e.title,'status',e.status) ORDER BY e.local_id COLLATE "C")
          INTO actual_evidence FROM report_provenance_private.evidence e WHERE e.revision_id=row.id;
        IF actual_evidence IS DISTINCT FROM expected->'tasks' THEN RAISE EXCEPTION 'Stored evidence differs from provider input'; END IF;

        IF expected->'candidate' <> 'null'::jsonb THEN
            IF slot.current_revision_id IS DISTINCT FROM row.id THEN RAISE EXCEPTION 'Review pointer lost its revision'; END IF;
            SELECT jsonb_build_object('sections',jsonb_agg(jsonb_build_object('type',section.type,'claims',coalesce((
                SELECT jsonb_agg(jsonb_build_object('text',c.statement,'evidenceIds',(
                    SELECT jsonb_agg(j.evidence_id ORDER BY j.evidence_id COLLATE "C") FROM report_provenance_private.claim_evidence j
                    WHERE (j.revision_id,j.section_position,j.claim_position)=(c.revision_id,c.section_position,c.claim_position))) ORDER BY c.claim_position)
                FROM report_provenance_private.claims c WHERE c.revision_id=row.id AND c.section_position=section.position), '[]'::jsonb)) ORDER BY section.position))
            INTO actual_candidate FROM public.report_template_versions t
              CROSS JOIN LATERAL unnest(t.sections) WITH ORDINALITY section(type, position) WHERE t.id=row.template_version_id;
            IF actual_candidate IS DISTINCT FROM expected->'candidate' THEN RAISE EXCEPTION 'Stored claim or scoped references differ'; END IF;
        ELSIF slot.current_revision_id IS NOT NULL OR EXISTS (SELECT FROM report_provenance_private.claims c WHERE c.revision_id=row.id) THEN
            RAISE EXCEPTION 'Rejected output created claims or a review target';
        END IF;
    END LOOP;
    IF has_function_privilege('authenticated',lookup,'EXECUTE') OR has_function_privilege('anon',lookup,'EXECUTE')
        OR NOT has_function_privilege('service_role',lookup,'EXECUTE') OR NOT EXISTS (
            SELECT FROM pg_proc WHERE oid=lookup::regprocedure AND prosecdef AND proowner='postgres'::regrole AND 'search_path=""'=ANY(proconfig)
        ) THEN RAISE EXCEPTION 'Unexpected provenance lookup grants, owner or search path'; END IF;
    RAISE NOTICE 'PASS: eight immutable revisions match preview/provider evidence, exact claims, provenance and pointers; denied/conflicted writers added no rows';
END;
$$;
