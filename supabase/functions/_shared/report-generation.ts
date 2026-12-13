import type { createAdminClient } from "./supabaseClient.ts";
import { decryptPat } from "./crypto.ts";
import { fetchSelectorSnapshot, SelectorRetrievalError } from "./github-selector.ts";
import { selectClientItems, type ClientEligibilityInput } from "./client-eligibility.ts";
import { buildFallback, candidatePolicyVersion, compatibleEvidence, createCandidatePrompt, readProviderOutcome, validProvider,
  validatePersistableCandidate, type CandidateProvider } from "./candidate-provenance.ts";
import type { ColumnMappingConfig } from "./github.ts";

type Admin = ReturnType<typeof createAdminClient>;
type Client = { id: string; agency_id: string; github_project_id: string };
type Scope = ClientEligibilityInput["scope"] & { boardId: string };
type Context = Scope & (
  | { route: "legacy" | "saved_intent" | "managed_unassigned" | "assignment_mismatch" }
  | { route: "active"; versionId: string; templateVersionId: string; selector: ClientEligibilityInput["selector"];
      activeMappings: ClientEligibilityInput["activeMappings"]; weeklyDay: number; weeklyHourUtc: number;
      presentation: { language: string; tone: string; detail: string; sections: string[] } }
);

// No runtime is wired into the production entrypoints. Only trusted, isolated callers can inject one.
export type SelectionRuntime = {
  now: () => Date;
  status: (scope: Scope) => { statusFieldId: string; columnMapping?: ColumnMappingConfig } | null;
  githubFetch: typeof fetch;
};

export type CandidateRuntime = SelectionRuntime & {
  provider: CandidateProvider;
};

export class GenerationStop extends Error {
  constructor(readonly code: string, readonly status: number = 409) { super(code); }
}

export function useLegacyGeneration(context: Context) {
  return context.route === "legacy" || context.route === "saved_intent";
}

export async function resolveGenerationContext(db: Admin, client: Client): Promise<Context> {
  try {
    const { data, error } = await db.rpc("resolve_report_generation_context", {
      p_agency_id: client.agency_id, p_client_id: client.id,
    });
    const context = data as Context | null;
    if (error || !context || !["legacy", "saved_intent", "managed_unassigned", "assignment_mismatch", "active"].includes(context.route) ||
        context.agencyId !== client.agency_id || context.clientId !== client.id || context.boardId !== client.github_project_id) {
      throw new GenerationStop("routing_unavailable", 503);
    }
    return context;
  } catch {
    throw new GenerationStop("routing_unavailable", 503);
  }
}

export async function confirmGenerationContext(db: Admin, client: Client, before: Context) {
  const after = await resolveGenerationContext(db, client);
  // The trusted SQL projection orders the mapping array by client ID.
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new GenerationStop("assignment_changed");
}

function weeklyWindow(now: Date, day: number, hour: number) {
  if (!Number.isFinite(now.getTime()) || !Number.isInteger(day) || day < 0 || day > 6 ||
      !Number.isInteger(hour) || hour < 0 || hour > 23) throw new GenerationStop("invalid_window", 400);
  const end = new Date(now);
  end.setUTCHours(hour, 0, 0, 0);
  end.setUTCDate(end.getUTCDate() - (end.getUTCDay() - day + 7) % 7);
  if (end > now) end.setUTCDate(end.getUTCDate() - 7);
  return { startMs: end.getTime() - 7 * 86_400_000, endMs: end.getTime() };
}

export function isReportUuid(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
}

export function previewConfigVersion(versionId: unknown, window: unknown) {
  if (!isReportUuid(versionId)) throw new GenerationStop("invalid_request", 400);
  if (window !== "latest_closed_week") throw new GenerationStop("invalid_window", 400);
  return versionId.toLowerCase();
}

function parseCandidateRequest(body: unknown, scheduled: boolean) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new GenerationStop("invalid_request", 400);
  const keys = Object.keys(body);
  if (scheduled && keys.length === 0) return null;
  const input = body as Record<string, unknown>;
  if (scheduled || keys.some(key => !["client_id", "period_days", "config_version_id", "window", "preview_fingerprint"].includes(key)) ||
      ("period_days" in input && input.period_days !== 7) || !isReportUuid(input.client_id) ||
      typeof input.preview_fingerprint !== "string" || !/^v1\.[a-f0-9]{64}$/.test(input.preview_fingerprint)) {
    throw new GenerationStop("invalid_request", 400);
  }
  return { versionId: previewConfigVersion(input.config_version_id, input.window), fingerprint: input.preview_fingerprint };
}

