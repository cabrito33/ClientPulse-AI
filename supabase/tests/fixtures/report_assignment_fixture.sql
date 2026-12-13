-- Used only in the disposable assignment scenarios.
INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
VALUES ('a3000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'assign-owner-a@example.test', '{}'),
       ('a3000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'assign-owner-b@example.test', '{}');

INSERT INTO public.clients (id, agency_id, name, email, github_project_id, github_project_owner)
SELECT client_id::uuid, agency.id, 'Synthetic assignment client', client_email, board, 'fixture-owner'
FROM (VALUES
    ('a3000000-0000-4000-8000-000000000001', 'a3100000-0000-4000-8000-000000000001', 'assign-a@example.test', 'shared-board'),
    ('a3000000-0000-4000-8000-000000000001', 'a3100000-0000-4000-8000-000000000002', 'assign-sibling@example.test', 'shared-board'),
    ('a3000000-0000-4000-8000-000000000001', 'a3100000-0000-4000-8000-000000000003', 'assign-other-board@example.test', 'other-board'),
    ('a3000000-0000-4000-8000-000000000002', 'a3100000-0000-4000-8000-000000000004', 'assign-foreign@example.test', 'shared-board')
) fixture(owner_id, client_id, client_email, board)
JOIN public.agencies agency ON agency.user_id=fixture.owner_id::uuid;

INSERT INTO report_assignment_private.board_fields (agency_id, project_id, selector_field_id)
SELECT agency.id, board, field FROM (VALUES
    ('a3000000-0000-4000-8000-000000000001', 'shared-board', 'client-field'),
    ('a3000000-0000-4000-8000-000000000001', 'other-board', 'other-field'),
    ('a3000000-0000-4000-8000-000000000002', 'shared-board', 'agency-b-field')
) fixture(owner_id, board, field)
JOIN public.agencies agency ON agency.user_id=fixture.owner_id::uuid;

DO $fixture$
BEGIN
    PERFORM set_config('request.jwt.claim.sub', 'a3000000-0000-4000-8000-000000000001', true);
    PERFORM public.save_report_template(null, '{done}', 'en','formal','brief');
    PERFORM set_config('request.jwt.claim.sub', 'a3000000-0000-4000-8000-000000000002', true);
    PERFORM public.save_report_template(null, '{done}', 'en','formal','brief');
END
$fixture$;
