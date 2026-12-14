INSERT INTO auth.users (id,aud,role,email,raw_user_meta_data)
VALUES ('b3000000-0000-4000-8000-000000000001','authenticated','authenticated','upgrade-review@example.test','{}');
SELECT 'b3000000-0000-4000-8000-000000000001' AS generation_owner \gset
-- The runner streams these fixture files into psql in sequence.
