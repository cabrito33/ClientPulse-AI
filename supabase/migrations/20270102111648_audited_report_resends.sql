-- DP-13B.2: an ordinary claim can authorize one deliberately confirmed resend.
BEGIN;

CREATE TABLE report_provenance_private.delivery_resends (
    id uuid PRIMARY KEY,
    original_claim_id uuid NOT NULL UNIQUE REFERENCES report_provenance_private.delivery_claims(id),
    original_attempt_id uuid NOT NULL REFERENCES report_provenance_private.delivery_attempts(id),
    original_outcome text NOT NULL CHECK (original_outcome IN ('accepted','permanent_rejection')),
    approval_id uuid NOT NULL REFERENCES report_provenance_private.approvals(id),
    requested_by uuid NOT NULL,
    request_id uuid NOT NULL,
    reason text NOT NULL CHECK (octet_length(reason) BETWEEN 10 AND 500 AND reason COLLATE "C" !~ '[[:cntrl:]]'),
    confirmation jsonb NOT NULL,
    provider_profile text NOT NULL CHECK (provider_profile COLLATE "C" ~ '^[a-z][a-z0-9._-]{0,63}$'),
    request_body text NOT NULL,
    request_digest text NOT NULL CHECK (request_digest=encode(sha256(convert_to(request_body,'UTF8')),'hex')),
    authorized_at timestamptz NOT NULL,
    lease_until timestamptz NOT NULL CHECK (lease_until=authorized_at+interval '60 seconds'),
    UNIQUE (requested_by,request_id)
);

