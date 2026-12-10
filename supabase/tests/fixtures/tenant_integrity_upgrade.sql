-- Seed a disposable Project 1 database BEFORE the tenant-integrity migration.
-- Leave clientpulse.synthetic_dirty_upgrade unset for the compatible fixture.
-- Set it to 'on' in the same session for an upgrade that must abort.
DO $fixture$
DECLARE
    owner_a uuid := gen_random_uuid();
    owner_b uuid := gen_random_uuid();
    agency_a uuid;
    agency_b uuid;
    client_a uuid;
    sibling_client uuid;
    client_b uuid;
    report_a uuid;
BEGIN
    INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
    VALUES (owner_a, 'authenticated', 'authenticated', owner_a || '@example.test', '{}'),
           (owner_b, 'authenticated', 'authenticated', owner_b || '@example.test', '{}');
    SELECT id INTO STRICT agency_a FROM public.agencies WHERE user_id = owner_a;
    SELECT id INTO STRICT agency_b FROM public.agencies WHERE user_id = owner_b;

    INSERT INTO public.clients (agency_id, name, email, github_project_id, github_project_owner)
    VALUES (agency_a, 'Upgrade client A', 'upgrade-a@example.test', 'fixture-board', 'fixture-owner')
    RETURNING id INTO client_a;
    INSERT INTO public.clients (agency_id, name, email, github_project_id, github_project_owner)
    VALUES (agency_a, 'Upgrade sibling', 'upgrade-sibling@example.test', 'fixture-board', 'fixture-owner')
    RETURNING id INTO sibling_client;
    INSERT INTO public.clients (agency_id, name, email, github_project_id, github_project_owner)
    VALUES (agency_b, 'Upgrade client B', 'upgrade-b@example.test', 'fixture-board-b', 'fixture-owner')
    RETURNING id INTO client_b;

    INSERT INTO public.reports (
        agency_id, client_id, status, period_start, period_end,
        summary_done, summary_blockers, summary_next_steps, sent_at
    )
    VALUES (agency_a, client_a, 'sent', DATE '2026-11-09', DATE '2026-11-15',
            'Preserved report', 'None', 'Continue', now())
    RETURNING id INTO report_a;

    INSERT INTO public.report_tasks (report_id, client_id, github_item_id, title, status_category)
    VALUES (report_a, client_a, 'historical-item', 'Historical task', 'done');
    INSERT INTO public.portal_tokens (agency_id, client_id, expires_at)
    VALUES (agency_a, client_a, now() + interval '1 day');
    INSERT INTO public.delivery_logs (agency_id, client_id, report_id, recipient_email)
    VALUES (agency_a, client_a, report_a, 'upgrade-a@example.test'),
           (agency_a, client_a, NULL, 'upgrade-a@example.test');
    INSERT INTO public.sprint_metrics (agency_id, client_id, sprint, label)
    VALUES (agency_a, client_a, 'S00', 'Historical metric')
    ON CONFLICT (client_id, sprint) DO NOTHING;

    IF current_setting('clientpulse.synthetic_dirty_upgrade', true) = 'on' THEN
        INSERT INTO public.report_tasks (report_id, client_id, github_item_id, title, status_category)
        VALUES (report_a, sibling_client, 'inconsistent-fixture', 'Historical association to review', 'done');
    END IF;
END
$fixture$;
