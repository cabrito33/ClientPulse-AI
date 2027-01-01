import assert from "node:assert/strict";
import test from "node:test";
import { RUBRIC_VERSION, scorePilotLedger, validateEvent } from "./score-pilot-ledger.mjs";

// Explicitly synthetic labelled sample — NOT real pilot data, customer feedback, or interviews.
function buildSyntheticLedger() {
  return [
    // Agency A: starts setup, completes, activates client-a1 in window 1, retains in window 2.
    { event_id: "evt-001", event_name: "setup_started", schema_version: "1", occurred_at: "2026-12-01T09:00:00Z", agency_key: "syn-agency-a" },
    { event_id: "evt-002", event_name: "setup_completed", schema_version: "1", occurred_at: "2026-12-01T09:20:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1" },
    // Duplicate transport retry for evt-002 (must be dropped).
    { event_id: "evt-002", event_name: "setup_completed", schema_version: "1", occurred_at: "2026-12-01T09:20:05Z", agency_key: "syn-agency-a", client_key: "syn-client-a1" },

    // Window 1 (eligible, approved, feedback useful)
    { event_id: "evt-003", event_name: "reporting_window_eligible", schema_version: "1", occurred_at: "2026-12-07T09:00:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1", window_key: "syn-w1", window_index: 1, eligibility_code: "eligible" },
    { event_id: "evt-004", event_name: "draft_generated", schema_version: "1", occurred_at: "2026-12-07T10:00:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1", window_key: "syn-w1", revision_key: "syn-rev-1" },
    { event_id: "evt-005", event_name: "prep_session_recorded", schema_version: "1", occurred_at: "2026-12-07T10:15:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1", window_key: "syn-w1", active_minutes: 12, wait_minutes: 45, setup_minutes: 20 },
    // DP-09 factual rubric examples mapped as generated claims: 1 supported, 1 unsupported, 1 insufficient_evidence.
    { event_id: "evt-006", event_name: "claim_assessed", schema_version: "1", occurred_at: "2026-12-07T10:16:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1", window_key: "syn-w1", stage: "generated", label: "supported" },
    { event_id: "evt-007", event_name: "claim_assessed", schema_version: "1", occurred_at: "2026-12-07T10:17:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1", window_key: "syn-w1", stage: "generated", label: "unsupported" },
    { event_id: "evt-008", event_name: "claim_assessed", schema_version: "1", occurred_at: "2026-12-07T10:18:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1", window_key: "syn-w1", stage: "generated", label: "insufficient_evidence" },
    // After human correction, approved revision has 2 supported claims.
    { event_id: "evt-009", event_name: "claim_assessed", schema_version: "1", occurred_at: "2026-12-07T10:20:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1", window_key: "syn-w1", stage: "approved", label: "supported" },
    { event_id: "evt-010", event_name: "claim_assessed", schema_version: "1", occurred_at: "2026-12-07T10:21:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1", window_key: "syn-w1", stage: "approved", label: "supported" },
    { event_id: "evt-011", event_name: "task_coverage_assessed", schema_version: "1", occurred_at: "2026-12-07T10:22:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1", window_key: "syn-w1", eligible_tasks: 5, covered_tasks: 4 },
    { event_id: "evt-012", event_name: "draft_approved", schema_version: "1", occurred_at: "2026-12-07T10:25:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1", window_key: "syn-w1", window_index: 1, revision_key: "syn-rev-2", evidence_status: "validated" },
    { event_id: "evt-013", event_name: "pilot_feedback_recorded", schema_version: "1", occurred_at: "2026-12-08T12:00:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1", window_key: "syn-w1", feedback_code: "useful", consented: true },

    // Window 2 (eligible, approved, no_response on feedback)
    { event_id: "evt-014", event_name: "reporting_window_eligible", schema_version: "1", occurred_at: "2026-12-14T09:00:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1", window_key: "syn-w2", window_index: 2, eligibility_code: "eligible" },
    { event_id: "evt-015", event_name: "draft_generated", schema_version: "1", occurred_at: "2026-12-14T10:00:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1", window_key: "syn-w2", revision_key: "syn-rev-3" },
    { event_id: "evt-016", event_name: "prep_session_recorded", schema_version: "1", occurred_at: "2026-12-14T10:08:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1", window_key: "syn-w2", active_minutes: 8, wait_minutes: 15, setup_minutes: 0 },
    { event_id: "evt-017", event_name: "claim_assessed", schema_version: "1", occurred_at: "2026-12-14T10:09:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1", window_key: "syn-w2", stage: "generated", label: "supported" },
    { event_id: "evt-018", event_name: "claim_assessed", schema_version: "1", occurred_at: "2026-12-14T10:10:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1", window_key: "syn-w2", stage: "approved", label: "supported" },
    { event_id: "evt-019", event_name: "task_coverage_assessed", schema_version: "1", occurred_at: "2026-12-14T10:11:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1", window_key: "syn-w2", eligible_tasks: 5, covered_tasks: 5 },
    { event_id: "evt-020", event_name: "draft_approved", schema_version: "1", occurred_at: "2026-12-14T10:12:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1", window_key: "syn-w2", window_index: 2, revision_key: "syn-rev-3", evidence_status: "validated" },
    { event_id: "evt-021", event_name: "pilot_feedback_recorded", schema_version: "1", occurred_at: "2026-12-15T12:00:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a1", window_key: "syn-w2", feedback_code: "no_response", consented: false },

    // Client a2 has a predeclared skipped window (must not count as eligible or missed).
    { event_id: "evt-022", event_name: "reporting_window_eligible", schema_version: "1", occurred_at: "2026-12-07T09:00:00Z", agency_key: "syn-agency-a", client_key: "syn-client-a2", window_key: "syn-w1", window_index: 1, eligibility_code: "skipped_predeclared" },

    // Agency B: starts setup, does not complete, has 1 eligible missed window.
    { event_id: "evt-023", event_name: "setup_started", schema_version: "1", occurred_at: "2026-12-02T09:00:00Z", agency_key: "syn-agency-b" },
    { event_id: "evt-024", event_name: "reporting_window_eligible", schema_version: "1", occurred_at: "2026-12-07T09:00:00Z", agency_key: "syn-agency-b", client_key: "syn-client-b1", window_key: "syn-w1", window_index: 1, eligibility_code: "eligible" },
  ];
}

