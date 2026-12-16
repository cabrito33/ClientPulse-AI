import { sectionNames } from "./report-settings";

type SectionType = keyof typeof sectionNames;
export type Sections = { type: SectionType; claims: { text: string; evidenceIds: string[] }[] }[];
export type Scope = { clientId: string; windowStart: string; windowEnd: string; revisionId?: string };
export type Approval = { approvalId: string; revisionId: string; approvedAt: string };
export type Confirmation = {
  version: "review-v1"; claimIds: string[]; claimsReviewed: boolean; deliverableConfirmed: boolean; recipientConfirmed: boolean;
};
export type ReviewRequest =
  | (Scope & { operation: "readRevision" })
  | (Omit<Scope, "revisionId"> & { operation: "saveRevision"; expectedRevisionId: string; candidate: { sections: Sections } })
  | (Omit<Scope, "revisionId"> & { operation: "approveRevision"; expectedRevisionId: string; renderDigest: string;
      recipientBinding: string; confirmation: Confirmation });

type RecordValue = Record<string, unknown>;
const object = (value: unknown): value is RecordValue => !!value && typeof value === "object" && !Array.isArray(value);
const uuid = (value: unknown): value is string => typeof value === "string" && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);
const hour = (value: unknown): value is string => typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:00:00\.000Z$/.test(value) && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const exact = (value: unknown, keys: string): value is RecordValue => object(value) &&
  Object.keys(value).every(key => keys.split(" ").includes(key));
const text = (value: unknown, max = 128): value is string => typeof value === "string" && value.length <= max;
const nullable = (value: unknown, check: (val: unknown) => boolean) => value === null || check(value);
const date = (value: unknown) => text(value, 40) && Number.isFinite(Date.parse(value));
const oneOf = <T extends string>(value: unknown, options: readonly T[]): value is T => options.some(option => option === value);
const list = (value: unknown, limit: number, check: (item: unknown) => boolean): value is unknown[] =>
  Array.isArray(value) && value.length <= limit && value.every(check);
const sectionType = (value: unknown) => oneOf(value, Object.keys(sectionNames));
const evidenceId = (value: unknown) => text(value, 9) && /^task-[1-9][0-9]{0,3}$/.test(value);
const claimId = (value: unknown) => text(value, 4) && /^[1-3]\.(?:[1-9]|10)$/.test(value);
const render = (value: unknown) => text(value, 75) && /^render-v1\.[a-f0-9]{64}$/.test(value);
const recipient = (value: unknown) => text(value, 78) && /^recipient-v1\.[a-f0-9]{64}$/.test(value);
const claim = (value: unknown) => exact(value, "text evidenceIds") && text(value.text, 600) && list(value.evidenceIds, 6, evidenceId);
const sections = (value: unknown, check: (item: unknown) => boolean) => list(value, 3,
  row => exact(row, "type claims") && sectionType(row.type) && list(row.claims, 10, check));
const outcomes = ["requires_semantic_review", "fallback_requires_review", "invalid_candidate", "provider_failure", "failed", "no_content"] as const;
export const blocking = ["not_reviewable", "revision_conflict", "no_content", "invalid_claims", "unsupported_policy",
  "historical_context_changed", "invalid_recipient"] as const;
const diagnostics = ["invalid_schema", "limit_exceeded", "invalid_snapshot", "unsupported_section", "section_mismatch",
  "missing_evidence", "invalid_evidence_id", "duplicate_evidence", "unknown_evidence", "provider_failed", "no_safe_candidate"] as const;
export const checks = ["claimsReviewed", "deliverableConfirmed", "recipientConfirmed"] as const;
const jsonEqual = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

export function readScope(input: RecordValue): Scope | null {
  if (!uuid(input.clientId) || !hour(input.windowStart) || !hour(input.windowEnd) ||
      Date.parse(input.windowEnd) - Date.parse(input.windowStart) !== 604_800_000 ||
      (input.revisionId !== undefined && !uuid(input.revisionId))) return null;
  return { clientId: input.clientId.toLowerCase(), windowStart: input.windowStart, windowEnd: input.windowEnd,
    ...(input.revisionId ? { revisionId: input.revisionId.toLowerCase() } : {}) };
}

