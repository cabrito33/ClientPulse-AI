-- Installed only by the disposable integration runner. It simulates elapsed time for its own fixtures.
CREATE FUNCTION public.test_age_delivery_attempt(p_claim_id uuid, p_event text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    latest uuid;
BEGIN
    SELECT t.id INTO latest
    FROM report_provenance_private.delivery_attempts t
    JOIN report_provenance_private.delivery_claims d ON d.id=t.claim_id
    JOIN report_provenance_private.windows w ON w.id=d.window_id
    WHERE d.id=p_claim_id AND w.client_id='b3100000-0000-4000-8000-000000000002'
        AND w.window_end BETWEEN '2026-08-03 09:00+00' AND '2026-10-26 09:00+00'
    ORDER BY t.attempt_number DESC LIMIT 1;
    IF latest IS NULL THEN RETURN false; END IF;
    CASE p_event
        WHEN 'lease' THEN
            UPDATE report_provenance_private.delivery_attempts
            SET opened_at=opened_at-interval '61 seconds', lease_until=lease_until-interval '61 seconds' WHERE id=latest;
        WHEN 'backoff' THEN
            UPDATE report_provenance_private.delivery_attempts
            SET outcome_at=outcome_at-interval '301 seconds', reconciled_at=reconciled_at-interval '301 seconds' WHERE id=latest;
        WHEN 'dedup' THEN
            UPDATE report_provenance_private.delivery_attempts SET dedup_until=clock_timestamp()-interval '1 second' WHERE id=latest;
        ELSE RETURN false;
    END CASE;
    RETURN true;
END
$$;
REVOKE ALL ON FUNCTION public.test_age_delivery_attempt(uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.test_age_delivery_attempt(uuid,text) TO service_role;
