import type { createAdminClient } from "./supabaseClient.ts";
import { decryptPat } from "./crypto.ts";
import { fetchSelectorSnapshot, SelectorRetrievalError } from "./github-selector.ts";
import { selectClientItems, type ClientEligibilityInput } from "./client-eligibility.ts";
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
export type CandidateRuntime = {
  now: () => Date;
  status: (scope: Scope) => { statusFieldId: string; columnMapping?: ColumnMappingConfig } | null;
  githubFetch: typeof fetch;
  submit: (serialized: string) => Promise<void>;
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

function checkCandidateRequest(body: unknown, scheduled: boolean) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new GenerationStop("invalid_request", 400);
  const keys = Object.keys(body);
  if (scheduled ? keys.length !== 0 : keys.some(key => key !== "client_id" && key !== "period_days") ||
      ("period_days" in body && body.period_days !== 7)) throw new GenerationStop("invalid_request", 400);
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

export async function runCandidateGeneration(
  db: Admin, client: Client, context: Context, body: unknown, scheduled: boolean, runtime?: CandidateRuntime,
) {
  if (context.route === "managed_unassigned") throw new GenerationStop("managed_assignment_required");
  if (context.route !== "active" || context.selector?.boardId !== context.boardId || !context.versionId ||
      !context.templateVersionId || !context.presentation || !Array.isArray(context.activeMappings)) {
    throw new GenerationStop("assignment_mismatch");
  }
  if (!runtime) throw new GenerationStop("rollout_disabled");
  try {
    checkCandidateRequest(body, scheduled);
    const now = runtime.now();
    const window = weeklyWindow(now, context.weeklyDay, context.weeklyHourUtc);
    if (scheduled && (now.getUTCDay() !== context.weeklyDay || now.getUTCHours() !== context.weeklyHourUtc)) return "not_due";

    const scope = { agencyId: context.agencyId, clientId: context.clientId };
    const status = runtime.status({ ...scope, boardId: context.boardId });
    if (!status || !status.statusFieldId || status.statusFieldId === context.selector.fieldId) {
      throw new GenerationStop("status_unavailable");
    }
    const pat = await scopedPat(db, context.agencyId);
    if (!pat) throw new GenerationStop("integration_unavailable");

    let snapshot;
    try {
      snapshot = await fetchSelectorSnapshot(pat, { agencyId: scope.agencyId, selector: context.selector,
        statusFieldId: status.statusFieldId, columnMapping: status.columnMapping }, {
        fetchFn: runtime.githubFetch,
      });
    } catch (error) {
      if (error instanceof SelectorRetrievalError &&
          ["invalid_selector", "unknown_option", "unknown_field", "unsupported_field"].includes(error.code)) {
        throw new GenerationStop("selection_invalid");
      }
      throw new GenerationStop("retrieval_failed", 503);
    }
    const selection = selectClientItems({ scope, selector: context.selector, window, snapshot, activeMappings: context.activeMappings });
    if (selection.outcome === "invalid") throw new GenerationStop("selection_invalid");
    await confirmGenerationContext(db, client, context);
    if (selection.outcome === "empty") return "empty";
    const { language, tone, detail, sections } = context.presentation;
    const serialized = JSON.stringify({
      window: { start: new Date(window.startMs).toISOString(), end: new Date(window.endMs).toISOString() },
      presentation: { language, tone, detail, sections },
      tasks: selection.items.map((item, index) => ({
        evidenceId: "task-" + (index + 1),
        title: item.title.replace(/(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s<>()\]]+/gi, "").trim() || "[title withheld]",
        status: item.status,
      })),
    });
    try {
      await runtime.submit(serialized);
    } catch {
      throw new GenerationStop("provider_failed", 502);
    }
    return "candidate_ready";
  } catch (error) {
    if (error instanceof GenerationStop) throw error;
    throw new GenerationStop("candidate_failed", 503);
  }
}
