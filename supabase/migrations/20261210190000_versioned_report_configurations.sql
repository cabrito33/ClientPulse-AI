-- DP-01. No enrollment, legacy mutations or history backfill.
BEGIN;

CREATE TABLE public.report_templates (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    agency_id uuid NOT NULL REFERENCES public.agencies(id),
    created_by uuid NOT NULL REFERENCES auth.users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (agency_id, id)
);

CREATE TABLE public.report_template_versions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    agency_id uuid NOT NULL,
    template_id uuid NOT NULL,
    revision integer NOT NULL CHECK (revision > 0),
    sections text[] NOT NULL CHECK (
        array_ndims(sections) = 1 AND array_lower(sections,1) = 1 AND
        cardinality(sections) BETWEEN 1 AND 3 AND
        sections <@ ARRAY['done','blockers','next_steps'] AND
        cardinality(sections) = (('done'=ANY(sections))::int +
            ('blockers'=ANY(sections))::int + ('next_steps'=ANY(sections))::int)
    ),
    language text NOT NULL CHECK (language IN ('pt','en')),
    tone text NOT NULL CHECK (tone IN ('formal','executive','casual')),
    detail text NOT NULL CHECK (detail IN ('brief','detailed')),
    created_by uuid NOT NULL REFERENCES auth.users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (agency_id, template_id) REFERENCES public.report_templates(agency_id, id),
    UNIQUE (agency_id, template_id, revision),
    UNIQUE (agency_id, id)
);

CREATE TABLE public.report_config_versions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    agency_id uuid NOT NULL,
    client_id uuid NOT NULL,
    revision integer NOT NULL CHECK (revision > 0),
    template_version_id uuid NOT NULL,
    language text NOT NULL CHECK (language IN ('pt','en')),
    tone text NOT NULL CHECK (tone IN ('formal','executive','casual')),
    detail text NOT NULL CHECK (detail IN ('brief','detailed')),
    weekly_day integer NOT NULL CHECK (weekly_day BETWEEN 0 AND 6),
    weekly_hour_utc integer NOT NULL CHECK (weekly_hour_utc BETWEEN 0 AND 23),
    project_id text,
    selector_field_id text,
    selector_option_id text,
    created_by uuid NOT NULL REFERENCES auth.users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (num_nonnulls(project_id, selector_field_id, selector_option_id) IN (0,3)),
    CHECK (project_id ~ '^[A-Za-z0-9_-]{1,128}$' AND
           selector_field_id ~ '^[A-Za-z0-9_-]{1,128}$' AND
           selector_option_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    FOREIGN KEY (client_id, agency_id) REFERENCES public.clients(id, agency_id),
    FOREIGN KEY (agency_id, template_version_id) REFERENCES public.report_template_versions(agency_id, id),
    UNIQUE (agency_id, client_id, revision),
    UNIQUE (agency_id, client_id, id)
);
CREATE INDEX report_config_template_idx ON public.report_config_versions(agency_id, template_version_id);

CREATE TABLE public.report_config_current (
    agency_id uuid NOT NULL,
    client_id uuid PRIMARY KEY,
    version_id uuid NOT NULL,
    FOREIGN KEY (agency_id, client_id, version_id)
        REFERENCES public.report_config_versions(agency_id, client_id, id)
);

DO $acl$
DECLARE
    tab text;
