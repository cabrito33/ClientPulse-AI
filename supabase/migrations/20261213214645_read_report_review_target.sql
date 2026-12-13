-- DP-06B: capture the review target under the original service-resolved scope.
BEGIN;

CREATE FUNCTION public.read_report_review_target(
    p_agency_id uuid, p_client_id uuid, p_window_start timestamptz, p_window_end timestamptz, p_expected_context jsonb
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    context jsonb := public.resolve_report_generation_context(p_agency_id,p_client_id);
BEGIN
    IF context->>'route' IS DISTINCT FROM 'active' OR context IS DISTINCT FROM p_expected_context THEN
        RAISE EXCEPTION 'Report generation context changed.' USING ERRCODE='40001';
    END IF;
    IF p_window_start IS NULL OR p_window_end IS NULL OR NOT isfinite(p_window_start) OR NOT isfinite(p_window_end)
        OR p_window_end > statement_timestamp() OR p_window_end - p_window_start <> interval '168 hours'
        OR date_trunc('hour',p_window_end AT TIME ZONE 'UTC') <> p_window_end AT TIME ZONE 'UTC'
        OR extract(dow FROM p_window_end AT TIME ZONE 'UTC') <> (context->>'weeklyDay')::integer
        OR extract(hour FROM p_window_end AT TIME ZONE 'UTC') <> (context->>'weeklyHourUtc')::integer THEN
        RAISE EXCEPTION 'Invalid report window.' USING ERRCODE='22023';
    END IF;
    RETURN jsonb_build_object('currentRevisionId',(
        SELECT w.current_revision_id FROM report_provenance_private.windows w
        WHERE (w.agency_id,w.client_id,w.window_start,w.window_end)=(p_agency_id,p_client_id,p_window_start,p_window_end)
    ));
END;
$$;

REVOKE ALL ON FUNCTION public.read_report_review_target(uuid,uuid,timestamptz,timestamptz,jsonb)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.read_report_review_target(uuid,uuid,timestamptz,timestamptz,jsonb) TO service_role;

COMMIT;
