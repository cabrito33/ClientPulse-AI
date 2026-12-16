"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { buttonClass, ButtonLink } from "@/components/ui/button";
import { approvalResult, correctionResult, readRevision, reviewCode, reviewMessages,
  type Revision, type ReviewCode, type ReviewRequest, type Scope, type Sections } from "@/lib/report-review-contract";
import { ClaimReview, RecipientReview, RevisionSummary, type ClaimDecisions } from "./review-content";

type View = { clientName: string; revision: Revision };
const send = async (input: ReviewRequest, signal: AbortSignal) => {
  const response = await fetch("/api/report-review", {
    method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, signal, body: JSON.stringify(input),
  });
  const result = await response.json();
  return { result, error: response.ok ? null : reviewCode(result) ?? "revision_unavailable" } as const;
};
const privateDenied = (code: ReviewCode) => ["not_found", "unauthenticated", "reviewer_session_required", "rollout_disabled"].includes(code);
const conflict = (code: ReviewCode) => ["revision_conflict", "recipient_changed", "render_digest_changed", "historical_context_changed"].includes(code);

export function ReviewWorkspace({ scope }: { scope: Scope }) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<ReviewCode | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("A carregar a revisão…");
  const [stale, setStale] = useState(false);
  const [draft, setDraft] = useState<Sections | null>(null);
  const [compare, setCompare] = useState<Sections | null>(null);
  const [decisions, setDecisions] = useState<ClaimDecisions>({});
  const [content, setContent] = useState(false);
  const [recipient, setRecipient] = useState(false);
  const active = useRef<AbortController | null>(null);

  const clearChecks = useCallback(() => {
    setDecisions({});
    setContent(false);
    setRecipient(false);
  }, []);

  const read = useCallback(async (controller: AbortController, revisionId?: string) => {
    const target = { clientId: scope.clientId, windowStart: scope.windowStart, windowEnd: scope.windowEnd,
      ...(revisionId ? { revisionId } : {}) };
    try {
      const { result, error: problem } = await send({ ...target, operation: "readRevision" }, controller.signal);
      if (controller.signal.aborted) return null;
      const revision = !problem && readRevision(result?.revision, target);
      if (revision && typeof result.clientName === "string" && result.clientName.length <= 256) {
        setView({ clientName: result.clientName, revision });
        setStale(false);
        clearChecks();
        return revision;
      }
      if (problem && privateDenied(problem)) {
        setView(null);
        setDraft(null);
        setCompare(null);
        setNotice("");
        clearChecks();
      }
      setError(problem ?? "revision_unavailable");
    } catch {
      if (!controller.signal.aborted) setError("revision_unavailable");
    }
    if (!controller.signal.aborted) setStale(true);
    return null;
  }, [scope, clearChecks]);

  const start = useCallback((message: string) => {
    if (active.current) return null;
    const controller = new AbortController();
    active.current = controller;
    setBusy(message);
    setError(null);
    setNotice("");
    return controller;
  }, []);

  function finish(controller: AbortController) {
    if (active.current !== controller) return;
    active.current = null;
    setBusy("");
  }

  useEffect(() => {
    const controller = start("A carregar a revisão…");
    if (controller) void read(controller, scope.revisionId).finally(() => finish(controller));
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [read, scope.revisionId, start]);

  async function reload() {
    const controller = start("A atualizar a revisão…");
    if (!controller) return;
    const previous = view?.revision;
    const fresh = await read(controller, scope.revisionId);
    if (fresh && previous?.approval.effectiveApproval && !fresh.approval.effectiveApproval) {
      setNotice("A aprovação anterior deixou de estar efetiva.");
    }
    if (fresh && previous && fresh.revisionId !== previous.revisionId && draft) {
      setCompare(draft);
      setDraft(null);
      setError("revision_conflict");
    }
    finish(controller);
  }

  const revision = view?.revision;
  const current = revision?.revisionId === revision?.currentRevisionId;
  const required = revision?.approval.requiredConfirmations.claimIds ?? [];
  const ready = !!revision && current && !stale && !draft && !busy && revision.approval.eligible &&
    !revision.approval.effectiveApproval && content && recipient && required.every(id => decisions[id] === "supported");

  async function mutate(operation: "saveRevision" | "approveRevision") {
    if (!revision || !current || stale || (operation === "saveRevision" ? !draft : !ready)) return;
    const controller = start(operation === "saveRevision" ? "A guardar a correção…" : "A confirmar a aprovação…");
    if (!controller) return;
    const base = { clientId: scope.clientId, windowStart: scope.windowStart, windowEnd: scope.windowEnd,
      expectedRevisionId: revision.revisionId };
    const input: ReviewRequest = operation === "saveRevision"
      ? { ...base, operation, candidate: { sections: draft! } }
      : { ...base, operation, renderDigest: revision.renderDigest!, recipientBinding: revision.approval.recipientIntent!.binding,
        confirmation: { version: "review-v1", claimIds: required, claimsReviewed: true,
          deliverableConfirmed: content, recipientConfirmed: recipient } };
    const uncertain: ReviewCode = operation === "saveRevision" ? "correction_unconfirmed" : "approval_unconfirmed";
    try {
      const response = await send(input, controller.signal).catch(() => ({ result: null, error: uncertain } as const));
      if (controller.signal.aborted) return;
      const { result, error: problem } = response;
      if (!problem && operation === "saveRevision" && correctionResult(result)) {
        setDraft(null);
        setCompare(null);
        clearChecks();
        if (await read(controller, result.revisionId)) setNotice("Correção guardada. Revê a nova revisão antes de aprovar.");
      } else if (!problem && operation === "approveRevision" && approvalResult(result)) {
        clearChecks();
        const fresh = await read(controller);
        if (fresh?.approval.effectiveApproval?.approvalId === result.approvalId) setNotice("Aprovação confirmada.");
        else if (fresh) setError(fresh.revisionId !== revision.revisionId ? "revision_conflict" :
          fresh.approval.recipientIntent?.binding !== revision.approval.recipientIntent?.binding ? "recipient_changed" : "approval_unconfirmed");
      } else if (problem && privateDenied(problem)) {
        setView(null);
        setDraft(null);
        setCompare(null);
        clearChecks();
        setError(problem);
      } else if (!problem || conflict(problem) || problem === uncertain || problem === "revision_unavailable") {
        setStale(true);
        clearChecks();
        if (!problem || problem === uncertain || problem === "revision_unavailable") {
          setNotice(operation === "saveRevision" ? "A gravação ficou por confirmar." : "A aprovação ficou por confirmar.");
        }
        if (draft) { setCompare(draft); setDraft(null); }
        const fresh = await read(controller);
        if (fresh) {
          if (operation === "approveRevision" && fresh.revisionId === revision.revisionId &&
              fresh.approval.recipientIntent?.binding === revision.approval.recipientIntent?.binding && fresh.approval.effectiveApproval) {
            setNotice("A aprovação foi confirmada pela consulta do estado.");
          } else {
            setError(problem && conflict(problem) ? problem : fresh.revisionId !== revision.revisionId ? "revision_conflict" : uncertain);
          }
        }
      } else setError(problem);
    } finally {
      finish(controller);
    }
  }

  const revisionHref = (id?: string) => `/dashboard/clients/${scope.clientId}/report-review?${new URLSearchParams({
    start: scope.windowStart, end: scope.windowEnd, ...(id ? { revision: id } : {}),
  })}`;
  const editAllowed = !!revision?.reviewable && !!revision.sections && current &&
    !revision.approval.blockingReasons.includes("historical_context_changed") && !stale;
  const approvalFresh = !stale && !busy;

  return <>
    <p role="status" aria-live="polite" className={busy || notice ? "mb-3 text-sm text-teal" : "sr-only"}>{busy || notice}</p>
    {error && <p role="alert" className="mb-4 rounded-lg bg-gold-soft px-4 py-3 text-sm text-ink">{reviewMessages[error]}</p>}
    {compare && <details className="mb-4 rounded-lg bg-gold-soft px-4 text-ink" open>
      <summary className="cursor-pointer py-3 font-medium">Comparar texto por guardar</summary>
      <p className="text-sm">Compara com a revisão atual e volta a introduzir as alterações que quiseres manter.</p>
      <ul className="my-3 list-disc space-y-1 pl-5 text-sm">{compare.flatMap(s => s.claims).map((c, i) =>
        <li key={i} className="whitespace-pre-wrap [overflow-wrap:anywhere]">{c.text}</li>)}</ul>
      <button className={buttonClass("secondary", "md", "mb-3")} onClick={() => setCompare(null)}>Fechar comparação</button>
    </details>}
    {!view && !busy && error !== "rollout_disabled" && <button className={buttonClass("secondary")} onClick={reload}>Consultar revisão</button>}
    {view && revision && <>
      <RevisionSummary view={view} approvalFresh={approvalFresh} />
      <div className="my-4 flex flex-wrap items-center gap-2">
        <button className={buttonClass("secondary")} disabled={!!busy || !!draft} onClick={reload}>Atualizar estado</button>
        {!current && <ButtonLink href={revisionHref()} variant="secondary" prefetch={false}>Abrir revisão corrente</ButtonLink>}
        {revision.predecessorId && !draft && !busy && <ButtonLink href={revisionHref(revision.predecessorId)} variant="ghost" prefetch={false}>Ver revisão anterior</ButtonLink>}
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <ClaimReview revision={revision} draft={draft} setDraft={setDraft} decisions={decisions}
          decide={(id, value) => setDecisions(previous => ({ ...previous, [id]: value }))}
          edit={() => { if (revision.sections) { clearChecks(); setDraft(revision.sections); } }}
          save={() => void mutate("saveRevision")} locked={!!busy || stale} editable={editAllowed} approvalFresh={approvalFresh} />
        <RecipientReview revision={revision} content={content} setContent={setContent} recipient={recipient} setRecipient={setRecipient}
          enabled={!busy && !stale && !draft && current && revision.approval.eligible && !revision.approval.effectiveApproval}
          ready={ready} approve={() => void mutate("approveRevision")} approvalFresh={approvalFresh} />
      </div>
    </>}
  </>;
}
