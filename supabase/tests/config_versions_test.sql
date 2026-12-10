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
    t uuid;
    v uuid;
    v2 uuid;
    foreign_v uuid;
    first_id uuid;
    next_id uuid;
    sibling_id uuid;
    tab text;
    actor text;
    privilege_name text;
    invalid_sections text[];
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

    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claim.sub', owner_b::text, true);
    foreign_v := public.save_report_template(null, '{done}', 'en','formal','brief');
    PERFORM set_config('request.jwt.claim.sub', owner_a::text, true);
    IF EXISTS (SELECT FROM public.report_template_versions WHERE id = foreign_v) THEN
        RAISE EXCEPTION 'Foreign template visible';
    END IF;
    FOREACH invalid_sections SLICE 1 IN ARRAY ARRAY[['done','done'],['done','other'],['done',null]] LOOP
        BEGIN
            PERFORM public.save_report_template(null, invalid_sections, 'en','formal','brief');
            RAISE EXCEPTION 'Invalid section list';
        EXCEPTION WHEN check_violation THEN NULL;
        END;
    END LOOP;
    v := public.save_report_template(null,'{blockers,done}','pt','executive','brief');
    SELECT template_id INTO STRICT t FROM public.report_template_versions WHERE id=v;
    first_id := public.save_report_configuration(client_a,null,v,'pt','casual','brief',5,9);
    sibling_id := public.save_report_configuration(sibling_client,null,v,'en','formal','brief',4,8);
    v2 := public.save_report_template(t,'{next_steps}','en','casual','detailed');
    BEGIN
        PERFORM public.save_report_configuration(client_a,first_id,foreign_v,'pt','formal','brief',1,2);
        RAISE EXCEPTION 'Foreign template accepted';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.save_report_configuration(client_b,null,v,'pt','formal','brief',1,2);
        RAISE EXCEPTION 'Foreign client accepted';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.save_report_configuration(client_a,first_id,v,'pt','formal','brief',1,2,'board',null,null);
        RAISE EXCEPTION 'Partial selector accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    next_id := public.save_report_configuration(client_a,first_id,v2,'en','formal','detailed',1,10,'board','field','option');
    BEGIN
        PERFORM public.save_report_configuration(client_a,first_id,v,'en','formal','brief',0,0);
        RAISE EXCEPTION 'Stale update accepted';
    EXCEPTION WHEN serialization_failure THEN NULL;
    END;
    IF (SELECT count(*) FROM public.report_config_versions WHERE client_id=client_a) <> 2
       OR NOT EXISTS (SELECT FROM public.report_template_versions WHERE id=v AND sections='{blockers,done}' AND created_by=owner_a AND revision=1)
       OR NOT EXISTS (SELECT FROM public.report_config_versions WHERE id=first_id AND template_version_id=v AND tone='casual')
       OR NOT EXISTS (SELECT FROM public.report_config_current WHERE client_id=client_a AND version_id=next_id)
       OR NOT EXISTS (SELECT FROM public.report_config_current c JOIN public.report_config_versions h ON h.id=c.version_id
                      WHERE c.client_id=sibling_client AND h.id=sibling_id AND h.template_version_id=v) THEN
        RAISE EXCEPTION 'Revision history or sibling pointer changed';
    END IF;
    PERFORM set_config('request.jwt.claim.sub', owner_b::text, true);
    IF EXISTS (SELECT FROM public.report_config_versions WHERE agency_id=agency_a)
       OR EXISTS (SELECT FROM public.report_config_current WHERE agency_id=agency_a)
       OR EXISTS (SELECT FROM public.report_templates WHERE id=t) THEN RAISE EXCEPTION 'RLS leak'; END IF;
    BEGIN
        PERFORM public.save_report_template(t,'{done}','en','formal','brief');
        RAISE EXCEPTION 'Foreign template edited';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RESET ROLE;
    FOREACH tab IN ARRAY ARRAY['report_templates','report_template_versions','report_config_versions','report_config_current'] LOOP
        FOREACH actor IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
            FOREACH privilege_name IN ARRAY ARRAY['INSERT','UPDATE','DELETE','TRUNCATE','TRIGGER','REFERENCES','SELECT'] LOOP
                IF has_table_privilege(actor,'public.'||tab,privilege_name)
                   IS DISTINCT FROM (actor='authenticated' AND privilege_name='SELECT') THEN
                    RAISE EXCEPTION 'Wrong ACL % % %',tab,actor,privilege_name;
                END IF;
            END LOOP;
        END LOOP;
    END LOOP;
    SET LOCAL ROLE service_role;
    BEGIN
        DELETE FROM public.report_config_versions;
        RAISE EXCEPTION 'Service write permitted';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RESET ROLE;
    BEGIN
        UPDATE public.report_config_current SET version_id=sibling_id WHERE client_id=client_a;
        RAISE EXCEPTION 'Privileged sibling pointer permitted';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO public.report_config_versions(agency_id,client_id,revision,template_version_id,language,tone,detail,weekly_day,weekly_hour_utc,created_by)
        VALUES (agency_a,client_a,3,foreign_v,'en','formal','brief',1,1,owner_a);
        RAISE EXCEPTION 'Privileged foreign version permitted';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.report_template_versions SET tone='formal' WHERE id=v;
        RAISE EXCEPTION 'Template revision overwritten';
    EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
    END;
    BEGIN
        DELETE FROM public.report_config_versions WHERE id=first_id;
        RAISE EXCEPTION 'Configuration history deleted';
    EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
    END;
    RAISE NOTICE 'PASS: scoped RPCs, ACLs, immutable history, selector, stale writes and privileged FK checks';
END
$test$;
ROLLBACK;
