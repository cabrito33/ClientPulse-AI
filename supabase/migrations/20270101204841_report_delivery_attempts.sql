-- DP-13A: persist ordinary attempts before handing a transport permit to a worker.
BEGIN;

CREATE TABLE report_provenance_private.delivery_executions (
    claim_id uuid PRIMARY KEY REFERENCES report_provenance_private.delivery_claims(id),
    provider_profile text NOT NULL CHECK (provider_profile COLLATE "C" ~ '^[a-z][a-z0-9._-]{0,63}$'),
    provider_key text NOT NULL UNIQUE,
    dedup_seconds integer CHECK (dedup_seconds BETWEEN 1 AND 86400)
);

CREATE TABLE report_provenance_private.delivery_attempts (
    claim_id uuid NOT NULL REFERENCES report_provenance_private.delivery_executions(claim_id),
    attempt_number smallint NOT NULL CHECK (attempt_number BETWEEN 1 AND 3),
    id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    request_digest text NOT NULL CHECK (request_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    opened_at timestamptz NOT NULL,
    lease_until timestamptz NOT NULL CHECK (lease_until > opened_at),
    dedup_until timestamptz,
    outcome text CHECK (outcome IN ('accepted','permanent_rejection','retryable_not_accepted',
        'unknown','timeout_after_possible_acceptance','lease_expired')),
    outcome_at timestamptz,
    outcome_reference text,
    reconciled_outcome text CHECK (reconciled_outcome IN ('accepted','permanent_rejection','retryable_not_accepted')),
    reconciled_at timestamptz,
    reconciliation_reference text,
    PRIMARY KEY (claim_id,attempt_number),
    CHECK ((outcome IS NULL) = (outcome_at IS NULL)),
    CHECK (coalesce(outcome IN ('accepted','permanent_rejection','retryable_not_accepted'),false)
        = (outcome_reference IS NOT NULL)),
    CHECK (CASE WHEN reconciled_outcome IS NULL THEN reconciled_at IS NULL AND reconciliation_reference IS NULL
        ELSE outcome IS NOT NULL AND outcome IN ('unknown','timeout_after_possible_acceptance','lease_expired')
            AND reconciled_at IS NOT NULL AND reconciliation_reference IS NOT NULL END)
);
CREATE UNIQUE INDEX one_processing_delivery_attempt ON report_provenance_private.delivery_attempts(claim_id)
    WHERE outcome IS NULL;

ALTER TABLE report_provenance_private.delivery_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_provenance_private.delivery_attempts ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER immutable_delivery_execution BEFORE UPDATE OR DELETE OR TRUNCATE ON report_provenance_private.delivery_executions
    FOR EACH STATEMENT EXECUTE FUNCTION report_provenance_private.reject_history_mutation();
CREATE TRIGGER retain_delivery_attempt BEFORE DELETE OR TRUNCATE ON report_provenance_private.delivery_attempts
    FOR EACH STATEMENT EXECUTE FUNCTION report_provenance_private.reject_history_mutation();
REVOKE ALL ON report_provenance_private.delivery_executions, report_provenance_private.delivery_attempts
    FROM PUBLIC, anon, authenticated, service_role;

-- A DP-12-only claim may already have reached a provider. Enroll only on the fresh claim result.
CREATE FUNCTION public.prepare_report_delivery(
    p_agency_id uuid, p_client_id uuid, p_window_start timestamptz, p_window_end timestamptz, p_channel text,
    p_mode text, p_actor_id uuid, p_session_id uuid, p_revision_id uuid, p_approval_id uuid,
    p_provider_profile text, p_dedup_seconds integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    claim jsonb;
    claim_id uuid;
BEGIN
    IF p_provider_profile IS NULL OR p_provider_profile COLLATE "C" !~ '^[a-z][a-z0-9._-]{0,63}$'
        OR (p_dedup_seconds IS NOT NULL AND p_dedup_seconds NOT BETWEEN 1 AND 86400) THEN
        RETURN jsonb_build_object('code','invalid_request');
    END IF;
    claim := public.claim_report_delivery(p_agency_id,p_client_id,p_window_start,p_window_end,p_channel,p_mode,
        p_actor_id,p_session_id,p_revision_id,p_approval_id);
    IF claim->>'status' IS DISTINCT FROM 'claimed' THEN RETURN claim; END IF;

    claim_id := (claim->>'claimId')::uuid;
    INSERT INTO report_provenance_private.delivery_executions(claim_id,provider_profile,provider_key,dedup_seconds)
        VALUES (claim_id,p_provider_profile,'cp2-delivery-v1-' || claim_id::text,p_dedup_seconds);
    RETURN jsonb_build_object('status','prepared','claimId',claim_id);
END;
$$;

CREATE FUNCTION public.read_report_delivery_work(p_agency_id uuid, p_client_id uuid, p_claim_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT jsonb_build_object('claimId',d.id,'approvalId',a.id,'revisionId',a.revision_id,
        'channel',d.channel,'destination',a.destination,'recipientBinding',a.recipient_binding,
        'renderDigest',a.render_digest,'deliverable',d.deliverable,'providerProfile',e.provider_profile,
        'providerKey',e.provider_key,'attemptId',t.id,'attemptNumber',t.attempt_number,
        'requestDigest',t.request_digest,'leaseUntil',t.lease_until,'dedupUntil',t.dedup_until,
        'status',CASE WHEN t.id IS NULL THEN 'pending'
            WHEN t.outcome IS NULL AND t.lease_until <= statement_timestamp() THEN 'lease_expired'
            ELSE coalesce(t.reconciled_outcome,t.outcome,'processing') END,
        'outcomeReference',coalesce(t.reconciliation_reference,t.outcome_reference))
    FROM report_provenance_private.delivery_executions e
    JOIN report_provenance_private.delivery_claims d ON d.id=e.claim_id
    JOIN report_provenance_private.windows w ON w.id=d.window_id
    JOIN report_provenance_private.approvals a ON (a.window_id,a.id,a.channel)=(w.id,d.approval_id,d.channel)
    LEFT JOIN LATERAL (
        SELECT * FROM report_provenance_private.delivery_attempts t WHERE t.claim_id=e.claim_id
        ORDER BY t.attempt_number DESC LIMIT 1
    ) t ON true
    WHERE (w.agency_id,w.client_id,e.claim_id)=(p_agency_id,p_client_id,p_claim_id)
$$;

-- Serialize permits and observations on the same scoped row.
CREATE FUNCTION report_provenance_private.lock_delivery_execution(p_agency_id uuid, p_client_id uuid, p_claim_id uuid)
RETURNS SETOF report_provenance_private.delivery_executions LANGUAGE sql VOLATILE SET search_path = '' AS $$
    SELECT e.* FROM report_provenance_private.delivery_executions e
    JOIN report_provenance_private.delivery_claims d ON d.id=e.claim_id
    JOIN report_provenance_private.windows w ON w.id=d.window_id
    WHERE (w.agency_id,w.client_id,e.claim_id)=(p_agency_id,p_client_id,p_claim_id)
    FOR UPDATE OF e
$$;

CREATE FUNCTION report_provenance_private.expire_delivery_lease(p_attempt_id uuid, p_now timestamptz)
RETURNS void LANGUAGE sql VOLATILE SET search_path = '' AS $$
    UPDATE report_provenance_private.delivery_attempts SET outcome='lease_expired', outcome_at=p_now
    WHERE id=p_attempt_id AND outcome IS NULL AND lease_until<=p_now
$$;

CREATE FUNCTION public.begin_report_delivery_attempt(
    p_agency_id uuid, p_client_id uuid, p_claim_id uuid, p_provider_profile text, p_request_digest text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    execution report_provenance_private.delivery_executions%ROWTYPE;
    previous report_provenance_private.delivery_attempts%ROWTYPE;
    attempt report_provenance_private.delivery_attempts%ROWTYPE;
    current_time_utc timestamptz;
    lease_end timestamptz;
    dedup_end timestamptz;
    next_attempt integer := 1;
    retry_at timestamptz;
    effective_outcome text;
BEGIN
    SELECT * INTO execution FROM report_provenance_private.lock_delivery_execution(p_agency_id,p_client_id,p_claim_id);
    IF NOT FOUND THEN RETURN jsonb_build_object('code','not_found'); END IF;
    IF p_provider_profile IS DISTINCT FROM execution.provider_profile OR p_request_digest IS NULL
        OR p_request_digest COLLATE "C" !~ '^[a-f0-9]{64}$' THEN
        RETURN jsonb_build_object('code','invalid_binding');
    END IF;

    current_time_utc := clock_timestamp();
    lease_end := current_time_utc + interval '60 seconds';
    SELECT * INTO previous FROM report_provenance_private.delivery_attempts t WHERE t.claim_id=p_claim_id
        ORDER BY attempt_number DESC LIMIT 1;
    IF FOUND THEN
        IF previous.outcome IS NULL THEN
            IF previous.lease_until > current_time_utc THEN RETURN jsonb_build_object('code','processing'); END IF;
            PERFORM report_provenance_private.expire_delivery_lease(previous.id,current_time_utc);
            RETURN jsonb_build_object('code','reconciliation_required');
        END IF;
        effective_outcome := coalesce(previous.reconciled_outcome,previous.outcome);
        IF effective_outcome IN ('unknown','timeout_after_possible_acceptance','lease_expired') THEN
            RETURN jsonb_build_object('code','reconciliation_required');
        END IF;
        IF effective_outcome IN ('accepted','permanent_rejection') THEN
            RETURN jsonb_build_object('code','delivery_closed');
        END IF;
        IF p_request_digest IS DISTINCT FROM previous.request_digest THEN
            RETURN jsonb_build_object('code','invalid_binding');
        END IF;
        IF previous.attempt_number=3 THEN RETURN jsonb_build_object('code','attempt_limit'); END IF;

        next_attempt := previous.attempt_number + 1;
        retry_at := coalesce(previous.reconciled_at,previous.outcome_at)
            + CASE previous.attempt_number WHEN 1 THEN interval '60 seconds' ELSE interval '300 seconds' END;
        dedup_end := previous.dedup_until;
        IF dedup_end IS NULL THEN RETURN jsonb_build_object('code','dedup_unavailable'); END IF;
        IF greatest(retry_at,current_time_utc) + interval '60 seconds' >= dedup_end THEN
            RETURN jsonb_build_object('code','dedup_expired');
        END IF;
        IF current_time_utc < retry_at THEN RETURN jsonb_build_object('code','retry_wait','retryAt',retry_at); END IF;
    ELSIF execution.dedup_seconds IS NOT NULL THEN
        dedup_end := current_time_utc + make_interval(secs => execution.dedup_seconds);
    END IF;

    INSERT INTO report_provenance_private.delivery_attempts(claim_id,attempt_number,request_digest,opened_at,lease_until,dedup_until)
        VALUES (p_claim_id,next_attempt,p_request_digest,current_time_utc,lease_end,dedup_end) RETURNING * INTO attempt;
    RETURN jsonb_build_object('status','permitted','attemptId',attempt.id,'attemptNumber',attempt.attempt_number,
        'providerKey',execution.provider_key,'leaseUntil',attempt.lease_until,'dedupUntil',attempt.dedup_until);
END;
$$;

CREATE FUNCTION public.record_report_delivery_observation(
    p_agency_id uuid, p_client_id uuid, p_claim_id uuid, p_attempt_id uuid, p_provider_profile text,
    p_source text, p_outcome text, p_reference text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    execution report_provenance_private.delivery_executions%ROWTYPE;
    attempt report_provenance_private.delivery_attempts%ROWTYPE;
    observed_at timestamptz;
BEGIN
    IF p_source IS NULL OR p_source NOT IN ('worker','reconciliation') OR p_outcome IS NULL OR
        p_outcome NOT IN ('accepted','permanent_rejection','retryable_not_accepted','unknown','timeout_after_possible_acceptance')
        OR (p_source='reconciliation' AND p_outcome IN ('unknown','timeout_after_possible_acceptance'))
        OR ((p_source='reconciliation' OR p_outcome IN ('accepted','permanent_rejection','retryable_not_accepted'))
            IS DISTINCT FROM (p_reference IS NOT NULL))
        OR (p_reference IS NOT NULL AND p_reference COLLATE "C" !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$') THEN
        RETURN jsonb_build_object('code','invalid_observation');
    END IF;
    SELECT * INTO execution FROM report_provenance_private.lock_delivery_execution(p_agency_id,p_client_id,p_claim_id);
    IF NOT FOUND THEN RETURN jsonb_build_object('code','not_found'); END IF;
    IF p_provider_profile IS DISTINCT FROM execution.provider_profile THEN
        RETURN jsonb_build_object('code','invalid_binding');
    END IF;
    SELECT * INTO attempt FROM report_provenance_private.delivery_attempts t WHERE t.claim_id=p_claim_id
        ORDER BY attempt_number DESC LIMIT 1;
    IF NOT FOUND OR attempt.id IS DISTINCT FROM p_attempt_id THEN
        RETURN jsonb_build_object('code','stale_attempt');
    END IF;

    observed_at := clock_timestamp();
    IF attempt.outcome IS NULL AND attempt.lease_until<=observed_at THEN
        PERFORM report_provenance_private.expire_delivery_lease(attempt.id,observed_at);
        attempt.outcome := 'lease_expired';
    END IF;
    IF p_source='worker' THEN
        IF (attempt.outcome,attempt.outcome_reference) IS NOT DISTINCT FROM (p_outcome,p_reference) THEN
            RETURN jsonb_build_object('status','already_recorded');
        END IF;
        IF attempt.outcome IS NOT NULL THEN RETURN jsonb_build_object('code','state_conflict'); END IF;
        UPDATE report_provenance_private.delivery_attempts
            SET outcome=p_outcome, outcome_at=observed_at, outcome_reference=p_reference WHERE id=attempt.id;
    ELSE
        IF (attempt.reconciled_outcome,attempt.reconciliation_reference) IS NOT DISTINCT FROM (p_outcome,p_reference) THEN
            RETURN jsonb_build_object('status','already_recorded');
        END IF;
        IF attempt.outcome IS NULL OR attempt.outcome NOT IN ('unknown','timeout_after_possible_acceptance','lease_expired')
            OR attempt.reconciled_outcome IS NOT NULL THEN
            RETURN jsonb_build_object('code','state_conflict');
        END IF;
        UPDATE report_provenance_private.delivery_attempts
            SET reconciled_outcome=p_outcome, reconciled_at=observed_at, reconciliation_reference=p_reference WHERE id=attempt.id;
    END IF;
    RETURN jsonb_build_object('status','recorded');
END;
$$;

REVOKE ALL ON FUNCTION report_provenance_private.lock_delivery_execution(uuid,uuid,uuid),
    report_provenance_private.expire_delivery_lease(uuid,timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.prepare_report_delivery(uuid,uuid,timestamptz,timestamptz,text,text,uuid,uuid,uuid,uuid,text,integer),
    public.read_report_delivery_work(uuid,uuid,uuid), public.begin_report_delivery_attempt(uuid,uuid,uuid,text,text),
    public.record_report_delivery_observation(uuid,uuid,uuid,uuid,text,text,text,text)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prepare_report_delivery(uuid,uuid,timestamptz,timestamptz,text,text,uuid,uuid,uuid,uuid,text,integer),
    public.read_report_delivery_work(uuid,uuid,uuid), public.begin_report_delivery_attempt(uuid,uuid,uuid,text,text),
    public.record_report_delivery_observation(uuid,uuid,uuid,uuid,text,text,text,text) TO service_role;

COMMIT;