test("double-scoring the synthetic sample yields identical event and metric totals", () => {
  const sample = buildSyntheticLedger();
  const run1 = scorePilotLedger(sample);
  const run2 = scorePilotLedger(structuredClone(sample));

  assert.deepEqual(run1, run2);
  assert.equal(run1.rubric_version, RUBRIC_VERSION);

  // Event totals (25 raw - 1 duplicate = 24 accepted).
  assert.deepEqual(run1.event_totals, {
    raw_events: 25,
    accepted_events: 24,
    duplicate_events_dropped: 1,
  });

  // Agency-level metrics (2 started agencies, 1 completed/drafted/activated/retained).
  assert.equal(run1.agency_metrics.started_agencies, 2);
  assert.deepEqual(run1.agency_metrics.setup_completion_rate, { numerator: 1, denominator: 2, value: 0.5, status: "ok" });
  assert.deepEqual(run1.agency_metrics.first_draft_rate, { numerator: 1, denominator: 2, value: 0.5, status: "ok" });
  assert.deepEqual(run1.agency_metrics.activation_rate, { numerator: 1, denominator: 2, value: 0.5, status: "ok" });
  assert.deepEqual(run1.agency_metrics.retention_rate, { numerator: 1, denominator: 1, value: 1, status: "ok" });

  // Client/window metrics (3 eligible windows, 2 approved, 1 missed, 1 predeclared skipped).
  assert.deepEqual(run1.client_window_metrics.window_counts, {
    eligible: 3,
    approved: 2,
    missed: 1,
    skipped_or_paused: 1,
  });
  assert.deepEqual(run1.client_window_metrics.active_preparation_time, {
    median_active_minutes: 10,
    median_wait_minutes: 30,
    total_active_minutes: 20,
    total_setup_minutes: 20,
    assessed_windows: 2,
  });
  assert.deepEqual(run1.client_window_metrics.factual_accuracy_generated, {
    numerator: 2,
    denominator: 4,
    value: 0.5,
    status: "ok",
    breakdown: { supported: 2, unsupported: 1, insufficient_evidence: 1 },
  });
  assert.deepEqual(run1.client_window_metrics.factual_accuracy_approved, {
    numerator: 3,
    denominator: 3,
    value: 1,
    status: "ok",
    breakdown: { supported: 3, unsupported: 0, insufficient_evidence: 0 },
  });
  assert.deepEqual(run1.client_window_metrics.task_coverage, { numerator: 9, denominator: 10, value: 0.9, status: "ok" });
  assert.deepEqual(run1.client_window_metrics.human_approval_rate, { numerator: 2, denominator: 3, value: 0.6667, status: "ok" });
  assert.deepEqual(run1.client_window_metrics.client_feedback_response_rate, { numerator: 1, denominator: 2, value: 0.5, status: "ok" });
});

test("empty ledger returns unavailable ratios rather than division by zero", () => {
  const result = scorePilotLedger([]);
  assert.equal(result.event_totals.accepted_events, 0);
  assert.equal(result.agency_metrics.activation_rate.status, "unavailable");
  assert.equal(result.agency_metrics.activation_rate.value, null);
  assert.equal(result.client_window_metrics.factual_accuracy_generated.status, "unavailable");
  assert.equal(result.client_window_metrics.task_coverage.status, "unavailable");
  assert.equal(result.client_window_metrics.active_preparation_time.median_active_minutes, null);
});

test("validator rejects forbidden sensitive fields in ledger events", () => {
  assert.throws(() => validateEvent({
    event_id: "evt-bad",
    event_name: "pilot_feedback_recorded",
    schema_version: "1",
    occurred_at: "2026-12-07T09:00:00Z",
    agency_key: "syn-agency-a",
    feedback_code: "useful",
    email: "redacted@example.invalid",
  }), /Forbidden sensitive field in ledger event: email/);
});
