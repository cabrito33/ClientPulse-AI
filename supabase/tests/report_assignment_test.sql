-- Run in a transaction after the synthetic fixture.
DO $test$
DECLARE
    owner_a constant uuid := 'a3000000-0000-4000-8000-000000000001';
    owner_b constant uuid := 'a3000000-0000-4000-8000-000000000002';
    client_a constant uuid := 'a3100000-0000-4000-8000-000000000001';
    sibling constant uuid := 'a3100000-0000-4000-8000-000000000002';
    other_board constant uuid := 'a3100000-0000-4000-8000-000000000003';
    foreign_client constant uuid := 'a3100000-0000-4000-8000-000000000004';
    template_a uuid;
    template_b uuid;
    baseline uuid;
    sibling_intent uuid;
    first_active uuid;
    updated uuid;
    replacement uuid;
    foreign_version uuid;
    actor text;
    violation text;
BEGIN
    SELECT id INTO STRICT template_a FROM public.report_template_versions WHERE created_by=owner_a;
    SELECT id INTO STRICT template_b FROM public.report_template_versions WHERE created_by=owner_b;
    PERFORM set_config('request.jwt.claim.sub', owner_a::text, true);
    SET LOCAL ROLE authenticated;
    baseline := public.save_report_configuration(client_a,null,template_a,'en','formal','brief',1,9);
    sibling_intent := public.save_report_configuration(sibling,null,template_a,'en','formal','brief',1,9,
        'shared-board','client-field','opt-a');
    RESET ROLE;
    IF EXISTS (SELECT FROM report_assignment_private.active_assignments) THEN
        RAISE EXCEPTION 'A public settings save implicitly bound a client';
    END IF;
    IF NOT EXISTS (SELECT FROM public.report_config_versions WHERE id=baseline AND project_id IS NULL) THEN
        RAISE EXCEPTION 'Seeder baseline was not saved without a selector';
    END IF;

    first_active := report_assignment_private.save_configuration(true,client_a,baseline,template_a,'en','formal','brief',1,9,
        'shared-board','client-field','opt-a');
    PERFORM report_assignment_private.save_configuration(true,sibling,sibling_intent,template_a,'en','formal','brief',1,9,
        'shared-board','client-field','opt-b');
    PERFORM report_assignment_private.save_configuration(true,other_board,null,template_a,'en','formal','brief',1,9,
        'other-board','other-field','opt-a');
    PERFORM set_config('request.jwt.claim.sub', owner_b::text, true);
    foreign_version := report_assignment_private.save_configuration(true,foreign_client,null,template_b,'en','formal','brief',1,9,
        'shared-board','agency-b-field','opt-a');
    IF (SELECT count(*) FROM report_assignment_private.active_assignments) <> 4 THEN
        RAISE EXCEPTION 'Valid board and agency combinations did not bind independently';
    END IF;
    BEGIN
        PERFORM report_assignment_private.save_configuration(true,client_a,first_active,template_a,'en','formal','brief',1,9,
            'shared-board','client-field','opt-c');
        RAISE EXCEPTION 'Foreign agency bound a client';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    SET LOCAL ROLE authenticated;
    IF (SELECT count(*) FROM public.report_config_current) <> 1 THEN
        RAISE EXCEPTION 'Foreign configuration visible';
    END IF;
    RESET ROLE;
    PERFORM set_config('request.jwt.claim.sub', owner_a::text, true);

    BEGIN
        PERFORM report_assignment_private.save_configuration(true,client_a,first_active,template_b,'en','formal','brief',1,9,
            'shared-board','client-field','opt-c');
        RAISE EXCEPTION 'Foreign template accepted';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        UPDATE report_assignment_private.active_assignments SET version_id=foreign_version WHERE client_id=client_a;
        RAISE EXCEPTION 'Foreign active version accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        PERFORM report_assignment_private.save_configuration(true,client_a,first_active,template_a,'en','formal','brief',1,9,
            'shared-board','second-field','opt-c');
        RAISE EXCEPTION 'A second assignment field was accepted';
    EXCEPTION WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS violation = CONSTRAINT_NAME;
        IF violation <> 'active_assignment_field_fkey' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM report_assignment_private.save_configuration(true,client_a,first_active,template_a,'en','formal','brief',1,9,
            'shared-board','client-field','opt-b');
        RAISE EXCEPTION 'A duplicate option was accepted';
    EXCEPTION WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS violation = CONSTRAINT_NAME;
        IF violation <> 'active_assignment_board_option_key' THEN RAISE; END IF;
    END;
    IF (SELECT count(*) FROM public.report_config_versions WHERE client_id=client_a) <> 2
       OR (SELECT version_id FROM public.report_config_current WHERE client_id=client_a) IS DISTINCT FROM first_active
       OR (SELECT version_id FROM report_assignment_private.active_assignments WHERE client_id=client_a) IS DISTINCT FROM first_active THEN
        RAISE EXCEPTION 'Failed assignment changed history, current state or the active pin';
    END IF;

    SET LOCAL ROLE authenticated;
    BEGIN
        PERFORM public.save_report_configuration(client_a,baseline,template_a,'en','formal','brief',1,9);
        RAISE EXCEPTION 'Stale write succeeded';
    EXCEPTION WHEN serialization_failure THEN NULL;
    END;
    BEGIN
        PERFORM public.save_report_configuration(client_a,first_active,template_a,'en','formal','brief',1,9);
        RAISE EXCEPTION 'Public save removed assignment';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    updated := public.save_report_configuration(client_a,first_active,template_a,'pt','casual','detailed',1,9,
        'shared-board','client-field','opt-a');
    RESET ROLE;
    IF NOT EXISTS (SELECT FROM report_assignment_private.active_assignments
        WHERE client_id=client_a AND version_id=updated AND selector_option_id='opt-a') THEN
        RAISE EXCEPTION 'Presentation save failed to preserve and repin assignment';
    END IF;
    replacement := report_assignment_private.save_configuration(true,client_a,updated,template_a,'en','formal','brief',1,9,
        'shared-board','client-field','opt-c');
    IF NOT EXISTS (SELECT FROM public.report_config_current c
        JOIN report_assignment_private.active_assignments a USING (agency_id,client_id,version_id)
        WHERE c.client_id=client_a AND c.version_id=replacement AND a.selector_option_id='opt-c')
       OR NOT EXISTS (SELECT FROM public.report_config_versions WHERE id=first_active AND selector_option_id='opt-a') THEN
        RAISE EXCEPTION 'Atomic replacement or immutable history failed';
    END IF;
    BEGIN
        UPDATE report_assignment_private.active_assignments SET version_id=updated, selector_option_id='opt-a'
        WHERE client_id=client_a;
        SET CONSTRAINTS ALL IMMEDIATE;
        RAISE EXCEPTION 'An active pin to a stale version committed';
    EXCEPTION WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS violation = CONSTRAINT_NAME;
        IF violation <> 'active_assignment_current_fkey' THEN RAISE; END IF;
    END;
    SET CONSTRAINTS ALL IMMEDIATE;

    FOREACH actor IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
        IF has_schema_privilege(actor,'report_assignment_private','USAGE')
           OR has_table_privilege(actor,'report_assignment_private.active_assignments','INSERT,UPDATE,DELETE,SELECT')
           OR has_table_privilege(actor,'report_assignment_private.board_fields','INSERT,UPDATE,DELETE,SELECT')
           OR has_function_privilege(actor,
               'report_assignment_private.save_configuration(boolean,uuid,uuid,uuid,text,text,text,integer,integer,text,text,text)','EXECUTE') THEN
            RAISE EXCEPTION 'Private privilege exposed to %', actor;
        END IF;
        EXECUTE format('SET LOCAL ROLE %I', actor);
        BEGIN
            INSERT INTO report_assignment_private.active_assignments DEFAULT VALUES;
            RAISE EXCEPTION 'Direct private write allowed for %', actor;
        EXCEPTION WHEN insufficient_privilege THEN NULL;
        END;
        BEGIN
            PERFORM report_assignment_private.save_configuration(true,client_a,replacement,template_a,'en','formal','brief',1,9,
                'shared-board','client-field','opt-d');
            RAISE EXCEPTION 'Private writer callable by %', actor;
        EXCEPTION WHEN insufficient_privilege THEN NULL;
        END;
        RESET ROLE;
    END LOOP;
    RAISE NOTICE 'PASS: atomic assignment constraints, isolated boards and agencies, rollback, immutable versions, CAS and privileges';
END
$test$;