CREATE TABLE report_provenance_private.delivery_resend_observations (
    resend_id uuid PRIMARY KEY REFERENCES report_provenance_private.delivery_resends(id),
    outcome text NOT NULL CHECK (outcome IN ('accepted','permanent_rejection','retryable_not_accepted',
        'unknown','timeout_after_possible_acceptance')),
    reference text CHECK (reference COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$'),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK ((outcome IN ('accepted','permanent_rejection','retryable_not_accepted'))=(reference IS NOT NULL))
);

ALTER TABLE report_provenance_private.delivery_resends ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_provenance_private.delivery_resend_observations ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER immutable_resend BEFORE UPDATE OR DELETE OR TRUNCATE ON report_provenance_private.delivery_resends
    FOR EACH STATEMENT EXECUTE FUNCTION report_provenance_private.reject_history_mutation();
CREATE TRIGGER immutable_resend_observation BEFORE UPDATE OR DELETE OR TRUNCATE ON report_provenance_private.delivery_resend_observations
    FOR EACH STATEMENT EXECUTE FUNCTION report_provenance_private.reject_history_mutation();
REVOKE ALL ON report_provenance_private.delivery_resends, report_provenance_private.delivery_resend_observations
    FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.authorize_report_resend(
    p_agency_id uuid, p_client_id uuid, p_claim_id uuid, p_actor_id uuid, p_session_id uuid, p_request_id uuid,
    p_confirmation jsonb, p_reason text, p_provider_profile text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    win report_provenance_private.windows%ROWTYPE;
    ordinary report_provenance_private.delivery_attempts%ROWTYPE;
    resend report_provenance_private.delivery_resends%ROWTYPE;
    reason_text text := btrim(p_reason,U&'\0009\000A\000B\000C\000D\0020\0085\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
    effective_outcome text;
    observed text;
    review jsonb;
    approved_id uuid;
    resend_id uuid := gen_random_uuid();
    body text;
    now_utc timestamptz;
BEGIN
    IF p_request_id IS NULL OR p_provider_profile IS NULL OR p_provider_profile COLLATE "C" !~ '^[a-z][a-z0-9._-]{0,63}$'
        OR p_reason IS NULL OR octet_length(p_reason)>500 OR octet_length(reason_text)<10
        OR p_reason COLLATE "C" ~ '[[:cntrl:]]' THEN
        RETURN jsonb_build_object('code','invalid_request');
    END IF;
    IF p_confirmation->'confirmed' IS DISTINCT FROM 'true'::jsonb OR octet_length(p_confirmation::text)>512 THEN
        RETURN jsonb_build_object('code','confirmation_required');
    END IF;

    -- Match the lock order used by approval and ordinary claims.
    PERFORM FROM public.clients c JOIN public.agencies a ON a.id=c.agency_id
        WHERE (c.id,c.agency_id,a.user_id)=(p_client_id,p_agency_id,p_actor_id) FOR UPDATE OF c;
    IF NOT FOUND THEN RETURN jsonb_build_object('code','not_found'); END IF;
    PERFORM FROM public.agencies a WHERE (a.id,a.user_id)=(p_agency_id,p_actor_id) FOR SHARE;
    IF NOT FOUND THEN RETURN jsonb_build_object('code','not_found'); END IF;
    PERFORM FROM report_assignment_private.active_assignments a
        WHERE (a.agency_id,a.client_id)=(p_agency_id,p_client_id) FOR SHARE;
    SELECT w.* INTO win FROM report_provenance_private.windows w
        JOIN report_provenance_private.delivery_claims d ON d.window_id=w.id
        WHERE (w.agency_id,w.client_id,d.id)=(p_agency_id,p_client_id,p_claim_id) FOR UPDATE OF w;
    IF NOT FOUND THEN RETURN jsonb_build_object('code','not_found'); END IF;
    PERFORM FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id
        WHERE (s.id,s.user_id)=(p_session_id,p_actor_id) AND NOT u.is_anonymous
            AND (s.not_after IS NULL OR s.not_after>clock_timestamp()) FOR SHARE OF s;
    IF NOT FOUND THEN RETURN jsonb_build_object('code','reviewer_session_required'); END IF;

    SELECT * INTO resend FROM report_provenance_private.delivery_resends r WHERE r.original_claim_id=p_claim_id;
    IF FOUND THEN
        IF (resend.requested_by,resend.request_id) IS DISTINCT FROM (p_actor_id,p_request_id) THEN
            RETURN jsonb_build_object('code','resend_limit');
        END IF;
        IF resend.reason IS DISTINCT FROM reason_text OR resend.confirmation IS DISTINCT FROM p_confirmation THEN
            RETURN jsonb_build_object('code','request_conflict');
        END IF;
        SELECT o.outcome INTO observed FROM report_provenance_private.delivery_resend_observations o WHERE o.resend_id=resend.id;
        RETURN jsonb_build_object('status','already_requested','resendId',resend.id,'outcome',
            coalesce(observed,CASE WHEN resend.lease_until<=clock_timestamp() THEN 'unknown' ELSE 'processing' END));
    END IF;

    PERFORM FROM report_provenance_private.delivery_executions e WHERE e.claim_id=p_claim_id FOR SHARE;
    IF NOT FOUND THEN RETURN jsonb_build_object('code','original_unsettled'); END IF;
    SELECT * INTO ordinary FROM report_provenance_private.delivery_attempts t WHERE t.claim_id=p_claim_id
        ORDER BY t.attempt_number DESC LIMIT 1;
    effective_outcome := coalesce(ordinary.reconciled_outcome,ordinary.outcome);
    IF effective_outcome IS NULL OR effective_outcome NOT IN ('accepted','permanent_rejection') THEN
        RETURN jsonb_build_object('code','original_unsettled');
    END IF;

    review := public.read_report_approval(p_actor_id,p_client_id,win.window_start,win.window_end,win.current_revision_id);
    approved_id := (review#>>'{approval,effectiveApproval,approvalId}')::uuid;
    IF approved_id IS NULL OR p_confirmation IS DISTINCT FROM jsonb_build_object(
        'confirmed',true,'approvalId',approved_id,'revisionId',win.current_revision_id,
        'recipientBinding',review#>>'{approval,recipientIntent,binding}','renderDigest',review->>'renderDigest') THEN
        RETURN jsonb_build_object('code','approval_required');
    END IF;

    -- Freeze the exact bytes that the simulator receives. The audit ID is also the single-attempt fence.
    body := jsonb_build_object('claimId',p_claim_id,'resendId',resend_id,'approvalId',approved_id,
        'revisionId',win.current_revision_id,'channel','email','destination',review#>>'{approval,recipientIntent,destination}',
        'recipientBinding',review#>>'{approval,recipientIntent,binding}','renderDigest',review->>'renderDigest',
        'deliverable',review->'deliverable')::text;
    now_utc := clock_timestamp();
    INSERT INTO report_provenance_private.delivery_resends(id,original_claim_id,original_attempt_id,original_outcome,approval_id,
        requested_by,request_id,reason,confirmation,provider_profile,request_body,request_digest,authorized_at,lease_until)
    VALUES (resend_id,p_claim_id,ordinary.id,effective_outcome,approved_id,p_actor_id,p_request_id,reason_text,p_confirmation,
        p_provider_profile,body,encode(sha256(convert_to(body,'UTF8')),'hex'),now_utc,now_utc+interval '60 seconds')
    ON CONFLICT DO NOTHING RETURNING * INTO resend;
    IF NOT FOUND THEN RETURN jsonb_build_object('code','request_conflict'); END IF;
    RETURN jsonb_build_object('status','permitted','resendId',resend.id,'providerKey','cp2-resend-v1-' || resend.id::text,
        'requestDigest',resend.request_digest,'requestBody',resend.request_body,'leaseUntil',resend.lease_until);
END;
$$;

CREATE FUNCTION public.record_report_resend_observation(
    p_agency_id uuid, p_client_id uuid, p_resend_id uuid, p_provider_profile text, p_outcome text, p_reference text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    resend report_provenance_private.delivery_resends%ROWTYPE;
    saved report_provenance_private.delivery_resend_observations%ROWTYPE;
BEGIN
    IF p_outcome IS NULL OR p_outcome NOT IN ('accepted','permanent_rejection','retryable_not_accepted',
        'unknown','timeout_after_possible_acceptance')
        OR ((p_outcome IN ('accepted','permanent_rejection','retryable_not_accepted')) IS DISTINCT FROM (p_reference IS NOT NULL))
        OR (p_reference IS NOT NULL AND p_reference COLLATE "C" !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$') THEN
        RETURN jsonb_build_object('code','invalid_observation');
    END IF;
    SELECT r.* INTO resend FROM report_provenance_private.delivery_resends r
        JOIN report_provenance_private.delivery_claims d ON d.id=r.original_claim_id
        JOIN report_provenance_private.windows w ON w.id=d.window_id
        WHERE (w.agency_id,w.client_id,r.id)=(p_agency_id,p_client_id,p_resend_id) FOR UPDATE OF r;
    IF NOT FOUND THEN RETURN jsonb_build_object('code','not_found'); END IF;
    IF resend.provider_profile IS DISTINCT FROM p_provider_profile THEN
        RETURN jsonb_build_object('code','invalid_binding');
    END IF;
    SELECT * INTO saved FROM report_provenance_private.delivery_resend_observations o WHERE o.resend_id=p_resend_id;
    IF FOUND THEN
        RETURN CASE WHEN (saved.outcome,saved.reference) IS NOT DISTINCT FROM (p_outcome,p_reference)
            THEN jsonb_build_object('status','already_recorded') ELSE jsonb_build_object('code','state_conflict') END;
    END IF;
    INSERT INTO report_provenance_private.delivery_resend_observations(resend_id,outcome,reference)
        VALUES (p_resend_id,p_outcome,p_reference);
    RETURN jsonb_build_object('status','recorded');
END;
$$;

REVOKE ALL ON FUNCTION public.authorize_report_resend(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,text,text),
    public.record_report_resend_observation(uuid,uuid,uuid,text,text,text)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.authorize_report_resend(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,text,text),
    public.record_report_resend_observation(uuid,uuid,uuid,text,text,text) TO service_role;

COMMIT;
