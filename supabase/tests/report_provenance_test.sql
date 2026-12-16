-- Run in a rolled-back transaction after fixtures/report_assignment_fixture.sql.
CREATE FUNCTION pg_temp.assert_sqlstate(expected text, command text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN
        EXECUTE command;
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE <> expected THEN RAISE; END IF;
        RETURN;
    END;
    RAISE EXCEPTION 'Expected SQLSTATE %', expected;
END;
$$;

CREATE FUNCTION pg_temp.append_test_revision(
    client uuid, context jsonb, expected uuid, result text, evidence jsonb, candidate jsonb,
    window_end timestamptz DEFAULT '2026-12-07 09:00+00', reason text DEFAULT NULL, model text DEFAULT NULL
) RETURNS uuid LANGUAGE sql AS $$
    SELECT public.persist_report_revision(client,context,window_end-interval '168 hours',window_end,expected,'manual',
        jsonb_build_object('outcome',result,'provider','synthetic','actualModel',model,'promptVersion','fixture-v1',
            'validationPolicyVersion','fixture-dp05-v1','fallbackReason',reason,'previewFingerprint','v1.'||repeat('b',64),
            'diagnostics',CASE result WHEN 'invalid_candidate' THEN ARRAY['unknown_evidence']
                WHEN 'provider_failure' THEN ARRAY['provider_failed'] WHEN 'failed' THEN ARRAY['no_safe_candidate'] ELSE ARRAY[]::text[] END),
        evidence,candidate);
$$;

DO $$
DECLARE
    has_approval boolean;
    owner_a constant uuid := 'a3000000-0000-4000-8000-000000000001';
    owner_b constant uuid := 'a3000000-0000-4000-8000-000000000002';
    client_a constant uuid := 'a3100000-0000-4000-8000-000000000001';
    sibling constant uuid := 'a3100000-0000-4000-8000-000000000002';
    foreign_client constant uuid := 'a3100000-0000-4000-8000-000000000004';
    agency_a uuid;
    agency_b uuid;
    template_a uuid;
    template_b uuid;
    config_a uuid;
    ctx_a jsonb;
    ctx_sibling jsonb;
    ctx_foreign jsonb;
    evidence_a constant jsonb := '[{"evidenceId":"task-1","title":"Task A: revisão","status":"done"},
        {"evidenceId":"task-2","title":"Cheque de cor","status":"in_progress"}]';
    evidence_b constant jsonb := '[{"evidenceId":"task-1","title":"Scoped sibling task","status":"done"}]';
    candidate_a constant jsonb := '{"sections":[{"type":"done","claims":[
        {"text":"Synthetic work statement","evidenceIds":["task-1","task-2"]},
        {"text":"Second synthetic statement","evidenceIds":["task-1"]}]},{"type":"blockers","claims":[]}]}';
    candidate_b constant jsonb := '{"sections":[{"type":"done","claims":[
        {"text":"Scoped sibling statement","evidenceIds":["task-1"]}]},{"type":"blockers","claims":[]}]}';
    first_a uuid;
    second_a uuid;
    first_b uuid;
    foreign_revision uuid;
    fallback uuid;
    invalid_revision uuid;
    failure uuid;
    no_candidate uuid;
    before_sizes jsonb;
    after_sizes jsonb;
    api_role text;
    tab text;
    proc constant text := 'public.persist_report_revision(uuid,jsonb,timestamptz,timestamptz,uuid,text,jsonb,jsonb,jsonb)';
