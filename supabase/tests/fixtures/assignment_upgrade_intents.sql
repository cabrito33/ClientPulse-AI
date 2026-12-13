-- Run on the compatible Project 1 upgrade fixture after DP-01 and before DP-03B.
DO $fixture$
DECLARE
    owner_id uuid;
    template_id uuid;
    row record;
BEGIN
    SELECT a.user_id INTO STRICT owner_id FROM public.agencies a
        JOIN public.clients c ON c.agency_id=a.id WHERE c.email='upgrade-a@example.test';
    PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
    template_id := public.save_report_template(null, '{done}', 'en','formal','brief');
    FOR row IN SELECT id, email FROM public.clients WHERE email IN ('upgrade-a@example.test','upgrade-sibling@example.test') LOOP
        -- Historical intent may overlap. The migration must preserve it and create no active mapping.
        PERFORM public.save_report_configuration(row.id,null,template_id,'en','formal','brief',1,9,
            'fixture-board','historical-field','historical-option');
    END LOOP;
END
$fixture$;
