-- DP-07A: an authorized reviewer boundary over the existing immutable history.
BEGIN;

ALTER TABLE report_provenance_private.revisions
    ADD COLUMN context_digest bytea CHECK (octet_length(context_digest)=32),
    ADD COLUMN edited_by uuid,
    ADD COLUMN edited_at timestamptz,
    ADD COLUMN generation_revision_id uuid,
    ADD COLUMN correction_outcome text CHECK (correction_outcome IN ('requires_semantic_review','no_content')),
    ADD COLUMN correction_policy_version text CHECK (correction_policy_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
    ADD FOREIGN KEY (window_id,generation_revision_id) REFERENCES report_provenance_private.revisions(window_id,id),
    ADD CHECK (CASE WHEN edited_by IS NULL THEN
        edited_at IS NULL AND generation_revision_id IS NULL AND correction_outcome IS NULL AND correction_policy_version IS NULL
        ELSE edited_at IS NOT NULL AND generation_revision_id IS NOT NULL AND correction_outcome IS NOT NULL
            AND correction_policy_version IS NOT NULL
            AND context_digest IS NOT NULL AND predecessor_id IS NOT NULL AND generation_revision_id <> id
            AND outcome IN ('requires_semantic_review','fallback_requires_review') END);

CREATE FUNCTION report_provenance_private.correction_context_digest(agency uuid, client uuid)
RETURNS bytea LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT CASE WHEN context->>'route'='active'
        THEN sha256(convert_to((context - 'activeMappings')::text,'UTF8')) END
    FROM (SELECT public.resolve_report_generation_context(agency,client) AS context) resolved;
$$;

CREATE FUNCTION report_provenance_private.pin_correction_context()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF NEW.edited_by IS NULL THEN
        NEW.context_digest := report_provenance_private.correction_context_digest(NEW.agency_id,NEW.client_id);
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER pin_correction_context BEFORE INSERT ON report_provenance_private.revisions
    FOR EACH ROW EXECUTE FUNCTION report_provenance_private.pin_correction_context();

CREATE FUNCTION report_provenance_private.render_digest(deliverable jsonb)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
    SELECT 'render-v1.' || encode(sha256(convert_to(E'render-v1\n' || deliverable::text,'UTF8')),'hex');
$$;

CREATE FUNCTION public.read_report_revision(
    p_actor_id uuid, p_client_id uuid, p_window_start timestamptz, p_window_end timestamptz, p_revision_id uuid
) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT jsonb_build_object(
        'revisionId', r.id, 'currentRevisionId', w.current_revision_id, 'predecessorId', r.predecessor_id,
        'clientId', w.client_id,
        'windowStart', to_char(w.window_start AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'windowEnd', to_char(w.window_end AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'configVersionId', r.config_version_id, 'templateVersionId', r.template_version_id,
        'presentation', presentation.value, 'sections', CASE WHEN deliverable.value IS NOT NULL THEN sections.value END,
        'evidence', evidence.value, 'evidenceDigest', r.evidence_digest, 'previewFingerprint', r.preview_fingerprint,
        'outcome', coalesce(r.correction_outcome,r.outcome), 'reviewable', deliverable.value IS NOT NULL,
        'deliverable', deliverable.value, 'renderDigest', report_provenance_private.render_digest(deliverable.value),
        'generation', jsonb_build_object('revisionId', coalesce(r.generation_revision_id,r.id), 'mode', r.mode,
            'generatedAt', r.generated_at, 'provider', r.provider, 'actualModel', r.actual_model,
            'promptVersion', r.prompt_version, 'validationPolicyVersion', r.validation_policy_version,
            'outcome', r.outcome, 'diagnostics', r.diagnostics, 'fallbackReason', r.fallback_reason),
        'correction', CASE WHEN r.edited_by IS NOT NULL THEN jsonb_build_object(
            'actorId', r.edited_by, 'editedAt', r.edited_at, 'validationPolicyVersion', r.correction_policy_version) END)
    FROM report_provenance_private.windows w
    JOIN public.agencies a ON a.id=w.agency_id AND a.user_id=p_actor_id
    JOIN report_provenance_private.revisions r ON r.window_id=w.id AND r.id=coalesce(p_revision_id,w.current_revision_id)
    JOIN public.report_config_versions v
        ON (v.agency_id,v.client_id,v.id,v.template_version_id)=(r.agency_id,r.client_id,r.config_version_id,r.template_version_id)
    JOIN public.report_template_versions t ON (t.agency_id,t.id)=(v.agency_id,v.template_version_id)
    CROSS JOIN LATERAL (
        SELECT jsonb_build_object('language',v.language,'tone',v.tone,'detail',v.detail,'sections',t.sections) AS value
    ) presentation
    CROSS JOIN LATERAL (
        SELECT coalesce(jsonb_agg(jsonb_build_object('evidenceId',e.local_id,'title',e.title,'status',e.status)
            ORDER BY e.local_id COLLATE "C"),'[]'::jsonb) AS value
        FROM report_provenance_private.evidence e WHERE e.revision_id=r.id
    ) evidence
    CROSS JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('type',p.kind,'claims',claims.review) ORDER BY p.pos) AS value,
            jsonb_agg(jsonb_build_object('type',p.kind,'claims',claims.recipient) ORDER BY p.pos) AS recipient
        FROM unnest(t.sections) WITH ORDINALITY p(kind,pos)
        CROSS JOIN LATERAL (
            SELECT coalesce(jsonb_agg(jsonb_build_object('text',c.statement,'evidenceIds',(
                SELECT jsonb_agg(e.evidence_id ORDER BY e.evidence_id COLLATE "C")
                FROM report_provenance_private.claim_evidence e WHERE
                    (e.revision_id,e.section_position,e.claim_position)=(c.revision_id,c.section_position,c.claim_position)
            )) ORDER BY c.claim_position),'[]'::jsonb) AS review,
                coalesce(jsonb_agg(c.statement ORDER BY c.claim_position),'[]'::jsonb) AS recipient
            FROM report_provenance_private.claims c WHERE c.revision_id=r.id AND c.section_position=p.pos
        ) claims
    ) sections
    CROSS JOIN LATERAL (
        SELECT CASE WHEN r.outcome IN ('requires_semantic_review','fallback_requires_review') THEN
            jsonb_build_object('format','report-text-v1','language',v.language,'tone',v.tone,'detail',v.detail,
                'sections',sections.recipient) END AS value
    ) deliverable
    WHERE (w.client_id,w.window_start,w.window_end)=(p_client_id,p_window_start,p_window_end);
$$;

CREATE FUNCTION public.correct_report_revision(
    p_actor_id uuid, p_client_id uuid, p_window_start timestamptz, p_window_end timestamptz,
    p_expected_revision_id uuid, p_candidate text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    agency uuid;
    win report_provenance_private.windows%ROWTYPE;
    previous report_provenance_private.revisions%ROWTYPE;
    candidate jsonb;
    pinned_sections text[];
    section jsonb;
    section_pos integer;
    claim jsonb;
    claim_pos integer;
    new_id uuid := gen_random_uuid();
    result text := 'no_content';
BEGIN
    -- Same lock order as generation: client, assignment, exact window. Recheck ownership under lock.
    SELECT c.agency_id INTO agency FROM public.clients c JOIN public.agencies a ON a.id=c.agency_id
        WHERE c.id=p_client_id AND a.user_id=p_actor_id FOR UPDATE OF c;
    PERFORM FROM public.agencies a WHERE a.id=agency AND a.user_id=p_actor_id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Report revision unavailable.' USING ERRCODE='42501'; END IF;
    PERFORM FROM report_assignment_private.active_assignments a WHERE a.agency_id=agency AND a.client_id=p_client_id FOR SHARE;
    SELECT * INTO win FROM report_provenance_private.windows w
        WHERE (w.agency_id,w.client_id,w.window_start,w.window_end)=(agency,p_client_id,p_window_start,p_window_end) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Report revision unavailable.' USING ERRCODE='42501'; END IF;
    IF p_expected_revision_id IS NULL OR win.current_revision_id IS DISTINCT FROM p_expected_revision_id THEN
        RAISE EXCEPTION 'Report review revision changed.' USING ERRCODE='40001';
    END IF;
    SELECT * INTO STRICT previous FROM report_provenance_private.revisions
        WHERE window_id=win.id AND id=p_expected_revision_id;
    IF previous.outcome NOT IN ('requires_semantic_review','fallback_requires_review') OR previous.context_digest IS NULL
        OR previous.context_digest IS DISTINCT FROM report_provenance_private.correction_context_digest(agency,p_client_id) THEN
        RAISE EXCEPTION 'Report revision cannot be corrected in the active context.' USING ERRCODE='55000';
    END IF;
    SELECT t.sections INTO STRICT pinned_sections FROM public.report_template_versions t
        WHERE (t.agency_id,t.id)=(agency,previous.template_version_id);
    IF p_candidate IS NULL OR octet_length(p_candidate)>32768 THEN
        RAISE EXCEPTION 'Invalid correction.' USING ERRCODE='22023';
    END IF;
    candidate := p_candidate::jsonb;
    IF jsonb_typeof(candidate) IS DISTINCT FROM 'object' OR candidate-'sections'<>'{}'::jsonb
        OR jsonb_typeof(candidate->'sections') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Invalid correction.' USING ERRCODE='22023';
    END IF;
    IF jsonb_array_length(candidate->'sections')<>cardinality(pinned_sections) THEN
        RAISE EXCEPTION 'Invalid correction sections.' USING ERRCODE='22023';
    END IF;

    INSERT INTO report_provenance_private.evidence(revision_id,local_id,title,status)
        SELECT new_id,e.local_id,e.title,e.status FROM report_provenance_private.evidence e WHERE e.revision_id=previous.id;
    FOR section,section_pos IN SELECT value,ordinality FROM jsonb_array_elements(candidate->'sections') WITH ORDINALITY LOOP
        IF jsonb_typeof(section) IS DISTINCT FROM 'object' OR section-ARRAY['type','claims']<>'{}'::jsonb
            OR section->'type' IS DISTINCT FROM to_jsonb(pinned_sections[section_pos])
            OR jsonb_typeof(section->'claims') IS DISTINCT FROM 'array' THEN
            RAISE EXCEPTION 'Invalid correction section.' USING ERRCODE='22023';
        END IF;
        IF jsonb_array_length(section->'claims')>10 THEN RAISE EXCEPTION 'Claim limit exceeded.' USING ERRCODE='22023'; END IF;
        FOR claim,claim_pos IN SELECT value,ordinality FROM jsonb_array_elements(section->'claims') WITH ORDINALITY LOOP
            IF jsonb_typeof(claim) IS DISTINCT FROM 'object' OR claim-ARRAY['text','evidenceIds']<>'{}'::jsonb
                OR jsonb_typeof(claim->'text') IS DISTINCT FROM 'string'
                OR jsonb_typeof(claim->'evidenceIds') IS DISTINCT FROM 'array'
                OR btrim(claim->>'text', U&'\0009\000A\000B\000C\000D\0020\0085\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')='' THEN
                RAISE EXCEPTION 'Invalid correction claim.' USING ERRCODE='22023';
            END IF;
            IF jsonb_array_length(claim->'evidenceIds') NOT BETWEEN 1 AND 6 OR EXISTS (
                SELECT FROM jsonb_array_elements(claim->'evidenceIds') ref WHERE jsonb_typeof(ref)<>'string'
            ) THEN RAISE EXCEPTION 'Invalid correction references.' USING ERRCODE='22023'; END IF;
            INSERT INTO report_provenance_private.claims VALUES (new_id,section_pos,claim_pos,section->>'type',claim->>'text');
            INSERT INTO report_provenance_private.claim_evidence
                SELECT new_id,section_pos,claim_pos,value FROM jsonb_array_elements_text(claim->'evidenceIds');
            result := 'requires_semantic_review';
        END LOOP;
    END LOOP;
    INSERT INTO report_provenance_private.revisions(id,agency_id,client_id,window_id,predecessor_id,config_version_id,
        template_version_id,mode,generated_at,outcome,diagnostics,provider,actual_model,prompt_version,validation_policy_version,
        fallback_reason,evidence_digest,preview_fingerprint,context_digest,edited_by,edited_at,generation_revision_id,
        correction_outcome,correction_policy_version)
    VALUES (new_id,agency,p_client_id,win.id,previous.id,previous.config_version_id,previous.template_version_id,
        previous.mode,previous.generated_at,previous.outcome,previous.diagnostics,previous.provider,previous.actual_model,
        previous.prompt_version,previous.validation_policy_version,previous.fallback_reason,previous.evidence_digest,
        previous.preview_fingerprint,previous.context_digest,p_actor_id,clock_timestamp(),
        coalesce(previous.generation_revision_id,previous.id),result,'cp2-claims-pg-v1');
    UPDATE report_provenance_private.windows SET current_revision_id=new_id WHERE id=win.id;
    RETURN jsonb_build_object('revisionId',new_id,'outcome',result);
EXCEPTION WHEN check_violation OR unique_violation OR foreign_key_violation OR not_null_violation
    OR invalid_text_representation OR untranslatable_character THEN
    RAISE EXCEPTION 'Invalid correction.' USING ERRCODE='22023';
END;
$$;

REVOKE ALL ON FUNCTION report_provenance_private.correction_context_digest(uuid,uuid),
    report_provenance_private.pin_correction_context(), report_provenance_private.render_digest(jsonb)
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.read_report_revision(uuid,uuid,timestamptz,timestamptz,uuid),
    public.correct_report_revision(uuid,uuid,timestamptz,timestamptz,uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.read_report_revision(uuid,uuid,timestamptz,timestamptz,uuid),
    public.correct_report_revision(uuid,uuid,timestamptz,timestamptz,uuid,text) TO service_role;

COMMIT;