export function readRequest(value: unknown): ReviewRequest | null {
  if (!object(value) || !readScope(value)) return null;
  const base = "operation clientId windowStart windowEnd";
  if (value.operation === "readRevision" && exact(value, base + " revisionId")) return value as unknown as ReviewRequest;
  if (!uuid(value.expectedRevisionId)) return null;
  if (value.operation === "saveRevision" && exact(value, base + " expectedRevisionId candidate") &&
      exact(value.candidate, "sections") && sections(value.candidate.sections, claim)) return value as unknown as ReviewRequest;
  if (value.operation === "approveRevision" && exact(value, base + " expectedRevisionId renderDigest recipientBinding confirmation") &&
      render(value.renderDigest) && recipient(value.recipientBinding) &&
      exact(value.confirmation, "version claimIds claimsReviewed deliverableConfirmed recipientConfirmed") &&
      value.confirmation.version === "review-v1" && list(value.confirmation.claimIds, 30, claimId) &&
      checks.every(key => typeof (value.confirmation as RecordValue)[key] === "boolean")) return value as unknown as ReviewRequest;
  return null;
}

type Presentation = { language: "pt" | "en"; tone: "formal" | "executive" | "casual"; detail: "brief" | "detailed" };
export type Revision = Scope & {
  revisionId: string; currentRevisionId: string | null; predecessorId: string | null; configVersionId: string; templateVersionId: string;
  presentation: Presentation & { sections: SectionType[] }; sections: Sections | null; reviewable: boolean;
  outcome: typeof outcomes[number]; renderDigest: string | null;
  evidence: { evidenceId: string; title: string; status: "done" | "in_progress" | "blocked" | "other" }[];
  deliverable: (Presentation & { format: "report-text-v1"; sections: { type: SectionType; claims: string[] }[] }) | null;
  generation: { revisionId: string; mode: "manual" | "scheduled"; generatedAt: string; provider: string | null; actualModel: string | null;
    promptVersion: string; validationPolicyVersion: string; outcome: typeof outcomes[number]; diagnostics: string[]; fallbackReason: string | null };
  correction: { actorId: string; editedAt: string; validationPolicyVersion: string } | null;
  approval: { eligible: boolean; blockingReasons: typeof blocking[number][]; validationPolicyVersion: string;
    requiredConfirmations: { version: "review-v1"; claimIds: string[]; checks: string[] };
    recipientIntent: { channel: "email"; destination: string; binding: string } | null; effectiveApproval: Approval | null };
};
const presentation = (value: RecordValue) => oneOf(value.language, ["pt", "en"]) &&
  oneOf(value.tone, ["formal", "executive", "casual"]) && oneOf(value.detail, ["brief", "detailed"]);
export const approvalResult = (value: unknown): value is Approval =>
  exact(value, "approvalId revisionId approvedAt") && uuid(value.approvalId) && uuid(value.revisionId) && date(value.approvedAt);

