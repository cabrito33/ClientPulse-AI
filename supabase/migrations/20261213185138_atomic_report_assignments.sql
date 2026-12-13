-- DP-03B. Private integrity foundation. No client is enrolled by this migration.
BEGIN;

CREATE SCHEMA report_assignment_private;
REVOKE ALL ON SCHEMA report_assignment_private FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE report_assignment_private.board_fields (
    agency_id uuid NOT NULL REFERENCES public.agencies(id),
    project_id text NOT NULL CHECK (project_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    selector_field_id text NOT NULL CHECK (selector_field_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    PRIMARY KEY (agency_id, project_id),
    UNIQUE (agency_id, project_id, selector_field_id)
);

ALTER TABLE public.report_config_versions ADD CONSTRAINT config_version_exact_assignment_key
    UNIQUE (agency_id, client_id, id, project_id, selector_field_id, selector_option_id);
ALTER TABLE public.report_config_current ADD CONSTRAINT config_current_exact_revision_key
    UNIQUE (agency_id, client_id, version_id);

CREATE TABLE report_assignment_private.active_assignments (
    agency_id uuid NOT NULL,
    client_id uuid PRIMARY KEY,
    version_id uuid NOT NULL,
    project_id text NOT NULL,
    selector_field_id text NOT NULL,
    selector_option_id text NOT NULL,
    CONSTRAINT active_assignment_board_option_key UNIQUE (agency_id, project_id, selector_option_id),
    CONSTRAINT active_assignment_field_fkey FOREIGN KEY (agency_id, project_id, selector_field_id)
        REFERENCES report_assignment_private.board_fields(agency_id, project_id, selector_field_id),
    CONSTRAINT active_assignment_version_fkey
        FOREIGN KEY (agency_id, client_id, version_id, project_id, selector_field_id, selector_option_id)
        REFERENCES public.report_config_versions(agency_id, client_id, id, project_id, selector_field_id, selector_option_id),
    -- The current pointer and active pin move within the same transaction.
    CONSTRAINT active_assignment_current_fkey FOREIGN KEY (agency_id, client_id, version_id)
        REFERENCES public.report_config_current(agency_id, client_id, version_id)
        DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE report_assignment_private.board_fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_assignment_private.active_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA report_assignment_private FROM PUBLIC, anon, authenticated, service_role;

-- Reuse the DP-01 ownership, client lock, expected-version check and append logic.
ALTER FUNCTION public.save_report_configuration(uuid, uuid, uuid, text, text, text, integer, integer, text, text, text)
    SET SCHEMA report_assignment_private;
ALTER FUNCTION report_assignment_private.save_report_configuration(uuid, uuid, uuid, text, text, text, integer, integer, text, text, text)
    RENAME TO save_intent;
ALTER FUNCTION report_assignment_private.save_intent(uuid, uuid, uuid, text, text, text, integer, integer, text, text, text)
    SECURITY INVOKER;

CREATE FUNCTION report_assignment_private.save_configuration(
    p_bind_assignment boolean, p_client_id uuid, p_expected_version_id uuid, p_template_version_id uuid,
    p_language text, p_tone text, p_detail text, p_weekly_day integer, p_weekly_hour_utc integer,
    p_project_id text, p_selector_field_id text, p_selector_option_id text
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    saved public.report_config_versions%ROWTYPE;
    active report_assignment_private.active_assignments%ROWTYPE;
    result_id uuid;
BEGIN
    result_id := report_assignment_private.save_intent(
        p_client_id, p_expected_version_id, p_template_version_id, p_language, p_tone, p_detail,
        p_weekly_day, p_weekly_hour_utc, p_project_id, p_selector_field_id, p_selector_option_id
    );
    SELECT * INTO STRICT saved FROM public.report_config_versions WHERE id=result_id;
    SELECT * INTO active FROM report_assignment_private.active_assignments
        WHERE client_id=saved.client_id AND agency_id=saved.agency_id;

    IF p_bind_assignment THEN
        IF saved.project_id IS NULL THEN
            RAISE EXCEPTION 'An active assignment requires a complete selector.' USING ERRCODE='23514';
        END IF;
        INSERT INTO report_assignment_private.active_assignments
            (agency_id, client_id, version_id, project_id, selector_field_id, selector_option_id)
        VALUES (saved.agency_id, saved.client_id, saved.id, saved.project_id, saved.selector_field_id, saved.selector_option_id)
        ON CONFLICT (client_id) DO UPDATE SET version_id=excluded.version_id, project_id=excluded.project_id,
            selector_field_id=excluded.selector_field_id, selector_option_id=excluded.selector_option_id;
    ELSIF FOUND THEN
        IF (saved.project_id, saved.selector_field_id, saved.selector_option_id) IS DISTINCT FROM
           (active.project_id, active.selector_field_id, active.selector_option_id) THEN
            RAISE EXCEPTION 'Changing an active assignment requires a trusted operation.' USING ERRCODE='42501';
        END IF;
        UPDATE report_assignment_private.active_assignments SET version_id=saved.id
            WHERE client_id=saved.client_id AND agency_id=saved.agency_id;
    END IF;
    RETURN result_id;
END;
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA report_assignment_private FROM PUBLIC, anon, authenticated, service_role;

-- Preserve the public DP-01 signature. No API caller can set the internal binding flag.
CREATE FUNCTION public.save_report_configuration(
    p_client_id uuid, p_expected_version_id uuid, p_template_version_id uuid,
    p_language text, p_tone text, p_detail text, p_weekly_day integer, p_weekly_hour_utc integer,
    p_project_id text DEFAULT NULL, p_selector_field_id text DEFAULT NULL, p_selector_option_id text DEFAULT NULL
) RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
    SELECT report_assignment_private.save_configuration(
        false, p_client_id, p_expected_version_id, p_template_version_id, p_language, p_tone, p_detail,
        p_weekly_day, p_weekly_hour_utc, p_project_id, p_selector_field_id, p_selector_option_id
    );
$$;
REVOKE ALL ON FUNCTION public.save_report_configuration(uuid, uuid, uuid, text, text, text, integer, integer, text, text, text)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_report_configuration(uuid, uuid, uuid, text, text, text, integer, integer, text, text, text)
    TO authenticated;
COMMIT;