BEGIN
    SELECT id INTO STRICT agency_a FROM public.agencies WHERE user_id=owner_a;
    SELECT id INTO STRICT agency_b FROM public.agencies WHERE user_id=owner_b;
    PERFORM set_config('request.jwt.claim.sub',owner_a::text,true);
    template_a := public.save_report_template(NULL,'{done,blockers}','en','formal','brief');
    config_a := report_assignment_private.save_configuration(true,client_a,NULL,template_a,'en','formal','brief',1,9,
        'shared-board','client-field','a-option');
    PERFORM report_assignment_private.save_configuration(true,sibling,NULL,template_a,'en','formal','brief',1,9,
        'shared-board','client-field','b-option');
    PERFORM set_config('request.jwt.claim.sub',owner_b::text,true);
    template_b := public.save_report_template(NULL,'{done,blockers}','en','formal','brief');
    PERFORM report_assignment_private.save_configuration(true,foreign_client,NULL,template_b,'en','formal','brief',1,9,
        'shared-board','agency-b-field','a-option');
    ctx_a := public.resolve_report_generation_context(agency_a,client_a);
    ctx_sibling := public.resolve_report_generation_context(agency_a,sibling);
    ctx_foreign := public.resolve_report_generation_context(agency_b,foreign_client);

    first_a := pg_temp.append_test_revision(client_a,ctx_a,NULL,'requires_semantic_review',evidence_a,candidate_a);
    first_b := pg_temp.append_test_revision(sibling,ctx_sibling,NULL,'requires_semantic_review',evidence_b,candidate_b);
    foreign_revision := pg_temp.append_test_revision(foreign_client,ctx_foreign,NULL,'requires_semantic_review',evidence_b,candidate_b);
    second_a := pg_temp.append_test_revision(client_a,ctx_a,first_a,'requires_semantic_review',
        jsonb_build_array(evidence_a->1,evidence_a->0),candidate_a);

    IF (SELECT count(*) FROM report_provenance_private.claims WHERE revision_id=first_a) <> 2
        OR (SELECT count(*) FROM report_provenance_private.claim_evidence WHERE revision_id=first_a AND evidence_id='task-1') <> 2
        OR (SELECT count(*) FROM report_provenance_private.claim_evidence WHERE revision_id=first_a AND claim_position=1) <> 2
        OR (SELECT title FROM report_provenance_private.evidence WHERE revision_id=first_b AND local_id='task-1') IS DISTINCT FROM 'Scoped sibling task'
        OR (SELECT title FROM report_provenance_private.evidence WHERE revision_id=second_a AND local_id='task-1') IS DISTINCT FROM 'Task A: revisão'
        OR (SELECT predecessor_id FROM report_provenance_private.revisions WHERE id=second_a) IS DISTINCT FROM first_a THEN
        RAISE EXCEPTION 'Scoped evidence or ordered claims changed';
    END IF;
    IF (SELECT count(*) FROM report_provenance_private.revisions WHERE id IN (first_a,second_a)
        AND evidence_digest='evidence-v1.82fa1ef940d170aa9e3c34e4797274bb375bede75ac6165e0287808351dc75d3') <> 2
        OR (SELECT r.evidence_digest FROM report_provenance_private.revisions r WHERE id=first_a) IS NOT DISTINCT FROM
           (SELECT r.evidence_digest FROM report_provenance_private.revisions r WHERE id=first_b) THEN
        RAISE EXCEPTION 'Evidence digest changed with ordering or failed to bind content';
    END IF;
    IF report_provenance_private.utf16_length(U&'a\+01F680') <> 3 THEN RAISE EXCEPTION 'Incorrect UTF-16 length'; END IF;
    RAISE NOTICE 'PASS: scoped shared-board revisions, repeated local IDs, many-to-many claims and reference digest';

    SELECT jsonb_build_array((SELECT count(*) FROM report_provenance_private.windows),(SELECT count(*) FROM report_provenance_private.revisions),
        (SELECT count(*) FROM report_provenance_private.evidence),(SELECT count(*) FROM report_provenance_private.claims),
        (SELECT count(*) FROM report_provenance_private.claim_evidence)) INTO before_sizes;
    -- This inserts a different window, evidence and a claim before the composite evidence FK fails.
    PERFORM pg_temp.assert_sqlstate('23503',format('SELECT pg_temp.append_test_revision(%L,%L,NULL,%L,%L,%L,%L)',
        sibling,ctx_sibling,'requires_semantic_review',evidence_b,candidate_a,'2026-11-30 09:00+00'));
    PERFORM pg_temp.assert_sqlstate('23505',format('SELECT pg_temp.append_test_revision(%L,%L,%L,%L,%L,%L)',
        client_a,ctx_a,second_a,'requires_semantic_review',evidence_a||jsonb_build_array(evidence_a->0),candidate_a));
    PERFORM pg_temp.assert_sqlstate('23505',format('SELECT pg_temp.append_test_revision(%L,%L,%L,%L,%L,%L)',
        client_a,ctx_a,second_a,'requires_semantic_review',evidence_a,jsonb_set(candidate_a,'{sections,0,claims,0,evidenceIds}','["task-1","task-1"]')));
    PERFORM pg_temp.assert_sqlstate('22023',format('SELECT pg_temp.append_test_revision(%L,%L,%L,%L,%L,%L)',
        client_a,ctx_a,second_a,'requires_semantic_review',evidence_a,jsonb_set(candidate_a,'{sections,0,claims,0,evidenceIds}','[]')));
    PERFORM pg_temp.assert_sqlstate('22023',format('SELECT pg_temp.append_test_revision(%L,%L,%L,%L,%L,%L,%L)',
        client_a,ctx_a,second_a,'requires_semantic_review',evidence_a,candidate_a,'2026-12-07 10:00+00'));
    PERFORM pg_temp.assert_sqlstate('40001',format('SELECT pg_temp.append_test_revision(%L,%L,%L,%L,%L,%L)',
        client_a,ctx_a,first_a,'requires_semantic_review',evidence_a,candidate_a));
    PERFORM pg_temp.assert_sqlstate('40001',format('SELECT pg_temp.append_test_revision(%L,%L,%L,%L,%L,%L)',
        sibling,ctx_a,first_b,'requires_semantic_review',evidence_b,candidate_b));
    PERFORM pg_temp.assert_sqlstate('40001',format('SELECT pg_temp.append_test_revision(%L,%L,%L,%L,%L,%L)',
        foreign_client,ctx_a,foreign_revision,'requires_semantic_review',evidence_b,candidate_b));
    PERFORM pg_temp.assert_sqlstate('40001',format('SELECT pg_temp.append_test_revision(%L,%L,%L,%L,%L,%L)',
        client_a,jsonb_set(ctx_a,'{templateVersionId}',to_jsonb(template_b)),second_a,'requires_semantic_review',evidence_a,candidate_a));
    PERFORM pg_temp.assert_sqlstate('23503',format('UPDATE report_provenance_private.windows SET current_revision_id=%L WHERE current_revision_id=%L',first_b,second_a));
    PERFORM pg_temp.assert_sqlstate('23503',format('UPDATE report_provenance_private.windows SET current_revision_id=%L WHERE current_revision_id=%L',foreign_revision,second_a));
    PERFORM pg_temp.assert_sqlstate('23503',format('INSERT INTO report_provenance_private.revisions
        SELECT (jsonb_populate_record(NULL::report_provenance_private.revisions,
          to_jsonb(r) || jsonb_build_object(''id'',gen_random_uuid(),''config_version_id'',%L::uuid))).*
        FROM report_provenance_private.revisions r WHERE r.id=%L',ctx_sibling->>'versionId',first_a));
    PERFORM pg_temp.assert_sqlstate('23503',format('INSERT INTO report_provenance_private.revisions
        SELECT (jsonb_populate_record(NULL::report_provenance_private.revisions,
          to_jsonb(r) || jsonb_build_object(''id'',gen_random_uuid(),''template_version_id'',%L::uuid))).*
        FROM report_provenance_private.revisions r WHERE r.id=%L',template_b,first_a));
    PERFORM pg_temp.assert_sqlstate('55000',format('UPDATE report_provenance_private.revisions SET actual_model=%L WHERE id=%L','rewritten',first_a));
    PERFORM pg_temp.assert_sqlstate('55000',format('DELETE FROM report_provenance_private.claims WHERE revision_id=%L',first_a));
    PERFORM pg_temp.assert_sqlstate('55000',format('INSERT INTO report_provenance_private.evidence VALUES (%L,%L,%L,%L)',first_a,'task-99','Late evidence','done'));
    PERFORM pg_temp.assert_sqlstate('22023',format('SELECT pg_temp.append_test_revision(%L,%L,%L,%L,%L,%L)',
        client_a,ctx_a,second_a,'invalid_candidate',evidence_a,candidate_a));
    PERFORM pg_temp.assert_sqlstate('23514',format('SELECT pg_temp.append_test_revision(%L,%L,%L,%L,%L,NULL,%L,NULL,%L)',
        client_a,ctx_a,second_a,'provider_failure',evidence_a,'2026-12-07 09:00+00','invented-model'));
    SELECT jsonb_build_array((SELECT count(*) FROM report_provenance_private.windows),(SELECT count(*) FROM report_provenance_private.revisions),
        (SELECT count(*) FROM report_provenance_private.evidence),(SELECT count(*) FROM report_provenance_private.claims),
        (SELECT count(*) FROM report_provenance_private.claim_evidence)) INTO after_sizes;
    IF before_sizes <> after_sizes THEN RAISE EXCEPTION 'A failed append left partial data'; END IF;
    RAISE NOTICE 'PASS: cross-scope and cross-revision denial, duplicates, immutable history and atomic rollback';

    invalid_revision := pg_temp.append_test_revision(client_a,ctx_a,second_a,'invalid_candidate',evidence_a,NULL);
    failure := pg_temp.append_test_revision(client_a,ctx_a,second_a,'provider_failure',evidence_a,NULL);
    no_candidate := pg_temp.append_test_revision(client_a,ctx_a,second_a,'failed',evidence_a,NULL);
    fallback := pg_temp.append_test_revision(client_a,ctx_a,second_a,'fallback_requires_review',
        jsonb_set(evidence_a,'{1,title}','"Revised evidence"'),candidate_a,'2026-12-07 09:00+00','provider_failed');
    IF EXISTS (SELECT FROM report_provenance_private.claims WHERE revision_id IN (invalid_revision,failure,no_candidate))
        OR (SELECT count(*) FROM report_provenance_private.revisions WHERE
            (id=invalid_revision AND diagnostics=ARRAY['unknown_evidence']) OR
            (id=failure AND diagnostics=ARRAY['provider_failed'] AND actual_model IS NULL) OR
            (id=no_candidate AND diagnostics=ARRAY['no_safe_candidate']) OR
            (id=fallback AND fallback_reason='provider_failed' AND actual_model IS NULL)) <> 4
        OR (SELECT current_revision_id FROM report_provenance_private.windows WHERE agency_id=agency_a AND client_id=client_a) IS DISTINCT FROM fallback
        OR (SELECT r.evidence_digest FROM report_provenance_private.revisions r WHERE id=fallback) IS NOT DISTINCT FROM
           (SELECT r.evidence_digest FROM report_provenance_private.revisions r WHERE id=second_a)
        OR EXISTS (SELECT FROM information_schema.columns WHERE table_schema='report_provenance_private'
            AND table_name IN ('windows','revisions','evidence','claims','claim_evidence')
            AND column_name IN ('approval_id','approved_at','delivery_status','recipient')) THEN RAISE EXCEPTION 'Incorrect fallback or authority state'; END IF;
    IF to_regclass('report_provenance_private.approvals') IS NOT NULL THEN
        EXECUTE 'SELECT EXISTS (SELECT FROM report_provenance_private.approvals)' INTO has_approval;
        IF has_approval THEN RAISE EXCEPTION 'Generation created approval records'; END IF;
    END IF;
    RAISE NOTICE 'PASS: invalid, failed, provider-failure and reviewable fallback provenance without approval';

    PERFORM set_config('request.jwt.claim.sub',owner_a::text,true);
    PERFORM report_assignment_private.save_configuration(true,client_a,config_a,template_a,'en','formal','brief',0,9,
        'shared-board','client-field','a-new-option');
    PERFORM pg_temp.assert_sqlstate('40001',format('SELECT pg_temp.append_test_revision(%L,%L,%L,%L,%L,%L)',
        client_a,ctx_a,fallback,'requires_semantic_review',evidence_a,candidate_a));
    ctx_a := public.resolve_report_generation_context(agency_a,client_a);
    PERFORM pg_temp.assert_sqlstate('40001',format('SELECT pg_temp.append_test_revision(%L,%L,NULL,%L,%L,%L,%L)',
        client_a,ctx_a,'requires_semantic_review',evidence_a,candidate_a,'2026-12-06 09:00+00'));
    RAISE NOTICE 'PASS: stale generation context and changed-slot overlapping window rejected';

    FOREACH api_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
        IF has_schema_privilege(api_role,'report_provenance_private','USAGE')
            OR has_function_privilege(api_role,proc,'EXECUTE') <> (api_role='service_role') THEN
            RAISE EXCEPTION 'Unexpected provenance privilege for %', api_role;
        END IF;
        FOREACH tab IN ARRAY ARRAY['windows','revisions','evidence','claims','claim_evidence'] LOOP
            IF has_table_privilege(api_role,'report_provenance_private.'||tab,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
                OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid=('report_provenance_private.'||tab)::regclass) THEN
                RAISE EXCEPTION 'Unexpected table privilege or RLS for % on %', api_role,tab;
            END IF;
        END LOOP;
    END LOOP;
    RAISE NOTICE 'PASS: private schema, RLS and service-only append privileges';
END;
$$;
