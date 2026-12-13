DO $test$
DECLARE
    owner_a constant uuid := 'a3000000-0000-4000-8000-000000000001';
    client_a constant uuid := 'a3100000-0000-4000-8000-000000000001';
    sibling constant uuid := 'a3100000-0000-4000-8000-000000000002';
    foreign_client constant uuid := 'a3100000-0000-4000-8000-000000000004';
    agency_a uuid;
    template_a uuid;
    actual uuid;
    ctx jsonb;
BEGIN
    SELECT agency_id INTO STRICT agency_a FROM public.clients WHERE id=client_a;
    SELECT id INTO STRICT template_a FROM public.report_template_versions WHERE created_by=owner_a;
    SELECT public.resolve_report_generation_context(agency_a,client_a) INTO ctx;
    IF ctx->>'route' IS DISTINCT FROM 'managed_unassigned' OR ctx ? 'activeMappings' THEN
        RAISE EXCEPTION 'A managed shared board allowed missing enrollment';
    END IF;
    IF public.resolve_report_generation_context(agency_a,foreign_client) IS NOT NULL THEN
        RAISE EXCEPTION 'Cross-agency scope returned a context';
    END IF;

    PERFORM set_config('request.jwt.claim.sub',owner_a::text,true);
    actual := report_assignment_private.save_configuration(true,client_a,null,template_a,'pt','casual','detailed',2,14,
        'shared-board','client-field','opt-a');
    PERFORM report_assignment_private.save_configuration(true,sibling,null,template_a,'en','formal','brief',3,10,
        'shared-board','client-field','opt-b');
    SELECT public.resolve_report_generation_context(agency_a,client_a) INTO ctx;
    IF ctx->>'route' IS DISTINCT FROM 'active'
       OR ctx->>'versionId' IS DISTINCT FROM actual::text OR ctx->>'templateVersionId' IS DISTINCT FROM template_a::text
       OR ctx->'presentation' IS DISTINCT FROM '{"language":"pt","tone":"casual","detail":"detailed","sections":["done"]}'::jsonb
       OR ctx->>'weeklyDay' IS DISTINCT FROM '2' OR ctx->>'weeklyHourUtc' IS DISTINCT FROM '14'
       OR ctx->'selector' IS DISTINCT FROM '{"boardId":"shared-board","fieldId":"client-field","optionId":"opt-a"}'::jsonb
       OR jsonb_array_length(ctx->'activeMappings') IS DISTINCT FROM 2 THEN
        RAISE EXCEPTION 'Pinned scope or complete mapping set was not resolved';
    END IF;

    UPDATE public.clients SET github_project_id='other-board' WHERE id=client_a;
    SELECT public.resolve_report_generation_context(agency_a,client_a) INTO ctx;
    IF ctx->>'route' IS DISTINCT FROM 'assignment_mismatch' OR ctx ? 'activeMappings' THEN
        RAISE EXCEPTION 'Incompatible association allowed generation';
    END IF;
    IF has_function_privilege('authenticated','public.resolve_report_generation_context(uuid,uuid)','execute')
       OR has_function_privilege('anon','public.resolve_report_generation_context(uuid,uuid)','execute')
       OR NOT has_function_privilege('service_role','public.resolve_report_generation_context(uuid,uuid)','execute')
       OR has_schema_privilege('service_role','report_assignment_private','usage') THEN
        RAISE EXCEPTION 'Resolver privilege boundary changed';
    END IF;
    RAISE NOTICE 'PASS: trusted read-only generation context, pinned state, complete mappings and fail-closed routing';
END
$test$;
