import { eligibilityPolicyVersion, selectClientItems } from "../../supabase/functions/_shared/client-eligibility.ts";
import { candidatePolicyVersion, compatibleEvidence, generateProvenance, validProvider }
  from "../../supabase/functions/_shared/candidate-provenance.ts";
import { candidateSectionTypes } from "../../supabase/functions/_shared/claim-validator.ts";
import { projectReportSelection } from "../../supabase/functions/_shared/report-selection.ts";

const hour = 3_600_000;
const keys = (value, fields) => !!value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
const text = (value, limit = 128) => typeof value === "string" && value.length > 0 && value.length <= limit;
const id = value => text(value) && /^[A-Za-z0-9_-]+$/.test(value);
const uuid = value => text(value, 36) && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const synthetic = value => id(value) && value.startsWith("synthetic-");
const boundedList = (value, limit, check) => Array.isArray(value) && value.length <= limit && value.every(check);
const instant = value => typeof value === "number" && Number.isSafeInteger(value) && Math.abs(value) <= 8.64e15;
const nullableInstant = value => value === null || instant(value);
const scope = value => keys(value, ["agencyId", "clientId"]) && synthetic(value.agencyId) && synthetic(value.clientId);
const selector = value => keys(value, ["boardId", "fieldId", "optionId"]) && synthetic(value.boardId) &&
  id(value.fieldId) && id(value.optionId);

function validSelection(value) {
  if (!keys(value, ["scope", "selector", "window", "activeMappings", "snapshot"]) ||
      !scope(value.scope) || !selector(value.selector)) return false;
  const { window, activeMappings, snapshot } = value;
  if (!keys(window, ["startMs", "endMs"]) || !instant(window.startMs) || !instant(window.endMs) ||
      window.endMs % hour !== 0 || window.endMs - window.startMs !== 168 * hour) return false;
  if (!boundedList(activeMappings, 100, entry => keys(entry, ["agencyId", "clientId", "boardId", "fieldId", "optionId"]) &&
      synthetic(entry.agencyId) && synthetic(entry.clientId) && synthetic(entry.boardId) && id(entry.fieldId) && id(entry.optionId))) return false;
  if (!keys(snapshot, ["agencyId", "boardId", "complete", "fields", "items"]) || typeof snapshot.complete !== "boolean" ||
      !synthetic(snapshot.agencyId) || !synthetic(snapshot.boardId)) return false;
  return boundedList(snapshot.fields, 32, field => keys(field, ["id", "kind", "optionIds"]) &&
    id(field.id) && text(field.kind) && boundedList(field.optionIds, 100, id)) &&
    boundedList(snapshot.items, 1000, item => keys(item, ["id", "type", "title", "statusCategory", "updatedAtMs", "closedAtMs", "assignments"]) &&
      id(item.id) && text(item.type) && typeof item.title === "string" && item.title.length <= 2048 &&
      text(item.statusCategory) && nullableInstant(item.updatedAtMs) && nullableInstant(item.closedAtMs) &&
      boundedList(item.assignments, 32, entry => keys(entry, ["fieldId", "optionId"]) && id(entry.fieldId) && id(entry.optionId)));
}

function validPresentation(value) {
  return keys(value, ["language", "tone", "detail", "sections"]) && ["pt", "en"].includes(value.language) &&
    ["formal", "executive", "casual"].includes(value.tone) && ["brief", "detailed"].includes(value.detail) &&
    boundedList(value.sections, candidateSectionTypes.length, section => candidateSectionTypes.includes(section)) &&
    value.sections.length > 0 && new Set(value.sections).size === value.sections.length;
}

// The evaluator accepts synthetic JSON and a trusted local adapter supplied by the runner.
export async function evaluateReport(input, provider) {
  if (!keys(input, ["configVersionId", "templateVersionId", "statusFieldId", "eligibilityPolicyVersion",
      "validationPolicyVersion", "presentation", "selection"]) ||
      !uuid(input.configVersionId) || !uuid(input.templateVersionId) || !id(input.statusFieldId) ||
      input.eligibilityPolicyVersion !== eligibilityPolicyVersion || input.validationPolicyVersion !== candidatePolicyVersion ||
      !validPresentation(input.presentation) || !validSelection(input.selection) ||
      input.statusFieldId === input.selection.selector.fieldId) return { status: "invalid_request" };

  const fixture = structuredClone(input);
  const { scope: owner, selector: assignment, window, snapshot } = fixture.selection;
  const selected = selectClientItems(fixture.selection);
  if (selected.outcome === "invalid") return { status: "selection_invalid", selection: selected };
  const projected = await projectReportSelection({ ...owner, boardId: assignment.boardId, selector: assignment,
    versionId: fixture.configVersionId, templateVersionId: fixture.templateVersionId, presentation: fixture.presentation },
  window, fixture.statusFieldId, snapshot.complete, selected);
  const evidence = {
    selection: { outcome: projected.outcome, exclusions: projected.exclusions, evidence: projected.tasks },
    configVersionId: projected.configVersionId, templateVersionId: projected.templateVersionId, window: projected.window,
    presentation: projected.presentation, previewFingerprint: projected.previewFingerprint,
    eligibilityPolicyVersion, validationPolicyVersion: candidatePolicyVersion,
  };
  if (selected.outcome === "empty") return { ...evidence, status: "empty" };
  if (!compatibleEvidence(projected.tasks)) return { ...evidence, status: "evidence_not_persistable" };
  if (!provider || typeof provider.submit !== "function" || !validProvider(provider)) {
    return { ...evidence, status: "provider_configuration_invalid" };
  }
  const { candidate, providerOutcome, provenance } = await generateProvenance(provider, projected);
  return { ...evidence, status: provenance.outcome, draft: candidate, providerOutcome, provenance,
    requiresSemanticReview: candidate !== null };
}
