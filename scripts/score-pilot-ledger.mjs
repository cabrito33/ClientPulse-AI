// Fixed, deterministic pilot ledger scorer for DP-20 / CP2-14.
// Uses only synthetic or minimized opaque identifiers; no network or production I/O.

export const RUBRIC_VERSION = "cp2-pilot-rubric-v1";
export const LEDGER_SCHEMA_VERSION = "1";

export const ALLOWED_EVENTS = new Set([
  "setup_started",
  "configuration_saved",
  "setup_completed",
  "reporting_window_eligible",
  "draft_generated",
  "prep_session_recorded",
  "claim_assessed",
  "task_coverage_assessed",
  "draft_approved",
  "pilot_feedback_recorded",
]);

export const CLAIM_LABELS = new Set(["supported", "unsupported", "insufficient_evidence"]);
export const ELIGIBILITY_CODES = new Set(["eligible", "skipped_predeclared", "paused_service"]);
export const FEEDBACK_CODES = new Set(["useful", "missing_info", "inaccurate", "no_response", "declined"]);

const FORBIDDEN_FIELDS = new Set([
  "email",
  "recipient_email",
  "draft_text",
  "report_text",
  "task_title",
  "task_description",
  "github_item_id",
  "portal_token",
  "pat",
  "prompt",
  "comment_text",
  "interview_notes",
]);

const OPAQUE_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function assertOpaqueKey(value, field) {
  if (typeof value !== "string" || !OPAQUE_KEY_RE.test(value)) {
    throw new Error(`Invalid opaque key for ${field}: ${String(value)}`);
  }
}

export function validateEvent(event) {
  if (!event || typeof event !== "object" || Array.isArray(event)) {
    throw new Error("Ledger event must be a plain object");
  }
  for (const key of Object.keys(event)) {
    if (FORBIDDEN_FIELDS.has(key)) {
      throw new Error(`Forbidden sensitive field in ledger event: ${key}`);
    }
  }
  assertOpaqueKey(event.event_id, "event_id");
  if (!ALLOWED_EVENTS.has(event.event_name)) {
    throw new Error(`Unsupported event_name: ${String(event.event_name)}`);
  }
  if (event.schema_version !== LEDGER_SCHEMA_VERSION) {
    throw new Error(`Unsupported schema_version: ${String(event.schema_version)}`);
  }
  if (typeof event.occurred_at !== "string" || !event.occurred_at.endsWith("Z") || Number.isNaN(Date.parse(event.occurred_at))) {
    throw new Error(`occurred_at must be a valid UTC ISO string: ${String(event.occurred_at)}`);
  }
  assertOpaqueKey(event.agency_key, "agency_key");
  if (event.client_key != null) assertOpaqueKey(event.client_key, "client_key");
  if (event.window_key != null) assertOpaqueKey(event.window_key, "window_key");
  if (event.revision_key != null) assertOpaqueKey(event.revision_key, "revision_key");
  if (event.event_name === "claim_assessed" && !CLAIM_LABELS.has(event.label)) {
    throw new Error(`Invalid claim label: ${String(event.label)}`);
  }
  if (event.event_name === "reporting_window_eligible" && !ELIGIBILITY_CODES.has(event.eligibility_code)) {
    throw new Error(`Invalid eligibility_code: ${String(event.eligibility_code)}`);
  }
  if (event.event_name === "pilot_feedback_recorded" && !FEEDBACK_CODES.has(event.feedback_code)) {
    throw new Error(`Invalid feedback_code: ${String(event.feedback_code)}`);
  }
}

function safeRatio(numerator, denominator) {
  if (denominator === 0) return { numerator, denominator, value: null, status: "unavailable" };
  return { numerator, denominator, value: Number((numerator / denominator).toFixed(4)), status: "ok" };
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2));
}

