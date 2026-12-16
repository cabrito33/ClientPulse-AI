import { createHash, randomUUID } from "node:crypto";

export const reviewWindow = { windowStart: "2026-12-07T09:00:00.000Z", windowEnd: "2026-12-14T09:00:00.000Z" };
const render = value => "render-v1." + createHash("sha256").update(JSON.stringify(value)).digest("hex");
const binding = prefix => "recipient-v1." + prefix.repeat(64);
const stamp = "2026-12-14T10:00:00.000Z";
export const revisionA = "53000000-0000-4000-8000-000000000001";
export const olderA = "53000000-0000-4000-8000-000000000002";
export const revisionB = "53000000-0000-4000-8000-000000000003";

export function makeReviewFixture(ids, scenario) {
  const states = new Map([
    [ids.client, { email: "gestor+relatorios@atelier.example.test", binding: binding("a"), current: revisionA, history: new Map() }],
    [ids.sibling, { email: "gestor@estudio.example.test", binding: binding("b"), current: revisionB, history: new Map() }],
  ]);
  const calls = [];
  let next;
  let release;

  const presentation = { language: "pt", tone: "formal", detail: "brief", sections: ["done", "blockers", "next_steps"] };
  for (const [clientId, state] of states) {
    const north = clientId === ids.client;
    const work = north ? "Rever a navegação do catálogo" : "Validar a entrega do Estúdio Sul";
    const claims = [
      { type: "done", claims: [{ text: north ? "A navegação do catálogo foi revista." : "A entrega do Estúdio Sul foi validada.", evidenceIds: ["task-1"] }] },
      { type: "blockers", claims: north ? [{ text: "A revisão de acessibilidade aguarda a validação do protótipo.", evidenceIds: ["task-2"] }] : [] },
      { type: "next_steps", claims: [] },
    ];
    const evidence = [{ evidenceId: "task-1", title: work, status: "done" }];
    if (north) evidence.push({ evidenceId: "task-2", title: "Validar o protótipo <em>acessibilidade</em>", status: "blocked" });
    const diagnostic = north && scenario.reviewDiagnostic;
    const outcome = diagnostic ? "provider_failure" : north ? "fallback_requires_review" : "requires_semantic_review";
    const original = {
      clientId, ...reviewWindow, configVersionId: north ? ids.config : ids.siblingConfig, templateVersionId: ids.template,
      revisionId: state.current, predecessorId: north ? olderA : null, sections: diagnostic ? null : claims, evidence,
      outcome, reviewable: !diagnostic, presentation, evidenceDigest: "evidence-v1." + "a".repeat(64), previewFingerprint: null,
      generation: { revisionId: state.current, mode: "scheduled", generatedAt: stamp, provider: "fixture", actualModel: null,
        promptVersion: "fixture-v1", validationPolicyVersion: "cp2-claims-pg-v1", outcome,
        diagnostics: north ? ["provider_failed"] : [], fallbackReason: north && !diagnostic ? "provider_failed" : null },
      correction: null,
    };
    state.history.set(state.current, original);
    if (north) state.history.set(olderA, { ...original, revisionId: olderA, predecessorId: null });
  }

  function project(state, revision) {
    const { language, tone, detail } = presentation;
    const deliverable = revision.sections ? { format: "report-text-v1", language, tone, detail,
      sections: revision.sections.map(s => ({ type: s.type, claims: s.claims.map(c => c.text) })) } : null;
    const claimIds = revision.sections?.flatMap((s, i) => s.claims.map((_, j) => `${i + 1}.${j + 1}`)) ?? [];
    const reason = !revision.reviewable ? "not_reviewable" : revision.revisionId !== state.current ? "revision_conflict" :
      !claimIds.length ? "no_content" : state.contextChanged ? "historical_context_changed" : null;
    return { ...revision, currentRevisionId: state.current, deliverable, renderDigest: deliverable ? render(deliverable) : null,
      approval: { eligible: !reason, blockingReasons: reason ? [reason] : [], validationPolicyVersion: "cp2-claims-pg-v1",
        requiredConfirmations: { version: "review-v1", claimIds,
          checks: ["claimsReviewed", "deliverableConfirmed", "recipientConfirmed"] },
        recipientIntent: { channel: "email", destination: state.email, binding: state.binding },
        effectiveApproval: !reason && state.approved?.revisionId === revision.revisionId ? state.approved : null } };
  }

  return {
    calls,
    prepare(input) { next = input; },
    resume() { release?.(); },
    update(input) {
      const state = states.get(input.clientId);
      if (input.destination) { state.email = input.destination; state.binding = binding("c"); state.approved = null; }
      if (input.contextChanged) state.contextChanged = true;
    },
    async respond(body, authenticated, send) {
      calls.push(body);
      if (!authenticated) return send({ code: "unauthenticated" }, 401);
      const state = states.get(body.clientId);
      if (!state || body.windowStart !== reviewWindow.windowStart || body.windowEnd !== reviewWindow.windowEnd)
        return send({ code: "not_found" }, 404);
      const override = next?.operation === body.operation ? next : {};
      if (override === next) next = null;
      if (override.code) return send({ code: override.code, debug: "CONFIDENTIAL_EXCLUDED_SENTINEL" }, override.status ?? 409);
      if (override.malformed) return send({ revisionId: "CONFIDENTIAL_EXCLUDED_SENTINEL" });
      if (override.hold) await new Promise(resolve => {
        const timer = setTimeout(() => release?.(), 10000);
        release = () => { clearTimeout(timer); release = null; resolve(); };
      });
      const revision = state.history.get(body.revisionId ?? body.expectedRevisionId ?? state.current);
      if (!revision) return send({ code: "not_found" }, 404);
      if (body.operation === "readRevision") return send(project(state, revision));
      if (revision.revisionId !== state.current) return send({ code: "revision_conflict" }, 409);
      if (body.operation === "saveRevision") {
        if (body.candidate.sections.some(s => s.claims.some(c => c.evidenceIds.some(ref =>
          !revision.evidence.some(e => e.evidenceId === ref))))) return send({ code: "unknown_evidence" }, 422);
        state.current = randomUUID();
        const outcome = body.candidate.sections.some(s => s.claims.length) ? "requires_semantic_review" : "no_content";
        state.history.set(state.current, { ...revision, sections: body.candidate.sections, outcome, revisionId: state.current,
          predecessorId: revision.revisionId, correction: { actorId: ids.user, editedAt: stamp, validationPolicyVersion: "cp2-claims-pg-v1" } });
        return override.lost ? send({ code: "correction_unconfirmed" }, 503) : send({ revisionId: state.current, outcome });
      }
      const check = project(state, revision);
      if (!check.approval.eligible) return send({ code: check.approval.blockingReasons[0] }, 409);
      if (body.recipientBinding !== state.binding) return send({ code: "recipient_changed" }, 409);
      if (body.renderDigest !== check.renderDigest) return send({ code: "render_digest_changed" }, 409);
      const { confirmation } = body;
      if (!confirmation || !check.approval.requiredConfirmations.checks.every(key => confirmation[key] === true) ||
          JSON.stringify(confirmation.claimIds) !== JSON.stringify(check.approval.requiredConfirmations.claimIds)) {
        return send({ code: "confirmation_incomplete" }, 422);
      }
      state.approved = { approvalId: randomUUID(), revisionId: state.current, approvedAt: stamp };
      return override.lost ? send({ code: "approval_unconfirmed" }, 503) : send(state.approved);
    },
  };
}
