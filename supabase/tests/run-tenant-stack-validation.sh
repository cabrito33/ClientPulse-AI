#!/usr/bin/env bash
set -euo pipefail
umask 077

mode=${1:-}
case "$mode" in
  clean|upgrade-clean|upgrade-dirty) ;;
  *) echo "Use clean, upgrade-clean or upgrade-dirty." >&2; exit 2 ;;
esac
if [[ $(uname -s) != Linux ]]; then
  echo "This runner requires a disposable Linux host with local Docker." >&2
  exit 2
fi

repo=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
stack=$(mktemp -d)
project="cp2av-${stack##*.}"
network="${project}-validation"
database="supabase_db_${project}"
bridge=
egress_rule=()
cleanup() {
  supabase stop --workdir "$stack" --no-backup >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
  if [[ "${#egress_rule[@]}" -ne 0 ]]; then
    sudo iptables -w -D DOCKER-USER "${egress_rule[@]}" >/dev/null 2>&1 || true
  fi
  rm -rf -- "$stack"
}
trap cleanup EXIT

# Copy no linked state, project seed, Edge Functions, external SMTP or provider keys.
unset SUPABASE_ACCESS_TOKEN SUPABASE_DB_PASSWORD SUPABASE_SERVICES_HOSTNAME
unset DOCKER_CONTEXT
export DOCKER_HOST=unix:///var/run/docker.sock
mkdir -p "$stack/supabase/migrations"
cat > "$stack/supabase/config.toml" <<CONFIG
project_id = "$project"

[api]
enabled = true
port = 54321
schemas = ["public", "graphql_public"]
extra_search_path = ["public", "extensions"]

[db]
port = 54322
major_version = 17

[db.seed]
enabled = false

[auth]
enabled = true
site_url = "http://127.0.0.1:3000"

[auth.email]
enable_confirmations = false

[realtime]
enabled = false
[studio]
enabled = false
[local_smtp]
enabled = false
[storage]
enabled = false
[edge_runtime]
enabled = false
[analytics]
enabled = false
CONFIG

supabase --version
docker version --format '{{.Server.Version}}'
# The CLI must reach the published loopback ports. Docker's --internal bridge
# does not publish them. Block new forwarded connections leaving this bridge
# before creating any containers, while preserving replies to host requests.
bridge="brcp2av${project: -7}"
docker network create --ipv6=false \
  --opt com.docker.network.bridge.name="$bridge" \
  --opt com.docker.network.bridge.host_binding_ipv4=127.0.0.1 "$network" >/dev/null
test "$(docker network inspect --format '{{.EnableIPv6}}' "$network")" = false
egress_rule=(-i "$bridge" ! -o "$bridge" -m conntrack --ctstate NEW -j REJECT)
sudo iptables -w -I DOCKER-USER 1 "${egress_rule[@]}"
sudo iptables -w -C DOCKER-USER "${egress_rule[@]}"
if ! supabase start --workdir "$stack" --network-id "$network" >"$stack/start.log" 2>&1; then
  echo "Local Supabase startup failed. Last CLI diagnostics:" >&2
  tail -n 30 "$stack/start.log" >&2
  exit 1
fi
for container in "$database" "supabase_auth_$project" "supabase_rest_$project" "supabase_kong_$project"; do
  test "$(docker inspect --format '{{range $name, $value := .NetworkSettings.Networks}}{{$name}}{{end}}' "$container")" = "$network"
  docker inspect --format '{{.Name}} {{.Config.Image}}' "$container"
done

db_sql() {
  docker exec -i "$database" sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" exec psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d postgres "$@"' sh "$@"
}

check_scheduler() {
  db_sql <<'SQL'
DO $check$
BEGIN
    IF to_regclass('cron.job') IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM cron.job WHERE active) THEN
            RAISE EXCEPTION 'Active scheduler job in disposable stack';
        END IF;
    END IF;
    IF to_regclass('net.http_request_queue') IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM net.http_request_queue) THEN
            RAISE EXCEPTION 'Unexpected outbound HTTP request in disposable stack';
        END IF;
    END IF;
END
$check$;
SQL
}