export function deduplicateEvents(events) {
  const seen = new Set();
  const accepted = [];
  let duplicateCount = 0;

  for (const event of events) {
    validateEvent(event);
    if (seen.has(event.event_id)) {
      duplicateCount++;
      continue;
    }
    seen.add(event.event_id);
    accepted.push(event);
  }
  return { accepted, duplicateCount };
}

export function scorePilotLedger(rawEvents, options = {}) {
  const rubricVersion = options.rubricVersion ?? RUBRIC_VERSION;
  const { accepted, duplicateCount } = deduplicateEvents(rawEvents);

  // Separate agency-level milestone sets (deduplicated per agency_key).
  const agenciesStarted = new Set();
  const agenciesSetupCompleted = new Set();
  const agenciesFirstDraft = new Set();
  const agenciesActivated = new Set();
  const agencyRetained = new Set();
  const activationClientByAgency = new Map();

  // Separate client/window state keyed by `${agency_key}|${client_key}|${window_key}`.
  const windows = new Map();
  const ensureWindow = (event) => {
    const key = `${event.agency_key}|${event.client_key}|${event.window_key}`;
    if (!windows.has(key)) {
      windows.set(key, {
        agency_key: event.agency_key,
        client_key: event.client_key,
        window_key: event.window_key,
        window_index: event.window_index ?? null,
        eligibility_code: null,
        active_minutes: 0,
        wait_minutes: 0,
        setup_minutes: 0,
        draft_generated: false,
        approved: false,
        approved_revision_key: null,
        evidence_status: null,
        generated_claims: { supported: 0, unsupported: 0, insufficient_evidence: 0 },
        approved_claims: { supported: 0, unsupported: 0, insufficient_evidence: 0 },
        eligible_tasks: 0,
        covered_tasks: 0,
        feedback_code: null,
        feedback_consented: false,
      });
    }
    return windows.get(key);
  };

  for (const event of accepted) {
    switch (event.event_name) {
      case "setup_started":
        agenciesStarted.add(event.agency_key);
        break;
      case "setup_completed":
        agenciesSetupCompleted.add(event.agency_key);
        break;
      case "draft_generated": {
        agenciesFirstDraft.add(event.agency_key);
        const w = ensureWindow(event);
        w.draft_generated = true;
        break;
      }
      case "reporting_window_eligible": {
        const w = ensureWindow(event);
        w.eligibility_code = event.eligibility_code;
        if (event.window_index != null) w.window_index = event.window_index;
        break;
      }
      case "prep_session_recorded": {
        const w = ensureWindow(event);
        w.active_minutes += event.active_minutes ?? 0;
        w.wait_minutes += event.wait_minutes ?? 0;
        w.setup_minutes += event.setup_minutes ?? 0;
        break;
      }
      case "claim_assessed": {
        const w = ensureWindow(event);
        const bucket = event.stage === "approved" ? w.approved_claims : w.generated_claims;
        bucket[event.label]++;
        break;
      }
      case "task_coverage_assessed": {
        const w = ensureWindow(event);
        w.eligible_tasks = event.eligible_tasks;
        w.covered_tasks = event.covered_tasks;
        break;
      }
      case "draft_approved": {
        const w = ensureWindow(event);
        w.approved = true;
        w.approved_revision_key = event.revision_key ?? null;
        w.evidence_status = event.evidence_status ?? "validated";
        if (!agenciesActivated.has(event.agency_key)) {
          agenciesActivated.add(event.agency_key);
          activationClientByAgency.set(event.agency_key, event.client_key);
        } else if (
          activationClientByAgency.get(event.agency_key) === event.client_key &&
          event.window_index === 2
        ) {
          agencyRetained.add(event.agency_key);
        }
        break;
      }
      case "pilot_feedback_recorded": {
        const w = ensureWindow(event);
        w.feedback_code = event.feedback_code;
        w.feedback_consented = event.consented === true;
        break;
      }
      default:
        break;
    }
  }

  const windowList = [...windows.values()];
  const eligibleWindows = windowList.filter(w => w.eligibility_code === "eligible");
  const skippedWindows = windowList.filter(w => w.eligibility_code === "skipped_predeclared" || w.eligibility_code === "paused_service");
  const missedWindows = eligibleWindows.filter(w => !w.approved);
  const approvedWindows = eligibleWindows.filter(w => w.approved);
  const consentedFeedbackWindows = eligibleWindows.filter(w => w.feedback_consented && w.feedback_code !== "declined" && w.feedback_code !== "no_response" && w.feedback_code !== null);

  const sumClaims = (stage) => eligibleWindows.reduce(
    (acc, w) => ({
      supported: acc.supported + w[stage].supported,
      unsupported: acc.unsupported + w[stage].unsupported,
      insufficient_evidence: acc.insufficient_evidence + w[stage].insufficient_evidence,
    }),
    { supported: 0, unsupported: 0, insufficient_evidence: 0 },
  );

  const genClaims = sumClaims("generated_claims");
  const appClaims = sumClaims("approved_claims");
  const genTotal = genClaims.supported + genClaims.unsupported + genClaims.insufficient_evidence;
  const appTotal = appClaims.supported + appClaims.unsupported + appClaims.insufficient_evidence;

  const totalEligibleTasks = eligibleWindows.reduce((sum, w) => sum + w.eligible_tasks, 0);
  const totalCoveredTasks = eligibleWindows.reduce((sum, w) => sum + w.covered_tasks, 0);

  const activeMinutesList = eligibleWindows.filter(w => w.active_minutes > 0).map(w => w.active_minutes);
  const waitMinutesList = eligibleWindows.filter(w => w.wait_minutes > 0).map(w => w.wait_minutes);

  const retainedDenominator = [...agenciesActivated].filter(agencyKey => {
    const activationClient = activationClientByAgency.get(agencyKey);
    return eligibleWindows.some(
      w => w.agency_key === agencyKey && w.client_key === activationClient && w.window_index === 2,
    );
  }).length;

  return {
    rubric_version: rubricVersion,
    ledger_schema_version: LEDGER_SCHEMA_VERSION,
    event_totals: {
      raw_events: rawEvents.length,
      accepted_events: accepted.length,
      duplicate_events_dropped: duplicateCount,
    },
    agency_metrics: {
      started_agencies: agenciesStarted.size,
      setup_completion_rate: safeRatio(agenciesSetupCompleted.size, agenciesStarted.size),
      first_draft_rate: safeRatio(agenciesFirstDraft.size, agenciesStarted.size),
      activation_rate: safeRatio(agenciesActivated.size, agenciesStarted.size),
      retention_rate: safeRatio(agencyRetained.size, retainedDenominator),
    },
    client_window_metrics: {
      window_counts: {
        eligible: eligibleWindows.length,
        approved: approvedWindows.length,
        missed: missedWindows.length,
        skipped_or_paused: skippedWindows.length,
      },
      active_preparation_time: {
        median_active_minutes: median(activeMinutesList),
        median_wait_minutes: median(waitMinutesList),
        total_active_minutes: activeMinutesList.reduce((a, b) => a + b, 0),
        total_setup_minutes: eligibleWindows.reduce((sum, w) => sum + w.setup_minutes, 0),
        assessed_windows: activeMinutesList.length,
      },
      factual_accuracy_generated: {
        ...safeRatio(genClaims.supported, genTotal),
        breakdown: genClaims,
      },
      factual_accuracy_approved: {
        ...safeRatio(appClaims.supported, appTotal),
        breakdown: appClaims,
      },
      task_coverage: safeRatio(totalCoveredTasks, totalEligibleTasks),
      human_approval_rate: safeRatio(approvedWindows.length, eligibleWindows.length),
      client_feedback_response_rate: safeRatio(consentedFeedbackWindows.length, approvedWindows.length),
    },
  };
}
