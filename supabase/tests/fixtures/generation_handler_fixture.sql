-- The runner created this synthetic identity through real GoTrue before seeding private state.
SELECT set_config('clientpulse.generation_owner', :'generation_owner', false);
DO $fixture$
DECLARE
    actor uuid := current_setting('clientpulse.generation_owner')::uuid;
    agency uuid;
    first_client constant uuid := 'b3100000-0000-4000-8000-000000000001';
    sibling constant uuid := 'b3100000-0000-4000-8000-000000000002';
    template_id uuid;
BEGIN
    SELECT id INTO STRICT agency FROM public.agencies WHERE user_id=actor;
    PERFORM set_config('request.jwt.claim.sub', actor::text, true);
    INSERT INTO public.clients (id, agency_id, name, email, github_project_id, github_project_owner,
        schedule_day_of_week,schedule_hour_utc,auto_send_enabled) VALUES
        (first_client,agency,'Synthetic generation A','generation-a@example.test','shared-board','fixture',1,9,true),
        (sibling,agency,'Synthetic generation B','generation-b@example.test','shared-board','fixture',1,9,true);
    INSERT INTO report_assignment_private.board_fields VALUES (agency,'shared-board','client-field');
    template_id := public.save_report_template(null,'{blockers,next_steps,done}','en','formal','brief');
    PERFORM report_assignment_private.save_configuration(true,first_client,null,template_id,'en','formal','brief',1,9,
        'shared-board','client-field','race-option');
    PERFORM report_assignment_private.save_configuration(true,sibling,null,template_id,'pt','casual','detailed',1,9,
        'shared-board','client-field','opt-b');
    INSERT INTO public.github_integrations (agency_id,pat_token,is_valid) VALUES (agency,'fixture-pat',true);
END
$fixture$;