check_scheduler
mapfile -t migrations < <(find "$repo/supabase/migrations" -maxdepth 1 -name '*.sql' | LC_ALL=C sort)
test "${#migrations[@]}" -eq 26
delivery_resends="${migrations[25]}"
test "$(basename "$delivery_resends")" = 20270102111648_audited_report_resends.sql
delivery_attempts="${migrations[24]}"
test "$(basename "$delivery_attempts")" = 20270101204841_report_delivery_attempts.sql
delivery_claim="${migrations[23]}"
test "$(basename "$delivery_claim")" = 20270101202139_atomic_report_delivery_claim.sql
exact_approval="${migrations[22]}"
test "$(basename "$exact_approval")" = 20261216103526_exact_report_approval.sql
correction="${migrations[21]}"
test "$(basename "$correction")" = 20261213221810_report_revision_corrections.sql
review_lookup="${migrations[20]}"
test "$(basename "$review_lookup")" = 20261213214645_read_report_review_target.sql
provenance="${migrations[19]}"
test "$(basename "$provenance")" = 20261213211431_immutable_report_provenance.sql
resolver="${migrations[18]}"
test "$(basename "$resolver")" = 20261213190724_resolve_report_generation_context.sql
assignment="${migrations[17]}"
test "$(basename "$assignment")" = 20261213185138_atomic_report_assignments.sql
config="${migrations[16]}"
test "$(basename "$config")" = 20261210190000_versioned_report_configurations.sql
final="${migrations[15]}"
test "$(basename "$final")" = 20261210160004_enforce_tenant_reference_integrity.sql
for migration in "${migrations[@]}"; do
  if [[ "$mode" != clean && "$migration" == "$final" ]] || [[ "$migration" == "$assignment" ]]; then break; fi
  echo "Applying $(basename "$migration")"
  db_sql < "$migration"
done
check_scheduler

db_sql <<'SQL'
DO $check$
BEGIN
    IF current_setting('server_version_num')::integer / 10000 <> 17 THEN
        RAISE EXCEPTION 'Expected PostgreSQL 17';
    END IF;
    IF (SELECT count(*) FROM pg_extension WHERE extname IN ('pg_net', 'pg_cron')) <> 2 THEN
        RAISE EXCEPTION 'Expected pg_net and pg_cron';
    END IF;
END
$check$;
SHOW server_version;
SELECT extname, extversion FROM pg_extension WHERE extname IN ('pg_net', 'pg_cron') ORDER BY extname;
SQL

if [[ "$mode" != clean ]]; then
  if [[ "$mode" == upgrade-dirty ]]; then
    { echo "SET clientpulse.synthetic_dirty_upgrade = 'on';"; cat "$repo/supabase/tests/fixtures/tenant_integrity_upgrade.sql"; } | db_sql
  else
    db_sql < "$repo/supabase/tests/fixtures/tenant_integrity_upgrade.sql"
  fi

  snapshot_data() {
    for table in auth.users public.agencies public.profiles public.github_integrations public.clients public.reports public.report_tasks public.portal_tokens public.delivery_logs public.sprint_metrics public.audit_logs; do
      db_sql -Atc "SELECT '$table', to_jsonb(t) FROM $table t ORDER BY t.id;"
    done
  }
  snapshot_schema() {
    db_sql -At <<'SQL'
SELECT conrelid::regclass, conname, convalidated, pg_get_constraintdef(oid)
FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2;
SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1, 2;
SELECT relname, relacl FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY 1;
SQL
  }
  snapshot_data > "$stack/data-before"
  snapshot_schema > "$stack/schema-before"
  echo "Applying $(basename "$final") to $mode fixture"
  if [[ "$mode" == upgrade-dirty ]]; then
    if db_sql -v VERBOSITY=verbose < "$final" > "$stack/upgrade.log" 2>&1; then
      echo "Dirty upgrade unexpectedly succeeded" >&2
      exit 1
    fi
    grep -E 'ERROR:.*23503:.*report_tasks_report_client_fkey' "$stack/upgrade.log"
    snapshot_schema > "$stack/schema-after"
    cmp "$stack/schema-before" "$stack/schema-after"
    echo "PASS: dirty upgrade SQLSTATE 23503 and complete schema rollback"
  else
    db_sql < "$final"
    db_sql < "$config"
    test "$(db_sql -Atc 'SELECT count(*) FROM public.report_config_versions')" = 0
    db_sql < "$repo/supabase/tests/fixtures/assignment_upgrade_intents.sql"
    snapshot_settings() {
      for table in report_templates report_template_versions report_config_versions report_config_current; do
        db_sql -Atc "SELECT '$table', to_jsonb(t) FROM public.$table t ORDER BY to_jsonb(t);"
      done
    }
    snapshot_settings > "$stack/settings-before"
    echo "Applying $(basename "$assignment") to saved historical intent"
    db_sql < "$assignment"
    db_sql < "$resolver"
    echo "Applying $(basename "$provenance") to preserved reports and settings"
    db_sql < "$provenance"
    db_sql < "$review_lookup"
    snapshot_settings > "$stack/settings-after"
    cmp "$stack/settings-before" "$stack/settings-after"
    test "$(db_sql -Atc 'SELECT count(*) FROM public.report_config_versions')" = 2
    echo "PASS: both overlapping saved intents and all four configuration table snapshots preserved"
  fi
  snapshot_data > "$stack/data-after"
  cmp "$stack/data-before" "$stack/data-after"
  echo "PASS: unchanged historical snapshots for all eleven tables"
