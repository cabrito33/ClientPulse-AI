-- DP-07B: immutable human approval and recipient change invalidation.
BEGIN;

CREATE TABLE report_provenance_private.recipient_versions (
    client_id uuid PRIMARY KEY REFERENCES public.clients(id) ON DELETE CASCADE,
    version_id uuid NOT NULL
);
ALTER TABLE report_provenance_private.recipient_versions ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION report_provenance_private.rotate_recipient_version()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    INSERT INTO report_provenance_private.recipient_versions(client_id,version_id)
        VALUES (NEW.id,gen_random_uuid()) ON CONFLICT (client_id) DO UPDATE SET version_id=excluded.version_id;
    RETURN NEW;
END;
$$;
CREATE TRIGGER rotate_recipient_version AFTER UPDATE ON public.clients
    FOR EACH ROW WHEN (OLD.email COLLATE "C" IS DISTINCT FROM NEW.email COLLATE "C")
    EXECUTE FUNCTION report_provenance_private.rotate_recipient_version();

CREATE TABLE report_provenance_private.approvals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    agency_id uuid NOT NULL,
    client_id uuid NOT NULL,
    window_id uuid NOT NULL,
    revision_id uuid NOT NULL,
    approved_by uuid NOT NULL,
    approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    validation_policy_version text NOT NULL,
    confirmation jsonb NOT NULL,
    render_digest text NOT NULL CHECK (render_digest ~ '^render-v1[.][0-9a-f]{64}$'),
    channel text NOT NULL CHECK (channel='email'),
    destination text NOT NULL,
    recipient_binding text NOT NULL CHECK (recipient_binding ~ '^recipient-v1[.][0-9a-f]{64}$'),
    FOREIGN KEY (agency_id,client_id,window_id) REFERENCES report_provenance_private.windows(agency_id,client_id,id),
    FOREIGN KEY (window_id,revision_id) REFERENCES report_provenance_private.revisions(window_id,id),
    UNIQUE (revision_id,recipient_binding,approved_by)
);
ALTER TABLE report_provenance_private.approvals ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER immutable_approval BEFORE UPDATE OR DELETE OR TRUNCATE ON report_provenance_private.approvals
    FOR EACH STATEMENT EXECUTE FUNCTION report_provenance_private.reject_history_mutation();