async function scopedPat(db: Admin, agencyId: string) {
  try {
    const { data, error } = await db.from("github_integrations")
      .select("pat_token, pat_token_encrypted").eq("agency_id", agencyId).eq("is_valid", true).single();
    if (error || !data) return null;
    return data.pat_token_encrypted ? await decryptPat(data.pat_token_encrypted) : data.pat_token;
  } catch {
    return null;
  }
}

type ActiveContext = Extract<Context, { route: "active" }>;

function activeContext(context: Context): ActiveContext {
  if (context.route === "managed_unassigned") throw new GenerationStop("managed_assignment_required");
  if (context.route !== "active" || context.selector?.boardId !== context.boardId || !context.versionId ||
      !context.templateVersionId || !context.presentation || !Array.isArray(context.activeMappings)) {
    throw new GenerationStop("assignment_mismatch");
  }
  return context;
}

async function selectReport(
  db: Admin, client: Client, context: ActiveContext, window: ClientEligibilityInput["window"], runtime: SelectionRuntime,
) {
  const scope = { agencyId: context.agencyId, clientId: context.clientId };
  const status = runtime.status({ ...scope, boardId: context.boardId });
  if (!status || !/^[A-Za-z0-9_-]{1,128}$/.test(status.statusFieldId) || status.statusFieldId === context.selector.fieldId) {
    throw new GenerationStop("status_unavailable");
  }
  const pat = await scopedPat(db, context.agencyId);
  if (!pat) throw new GenerationStop("integration_unavailable");

  let snapshot;
  try {
    snapshot = await fetchSelectorSnapshot(pat, { agencyId: scope.agencyId, selector: context.selector,
      statusFieldId: status.statusFieldId, columnMapping: status.columnMapping }, { fetchFn: runtime.githubFetch });
  } catch (error) {
    if (error instanceof SelectorRetrievalError) {
      if (error.code === "status_unavailable") throw new GenerationStop("status_unavailable");
      if (["invalid_selector", "unknown_option", "unknown_field", "unsupported_field"].includes(error.code)) {
        throw new GenerationStop("selection_invalid");
      }
    }
    throw new GenerationStop("retrieval_failed", 503);
  }
  const selection = selectClientItems({ scope, selector: context.selector, window, snapshot, activeMappings: context.activeMappings });
  if (selection.outcome === "invalid") throw new GenerationStop("selection_invalid");
  await confirmGenerationContext(db, client, context);

  const { language, tone, detail, sections } = context.presentation;
  const tasks = selection.items.map((item, index) => ({
    evidenceId: "task-" + (index + 1),
    title: item.title.replace(/(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s<>()\]]+/gi, "").trim() || "[title withheld]",
    status: item.status,
  }));
  // The selector sorts by source identity. Keep those IDs private inside the versioned digest input.
  const canonical = JSON.stringify([
    "clientpulse-preview", 1, "cp2-eligibility-v1", [scope.agencyId, scope.clientId],
    [context.boardId, context.selector.fieldId, context.selector.optionId, status.statusFieldId],
    [context.versionId, context.templateVersionId], [window.startMs, window.endMs],
    [language, tone, detail, sections], [snapshot.complete, selection.outcome, Object.entries(selection.exclusions).sort()],
    selection.items.map((item, index) => [item.sourceItemId, tasks[index].title, tasks[index].status]),
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  const previewFingerprint = "v1." + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");

  return {
    configVersionId: context.versionId, templateVersionId: context.templateVersionId,
    outcome: selection.outcome, eligibleTaskCount: tasks.length, exclusions: selection.exclusions,
    window: { start: new Date(window.startMs).toISOString(), end: new Date(window.endMs).toISOString() },
    presentation: { language, tone, detail, sections }, tasks, previewFingerprint,
  };
}

export async function previewReportSelection(
  db: Admin, client: Client, context: Context, versionId: string, runtime?: SelectionRuntime,
) {
  if (useLegacyGeneration(context)) throw new GenerationStop("managed_assignment_required");
  const active = activeContext(context);
  if (!runtime) throw new GenerationStop("rollout_disabled");
  if (active.versionId !== versionId) throw new GenerationStop("config_stale");
  return await selectReport(db, client, active, weeklyWindow(runtime.now(), active.weeklyDay, active.weeklyHourUtc), runtime);
}

export function confirmPreviewFingerprint(expected: string, actual: string) {
  if (expected !== actual) throw new GenerationStop("preview_stale");
}

type Selection = Awaited<ReturnType<typeof selectReport>>;

async function expectedReviewTarget(db: Admin, context: ActiveContext, selection: Selection) {
  const { data, error } = await db.rpc("read_report_review_target", {
    p_agency_id: context.agencyId, p_client_id: context.clientId, p_expected_context: context,
    p_window_start: selection.window.start, p_window_end: selection.window.end,
  }).then(response => response, () => { throw new GenerationStop("persistence_read_failed", 503); });
  if (error?.code === "40001") throw new GenerationStop("assignment_changed");
  if (error) throw new GenerationStop("persistence_read_failed", 503);
  if (data === null || typeof data !== "object" || Array.isArray(data) ||
      (data.currentRevisionId !== null && !isReportUuid(data.currentRevisionId))) {
    throw new GenerationStop("persistence_context_unavailable", 503);
  }
  return data.currentRevisionId;
}

async function generateProvenance(provider: CandidateProvider, selection: Selection) {
  if (!validProvider(provider)) throw new GenerationStop("provider_configuration_invalid", 503);
  const { id, requestedModel } = provider;
  const prompt = await createCandidatePrompt();
  const input = JSON.stringify({ window: selection.window, presentation: selection.presentation, tasks: selection.tasks });
  let raw: unknown;
  try {
    raw = await provider.submit({ ...prompt, input, requestedModel }, AbortSignal.timeout(25_000));
  } catch {
    raw = { kind: "failure" };
  }
  const response = readProviderOutcome(raw);
  const validation = response.kind === "response" ? validatePersistableCandidate(response.text, selection) : null;
  const reason = !validation ? "provider_failed" : validation.outcome === "invalid" ? "invalid_candidate" : null;
  const fallback = reason ? buildFallback(selection) : null;
  const candidate = validation?.outcome === "requires_semantic_review" ? validation.candidate : fallback;
  const outcome = fallback ? "fallback_requires_review" : reason === "provider_failed" ? "provider_failure" : reason ?? "requires_semantic_review";
  const diagnostics = !validation ? ["provider_failed"] : validation.outcome === "invalid" ? [validation.code] : [];
  return { candidate, provenance: { outcome, diagnostics, provider: id,
    actualModel: response.kind === "response" ? response.actualModel : null,
    promptVersion: prompt.version, validationPolicyVersion: candidatePolicyVersion, fallbackReason: fallback ? reason : null,
  } };
}

function persistenceError(error: { code: string; message: string }) {
  if (error.code === "40001") {
    return new GenerationStop(error.message === "Report generation context changed." ? "assignment_changed" : "revision_conflict");
  }
  if (error.code === "42501") return new GenerationStop("persistence_denied", 403);
  if (["22023", "23502", "23503", "23505", "23514"].includes(error.code)) return new GenerationStop("persistence_constraint", 422);
  if (["PGRST202", "57014", "XX000"].includes(error.code)) return new GenerationStop("persistence_failed", 503);
  return new GenerationStop("persistence_uncertain", 503);
}

export async function runCandidateGeneration(
  db: Admin, client: Client, context: Context, body: unknown, scheduled: boolean, runtime?: CandidateRuntime,
) {
  const active = activeContext(context);
  if (!runtime) throw new GenerationStop("rollout_disabled");
  try {
    const request = parseCandidateRequest(body, scheduled);
    if (request && request.versionId !== active.versionId) throw new GenerationStop("config_stale");
    const now = runtime.now();
    const window = weeklyWindow(now, active.weeklyDay, active.weeklyHourUtc);
    if (scheduled && (now.getUTCDay() !== active.weeklyDay || now.getUTCHours() !== active.weeklyHourUtc)) return { status: "not_due" };

    const selection = await selectReport(db, client, active, window, runtime);
    if (request) confirmPreviewFingerprint(request.fingerprint, selection.previewFingerprint);
    if (selection.outcome === "empty") return { status: "empty" };
    if (!compatibleEvidence(selection.tasks)) throw new GenerationStop("evidence_not_persistable", 422);
    const expected = await expectedReviewTarget(db, active, selection);
    if (expected !== null) throw new GenerationStop("review_target_exists");
    const { candidate, provenance } = await generateProvenance(runtime.provider, selection);
    const { data, error } = await db.rpc("persist_report_revision", {
      p_client_id: active.clientId, p_expected_context: active,
      p_window_start: selection.window.start, p_window_end: selection.window.end, p_expected_revision_id: expected,
      p_mode: scheduled ? "scheduled" : "manual", p_candidate: candidate,
      p_provenance: { ...provenance, ...(request ? { previewFingerprint: selection.previewFingerprint } : {}) },
      p_evidence: selection.tasks,
    }).then(response => response, () => { throw new GenerationStop("persistence_uncertain", 503); });
    if (error) throw persistenceError(error);
    if (!isReportUuid(data)) throw new GenerationStop("persistence_uncertain", 503);
    return { status: provenance.outcome, revision_id: data };
  } catch (error) {
    if (error instanceof GenerationStop) throw error;
    throw new GenerationStop("candidate_failed", 503);
  }
}