fi

if [[ "$mode" == clean ]]; then
  supabase gen types --lang typescript --schema public --workdir "$stack" > "$stack/pre-assignment-types.ts"
  echo "Applying $(basename "$assignment")"
  db_sql < "$assignment"
  echo "Applying $(basename "$resolver")"
  db_sql < "$resolver"
  echo "Applying $(basename "$provenance")"
  db_sql < "$provenance"
  echo "Applying $(basename "$review_lookup")"
  db_sql < "$review_lookup"
  echo "Applying $(basename "$correction")"
  db_sql < "$correction"
  echo "Applying $(basename "$exact_approval")"
  db_sql < "$exact_approval"
fi

if [[ "$mode" != upgrade-dirty ]]; then
  test "$(db_sql -Atc 'SELECT count(*) FROM report_assignment_private.active_assignments')" = 0
  test "$(db_sql -Atc 'SELECT count(*) FROM report_assignment_private.board_fields')" = 0
  test "$(db_sql -Atc 'SELECT count(*) FROM report_provenance_private.revisions')" = 0
  echo 'PASS: no implicit enrollment or approved field created'
  db_sql <<'SQL'
DO $check$
BEGIN
    IF (
        SELECT count(*)
        FROM pg_index i
        JOIN pg_class idx ON idx.oid = i.indexrelid
        JOIN pg_class tab ON tab.oid = i.indrelid
        WHERE tab.relnamespace = 'public'::regnamespace AND i.indisunique AND i.indisvalid
          AND ((tab.relname = 'clients' AND idx.relname = 'clients_id_agency_key'
                AND pg_get_indexdef(i.indexrelid, 1, true) = 'id'
                AND pg_get_indexdef(i.indexrelid, 2, true) = 'agency_id')
            OR (tab.relname = 'reports' AND idx.relname = 'reports_id_client_key'
                AND pg_get_indexdef(i.indexrelid, 1, true) = 'id'
                AND pg_get_indexdef(i.indexrelid, 2, true) = 'client_id'))
    ) <> 2 THEN
        RAISE EXCEPTION 'Expected both valid composite unique indexes';
    END IF;
    RAISE NOTICE 'PASS: both composite unique indexes are valid';
END
$check$;
SQL
  if [[ "$mode" == clean ]]; then
    test "$(db_sql -Atc 'SELECT count(*) FROM public.report_config_versions')" = 0
    test "$(db_sql -Atc 'SELECT count(*) FROM public.report_templates')" = 0
  fi
  { echo 'BEGIN;'; cat "$repo/supabase/tests/fixtures/report_assignment_fixture.sql" \
      "$repo/supabase/tests/report_assignment_test.sql"; echo 'ROLLBACK;'; } | db_sql
  { echo 'BEGIN;'; cat "$repo/supabase/tests/fixtures/report_assignment_fixture.sql" \
      "$repo/supabase/tests/report_generation_context_test.sql"; echo 'ROLLBACK;'; } | db_sql
  { echo 'BEGIN;'; cat "$repo/supabase/tests/fixtures/report_assignment_fixture.sql" \
      "$repo/supabase/tests/report_provenance_test.sql"; echo 'ROLLBACK;'; } | db_sql
  for suite in rls_isolation_test.sql tenant_integrity_test.sql tenant_integrity_update_test.sql config_versions_test.sql; do
    echo "Executing $suite"
    db_sql < "$repo/supabase/tests/$suite"
  done