-- Share the exact DP-07A projection and digest with the future approval transaction.
CREATE FUNCTION public.read_report_approval(
    p_actor_id uuid, p_client_id uuid, p_window_start timestamptz, p_window_end timestamptz, p_revision_id uuid
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    revision jsonb := public.read_report_revision(p_actor_id,p_client_id,p_window_start,p_window_end,p_revision_id);
    pinned report_provenance_private.revisions%ROWTYPE;
    address text;
    recipient_version uuid;
    binding text;
    policy text;
    claim_ids jsonb;
    invalid_claim boolean;
    blocked text;
    effective jsonb;
BEGIN
    IF revision IS NULL THEN RETURN NULL; END IF;
    SELECT * INTO STRICT pinned FROM report_provenance_private.revisions WHERE id=(revision->>'revisionId')::uuid;
    SELECT c.email, v.version_id INTO STRICT address, recipient_version
        FROM public.clients c LEFT JOIN report_provenance_private.recipient_versions v ON v.client_id=c.id
        WHERE (c.id,c.agency_id)=(pinned.client_id,pinned.agency_id);
    -- One ASCII dot-atom address with DNS-shaped labels. Preserve both parts exactly, including case and aliases.
    IF octet_length(address)<=254 AND length(split_part(address,'@',1))<=64 AND address COLLATE "C" ~
        '^[A-Za-z0-9!#$%&''*+/=?^_`{|}~-]+([.][A-Za-z0-9!#$%&''*+/=?^_`{|}~-]+)*@[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?([.][A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$' THEN
        binding := 'recipient-v1.' || encode(sha256(convert_to(
            E'recipient-v1\n' || jsonb_build_array(p_client_id,'email',address,recipient_version)::text,'UTF8')),'hex');
    END IF;
    policy := coalesce(pinned.correction_policy_version,pinned.validation_policy_version);
    SELECT coalesce(jsonb_agg(format('%s.%s',s.pos,c.pos) ORDER BY s.pos,c.pos),'[]'::jsonb),
        coalesce(bool_or(coalesce(jsonb_array_length(nullif(c.claim->'evidenceIds','null')),0) NOT BETWEEN 1 AND 6 OR
            btrim(c.claim->>'text', U&'\0009\000A\000B\000C\000D\0020\0085\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')=''),false)
        INTO claim_ids, invalid_claim
        FROM jsonb_array_elements(nullif(revision->'sections','null')) WITH ORDINALITY s(section,pos)
        CROSS JOIN LATERAL jsonb_array_elements(s.section->'claims') WITH ORDINALITY c(claim,pos);
    blocked := CASE
        WHEN NOT (revision->>'reviewable')::boolean THEN 'not_reviewable'
        WHEN revision->>'revisionId' IS DISTINCT FROM revision->>'currentRevisionId' THEN 'revision_conflict'
        WHEN pinned.correction_outcome='no_content' OR claim_ids='[]'::jsonb THEN 'no_content'
        WHEN invalid_claim THEN 'invalid_claims'
        WHEN policy<>'cp2-claims-pg-v1' THEN 'unsupported_policy'
        WHEN pinned.context_digest IS NULL OR pinned.context_digest IS DISTINCT FROM
            report_provenance_private.correction_context_digest(pinned.agency_id,pinned.client_id) THEN 'historical_context_changed'
        WHEN binding IS NULL THEN 'invalid_recipient'
    END;
    IF blocked IS NULL THEN
        SELECT jsonb_build_object('approvalId',a.id,'revisionId',a.revision_id,'approvedAt',a.approved_at) INTO effective
        FROM report_provenance_private.approvals a WHERE a.revision_id=pinned.id AND a.approved_by=p_actor_id
            AND a.recipient_binding=binding AND a.destination COLLATE "C"=address COLLATE "C" AND a.channel='email'
            AND a.render_digest=revision->>'renderDigest' AND a.validation_policy_version=policy;
    END IF;
    RETURN revision || jsonb_build_object('approval',jsonb_build_object(
        'eligible',blocked IS NULL,'blockingReasons',CASE WHEN blocked IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(blocked) END,
        'validationPolicyVersion',policy,'requiredConfirmations',jsonb_build_object('version','review-v1','claimIds',claim_ids,
            'checks',jsonb_build_array('claimsReviewed','deliverableConfirmed','recipientConfirmed')),
        'recipientIntent',CASE WHEN binding IS NOT NULL THEN
            jsonb_build_object('channel','email','destination',address,'binding',binding) END,
        'effectiveApproval',effective));
END;
$$;

CREATE FUNCTION public.approve_report_revision(
    p_actor_id uuid, p_session_id uuid, p_client_id uuid, p_window_start timestamptz, p_window_end timestamptz,
    p_expected_revision_id uuid, p_render_digest text, p_recipient_binding text, p_confirmation jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    agency uuid;
    win report_provenance_private.windows%ROWTYPE;
    review jsonb;
    approval jsonb;
    saved report_provenance_private.approvals%ROWTYPE;
BEGIN
    SELECT c.agency_id INTO agency FROM public.clients c JOIN public.agencies a ON a.id=c.agency_id
        WHERE c.id=p_client_id AND a.user_id=p_actor_id FOR UPDATE OF c;
    PERFORM FROM public.agencies a WHERE a.id=agency AND a.user_id=p_actor_id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Report revision unavailable.' USING ERRCODE='42501'; END IF;
    PERFORM FROM report_assignment_private.active_assignments a WHERE a.agency_id=agency AND a.client_id=p_client_id FOR SHARE;
    SELECT * INTO win FROM report_provenance_private.windows w
        WHERE (w.agency_id,w.client_id,w.window_start,w.window_end)=(agency,p_client_id,p_window_start,p_window_end) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Report revision unavailable.' USING ERRCODE='42501'; END IF;
    PERFORM FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id
        WHERE (s.id,s.user_id)=(p_session_id,p_actor_id) AND NOT u.is_anonymous
            AND (s.not_after IS NULL OR s.not_after>clock_timestamp()) FOR SHARE OF s;
    IF NOT FOUND THEN RETURN jsonb_build_object('code','reviewer_session_required'); END IF;
    IF p_expected_revision_id IS NULL OR win.current_revision_id IS DISTINCT FROM p_expected_revision_id THEN
        RETURN jsonb_build_object('code','revision_conflict');
    END IF;
    review := public.read_report_approval(p_actor_id,p_client_id,p_window_start,p_window_end,p_expected_revision_id);
    approval := review->'approval';
    IF (approval->>'eligible')::boolean IS DISTINCT FROM true THEN
        RETURN jsonb_build_object('code',approval#>>'{blockingReasons,0}');
    END IF;
    IF p_render_digest IS DISTINCT FROM review->>'renderDigest' THEN
        RETURN jsonb_build_object('code','render_digest_changed');
    END IF;
    IF p_recipient_binding IS DISTINCT FROM approval#>>'{recipientIntent,binding}' THEN
        RETURN jsonb_build_object('code','recipient_changed');
    END IF;
    IF p_confirmation IS DISTINCT FROM jsonb_build_object(
        'version','review-v1','claimIds',approval#>'{requiredConfirmations,claimIds}',
        'claimsReviewed',true,'deliverableConfirmed',true,'recipientConfirmed',true) THEN
        RETURN jsonb_build_object('code','confirmation_incomplete');
    END IF;
    IF approval->'effectiveApproval' <> 'null'::jsonb THEN
        RETURN approval->'effectiveApproval';
    END IF;
    INSERT INTO report_provenance_private.approvals(agency_id,client_id,window_id,revision_id,approved_by,
        validation_policy_version,confirmation,render_digest,channel,destination,recipient_binding)
    VALUES (agency,p_client_id,win.id,p_expected_revision_id,p_actor_id,approval->>'validationPolicyVersion',
        p_confirmation,p_render_digest,'email',approval#>>'{recipientIntent,destination}',p_recipient_binding)
    RETURNING * INTO saved;
    RETURN jsonb_build_object('approvalId',saved.id,'revisionId',saved.revision_id,'approvedAt',saved.approved_at);
END;
$$;

REVOKE ALL ON report_provenance_private.recipient_versions, report_provenance_private.approvals
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION report_provenance_private.rotate_recipient_version(),
    public.read_report_approval(uuid,uuid,timestamptz,timestamptz,uuid),
    public.approve_report_revision(uuid,uuid,uuid,timestamptz,timestamptz,uuid,text,text,jsonb)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.read_report_approval(uuid,uuid,timestamptz,timestamptz,uuid),
    public.approve_report_revision(uuid,uuid,uuid,timestamptz,timestamptz,uuid,text,text,jsonb) TO service_role;

COMMIT;
