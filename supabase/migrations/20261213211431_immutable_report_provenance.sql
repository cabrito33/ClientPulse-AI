-- DP-06A: private snapshots and one service-only append transaction.
BEGIN;

CREATE SCHEMA report_provenance_private;
REVOKE ALL ON SCHEMA report_provenance_private FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.report_config_versions ADD CONSTRAINT config_version_exact_template_key
    UNIQUE (agency_id, client_id, id, template_version_id);

CREATE TABLE report_provenance_private.windows (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    agency_id uuid NOT NULL,
    client_id uuid NOT NULL,
    window_start timestamptz NOT NULL,
    window_end timestamptz NOT NULL,
    current_revision_id uuid,
    UNIQUE (agency_id, client_id, window_end),
    UNIQUE (agency_id, client_id, id),
    FOREIGN KEY (client_id, agency_id) REFERENCES public.clients(id, agency_id),
    CHECK (isfinite(window_start) AND isfinite(window_end) AND window_end - window_start = interval '168 hours'),
    CHECK (date_trunc('hour', window_end AT TIME ZONE 'UTC') = window_end AT TIME ZONE 'UTC')
);

CREATE TABLE report_provenance_private.revisions (
    id uuid PRIMARY KEY,
    agency_id uuid NOT NULL,
    client_id uuid NOT NULL,
    window_id uuid NOT NULL,
    predecessor_id uuid,
    config_version_id uuid NOT NULL,
    template_version_id uuid NOT NULL,
    mode text NOT NULL CHECK (mode IN ('manual', 'scheduled')),
    generated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    outcome text NOT NULL CHECK (outcome IN ('requires_semantic_review', 'invalid_candidate', 'provider_failure',
        'fallback_requires_review', 'failed')),
    diagnostics text[] NOT NULL CHECK (cardinality(diagnostics) <= 8 AND array_position(diagnostics, NULL) IS NULL AND
        diagnostics <@ ARRAY['invalid_schema','limit_exceeded','invalid_snapshot','unsupported_section','section_mismatch',
        'missing_evidence','invalid_evidence_id','duplicate_evidence','unknown_evidence','provider_failed','no_safe_candidate']),
    provider text CHECK (provider ~ '^[a-z][a-z0-9_-]{0,31}$'),
    actual_model text CHECK (actual_model ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$'),
    prompt_version text NOT NULL CHECK (prompt_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
    validation_policy_version text NOT NULL CHECK (validation_policy_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
    fallback_reason text CHECK (fallback_reason IN ('provider_failed','invalid_candidate','no_safe_candidate')),
    evidence_digest text NOT NULL CHECK (evidence_digest ~ '^evidence-v1[.][0-9a-f]{64}$'),
    preview_fingerprint text CHECK (preview_fingerprint ~ '^v1[.][0-9a-f]{64}$'),
    UNIQUE (window_id, id),
    FOREIGN KEY (agency_id, client_id, window_id) REFERENCES report_provenance_private.windows(agency_id, client_id, id),
    FOREIGN KEY (window_id, predecessor_id) REFERENCES report_provenance_private.revisions(window_id, id),
    FOREIGN KEY (agency_id, client_id, config_version_id, template_version_id)
        REFERENCES public.report_config_versions(agency_id, client_id, id, template_version_id),
    CHECK (predecessor_id IS DISTINCT FROM id),
    CHECK (mode <> 'manual' OR preview_fingerprint IS NOT NULL),
    CHECK ((outcome = 'fallback_requires_review') = (fallback_reason IS NOT NULL)),
    CHECK (actual_model IS NULL OR provider IS NOT NULL),
    CHECK ((outcome <> 'provider_failure' AND fallback_reason IS DISTINCT FROM 'provider_failed') OR actual_model IS NULL),
    CHECK (outcome NOT IN ('requires_semantic_review','invalid_candidate','provider_failure') OR provider IS NOT NULL),
    CHECK (CASE outcome
        WHEN 'requires_semantic_review' THEN cardinality(diagnostics) = 0
        WHEN 'invalid_candidate' THEN cardinality(diagnostics) > 0 AND NOT diagnostics && ARRAY['provider_failed','no_safe_candidate']
        WHEN 'provider_failure' THEN diagnostics = ARRAY['provider_failed']
        WHEN 'failed' THEN diagnostics = ARRAY['no_safe_candidate']
        ELSE true END)
);

ALTER TABLE report_provenance_private.windows ADD CONSTRAINT window_exact_current_revision
    FOREIGN KEY (id, current_revision_id) REFERENCES report_provenance_private.revisions(window_id, id);

CREATE FUNCTION report_provenance_private.utf16_length(value text)
RETURNS integer LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
    SELECT char_length(value) + regexp_count(value COLLATE "C", U&'[\+010000-\+10FFFF]');
$$;

CREATE TABLE report_provenance_private.evidence (
    revision_id uuid NOT NULL REFERENCES report_provenance_private.revisions(id) DEFERRABLE INITIALLY DEFERRED,
    local_id text NOT NULL CHECK (local_id ~ '^task-[1-9][0-9]{0,3}$'),
    title text NOT NULL CHECK (title ~ '[^[:space:]]' AND report_provenance_private.utf16_length(title) <= 160
        AND title !~* '([a-z][a-z0-9+.-]*://|www[.])'),
    status text NOT NULL CHECK (status IN ('done','in_progress','blocked','other')),
    PRIMARY KEY (revision_id, local_id)
);

CREATE TABLE report_provenance_private.claims (
    revision_id uuid NOT NULL REFERENCES report_provenance_private.revisions(id) DEFERRABLE INITIALLY DEFERRED,
    section_position smallint NOT NULL CHECK (section_position BETWEEN 1 AND 3),
    claim_position smallint NOT NULL CHECK (claim_position BETWEEN 1 AND 10),
    section_type text NOT NULL CHECK (section_type IN ('done','blockers','next_steps')),
    statement text NOT NULL CHECK (statement ~ '[^[:space:]]' AND report_provenance_private.utf16_length(statement) <= 600
        AND statement !~* '([a-z][a-z0-9+.-]*://|www[.])'),
    PRIMARY KEY (revision_id, section_position, claim_position)
);

CREATE TABLE report_provenance_private.claim_evidence (
    revision_id uuid NOT NULL,
    section_position smallint NOT NULL,
    claim_position smallint NOT NULL,
    evidence_id text NOT NULL,
    PRIMARY KEY (revision_id, section_position, claim_position, evidence_id),
    FOREIGN KEY (revision_id, section_position, claim_position)
        REFERENCES report_provenance_private.claims(revision_id, section_position, claim_position),
    FOREIGN KEY (revision_id, evidence_id) REFERENCES report_provenance_private.evidence(revision_id, local_id)
);

CREATE FUNCTION report_provenance_private.reject_history_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    RAISE EXCEPTION 'Report history is immutable.' USING ERRCODE='55000';
END;
$$;

CREATE FUNCTION report_provenance_private.require_unsealed_revision()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF EXISTS (SELECT FROM report_provenance_private.revisions WHERE id=NEW.revision_id) THEN
        RAISE EXCEPTION 'Report revision is already sealed.' USING ERRCODE='55000';
    END IF;
    RETURN NEW;
END;
$$;

DO $$
DECLARE tab text;
BEGIN
    FOREACH tab IN ARRAY ARRAY['windows','revisions','evidence','claims','claim_evidence'] LOOP
        EXECUTE format('ALTER TABLE report_provenance_private.%I ENABLE ROW LEVEL SECURITY', tab);
        IF tab <> 'windows' THEN
            EXECUTE format('CREATE TRIGGER reject_history_mutation BEFORE UPDATE OR DELETE OR TRUNCATE ON report_provenance_private.%I
                FOR EACH STATEMENT EXECUTE FUNCTION report_provenance_private.reject_history_mutation()', tab);
        END IF;
        IF tab IN ('evidence','claims','claim_evidence') THEN
            EXECUTE format('CREATE TRIGGER require_unsealed_revision BEFORE INSERT ON report_provenance_private.%I
                FOR EACH ROW EXECUTE FUNCTION report_provenance_private.require_unsealed_revision()', tab);
        END IF;
    END LOOP;
END;
$$;
CREATE TRIGGER immutable_window_scope BEFORE UPDATE OF id, agency_id, client_id, window_start, window_end OR DELETE OR TRUNCATE
    ON report_provenance_private.windows FOR EACH STATEMENT EXECUTE FUNCTION report_provenance_private.reject_history_mutation();

CREATE FUNCTION public.persist_report_revision(
    p_client_id uuid, p_expected_context jsonb, p_window_start timestamptz, p_window_end timestamptz,
    p_expected_revision_id uuid, p_mode text, p_provenance jsonb, p_evidence jsonb, p_candidate jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    agency uuid;
    context jsonb;
    pinned_sections jsonb;
    report_window report_provenance_private.windows%ROWTYPE;
    new_revision uuid := gen_random_uuid();
    outcome text := p_provenance->>'outcome';
    diagnostic_json jsonb := coalesce(p_provenance->'diagnostics', '[]'::jsonb);
    reviewable boolean := outcome IN ('requires_semantic_review','fallback_requires_review');
    section jsonb;
    section_position integer;
    claim jsonb;
    claim_position integer;
    digest text;
BEGIN
    -- The existing configuration save and assignment binding serialize on the same client row.
    SELECT c.agency_id INTO agency FROM public.clients c WHERE c.id=p_client_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Report client unavailable.' USING ERRCODE='42501'; END IF;
    PERFORM FROM report_assignment_private.active_assignments a WHERE a.agency_id=agency AND a.client_id=p_client_id FOR SHARE;
    context := public.resolve_report_generation_context(agency,p_client_id);
    IF context->>'route' IS DISTINCT FROM 'active' OR context IS DISTINCT FROM p_expected_context THEN
        RAISE EXCEPTION 'Report generation context changed.' USING ERRCODE='40001';
    END IF;
    pinned_sections := context#>'{presentation,sections}';

    IF p_window_start IS NULL OR p_window_end IS NULL OR NOT isfinite(p_window_start) OR NOT isfinite(p_window_end)
        OR p_window_end > statement_timestamp() OR p_window_end - p_window_start <> interval '168 hours'
        OR date_trunc('hour',p_window_end AT TIME ZONE 'UTC') <> p_window_end AT TIME ZONE 'UTC'
        OR extract(dow FROM p_window_end AT TIME ZONE 'UTC') <> (context->>'weeklyDay')::integer
        OR extract(hour FROM p_window_end AT TIME ZONE 'UTC') <> (context->>'weeklyHourUtc')::integer THEN
        RAISE EXCEPTION 'Invalid report window.' USING ERRCODE='22023';
    END IF;
    IF jsonb_typeof(p_provenance) IS DISTINCT FROM 'object' OR octet_length(p_provenance::text) > 2048
        OR jsonb_typeof(diagnostic_json) IS DISTINCT FROM 'array' OR jsonb_typeof(p_evidence) IS DISTINCT FROM 'array'
        OR octet_length(p_evidence::text) > 8388608 THEN
        RAISE EXCEPTION 'Invalid report input.' USING ERRCODE='22023';
    END IF;
    IF p_provenance - ARRAY['outcome','diagnostics','provider','actualModel','promptVersion','validationPolicyVersion',
                            'fallbackReason','previewFingerprint'] <> '{}'::jsonb
        OR EXISTS (SELECT FROM jsonb_each(p_provenance - 'diagnostics') field WHERE jsonb_typeof(field.value) NOT IN ('string','null'))
        OR EXISTS (SELECT FROM jsonb_array_elements(diagnostic_json) element WHERE jsonb_typeof(element) <> 'string')
        OR jsonb_array_length(diagnostic_json) > 8 OR jsonb_array_length(p_evidence) > 9999
        OR EXISTS (SELECT FROM jsonb_array_elements(p_evidence) entry WHERE jsonb_typeof(entry) <> 'object'
            OR entry - ARRAY['evidenceId','title','status'] <> '{}'::jsonb OR jsonb_typeof(entry->'evidenceId') IS DISTINCT FROM 'string'
            OR jsonb_typeof(entry->'title') IS DISTINCT FROM 'string' OR jsonb_typeof(entry->'status') IS DISTINCT FROM 'string')
        OR reviewable IS DISTINCT FROM (p_candidate IS NOT NULL) THEN
        RAISE EXCEPTION 'Invalid report input.' USING ERRCODE='22023';
    END IF;
    IF reviewable THEN
        IF jsonb_typeof(p_candidate) IS DISTINCT FROM 'object' OR p_candidate - 'sections' <> '{}'::jsonb
            OR jsonb_typeof(p_candidate->'sections') IS DISTINCT FROM 'array' OR octet_length(p_candidate::text) > 65536 THEN
            RAISE EXCEPTION 'Invalid structured candidate.' USING ERRCODE='22023';
        END IF;
        IF jsonb_array_length(p_candidate->'sections') <> jsonb_array_length(pinned_sections) THEN
            RAISE EXCEPTION 'Candidate sections differ from the template.' USING ERRCODE='22023';
        END IF;
    END IF;

    IF EXISTS (SELECT FROM report_provenance_private.windows w WHERE w.agency_id=agency AND w.client_id=p_client_id
        AND w.window_end <> p_window_end AND w.window_start < p_window_end AND w.window_end > p_window_start) THEN
        RAISE EXCEPTION 'Report window overlaps an existing window.' USING ERRCODE='40001';
    END IF;
    INSERT INTO report_provenance_private.windows(agency_id,client_id,window_start,window_end)
        VALUES (agency,p_client_id,p_window_start,p_window_end) ON CONFLICT (agency_id,client_id,window_end) DO NOTHING;
    SELECT * INTO STRICT report_window FROM report_provenance_private.windows w
        WHERE (w.agency_id,w.client_id,w.window_end)=(agency,p_client_id,p_window_end) FOR UPDATE;
    IF report_window.current_revision_id IS DISTINCT FROM p_expected_revision_id THEN
        RAISE EXCEPTION 'Report review revision changed.' USING ERRCODE='40001';
    END IF;

    INSERT INTO report_provenance_private.evidence(revision_id,local_id,title,status)
        SELECT new_revision, entry->>'evidenceId', entry->>'title', entry->>'status' FROM jsonb_array_elements(p_evidence) entry;
    SELECT 'evidence-v1.' || encode(sha256(convert_to(E'evidence-v1\n' || coalesce(string_agg(
        format('%s:%s%s:%s%s:%s',octet_length(convert_to(e.local_id,'UTF8')),e.local_id,
            octet_length(convert_to(e.title,'UTF8')),e.title,octet_length(convert_to(e.status,'UTF8')),e.status),
        '' ORDER BY e.local_id COLLATE "C"),''),'UTF8')),'hex') INTO digest
        FROM report_provenance_private.evidence e WHERE e.revision_id=new_revision;

    IF reviewable THEN
        FOR section, section_position IN SELECT value, ordinality FROM jsonb_array_elements(p_candidate->'sections') WITH ORDINALITY LOOP
            IF jsonb_typeof(section) IS DISTINCT FROM 'object' OR section - ARRAY['type','claims'] <> '{}'::jsonb
                OR section->'type' IS DISTINCT FROM pinned_sections->(section_position-1)
                OR jsonb_typeof(section->'claims') IS DISTINCT FROM 'array' THEN
                RAISE EXCEPTION 'Invalid structured section.' USING ERRCODE='22023';
            END IF;
            IF jsonb_array_length(section->'claims') > 10 THEN
                RAISE EXCEPTION 'Claim limit exceeded.' USING ERRCODE='22023';
            END IF;
            FOR claim, claim_position IN SELECT value, ordinality FROM jsonb_array_elements(section->'claims') WITH ORDINALITY LOOP
                IF jsonb_typeof(claim) IS DISTINCT FROM 'object' OR claim - ARRAY['text','evidenceIds'] <> '{}'::jsonb
                    OR jsonb_typeof(claim->'text') IS DISTINCT FROM 'string' OR jsonb_typeof(claim->'evidenceIds') IS DISTINCT FROM 'array' THEN
                    RAISE EXCEPTION 'Invalid structured claim.' USING ERRCODE='22023';
                END IF;
                IF jsonb_array_length(claim->'evidenceIds') NOT BETWEEN 1 AND 6 OR EXISTS (
                    SELECT FROM jsonb_array_elements(claim->'evidenceIds') reference WHERE jsonb_typeof(reference) <> 'string'
                ) THEN RAISE EXCEPTION 'Invalid claim references.' USING ERRCODE='22023'; END IF;

                INSERT INTO report_provenance_private.claims VALUES
                    (new_revision,section_position,claim_position,section->>'type',claim->>'text');
                INSERT INTO report_provenance_private.claim_evidence
                    SELECT new_revision,section_position,claim_position,value FROM jsonb_array_elements_text(claim->'evidenceIds');
            END LOOP;
        END LOOP;
    END IF;

    -- Inserting the revision seals the children. Deferred FKs still require their parent at commit.
    INSERT INTO report_provenance_private.revisions(id,agency_id,client_id,window_id,predecessor_id,config_version_id,template_version_id,
        mode,outcome,diagnostics,provider,actual_model,prompt_version,validation_policy_version,fallback_reason,evidence_digest,preview_fingerprint)
        VALUES (new_revision,agency,p_client_id,report_window.id,p_expected_revision_id,(context->>'versionId')::uuid,(context->>'templateVersionId')::uuid,
        p_mode,outcome,ARRAY(SELECT jsonb_array_elements_text(diagnostic_json)),p_provenance->>'provider',p_provenance->>'actualModel',
        p_provenance->>'promptVersion',p_provenance->>'validationPolicyVersion',p_provenance->>'fallbackReason',digest,p_provenance->>'previewFingerprint');
    IF reviewable THEN
        UPDATE report_provenance_private.windows SET current_revision_id=new_revision WHERE id=report_window.id;
    END IF;
    RETURN new_revision;
EXCEPTION WHEN check_violation OR unique_violation OR foreign_key_violation OR not_null_violation THEN
    RAISE EXCEPTION 'Report revision violates persistence constraints.' USING ERRCODE=SQLSTATE;
END;
$$;

REVOKE ALL ON ALL TABLES IN SCHEMA report_provenance_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA report_provenance_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.persist_report_revision(uuid,jsonb,timestamptz,timestamptz,uuid,text,jsonb,jsonb,jsonb)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.persist_report_revision(uuid,jsonb,timestamptz,timestamptz,uuid,text,jsonb,jsonb,jsonb)
    TO service_role;

COMMIT;
