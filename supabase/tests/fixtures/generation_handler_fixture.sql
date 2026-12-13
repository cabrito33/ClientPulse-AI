-- Reuse the two synthetic clients after the competing assignment test.
DO $fixture$
DECLARE
    actor constant uuid := 'a3000000-0000-4000-8000-000000000001';
    winner constant uuid := 'a3100000-0000-4000-8000-000000000001';
    sibling constant uuid := 'a3100000-0000-4000-8000-000000000002';
    template_id uuid;
BEGIN
    SELECT id INTO STRICT template_id FROM public.report_template_versions WHERE created_by=actor;
    PERFORM set_config('request.jwt.claim.sub', actor::text, true);
    PERFORM report_assignment_private.save_configuration(true,sibling,null,template_id,'pt','casual','detailed',1,9,
        'shared-board','client-field','opt-b');
    UPDATE public.clients SET schedule_day_of_week=1, schedule_hour_utc=9, auto_send_enabled=true
        WHERE id IN (winner,sibling);
    INSERT INTO public.github_integrations (agency_id,pat_token,is_valid)
        SELECT id,'fixture-pat',true FROM public.agencies WHERE user_id=actor;
END
$fixture$;