fi

if [[ "$mode" == upgrade-clean ]]; then
  # Apply DP-07A to a real existing DP-06 revision after rehearsing the legacy migration chain.
  {
    cat "$repo/supabase/tests/fixtures/report_revision_upgrade.sql" "$repo/supabase/tests/fixtures/generation_handler_fixture.sql"
    cat <<'SQL'
SELECT public.persist_report_revision(c.id, public.resolve_report_generation_context(c.agency_id,c.id),
    '2026-11-30 09:00+00','2026-12-07 09:00+00',NULL,'scheduled',
    '{"outcome":"requires_semantic_review","provider":"synthetic","promptVersion":"fixture-v1","validationPolicyVersion":"cp2-claims-pg-v1"}',
    '[{"evidenceId":"task-1","title":"Historic evidence","status":"done"}]',
    '{"sections":[{"type":"blockers","claims":[{"text":"Historic generated claim","evidenceIds":["task-1"]}]},
        {"type":"next_steps","claims":[]},{"type":"done","claims":[]}]}')
FROM public.clients c WHERE c.id='b3100000-0000-4000-8000-000000000001';
SQL
  } | db_sql
  snapshot_provenance_upgrade() {
    for table in windows revisions evidence claims claim_evidence; do
      db_sql -Atc "SELECT '$table', to_jsonb(t)-ARRAY['context_digest','edited_by','edited_at','generation_revision_id',
        'correction_outcome','correction_policy_version']
        FROM report_provenance_private.$table t ORDER BY 2;"
    done
  }
  snapshot_provenance_upgrade > "$stack/provenance-upgrade-before"
  snapshot_data > "$stack/before-corrections-migration"
  snapshot_settings > "$stack/before-corrections-settings"
  db_sql < "$correction"
  db_sql < "$exact_approval"
  snapshot_provenance_upgrade > "$stack/provenance-upgrade-after"
  cmp "$stack/provenance-upgrade-before" "$stack/provenance-upgrade-after"
  snapshot_data > "$stack/after-corrections-migration"
  snapshot_settings > "$stack/after-corrections-settings"
  cmp "$stack/before-corrections-migration" "$stack/after-corrections-migration"
  cmp "$stack/before-corrections-settings" "$stack/after-corrections-settings"
  db_sql <<'SQL'
DO $test$
DECLARE
    c constant uuid := 'b3100000-0000-4000-8000-000000000001';
    actor constant uuid := 'b3000000-0000-4000-8000-000000000001';
    session_id constant uuid := 'b3200000-0000-4000-8000-000000000001';
    draft jsonb := public.read_report_revision(actor,c,'2026-11-30 09:00+00','2026-12-07 09:00+00',NULL);
    review jsonb := public.read_report_approval(actor,c,'2026-11-30 09:00+00','2026-12-07 09:00+00',NULL);
