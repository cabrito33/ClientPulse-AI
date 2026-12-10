-- Run only against the migrated disposable database. Run after the original suites.
BEGIN;

DO $test$
DECLARE
    owner_a uuid := gen_random_uuid();
    owner_b uuid := gen_random_uuid();
    agency_a uuid;
    agency_b uuid;
    client_a uuid;
    sibling_client uuid;
    client_b uuid;
    report_a uuid;
    report_without_children uuid;
    task_a uuid;
    token_a uuid;
    log_a uuid;
    rejected_constraint text;
    table_name text;
    privilege_name text;
BEGIN
    INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
    VALUES (owner_a, 'authenticated', 'authenticated', owner_a || '@example.test', '{}'),
           (owner_b, 'authenticated', 'authenticated', owner_b || '@example.test', '{}');
    SELECT id INTO STRICT agency_a FROM public.agencies WHERE user_id = owner_a;
    SELECT id INTO STRICT agency_b FROM public.agencies WHERE user_id = owner_b;

    INSERT INTO public.clients (agency_id, name, email, github_project_id, github_project_owner)
    VALUES (agency_a, 'Owner client', 'owner@example.test', 'fixture-board', 'fixture-owner')
    RETURNING id INTO client_a;
    INSERT INTO public.clients (agency_id, name, email, github_project_id, github_project_owner)
    VALUES (agency_a, 'Sibling client', 'sibling@example.test', 'fixture-board', 'fixture-owner')
    RETURNING id INTO sibling_client;
    INSERT INTO public.clients (agency_id, name, email, github_project_id, github_project_owner)
    VALUES (agency_b, 'Other agency client', 'other@example.test', 'fixture-board-b', 'fixture-owner')
    RETURNING id INTO client_b;
    INSERT INTO public.reports (
        agency_id, client_id, period_start, period_end, summary_done, summary_blockers, summary_next_steps
    )
    VALUES (agency_a, client_a, CURRENT_DATE - 7, CURRENT_DATE, 'Fixture', 'None', 'Continue')
    RETURNING id INTO report_a;
    INSERT INTO public.reports (
        agency_id, client_id, period_start, period_end, summary_done, summary_blockers, summary_next_steps
    )
    VALUES (agency_a, client_a, CURRENT_DATE - 14, CURRENT_DATE - 7, 'Independent report', 'None', 'Continue')
    RETURNING id INTO report_without_children;
    INSERT INTO public.report_tasks (report_id, client_id, github_item_id, title, status_category)
    VALUES (report_a, client_a, 'update-fixture', 'Fixture task', 'done')
    RETURNING id INTO task_a;
    INSERT INTO public.portal_tokens (agency_id, client_id, expires_at)
    VALUES (agency_a, client_a, now() + interval '1 day') RETURNING id INTO token_a;
    INSERT INTO public.delivery_logs (agency_id, client_id, report_id, recipient_email)
    VALUES (agency_a, client_a, report_a, 'owner@example.test') RETURNING id INTO log_a;

    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claim.sub', owner_a::text, true);
    UPDATE public.reports SET summary_done = 'Legitimate update' WHERE id = report_a;
    IF NOT FOUND THEN RAISE EXCEPTION 'Legitimate report update did not persist'; END IF;
    BEGIN
        UPDATE public.reports SET client_id = client_b WHERE id = report_without_children;
        RAISE EXCEPTION 'Owner changed a report to a foreign client';
    EXCEPTION WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS rejected_constraint = CONSTRAINT_NAME;
        IF rejected_constraint IS DISTINCT FROM 'reports_client_agency_fkey' THEN RAISE; END IF;
    END;
    BEGIN
        UPDATE public.report_tasks SET client_id = sibling_client WHERE id = task_a;
        RAISE EXCEPTION 'Owner reassigned a task to the wrong sibling client';
    EXCEPTION WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS rejected_constraint = CONSTRAINT_NAME;
        IF rejected_constraint IS DISTINCT FROM 'report_tasks_report_client_fkey' THEN RAISE; END IF;
    END;
    PERFORM set_config('request.jwt.claim.sub', owner_b::text, true);
    UPDATE public.reports SET summary_done = 'Unexpected change' WHERE id = report_a;
    IF FOUND THEN RAISE EXCEPTION 'Other agency updated the report'; END IF;
    RAISE NOTICE 'PASS: owner UPDATE, cross-agency RLS, and owner FK UPDATE rejection';

    RESET ROLE;
    PERFORM set_config('request.jwt.claim.sub', '', true);
    SET LOCAL ROLE service_role;
    BEGIN
        UPDATE public.portal_tokens SET client_id = client_b WHERE id = token_a;
        RAISE EXCEPTION 'Service role reassigned a token to a foreign client';
    EXCEPTION WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS rejected_constraint = CONSTRAINT_NAME;
        IF rejected_constraint IS DISTINCT FROM 'portal_tokens_client_agency_fkey' THEN RAISE; END IF;
    END;
    BEGIN
        UPDATE public.delivery_logs SET client_id = sibling_client WHERE id = log_a;
        RAISE EXCEPTION 'Service role reassigned delivery to a different report client';
    EXCEPTION WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS rejected_constraint = CONSTRAINT_NAME;
        IF rejected_constraint IS DISTINCT FROM 'delivery_logs_report_client_fkey' THEN RAISE; END IF;
    END;
    IF NOT EXISTS (SELECT 1 FROM public.reports WHERE id = report_a AND client_id = client_a AND summary_done = 'Legitimate update')
       OR NOT EXISTS (SELECT 1 FROM public.reports WHERE id = report_without_children AND client_id = client_a)
       OR NOT EXISTS (SELECT 1 FROM public.report_tasks WHERE id = task_a AND client_id = client_a)
       OR NOT EXISTS (SELECT 1 FROM public.portal_tokens WHERE id = token_a AND client_id = client_a)
       OR NOT EXISTS (SELECT 1 FROM public.delivery_logs WHERE id = log_a AND client_id = client_a) THEN
        RAISE EXCEPTION 'Rejected UPDATE changed a protected record';
    END IF;
    RAISE NOTICE 'PASS: service_role FK UPDATE rejection and preservation of records';

    RESET ROLE;
    FOREACH table_name IN ARRAY ARRAY[
        'clients', 'reports', 'report_tasks', 'portal_tokens', 'delivery_logs', 'sprint_metrics', 'audit_logs'
    ] LOOP
        FOREACH privilege_name IN ARRAY ARRAY[
            'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'
        ] LOOP
            IF has_table_privilege('anon', 'public.' || table_name, privilege_name) THEN
                RAISE EXCEPTION 'anon has unexpected % on %', privilege_name, table_name;
            END IF;
            IF (privilege_name IN ('TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN')
                OR (table_name = 'audit_logs' AND privilege_name <> 'SELECT'))
                AND has_table_privilege('authenticated', 'public.' || table_name, privilege_name) THEN
                RAISE EXCEPTION 'authenticated has unexpected % on %', privilege_name, table_name;
            END IF;
        END LOOP;
        IF NOT has_table_privilege('authenticated', 'public.' || table_name, 'SELECT') THEN
            RAISE EXCEPTION 'Missing authenticated SELECT on %', table_name;
        END IF;
    END LOOP;
    RAISE NOTICE 'PASS: effective anon and authenticated privileges on all seven tables';
END
$test$;

ROLLBACK;