export function readRevision(value: unknown, scope: Scope): Revision | null {
  if (!exact(value, "revisionId currentRevisionId predecessorId clientId windowStart windowEnd configVersionId templateVersionId presentation sections evidence evidenceDigest previewFingerprint outcome reviewable deliverable renderDigest generation correction approval") ||
      value.clientId !== scope.clientId.toLowerCase() || value.windowStart !== scope.windowStart || value.windowEnd !== scope.windowEnd ||
      !uuid(value.revisionId) || (scope.revisionId ? value.revisionId !== scope.revisionId.toLowerCase() : value.revisionId !== value.currentRevisionId) ||
      !nullable(value.currentRevisionId, uuid) || !nullable(value.predecessorId, uuid) || !uuid(value.configVersionId) || !uuid(value.templateVersionId) ||
      !exact(value.presentation, "language tone detail sections") || !presentation(value.presentation) ||
      !list(value.presentation.sections, 3, sectionType) || !nullable(value.sections, s => sections(s, claim)) ||
      !list(value.evidence, 9999, e => exact(e, "evidenceId title status") && evidenceId(e.evidenceId) &&
        text(e.title, 160) && oneOf(e.status, ["done", "in_progress", "blocked", "other"])) ||
      !text(value.evidenceDigest) || !nullable(value.previewFingerprint, text) || !oneOf(value.outcome, outcomes) ||
      typeof value.reviewable !== "boolean" || !nullable(value.renderDigest, render)) return null;

  const { generation, correction, deliverable, approval } = value;
  if (!exact(generation, "revisionId mode generatedAt provider actualModel promptVersion validationPolicyVersion outcome diagnostics fallbackReason") ||
      !uuid(generation.revisionId) || !oneOf(generation.mode, ["manual", "scheduled"]) || !date(generation.generatedAt) ||
      !nullable(generation.provider, text) || !nullable(generation.actualModel, text) || !text(generation.promptVersion) ||
      !text(generation.validationPolicyVersion) || !oneOf(generation.outcome, outcomes) ||
      !list(generation.diagnostics, 8, d => oneOf(d, diagnostics)) || !nullable(generation.fallbackReason, text) ||
      !nullable(correction, c => exact(c, "actorId editedAt validationPolicyVersion") && uuid(c.actorId) &&
        date(c.editedAt) && text(c.validationPolicyVersion)) ||
      !nullable(deliverable, d => exact(d, "format language tone detail sections") && d.format === "report-text-v1" &&
        presentation(d) && sections(d.sections, item => text(item, 600))) ||
      !exact(approval, "eligible blockingReasons validationPolicyVersion requiredConfirmations recipientIntent effectiveApproval") ||
      typeof approval.eligible !== "boolean" || !list(approval.blockingReasons, 7, b => oneOf(b, blocking)) ||
      !text(approval.validationPolicyVersion) || !exact(approval.requiredConfirmations, "version claimIds checks") ||
      approval.requiredConfirmations.version !== "review-v1" || !list(approval.requiredConfirmations.claimIds, 30, claimId) ||
      !jsonEqual(approval.requiredConfirmations.checks, checks) || !nullable(approval.effectiveApproval, approvalResult) ||
      !nullable(approval.recipientIntent, i => exact(i, "channel destination binding") && i.channel === "email" &&
        text(i.destination, 254) && !!i.destination && recipient(i.binding))) return null;

  const revision = value as unknown as Revision;
  const ids = revision.sections?.flatMap((s, i) => s.claims.map((_, j) => `${i + 1}.${j + 1}`)) ?? [];
  const recipientSections = revision.sections?.map(s => ({ type: s.type, claims: s.claims.map(claim => claim.text) })) ?? null;
  const actualSections = revision.deliverable?.sections.map(s => ({ type: s.type, claims: s.claims })) ?? null;
  if (!jsonEqual(ids, revision.approval.requiredConfirmations.claimIds) || !jsonEqual(recipientSections, actualSections) ||
      (revision.deliverable && (!jsonEqual(revision.presentation.sections, revision.deliverable.sections.map(s => s.type)) ||
        !["language", "tone", "detail"].every(key => {
          const field = key as keyof Presentation;
          return revision.presentation[field] === revision.deliverable?.[field];
        }))) ||
      (revision.approval.eligible && (!revision.deliverable || !revision.approval.recipientIntent || !revision.renderDigest ||
        !ids.length || revision.revisionId !== revision.currentRevisionId || revision.approval.blockingReasons.length)) ||
      (revision.approval.effectiveApproval && (!revision.approval.eligible ||
        revision.approval.effectiveApproval.revisionId !== revision.revisionId))) return null;
  return revision;
}

export const reviewMessages = {
  invalid_request: "O pedido de revisão é inválido.",
  unauthenticated: "A sessão terminou. Volta a iniciar sessão.",
  reviewer_session_required: "A sessão de revisão terminou. Volta a iniciar sessão.",
  not_found: "A revisão não está disponível neste período ou não tens acesso.",
  rollout_disabled: "A revisão de evidências está indisponível neste ambiente.",
  revision_unavailable: "Não foi possível carregar a revisão. Tenta novamente.",
  revision_conflict: "A revisão corrente mudou. Analisa a versão atual antes de continuar.",
  recipient_changed: "O destinatário mudou. Confirma o endereço atual.",
  render_digest_changed: "O conteúdo a aprovar mudou. Revê a versão atual.",
  historical_context_changed: "A configuração ou a atribuição mudou. A revisão está disponível só para leitura.",
  correction_unconfirmed: "A gravação ficou por confirmar. Consulta a revisão corrente antes de voltar a guardar.",
  approval_unconfirmed: "A aprovação ficou por confirmar. Consulta o estado atual antes de voltar a aprovar.",
  confirmation_incomplete: "Confirma todas as afirmações, o conteúdo e o destinatário.",
  not_reviewable: "Esta revisão contém apenas um diagnóstico.",
  no_content: "O relatório está vazio. Acrescenta conteúdo revisto para poderes aprovar.",
  invalid_claims: "Existem afirmações com referências inválidas.",
  invalid_recipient: "O endereço de destino está em falta ou é inválido.",
  unsupported_policy: "A política de validação desta revisão não permite aprovação.",
  invalid_candidate: "Confirma o texto e as evidências de cada afirmação.",
} as const;
export type ReviewCode = keyof typeof reviewMessages;
export function reviewCode(value: unknown): ReviewCode | null {
  if (!object(value) || typeof value.code !== "string") return null;
  if (Object.hasOwn(reviewMessages, value.code)) return value.code as ReviewCode;
  return oneOf(value.code, diagnostics) ? "invalid_candidate" : null;
}

export function correctionResult(value: unknown): value is { revisionId: string; outcome: "requires_semantic_review" | "no_content" } {
  return exact(value, "revisionId outcome") && uuid(value.revisionId) &&
    oneOf(value.outcome, ["requires_semantic_review", "no_content"]);
}