BEGIN
    INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES (session_id,actor,now(),now());
    IF draft->>'outcome' IS DISTINCT FROM 'requires_semantic_review'
        OR draft#>>'{deliverable,sections,0,claims,0}' IS DISTINCT FROM 'Historic generated claim' THEN
        RAISE EXCEPTION 'Pre-migration draft is no longer readable';
    END IF;
    BEGIN
        PERFORM public.correct_report_revision(actor,c,'2026-11-30 09:00+00','2026-12-07 09:00+00',
            (draft->>'revisionId')::uuid,(jsonb_build_object('sections',draft->'sections'))::text);
        RAISE EXCEPTION 'Pre-migration draft was editable without a trusted assignment binding';
    EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
    END;
    IF review#>>'{approval,blockingReasons,0}' IS DISTINCT FROM 'historical_context_changed'
        OR public.approve_report_revision(actor,session_id,c,'2026-11-30 09:00+00','2026-12-07 09:00+00',
            (draft->>'revisionId')::uuid,draft->>'renderDigest',review#>>'{approval,recipientIntent,binding}','{}')
            ->>'code' IS DISTINCT FROM 'historical_context_changed'
        OR EXISTS (SELECT FROM report_provenance_private.approvals)
        OR EXISTS (SELECT FROM report_provenance_private.recipient_versions) THEN
        RAISE EXCEPTION 'Pre-migration history acquired approval or recipient version data';
    END IF;
    RAISE NOTICE 'PASS: DP-06 history and its canonical content survive the upgrade; unbound history remains read-only';
END
$test$;
SQL
fi

if [[ "$mode" == clean ]]; then
  db_sql -c "NOTIFY pgrst, 'reload schema';"
  # Status contains throwaway keys. Keep it private and out of logs/artifacts.
  supabase status --workdir "$stack" --output json > "$stack/status.json"
  node "$repo/supabase/tests/tenant_integrity_postgrest_test.mjs" "$stack/status.json" config
  source "$repo/supabase/tests/config_concurrency.sh"
  node "$repo/supabase/tests/tenant_integrity_postgrest_test.mjs" "$stack/status.json" dp02
  node "$repo/supabase/tests/tenant_integrity_postgrest_test.mjs" "$stack/status.json" assignments
  source "$repo/supabase/tests/report_assignment_concurrency.sh"
  node "$repo/supabase/tests/tenant_integrity_postgrest_test.mjs" "$stack/status.json" resolver
  source "$repo/supabase/tests/report_provenance_concurrency.sh"
  node "$repo/supabase/tests/tenant_integrity_postgrest_test.mjs" "$stack/status.json" provenance
  supabase gen types --lang typescript --schema public --workdir "$stack" > "$stack/types.ts"
  node - "$stack/pre-assignment-types.ts" "$stack/types.ts" "$repo/src/types/database.types.ts" <<'JS'
const fs = require("node:fs");
const [before, after, tracked] = process.argv.slice(2).map(path => fs.readFileSync(path, "utf8"));
const relationship = /(foreignKeyName:\s*"report_config_current_agency_id_client_id_version_id_fkey"[^}]*?isOneToOne:\s*)(true|false)/;
const resolver = /"?resolve_report_generation_context"?\s*:\s*\{\s*Args:\s*\{([^}]*)\}\s*[;,]?\s*Returns:\s*Json\s*[;,]?\s*\}[;,]?/;
const provenance = /"?persist_report_revision"?\s*:\s*\{\s*Args:\s*\{([^}]*)\}\s*[;,]?\s*Returns:\s*string\s*[;,]?\s*\}[;,]?/;
const reviewLookup = /"?read_report_review_target"?\s*:\s*\{\s*Args:\s*\{([^}]*)\}\s*[;,]?\s*Returns:\s*Json\s*[;,]?\s*\}[;,]?/;
const editing = ["read_report_revision", "correct_report_revision", "read_report_approval", "approve_report_revision"].map(name =>
  new RegExp(`"?${name}"?\\s*:\\s*\\{\\s*Args:\\s*\\{([^}]*)\\}\\s*[;,]?\\s*Returns:\\s*Json\\s*[;,]?\\s*\\}[;,]?`));
