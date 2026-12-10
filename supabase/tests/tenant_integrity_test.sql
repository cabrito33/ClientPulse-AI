-- DP-10 / DP-11. Run in a disposable Supabase PostgreSQL database after migrations.
-- Do not run against a linked or production database. All fixtures roll back.
BEGIN;

DO $test$
DECLARE
    expected_constraint text;
    owner_a uuid := gen_random_uuid();
    owner_b uuid := gen_random_uuid();
    agency_a uuid;
    agency_b uuid;
    client_a uuid;
    client_sibling uuid;
    client_b uuid;
    report_a uuid;
    sibling_report uuid;
    portal_a uuid := gen_random_uuid();
    sibling_token uuid := gen_random_uuid();
    delivery_a uuid;
    error_constraint text;
    result jsonb;
BEGIN
    FOREACH expected_constraint IN ARRAY ARRAY[
        'reports_client_agency_fkey', 'report_tasks_report_client_fkey',
        'portal_tokens_client_agency_fkey', 'sprint_metrics_client_agency_fkey',
        'delivery_logs_client_agency_fkey', 'delivery_logs_report_client_fkey'
    ] LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_constraint
            WHERE connamespace = 'public'::regnamespace
              AND conname = expected_constraint AND contype = 'f' AND convalidated
              AND cardinality(conkey) = 2
        ) THEN
            RAISE EXCEPTION 'Missing validated composite FK: %', expected_constraint;
        END IF;
    END LOOP;
    RAISE NOTICE 'PASS: all six composite FKs are validated';

    INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
    VALUES (owner_a, 'authenticated', 'authenticated', owner_a || '@example.test', '{}'),
           (owner_b, 'authenticated', 'authenticated', owner_b || '@example.test', '{}');
    SELECT id INTO STRICT agency_a FROM public.agencies WHERE user_id = owner_a;
    SELECT id INTO STRICT agency_b FROM public.agencies WHERE user_id = owner_b;

    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claim.sub', owner_a::text, true);

    INSERT INTO public.clients (agency_id, name, email, github_project_id, github_project_owner)
    VALUES (agency_a, 'Client A', 'a@example.test', 'fixture-board', 'fixture-owner')
    RETURNING id INTO client_a;
    INSERT INTO public.clients (agency_id, name, email, github_project_id, github_project_owner)
    VALUES (agency_a, 'Client sibling', 'sibling@example.test', 'fixture-board', 'fixture-owner')
    RETURNING id INTO client_sibling;

    INSERT INTO public.reports (
        agency_id, client_id, status, period_start, period_end,
        summary_done, summary_blockers, summary_next_steps, raw_github_data, sent_at
    )
    VALUES (agency_a, client_a, 'sent', DATE '2026-11-09', DATE '2026-11-15',
            'Historical content', 'None', 'Continue', '{"private_fixture":true}', now())
    RETURNING id INTO report_a;
    INSERT INTO public.reports (
        agency_id, client_id, period_start, period_end, summary_done, summary_blockers, summary_next_steps
    )
    VALUES (agency_a, client_sibling, DATE '2026-11-09', DATE '2026-11-15', 'Sibling draft', 'None', 'Continue')
    RETURNING id INTO sibling_report;

    INSERT INTO public.report_tasks (report_id, client_id, github_item_id, title, status_category)
    VALUES (report_a, client_a, 'fixture-item-a', 'Fixture task', 'done');
    INSERT INTO public.portal_tokens (agency_id, client_id, token, expires_at)
    VALUES (agency_a, client_a, portal_a, now() + interval '1 day'),
           (agency_a, client_sibling, sibling_token, now() + interval '1 day');
    INSERT INTO public.delivery_logs (agency_id, client_id, report_id, recipient_email)
    VALUES (agency_a, client_a, report_a, 'a@example.test')
    RETURNING id INTO delivery_a;
    RAISE NOTICE 'PASS: authenticated owner can create a consistent report, task, token and delivery log';

    PERFORM set_config('request.jwt.claim.sub', owner_b::text, true);
    INSERT INTO public.clients (agency_id, name, email, github_project_id, github_project_owner)
    VALUES (agency_b, 'Client B', 'b@example.test', 'fixture-board-b', 'fixture-owner')
    RETURNING id INTO client_b;
    IF EXISTS (SELECT 1 FROM public.clients WHERE id = client_a)
       OR EXISTS (SELECT 1 FROM public.reports WHERE id = report_a)
       OR EXISTS (SELECT 1 FROM public.report_tasks WHERE report_id = report_a) THEN
        RAISE EXCEPTION 'Other agency can read the fixture';
    END IF;
    UPDATE public.reports SET summary_done = 'unexpected edit' WHERE id = report_a;
    IF FOUND THEN
        RAISE EXCEPTION 'Other agency was able to update the report';
    END IF;
    IF public.sync_client_sprint_metrics(client_a)->>'error' IS DISTINCT FROM 'forbidden' THEN
        RAISE EXCEPTION 'Metrics RPC failed to reject another agency';
    END IF;
    RAISE NOTICE 'PASS: agency RLS and the metrics RPC reject foreign access';

    PERFORM set_config('request.jwt.claim.sub', owner_a::text, true);
    BEGIN
        INSERT INTO public.reports (
            agency_id, client_id, period_start, period_end, summary_done, summary_blockers, summary_next_steps
        ) VALUES (agency_a, client_b, CURRENT_DATE, CURRENT_DATE, 'Fixture', 'None', 'Continue');
        RAISE EXCEPTION 'Cross-agency report reference was accepted';
    EXCEPTION WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS error_constraint = CONSTRAINT_NAME;
        IF error_constraint IS DISTINCT FROM 'reports_client_agency_fkey' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'PASS: report client must belong to the same agency';

    BEGIN
        INSERT INTO public.report_tasks (report_id, client_id, github_item_id, title, status_category)
        VALUES (report_a, client_sibling, 'fixture-item-sibling', 'Sibling task', 'done');
        RAISE EXCEPTION 'Same-agency task for a different client was accepted';
    EXCEPTION WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS error_constraint = CONSTRAINT_NAME;
        IF error_constraint IS DISTINCT FROM 'report_tasks_report_client_fkey' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'PASS: task client must match its report even inside the same agency';

    BEGIN
        INSERT INTO public.delivery_logs (agency_id, client_id, report_id, recipient_email)
        VALUES (agency_a, client_a, sibling_report, 'a@example.test');
        RAISE EXCEPTION 'Delivery log for the wrong report client was accepted';
    EXCEPTION WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS error_constraint = CONSTRAINT_NAME;
        IF error_constraint IS DISTINCT FROM 'delivery_logs_report_client_fkey' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'PASS: delivery client must match its report';

    RESET ROLE;
    PERFORM set_config('request.jwt.claim.sub', '', true);
    SET LOCAL ROLE anon;
    IF has_table_privilege('public.reports', 'TRUNCATE')
       OR has_table_privilege('public.portal_tokens', 'INSERT')
       OR has_table_privilege('public.portal_tokens', 'SELECT') THEN
        RAISE EXCEPTION 'Unexpected anon table privileges';
    END IF;
    BEGIN
        INSERT INTO public.portal_tokens (agency_id, client_id) VALUES (agency_a, client_a);
        RAISE EXCEPTION 'Anon inserted a token directly';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
    RAISE NOTICE 'PASS: anon cannot write tokens directly';

    result := public.get_portal_data_by_token(portal_a);
    IF (result #>> '{client,id}') IS DISTINCT FROM client_a::text
       OR (result #>> '{reports,0,summary_done}') IS DISTINCT FROM 'Historical content'
       OR jsonb_array_length(result->'reports') IS DISTINCT FROM 1
       OR (result->'reports'->0) ? 'raw_github_data'
       OR public.check_portal_token_status(portal_a) IS DISTINCT FROM 'valid'
       OR public.record_portal_report_open(sibling_token, report_a) IS NOT NULL
       OR public.record_portal_report_open(portal_a, report_a) IS NULL THEN
        RAISE EXCEPTION 'Historical portal projection or token RPC scope regressed';
    END IF;
    RAISE NOTICE 'PASS: historical portal reads and scoped open recording still work';

    RESET ROLE;
    SET LOCAL ROLE service_role;
    BEGIN
        INSERT INTO public.portal_tokens (agency_id, client_id) VALUES (agency_a, client_b);
        RAISE EXCEPTION 'Service role accepted a token with inconsistent agency';
    EXCEPTION WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS error_constraint = CONSTRAINT_NAME;
        IF error_constraint IS DISTINCT FROM 'portal_tokens_client_agency_fkey' THEN RAISE; END IF;
    END;
    BEGIN
        INSERT INTO public.sprint_metrics (agency_id, client_id, sprint, label)
        VALUES (agency_a, client_b, 'S00', 'Fixture');
        RAISE EXCEPTION 'Service role accepted a metric with inconsistent agency';
    EXCEPTION WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS error_constraint = CONSTRAINT_NAME;
        IF error_constraint IS DISTINCT FROM 'sprint_metrics_client_agency_fkey' THEN RAISE; END IF;
    END;
    BEGIN
        INSERT INTO public.delivery_logs (agency_id, client_id, recipient_email)
        VALUES (agency_b, client_a, 'a@example.test');
        RAISE EXCEPTION 'Service role accepted a delivery with inconsistent agency';
    EXCEPTION WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS error_constraint = CONSTRAINT_NAME;
        IF error_constraint IS DISTINCT FROM 'delivery_logs_client_agency_fkey' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'PASS: FK enforcement applies even to the BYPASSRLS service role';

    DELETE FROM public.reports WHERE id = report_a;
    IF EXISTS (SELECT 1 FROM public.report_tasks WHERE report_id = report_a)
       OR NOT EXISTS (
           SELECT 1 FROM public.delivery_logs
           WHERE id = delivery_a AND report_id IS NULL AND agency_id = agency_a
             AND client_id = client_a AND opened_at IS NOT NULL
       ) THEN
        RAISE EXCEPTION 'Historical task cascade or delivery retention regressed';
    END IF;
    RAISE NOTICE 'PASS: report deletion cascades tasks and preserves delivery ownership and history';

    RESET ROLE;
    SET LOCAL ROLE authenticated;
    IF has_table_privilege('public.reports', 'TRUNCATE')
       OR has_table_privilege('public.reports', 'MAINTAIN')
       OR has_table_privilege('public.audit_logs', 'TRUNCATE') THEN
        RAISE EXCEPTION 'Authenticated role has unexpected table-wide privileges';
    END IF;
    RAISE NOTICE 'PASS: authenticated role cannot truncate or maintain protected tables';
END
$test$;

ROLLBACK;
