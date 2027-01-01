-- DP-12: one ordinary delivery slot per exact reporting window and channel.
BEGIN;

ALTER TABLE report_provenance_private.approvals
    ADD CONSTRAINT approval_delivery_scope_key UNIQUE (window_id,id,channel);

CREATE TABLE report_provenance_private.delivery_claims (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    window_id uuid NOT NULL,
    channel text NOT NULL CHECK (channel='email'),
    approval_id uuid NOT NULL,
    claimed_via text NOT NULL CHECK (claimed_via IN ('manual','scheduled')),
    claimed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    deliverable jsonb NOT NULL CHECK (jsonb_typeof(deliverable)='object'),
    UNIQUE (window_id,channel),
    FOREIGN KEY (window_id,approval_id,channel)
        REFERENCES report_provenance_private.approvals(window_id,id,channel)
);
ALTER TABLE report_provenance_private.delivery_claims ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER immutable_delivery_claim BEFORE UPDATE OR DELETE OR TRUNCATE ON report_provenance_private.delivery_claims
    FOR EACH STATEMENT EXECUTE FUNCTION report_provenance_private.reject_history_mutation();
REVOKE ALL ON report_provenance_private.delivery_claims FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.claim_report_delivery(
    p_agency_id uuid, p_client_id uuid, p_window_start timestamptz, p_window_end timestamptz,
    p_channel text, p_mode text, p_actor_id uuid, p_session_id uuid, p_revision_id uuid, p_approval_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    reviewer uuid;
    win report_provenance_private.windows%ROWTYPE;
    pinned report_provenance_private.approvals%ROWTYPE;
    slot report_provenance_private.delivery_claims%ROWTYPE;
    review jsonb;
BEGIN
    IF p_channel IS DISTINCT FROM 'email' OR p_mode IS NULL OR p_mode NOT IN ('manual','scheduled')
        OR (p_mode='manual' AND (p_actor_id IS NULL OR p_session_id IS NULL OR p_revision_id IS NULL OR p_approval_id IS NULL))
        OR (p_mode='scheduled' AND (p_actor_id IS NOT NULL OR p_session_id IS NOT NULL OR p_revision_id IS NOT NULL OR p_approval_id IS NOT NULL))
        OR p_window_start IS NULL OR p_window_end IS NULL OR NOT isfinite(p_window_start) OR NOT isfinite(p_window_end) THEN
        RETURN jsonb_build_object('code','invalid_request');
    END IF;

    -- This order matches correction and approval and serializes recipient changes.
    PERFORM FROM public.clients c JOIN public.agencies a ON a.id=c.agency_id
        WHERE (c.id,c.agency_id)=(p_client_id,p_agency_id)
            AND (p_mode='scheduled' OR a.user_id=p_actor_id) FOR UPDATE OF c;
    IF NOT FOUND THEN RETURN jsonb_build_object('code','not_found'); END IF;
    SELECT user_id INTO reviewer FROM public.agencies a WHERE a.id=p_agency_id
        AND (p_mode='scheduled' OR a.user_id=p_actor_id) FOR SHARE;
    IF NOT FOUND THEN RETURN jsonb_build_object('code','not_found'); END IF;
    PERFORM FROM report_assignment_private.active_assignments a
        WHERE (a.agency_id,a.client_id)=(p_agency_id,p_client_id) FOR SHARE;
    SELECT * INTO win FROM report_provenance_private.windows w
        WHERE (w.agency_id,w.client_id,w.window_start,w.window_end)=(p_agency_id,p_client_id,p_window_start,p_window_end) FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('code','not_found'); END IF;
    IF p_mode='manual' THEN
        PERFORM FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id
            WHERE (s.id,s.user_id)=(p_session_id,p_actor_id) AND NOT u.is_anonymous
                AND (s.not_after IS NULL OR s.not_after>clock_timestamp()) FOR SHARE OF s;
        IF NOT FOUND THEN RETURN jsonb_build_object('code','reviewer_session_required'); END IF;
    END IF;

    SELECT * INTO slot FROM report_provenance_private.delivery_claims d
        WHERE (d.window_id,d.channel)=(win.id,p_channel);
    IF FOUND THEN
        SELECT * INTO STRICT pinned FROM report_provenance_private.approvals WHERE id=slot.approval_id;
        IF (p_mode='manual' AND (p_revision_id,p_approval_id) IS DISTINCT FROM (pinned.revision_id,pinned.id))
            OR (p_mode='scheduled' AND win.current_revision_id IS DISTINCT FROM pinned.revision_id) THEN
            RETURN jsonb_build_object('code','delivery_already_claimed');
        END IF;
        RETURN jsonb_build_object('status','already_claimed','claimId',slot.id);
    END IF;
    IF p_mode='manual' AND p_revision_id IS DISTINCT FROM win.current_revision_id THEN
        RETURN jsonb_build_object('code','revision_conflict');
    END IF;
    IF win.current_revision_id IS NULL THEN RETURN jsonb_build_object('code','approval_required'); END IF;

    review := public.read_report_approval(reviewer,p_client_id,p_window_start,p_window_end,win.current_revision_id);
    IF review#>>'{approval,effectiveApproval,approvalId}' IS NULL THEN
        RETURN jsonb_build_object('code','approval_required');
    END IF;
    IF p_mode='manual' AND p_approval_id IS DISTINCT FROM (review#>>'{approval,effectiveApproval,approvalId}')::uuid THEN
        RETURN jsonb_build_object('code','approval_conflict');
    END IF;
    SELECT * INTO STRICT pinned FROM report_provenance_private.approvals
        WHERE (window_id,id,channel)=(win.id,(review#>>'{approval,effectiveApproval,approvalId}')::uuid,p_channel);

    INSERT INTO report_provenance_private.delivery_claims(window_id,channel,approval_id,claimed_via,deliverable)
        VALUES (win.id,p_channel,pinned.id,p_mode,review->'deliverable') RETURNING * INTO slot;
    -- The newly committed claim grants one caller the frozen provider inputs. Replays never carry the payload.
    RETURN jsonb_build_object('status','claimed','claimId',slot.id,'approvalId',pinned.id,'revisionId',pinned.revision_id,
        'destination',pinned.destination,'recipientBinding',pinned.recipient_binding,'renderDigest',pinned.render_digest,
        'channel',slot.channel,'deliverable',slot.deliverable);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_report_delivery(uuid,uuid,timestamptz,timestamptz,text,text,uuid,uuid,uuid,uuid)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_report_delivery(uuid,uuid,timestamptz,timestamptz,text,text,uuid,uuid,uuid,uuid)
    TO service_role;

COMMIT;