for (const source of [after, tracked]) {
  const match = resolver.exec(source);
  const argumentsText = match?.[1].replace(/[\s;"']/g, "").split(",").filter(Boolean).join(",");
  if (!match || !["p_agency_id:string,p_client_id:string", "p_client_id:string,p_agency_id:string",
    "p_agency_id:stringp_client_id:string", "p_client_id:stringp_agency_id:string"].includes(argumentsText)) {
    const location = source.indexOf("resolve_report_generation_context");
    throw new Error("Missing typed generation RPC: " + source.slice(Math.max(location,0), location+230));
  }
}
const rpcArgs = (source, signature) => {
  const args = signature.exec(source)?.[1];
  if (!args) throw new Error("Missing typed provenance RPC: " + signature);
  return [...args.matchAll(/["']?(p_\w+)["']?\s*:\s*(\w+)(?:\s*\|\s*null)?/g)]
    .map(match => `${match[1]}:${match[2]}`).sort().join(",");
};
for (const signature of [provenance, reviewLookup, ...editing]) {
  const actual = rpcArgs(after, signature);
  const expected = rpcArgs(tracked, signature);
  if (actual !== expected) throw new Error(`Generated RPC signature differs: generated ${actual}; tracked ${expected}`);
}
if (before.match(relationship)?.[2] !== "false" || tracked.match(relationship)?.[2] !== "true" ||
    [resolver, provenance, reviewLookup, ...editing].reduce((source, signature) => source.replace(signature, ""), after)
      .replace(/\s/g,"") !== before.replace(relationship, "$1true").replace(/\s/g,"")) {
  throw new Error("Unexpected generated public type change");
}
console.log("PASS: regenerated types match the tracked relationship and service RPCs with no other public change");
JS
  # Emit only the newly generated public type declarations, never row data.
  node - "$stack/types.ts" <<'JS'
const source = require("node:fs").readFileSync(process.argv[2], "utf8");
for (const name of ["report_templates", "report_template_versions", "report_config_versions",
                    "report_config_current", "save_report_template", "save_report_configuration", "persist_report_revision",
                    "read_report_review_target", "read_report_revision", "correct_report_revision",
                    "read_report_approval", "approve_report_revision"]) {
  const match = new RegExp('(?:^|[\\s{;,])["\']?'+name+'["\']?\\s*:\\s*\\{').exec(source);
  if (!match) throw new Error("Missing declaration for " + name);
  const start = match.index + match[0].length - 1;
  let depth = 1, end = start + 1;
  while (depth && end < source.length) {
    const char = source[end++];
    if (char === "{") depth++;
    if (char === "}") depth--;
  }
  if (depth) throw new Error("Incomplete declaration for " + name);
  const declaration = name + ": " + source.slice(start, end);
  for (const line of declaration.split("\n")) console.log("DP01_TYPE " + line);
}
JS

  edge_test="$repo/supabase/tests/report_generation_edge_integration.ts"
  edge_auth="$stack/generation-auth.json"
  deno check --no-lock --node-modules-dir=none "$edge_test"
  edge_options=(--cached-only --no-lock --node-modules-dir=none --allow-net=127.0.0.1:54321)
  generation_owner=$(deno run "${edge_options[@]}" --allow-read="$stack/status.json" --allow-write="$edge_auth" \
    "$edge_test" "$stack/status.json" "$edge_auth" prepare)
  [[ "$generation_owner" =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ ]]
  db_sql -v generation_owner="$generation_owner" < "$repo/supabase/tests/fixtures/generation_handler_fixture.sql"
  legacy_tables=(public.reports public.report_tasks public.portal_tokens public.delivery_logs public.sprint_metrics public.clients public.audit_logs)
  private_tables=(report_provenance_private.windows report_provenance_private.revisions report_provenance_private.evidence \
    report_provenance_private.claims report_provenance_private.claim_evidence)
  approval_tables=(report_provenance_private.approvals report_provenance_private.recipient_versions)
  settings_tables=(public.report_templates public.report_template_versions public.report_config_versions public.report_config_current \
    report_assignment_private.board_fields report_assignment_private.active_assignments)
  snapshot_tables() {
    for table in "$@"; do
      db_sql -Atc "SELECT '$table', count(*) FROM $table; SELECT '$table', to_jsonb(t) FROM $table t ORDER BY to_jsonb(t);"
    done
  }
  run_generation_edge() {
    deno run "${edge_options[@]}" --allow-read="$stack/status.json,$edge_auth,$stack/assignment-release" \
      --allow-write="$stack/generation-proof.json,$stack/assignment-ready" \
      --allow-env=SUPABASE_URL,SUPABASE_ANON_KEY,SUPABASE_SERVICE_ROLE_KEY,SCHEDULED_FUNCTION_SECRET,NEXT_PUBLIC_APP_URL \
      "$edge_test" "$stack/status.json" "$edge_auth" "$1" "$stack"
  }
  snapshot_tables "${legacy_tables[@]}" "${settings_tables[@]}" "${private_tables[@]}" "${approval_tables[@]}" > "$stack/generation-before"
  run_generation_edge preview
  snapshot_tables "${legacy_tables[@]}" "${settings_tables[@]}" "${private_tables[@]}" "${approval_tables[@]}" > "$stack/preview-after"
  cmp "$stack/generation-before" "$stack/preview-after"
  echo 'PASS: preview leaves 20 application tables unchanged, including approvals and recipient versions'
  snapshot_tables "${approval_tables[@]}" > "$stack/before-generation-approvals"
  snapshot_tables "${legacy_tables[@]}" > "$stack/legacy-before"
  run_generation_edge exercise
  run_generation_edge assignment > "$stack/assignment-phase.log" 2>&1 &
  edge_assignment_pid=$!
  for _ in {1..100}; do
    [[ -f "$stack/assignment-ready" ]] && break
    kill -0 "$edge_assignment_pid" 2>/dev/null || break
    sleep 0.1
  done
  if [[ ! -f "$stack/assignment-ready" ]]; then
    cat "$stack/assignment-phase.log"
    exit 1
  fi
  db_sql -v generation_owner="$generation_owner" <<'SQL'
SELECT set_config('request.jwt.claim.sub', :'generation_owner', false);
SELECT report_assignment_private.save_configuration(true, v.client_id,v.id,v.template_version_id,
    v.language,v.tone,v.detail,v.weekly_day,v.weekly_hour_utc,v.project_id,v.selector_field_id,'reassigned-option')
FROM public.report_config_current c JOIN public.report_config_versions v ON v.id=c.version_id
WHERE c.client_id='b3100000-0000-4000-8000-000000000001';
SQL
  touch "$stack/assignment-release"
  if ! wait "$edge_assignment_pid"; then cat "$stack/assignment-phase.log"; exit 1; fi
  cat "$stack/assignment-phase.log"
  db_sql -v fixture_proof="$(cat "$stack/generation-proof.json")" < "$repo/supabase/tests/report_generation_persistence_test.sql"
  echo 'PASS: isolated generation changes only its expected provenance and synthetic settings'
  source "$repo/supabase/tests/report_revision_contention.sh"
  review_test="$repo/supabase/tests/report_revision_edge_integration.ts"
  deno check --no-lock --node-modules-dir=none "$review_test"
  timeout 60s deno run "${edge_options[@]}" --allow-read="$stack/status.json,$edge_auth,$stack/generation-proof.json" \
    --allow-write="$stack/revision-proof.json" --allow-env=SUPABASE_URL,SUPABASE_ANON_KEY,SUPABASE_SERVICE_ROLE_KEY \
    "$review_test" "$stack/status.json" "$edge_auth" "$stack/generation-proof.json" "$stack/revision-proof.json"
  db_sql -v revision_proof="$(cat "$stack/revision-proof.json")" < "$repo/supabase/tests/report_revision_correction_test.sql"
  snapshot_tables "${approval_tables[@]}" > "$stack/before-review-approvals"
  cmp "$stack/before-generation-approvals" "$stack/before-review-approvals"
  approval_test="$repo/supabase/tests/report_approval_edge_integration.ts"
  deno check --no-lock --node-modules-dir=none "$approval_test"
  timeout 60s deno run "${edge_options[@]}" --allow-read="$stack/status.json,$edge_auth,$stack/generation-proof.json" \
    --allow-write="$stack/approval-proof.json" --allow-env=SUPABASE_URL,SUPABASE_ANON_KEY,SUPABASE_SERVICE_ROLE_KEY \
    "$approval_test" "$stack/status.json" "$edge_auth" "$stack/generation-proof.json" "$stack/approval-proof.json"
  db_sql -v approval_proof="$(cat "$stack/approval-proof.json")" < "$repo/supabase/tests/report_approval_persistence_test.sql"
  # Apply DP-12 with existing approvals and verify that the upgrade does not rewrite them.
  snapshot_tables "${approval_tables[@]}" > "$stack/before-delivery-migration"
  db_sql < "$delivery_claim"
  snapshot_tables "${approval_tables[@]}" > "$stack/after-delivery-migration"
  cmp "$stack/before-delivery-migration" "$stack/after-delivery-migration"
  source "$repo/supabase/tests/report_delivery_claim_contention.sh"
  if [[ "${VALIDATE_REVIEW_APPLICATION:-}" == 1 ]]; then
    bash "$repo/supabase/tests/run-review-application-validation.sh" "$repo" "$stack" "$edge_auth"
  fi
  snapshot_tables "${legacy_tables[@]}" > "$stack/legacy-after"
  cmp "$stack/legacy-before" "$stack/legacy-after"
  echo 'PASS: generation, corrections and approvals leave legacy approval, reports, tasks, portal, metrics, clients, audit and delivery unchanged'
  source "$repo/supabase/tests/report_approval_contention.sh"
  snapshot_tables "${legacy_tables[@]}" > "$stack/before-delivery-simulation"
  attempt_upgrade_tables=(report_provenance_private.delivery_claims "${approval_tables[@]}")
  snapshot_tables "${attempt_upgrade_tables[@]}" > "$stack/before-attempt-migration"
  db_sql < "$delivery_attempts"
  snapshot_tables "${attempt_upgrade_tables[@]}" > "$stack/after-attempt-migration"
  cmp "$stack/before-attempt-migration" "$stack/after-attempt-migration"
  db_sql < "$repo/supabase/tests/report_delivery_attempts_test.sql"
  source "$repo/supabase/tests/report_delivery_attempt_contention.sh"
  snapshot_tables "${legacy_tables[@]}" > "$stack/after-delivery-attempts"
  cmp "$stack/before-delivery-simulation" "$stack/after-delivery-attempts"
  echo 'PASS: attempt migration preserved all existing claims and approvals; attempt scenarios left Project 1 data unchanged'
  db_sql < "$repo/supabase/tests/fixtures/delivery_runtime_clock.sql"
  db_sql -c "NOTIFY pgrst, 'reload schema';"
  delivery_test="$repo/supabase/tests/report_delivery_edge_integration.ts"
  deno check --no-lock --node-modules-dir=none "$delivery_test"
  timeout 90s deno run "${edge_options[@]}" \
    --allow-read="$stack/status.json,$edge_auth,$stack/generation-proof.json,$stack/delivery-manual" \
    --allow-write="$stack/delivery-proof.json" --allow-env=SUPABASE_URL,SUPABASE_ANON_KEY,SUPABASE_SERVICE_ROLE_KEY \
    "$delivery_test" "$stack/status.json" "$edge_auth" "$stack/delivery-proof.json" "$stack/generation-proof.json" "$stack/delivery-manual"
  db_sql -c 'DROP FUNCTION public.test_age_delivery_attempt(uuid,text);'
  db_sql -v delivery_proof="$(cat "$stack/delivery-proof.json")" < "$repo/supabase/tests/report_delivery_persistence_test.sql"
  snapshot_tables "${legacy_tables[@]}" > "$stack/after-delivery-runtime"
  cmp "$stack/before-delivery-simulation" "$stack/after-delivery-runtime"
  echo 'PASS: manual, scheduled and recovery runtime paths leave the Project 1 data and logs unchanged'
  ordinary_tables=(report_provenance_private.delivery_claims report_provenance_private.delivery_executions report_provenance_private.delivery_attempts)
  snapshot_tables "${ordinary_tables[@]}" > "$stack/before-delivery-resends"
  db_sql < "$delivery_resends"
  db_sql < "$repo/supabase/tests/report_delivery_resends_test.sql"
  source "$repo/supabase/tests/report_delivery_resend_contention.sh"
  db_sql -At > "$stack/resend-cases.json" <<'SQL'
SELECT jsonb_object_agg(to_char(w.window_end AT TIME ZONE 'UTC','YYYY-MM-DD'),jsonb_build_object(
    'clientId',w.client_id,'claimId',d.id,'windowStart',w.window_start,'windowEnd',w.window_end))
FROM report_provenance_private.delivery_claims d JOIN report_provenance_private.windows w ON w.id=d.window_id
WHERE w.client_id='b3100000-0000-4000-8000-000000000002' AND w.window_end IN (
    '2026-06-08 09:00+00','2026-06-15 09:00+00','2026-06-22 09:00+00','2026-08-03 09:00+00','2026-08-10 09:00+00');
SQL
  db_sql -c "NOTIFY pgrst, 'reload schema';"
  resend_test="$repo/supabase/tests/report_delivery_resend_edge_integration.ts"
  deno check --no-lock --node-modules-dir=none "$resend_test"
  timeout 60s deno run "${edge_options[@]}" --allow-read="$stack/status.json,$edge_auth,$stack/resend-cases.json" \
    --allow-write="$stack/resend-proof.json" --allow-env=SUPABASE_URL,SUPABASE_ANON_KEY,SUPABASE_SERVICE_ROLE_KEY \
    "$resend_test" "$stack/status.json" "$edge_auth" "$stack/resend-cases.json" "$stack/resend-proof.json"
  db_sql -v resend_proof="$(cat "$stack/resend-proof.json")" < "$repo/supabase/tests/report_delivery_resend_persistence_test.sql"
  snapshot_tables "${ordinary_tables[@]}" > "$stack/after-delivery-resends"
  cmp "$stack/before-delivery-resends" "$stack/after-delivery-resends"
  snapshot_tables "${legacy_tables[@]}" > "$stack/legacy-after-resends"
  cmp "$stack/before-delivery-simulation" "$stack/legacy-after-resends"
  echo 'PASS: resend migration and simulated runtime preserve ordinary claim and attempt history and Project 1 data'
fi
check_scheduler
