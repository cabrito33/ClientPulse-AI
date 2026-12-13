-- Read-only trusted generation context. Neither browser roles nor private tables acquire grants.
BEGIN;

CREATE FUNCTION public.resolve_report_generation_context(p_agency_id uuid, p_client_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    WITH context AS (
        SELECT c.id AS client_id, c.agency_id, c.github_project_id AS board_id,
            v.id AS version_id, v.template_version_id, v.language, v.tone, v.detail,
            v.weekly_day, v.weekly_hour_utc, t.sections,
            a.project_id AS assigned_board, a.selector_field_id, a.selector_option_id,
            CASE
                WHEN a.client_id IS NOT NULL AND (
                    a.project_id IS DISTINCT FROM c.github_project_id OR a.version_id IS DISTINCT FROM v.id
                    OR t.id IS NULL
                ) THEN 'assignment_mismatch'
                WHEN a.client_id IS NOT NULL THEN 'active'
                WHEN EXISTS (
                    SELECT FROM report_assignment_private.board_fields b WHERE b.agency_id=c.agency_id
                    AND b.project_id IN (c.github_project_id,v.project_id)
                ) THEN 'managed_unassigned'
                WHEN v.id IS NOT NULL THEN 'saved_intent'
                ELSE 'legacy'
            END AS route
        FROM public.clients c
        LEFT JOIN public.report_config_current p ON (p.agency_id,p.client_id)=(c.agency_id,c.id)
        LEFT JOIN public.report_config_versions v ON (v.agency_id,v.client_id,v.id)=(p.agency_id,p.client_id,p.version_id)
        LEFT JOIN public.report_template_versions t ON (t.agency_id,t.id)=(v.agency_id,v.template_version_id)
        LEFT JOIN report_assignment_private.active_assignments a ON (a.agency_id,a.client_id)=(c.agency_id,c.id)
        WHERE c.agency_id=p_agency_id AND c.id=p_client_id
    )
    SELECT jsonb_build_object('route', route, 'agencyId', agency_id, 'clientId', client_id, 'boardId', board_id)
    || CASE WHEN route='active' THEN jsonb_build_object(
        'versionId', version_id, 'templateVersionId', template_version_id,
        'selector', jsonb_build_object('boardId', assigned_board, 'fieldId', selector_field_id, 'optionId', selector_option_id),
        'presentation', jsonb_build_object('language', language, 'tone', tone, 'detail', detail, 'sections', sections),
        'weeklyDay', weekly_day, 'weeklyHourUtc', weekly_hour_utc,
        'activeMappings', (
            SELECT jsonb_agg(jsonb_build_object(
                'agencyId', m.agency_id, 'clientId', m.client_id, 'boardId', m.project_id,
                'fieldId', m.selector_field_id, 'optionId', m.selector_option_id
            ) ORDER BY m.client_id)
            FROM report_assignment_private.active_assignments m
            WHERE (m.agency_id,m.project_id)=(context.agency_id,context.assigned_board)
        )
    ) ELSE '{}'::jsonb END
    FROM context
$$;

REVOKE ALL ON FUNCTION public.resolve_report_generation_context(uuid, uuid)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.resolve_report_generation_context(uuid, uuid) TO service_role;
COMMIT;
