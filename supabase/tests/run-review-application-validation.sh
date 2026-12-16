#!/usr/bin/env bash
set -euo pipefail
repo=$1
stack=$2
auth=$3
runtime="$repo/supabase/tests/fixtures/isolated-review-runtime.ts"
deno check --no-lock --node-modules-dir=none "$runtime"
runtime_options=(--cached-only --no-lock --node-modules-dir=none --allow-net=127.0.0.1:54321,127.0.0.1:54328
  --allow-read="$stack/status.json" --allow-env=SUPABASE_URL,SUPABASE_ANON_KEY,SUPABASE_SERVICE_ROLE_KEY)
deno run "${runtime_options[@]}" "$runtime" "$stack/status.json" >"$stack/reviewer-runtime.log" 2>&1 &
runtime_pid=$!
trap 'kill "$runtime_pid" 2>/dev/null || true' EXIT
cd "$repo"
if ! node tests/fixtures/report-review-stack.mjs "$stack/status.json" "$auth" "$stack/generation-proof.json"; then
  cat "$stack/reviewer-runtime.log" >&2
  exit 1
fi
