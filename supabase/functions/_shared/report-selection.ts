import { eligibilityPolicyVersion, type ClientEligibilityInput, type ClientEligibilityResult } from "./client-eligibility.ts";

type ProjectionContext = ClientEligibilityInput["scope"] & {
  boardId: string;
  versionId: string;
  templateVersionId: string;
  selector: ClientEligibilityInput["selector"];
  presentation: { language: string; tone: string; detail: string; sections: readonly string[] };
};
type Selected = Exclude<ClientEligibilityResult, { outcome: "invalid" }>;

// Only project a successful selection produced from an authorized, completeness-checked snapshot.
export async function projectReportSelection(
  context: ProjectionContext, window: ClientEligibilityInput["window"], statusFieldId: string,
  complete: boolean, selection: Selected,
) {
  const { language, tone, detail, sections } = context.presentation;
  const tasks = selection.items.map((item, index) => ({
    evidenceId: "task-" + (index + 1),
    title: item.title.replace(/(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s<>()\]]+/gi, "").trim() || "[title withheld]",
    status: item.status,
  }));
  // The selector sorts by source identity. Keep those IDs private inside the versioned digest input.
  const canonical = JSON.stringify([
    "clientpulse-preview", 1, eligibilityPolicyVersion, [context.agencyId, context.clientId],
    [context.boardId, context.selector.fieldId, context.selector.optionId, statusFieldId],
    [context.versionId, context.templateVersionId], [window.startMs, window.endMs],
    [language, tone, detail, sections], [complete, selection.outcome, Object.entries(selection.exclusions).sort()],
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

export type ReportSelection = Awaited<ReturnType<typeof projectReportSelection>>;