BEGIN
    FOREACH tab IN ARRAY ARRAY['report_templates','report_template_versions','report_config_versions','report_config_current'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tab);
        EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated, service_role', tab);
        EXECUTE format('GRANT SELECT ON public.%I TO authenticated', tab);
        EXECUTE format('CREATE POLICY agency_read ON public.%I FOR SELECT TO authenticated
                        USING (agency_id = (SELECT public.get_my_agency_id()))', tab);
    END LOOP;
END
$acl$;

CREATE FUNCTION public.reject_report_version_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    RAISE EXCEPTION 'Immutable report version' USING ERRCODE = '55000';
END;
$$;
REVOKE ALL ON FUNCTION public.reject_report_version_change() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER immutable_template BEFORE UPDATE OR DELETE ON public.report_template_versions
FOR EACH ROW EXECUTE FUNCTION public.reject_report_version_change();
CREATE TRIGGER immutable_configuration BEFORE UPDATE OR DELETE ON public.report_config_versions
FOR EACH ROW EXECUTE FUNCTION public.reject_report_version_change();

-- NULL template creates a family and its first version in one transaction.
CREATE FUNCTION public.save_report_template(
    p_template_id uuid, p_sections text[], p_language text, p_tone text, p_detail text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    scope_id uuid := public.get_my_agency_id();
    family uuid := p_template_id;
    result_id uuid;
BEGIN
    IF scope_id IS NULL THEN RAISE insufficient_privilege; END IF;
    IF family IS NULL THEN
        INSERT INTO public.report_templates(agency_id, created_by)
        VALUES (scope_id, auth.uid()) RETURNING id INTO family;
    ELSE
        PERFORM 1 FROM public.report_templates WHERE id=family AND agency_id=scope_id FOR UPDATE;
        IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    END IF;
    INSERT INTO public.report_template_versions
        (agency_id, template_id, revision, sections, language, tone, detail, created_by)
    SELECT scope_id, family, coalesce(max(revision),0)+1, p_sections, p_language, p_tone, p_detail, auth.uid()
    FROM public.report_template_versions WHERE agency_id=scope_id AND template_id=family
    RETURNING id INTO result_id;
    RETURN result_id;
END;
$$;

CREATE FUNCTION public.save_report_configuration(
    p_client_id uuid, p_expected_version_id uuid, p_template_version_id uuid,
    p_language text, p_tone text, p_detail text, p_weekly_day integer, p_weekly_hour_utc integer,
    p_project_id text DEFAULT NULL, p_selector_field_id text DEFAULT NULL, p_selector_option_id text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    scope_id uuid := public.get_my_agency_id();
    previous_id uuid;
    previous_revision integer;
    result_id uuid;
BEGIN
    -- Serialize even the first save, when no current pointer exists yet.
    PERFORM 1 FROM public.clients WHERE id=p_client_id AND agency_id=scope_id FOR UPDATE;
    IF NOT FOUND OR NOT EXISTS (
        SELECT FROM public.report_template_versions WHERE id=p_template_version_id AND agency_id=scope_id
    ) THEN RAISE insufficient_privilege; END IF;

    SELECT c.version_id, v.revision INTO previous_id, previous_revision
    FROM public.report_config_current c JOIN public.report_config_versions v ON v.id=c.version_id
    WHERE c.client_id=p_client_id AND c.agency_id=scope_id;
    IF previous_id IS DISTINCT FROM p_expected_version_id THEN
        RAISE EXCEPTION 'Stale configuration. Reload before editing.' USING ERRCODE='40001';
    END IF;
    INSERT INTO public.report_config_versions
        (agency_id, client_id, revision, template_version_id, language, tone, detail, weekly_day,
         weekly_hour_utc, project_id, selector_field_id, selector_option_id, created_by)
    VALUES (scope_id, p_client_id, coalesce(previous_revision,0)+1, p_template_version_id,
            p_language, p_tone, p_detail, p_weekly_day, p_weekly_hour_utc,
            p_project_id, p_selector_field_id, p_selector_option_id, auth.uid())
    RETURNING id INTO result_id;
    INSERT INTO public.report_config_current(agency_id, client_id, version_id)
    VALUES (scope_id, p_client_id, result_id)
    ON CONFLICT (client_id) DO UPDATE SET version_id=excluded.version_id;
    RETURN result_id;
END;
$$;

REVOKE ALL ON FUNCTION public.save_report_template, public.save_report_configuration
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_report_template, public.save_report_configuration TO authenticated;
COMMIT;
