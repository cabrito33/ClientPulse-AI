"use client";

import { buttonClass } from "@/components/ui/button";
import { previewStatuses } from "@/lib/report-preview";
import { reviewMessages, type Revision, type Sections } from "@/lib/report-review-contract";
import { options, sectionNames } from "@/lib/report-settings";
import { renderReportBlocks } from "@/lib/report-utils";

const time = new Intl.DateTimeFormat("pt-PT", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" });
const displayTime = (iso: string) => <time dateTime={iso}>{time.format(new Date(iso))} UTC</time>;
const panel = "min-w-0 rounded-2xl border border-line bg-surface p-4 sm:p-5";
const wrap = "whitespace-pre-wrap [overflow-wrap:anywhere]";
const field = "min-h-11 w-full rounded-lg border border-line-strong bg-paper px-3 py-2 text-sm text-ink";
const diagnosticNames: Record<string, string> = {
  invalid_schema: "Estrutura inválida", limit_exceeded: "Limite excedido", invalid_snapshot: "Conjunto de evidências inválido",
  unsupported_section: "Secção incompatível", section_mismatch: "Ordem das secções incompatível",
  missing_evidence: "Referência em falta", invalid_evidence_id: "Identificador de evidência inválido",
  duplicate_evidence: "Referência repetida", unknown_evidence: "Referência fora desta revisão",
  provider_failed: "Falha do fornecedor", no_safe_candidate: "Nenhuma alternativa válida",
};

export function RevisionSummary({ view: { clientName, revision }, approvalFresh }: {
  view: { clientName: string; revision: Revision }; approvalFresh: boolean;
}) {
  const { generation, correction } = revision;
  const historical = revision.revisionId !== revision.currentRevisionId;
  const diagnostics = generation.diagnostics.filter(item => item !== generation.fallbackReason);
  const state = !revision.reviewable ? "Apenas diagnóstico" : historical ? "Histórica · só leitura" :
    revision.approval.effectiveApproval ? (approvalFresh ? "Aprovação efetiva" : "Estado da aprovação por confirmar") :
      revision.outcome === "no_content" ? "Relatório vazio" : "Em revisão";
  return <section aria-label="Identificação da revisão" className={`${panel} space-y-3`}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className={`font-display text-2xl text-ink ${wrap}`}>{clientName}</h2>
        <p className="mt-1 text-sm text-muted">{displayTime(revision.windowStart)} a {displayTime(revision.windowEnd)}</p>
        <p className="mt-1 text-sm text-muted">Revisão {revision.revisionId.slice(0, 8)}</p>
      </div>
      <p className={`rounded-full px-3 py-1 text-sm font-medium ${approvalFresh && revision.approval.effectiveApproval ? "bg-teal-soft text-teal" : "bg-gold-soft text-ink"}`}>{state}</p>
    </div>
    {generation.fallbackReason && <p className="rounded-lg bg-gold-soft p-3 text-sm text-ink">Alternativa determinística · {diagnosticNames[generation.fallbackReason] ?? "Geração sem candidato válido"}</p>}
    {diagnostics.length > 0 && <p className="text-sm text-muted">{diagnostics.map(item => diagnosticNames[item]).join(" · ")}</p>}
    {revision.reviewable && revision.outcome !== "no_content" &&
      <p className="text-sm text-muted">Estrutura validada. A confirmação factual é manual.</p>}
    <details className="border-t border-line text-sm text-ink">
      <summary className="cursor-pointer py-3 font-medium">Revisão e proveniência</summary>
      <dl className="grid gap-3 pb-2 sm:grid-cols-2">
        <div><dt className="text-muted">Revisão apresentada</dt><dd className={wrap}>{revision.revisionId}</dd></div>
        {historical && revision.currentRevisionId && <div><dt className="text-muted">Revisão corrente</dt><dd className={wrap}>{revision.currentRevisionId}</dd></div>}
        <div><dt className="text-muted">Configuração fixada</dt><dd className={wrap}>{revision.configVersionId}</dd></div>
        <div><dt className="text-muted">Modelo de relatório fixado</dt><dd className={wrap}>{revision.templateVersionId}</dd></div>
        <div><dt className="text-muted">Geração original</dt><dd>{generation.mode === "manual" ? "Manual" : "Agendada"} · {displayTime(generation.generatedAt)}</dd>
          <dd className={wrap}>{generation.revisionId}</dd></div>
        <div><dt className="text-muted">Fornecedor e modelo da geração</dt><dd className={wrap}>{generation.provider ?? "Sem fornecedor"} · {generation.actualModel ?? "Modelo não reportado"}</dd></div>
        <div><dt className="text-muted">Versões do prompt e da validação</dt><dd className={wrap}>{generation.promptVersion} · {generation.validationPolicyVersion}</dd></div>
        {correction && <div><dt className="text-muted">Correção humana</dt><dd>{displayTime(correction.editedAt)}</dd>
          <dd className={wrap}>{correction.actorId} · {correction.validationPolicyVersion}</dd></div>}
        {revision.renderDigest && <div><dt className="text-muted">Digest do conteúdo</dt><dd className={wrap}>{revision.renderDigest}</dd></div>}
      </dl>
    </details>
  </section>;
}

export type ClaimDecisions = Record<string, "supported" | "unsupported" | undefined>;

export function ClaimReview({ revision, draft, setDraft, decisions, decide, edit, save, locked, editable, approvalFresh }: {
  revision: Revision; draft: Sections | null; setDraft: (value: Sections | null) => void; decisions: ClaimDecisions;
  decide: (id: string, value: ClaimDecisions[string]) => void; edit: () => void; save: () => void; locked: boolean; editable: boolean;
  approvalFresh: boolean;
}) {
  const sections = draft ?? revision.sections;
  const evidence = new Map(revision.evidence.map(item => [item.evidenceId, item]));
  const canCheck = revision.approval.eligible && !revision.approval.effectiveApproval;
  const invalid = draft?.some(s => s.claims.some(c => !c.text.trim() || !c.evidenceIds.length ||
    c.evidenceIds.some(id => !evidence.has(id))));
  const change = (section: number, claims: Sections[number]["claims"]) => {
    if (draft) setDraft(draft.map((s, i) => i === section ? { ...s, claims } : s));
  };
  return <section aria-labelledby="claims-heading" className={`${panel} space-y-4`}>
    <header>
      <h2 id="claims-heading" className="font-display text-2xl text-ink">Afirmações e evidências</h2>
      {sections && <p className="mt-1 text-sm text-muted">Confirma o suporte factual de cada afirmação após consultar as evidências.</p>}
    </header>
    {!sections && <>
      <p className="text-sm text-muted">A geração terminou sem um candidato validado.</p>
      <ul className="space-y-2 text-sm">{revision.evidence.map(e => <li className={wrap} key={e.evidenceId}>{e.title} · {previewStatuses[e.status]}</li>)}</ul>
    </>}
    {draft && <p className="rounded-lg bg-gold-soft p-3 text-sm text-ink">Correção por guardar. A aprovação fica indisponível durante a edição.</p>}
    <fieldset disabled={locked} className="min-w-0 space-y-4">
      <legend className="sr-only">Secções e afirmações do relatório</legend>
      {sections?.map((section, si) => <section key={section.type} className="min-w-0 border-t border-line pt-4">
        <h3 className="font-display text-lg text-ink">{sectionNames[section.type]}</h3>
        {!section.claims.length && <p className="py-2 text-sm text-muted">Sem afirmações nesta secção.</p>}
        {section.claims.map((claim, ci) => {
          const id = `${si + 1}.${ci + 1}`;
          const update = (value: typeof claim) => change(si, section.claims.map((item, index) => index === ci ? value : item));
          return <div key={id} className="mt-3 space-y-3 rounded-xl bg-paper p-3 sm:p-4">
            {draft ? <>
              <label className="block text-sm font-medium text-ink" htmlFor={`claim-${id}`}>Texto da afirmação {id}</label>
              <textarea id={`claim-${id}`} rows={3} className={field} maxLength={600} value={claim.text}
                onChange={event => update({ ...claim, text: event.target.value })} />
              <ul className="space-y-1 text-sm">{claim.evidenceIds.map(ref => <li key={ref} className="flex flex-wrap items-center justify-between gap-1">
                <span className={wrap}>{evidence.get(ref)?.title ?? ref}</span>
                <button type="button" className={buttonClass("ghost", "md")} aria-label={`Remover ${ref} da afirmação ${id}`}
                  onClick={() => update({ ...claim, evidenceIds: claim.evidenceIds.filter(item => item !== ref) })}>Remover evidência</button>
              </li>)}</ul>
              <label className="block text-sm" htmlFor={`evidence-${id}`}>Juntar evidência à afirmação {id}</label>
              <select id={`evidence-${id}`} className={field} disabled={claim.evidenceIds.length >= 6} value=""
                onChange={event => update({ ...claim, evidenceIds: [...claim.evidenceIds, event.target.value] })}>
                <option value="" disabled>Selecionar evidência</option>
                {[...evidence.values()].filter(item => !claim.evidenceIds.includes(item.evidenceId)).map(item =>
                  <option value={item.evidenceId} key={item.evidenceId}>{item.title}</option>)}
              </select>
              <button type="button" className={buttonClass("ghost", "md")} aria-label={`Remover afirmação ${id}`}
                onClick={() => change(si, section.claims.filter((_, position) => position !== ci))}>Remover afirmação</button>
            </> : <>
              <p className={`text-base leading-relaxed text-ink ${wrap}`}>{claim.text}</p>
              <details className="min-w-0 rounded-lg bg-sand px-3">
                <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Evidências da afirmação {id} ({claim.evidenceIds.length})</summary>
                <ul className="space-y-2 pb-3 text-sm">{claim.evidenceIds.map(ref => <li key={ref} className={wrap}>
                  <span className="block font-medium">{evidence.get(ref)?.title ?? "Referência indisponível"}</span>
                  {evidence.get(ref) && <span className="block text-muted">{ref} · {previewStatuses[evidence.get(ref)!.status]}</span>}
                </li>)}</ul>
              </details>
              {canCheck && <div className="flex flex-wrap items-center justify-between gap-x-2">
                <ReviewCheck label={`Revisei o suporte factual da afirmação ${id}`} checked={decisions[id] === "supported"}
                  change={checked => decide(id, checked ? "supported" : undefined)} />
                <button type="button" className={buttonClass("ghost", "md")}
                  aria-label={`Assinalar afirmação ${id} sem suporte`}
                  aria-pressed={decisions[id] === "unsupported"}
                  onClick={() => decide(id, decisions[id] === "unsupported" ? undefined : "unsupported")}>Sem suporte</button>
              </div>}
              <p className="text-sm text-muted">{revision.approval.effectiveApproval
                ? (approvalFresh ? "Coberta pela aprovação efetiva" : "Cobertura da aprovação por confirmar") :
                decisions[id] === "supported" ? "Suporte factual revisto" :
                  decisions[id] === "unsupported" ? "Sem suporte confirmado. Corrige ou remove a afirmação." : "Suporte factual por confirmar"}</p>
            </>}
          </div>;
        })}
        {draft && section.claims.length < 10 && <button type="button" className={buttonClass("secondary", "md", "mt-3")}
          onClick={() => change(si, [...section.claims, { text: "", evidenceIds: [] }])}>Nova afirmação</button>}
      </section>)}
    </fieldset>
    {draft ? <>
      {invalid && <p className="text-sm text-ink">Cada afirmação precisa de texto e de uma evidência desta revisão.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={buttonClass("primary")} disabled={locked || invalid} onClick={save}>Guardar correção</button>
        <button type="button" className={buttonClass("secondary")} disabled={locked} onClick={() => setDraft(null)}>Descartar edição</button>
      </div>
    </> : editable && <button type="button" className={buttonClass("secondary")} disabled={locked} onClick={edit}>Editar afirmações</button>}
  </section>;
}

function ReviewCheck({ label, checked, change }: { label: string; checked: boolean; change: (checked: boolean) => void }) {
  return <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-ink">
    <input className="h-5 w-5 shrink-0 accent-accent" type="checkbox" checked={checked} onChange={event => change(event.target.checked)} />
    <span>{label}</span>
  </label>;
}

export function RecipientReview({ revision, content, setContent, recipient, setRecipient, enabled, ready, approve, approvalFresh }: {
  revision: Revision; content: boolean; setContent: (value: boolean) => void; recipient: boolean;
  setRecipient: (value: boolean) => void; enabled: boolean; ready: boolean; approve: () => void; approvalFresh: boolean;
}) {
  const { deliverable, approval } = revision;
  const blocks = deliverable && renderReportBlocks({
    done: deliverable.sections.find(section => section.type === "done")?.claims ?? [],
    blocks: deliverable.sections.find(section => section.type === "blockers")?.claims ?? [],
    next: deliverable.sections.find(section => section.type === "next_steps")?.claims ?? [],
  }, deliverable.sections.map(section => section.type), deliverable.language);
  return <section aria-labelledby="recipient-heading" className={`${panel} space-y-4`}>
    <h2 id="recipient-heading" className="font-display text-2xl text-ink">Conteúdo para o cliente</h2>
    {deliverable && blocks ? <div lang={deliverable.language} className="space-y-3 rounded-xl bg-paper p-3">
      <p className="text-xs text-muted">{options.language[deliverable.language]} · {options.tone[deliverable.tone]} · {options.detail[deliverable.detail]}</p>
      {blocks.map(block => <div key={block.section}>
        <h3 className="text-sm font-semibold text-ink">{block.heading.replace(/^## /, "")}</h3>
        {block.items.length > 0 && <ul className={`ml-4 list-disc space-y-1 text-sm leading-relaxed text-ink ${wrap}`}>
          {block.items.map((item, i) => <li key={i}>{item}</li>)}</ul>}
      </div>)}
    </div> : <p className="text-sm text-muted">Esta revisão não tem conteúdo para o cliente.</p>}
    {approval.recipientIntent && <div className="border-t border-line pt-3">
      <h3 className="text-sm font-semibold text-ink">Destinatário · e-mail</h3>
      <p className={`mt-1 text-sm text-ink ${wrap}`}>{approval.recipientIntent.destination}</p>
    </div>}
    {approval.effectiveApproval ? <div className={`rounded-lg p-3 text-sm ${wrap} ${approvalFresh ? "bg-teal-soft text-teal" : "bg-gold-soft text-ink"}`}>
      <p className="font-semibold">{approvalFresh ? "Aprovação efetiva" : "Última aprovação conhecida"}</p>
      {!approvalFresh && <p>Uma leitura autorizada é necessária para confirmar o estado.</p>}
      <p>{displayTime(approval.effectiveApproval.approvedAt)}</p>
      <p>Aprovação {approval.effectiveApproval.approvalId}</p>
      <p>Revisão {approval.effectiveApproval.revisionId}</p>
    </div> : <>
      {approval.blockingReasons.map(reason => <p key={reason} className="rounded-lg bg-gold-soft p-3 text-sm text-ink">{reviewMessages[reason]}</p>)}
      {revision.predecessorId && revision.correction && revision.revisionId === revision.currentRevisionId &&
        <p className="text-sm text-muted">Esta correção exige nova aprovação.</p>}
      {approval.eligible && <>
        <fieldset disabled={!enabled} className="space-y-1 border-t border-line pt-2">
          <legend className="sr-only">Confirmações de aprovação</legend>
          <ReviewCheck label="Confirmo o conteúdo apresentado" checked={content} change={setContent} />
          <ReviewCheck label="Confirmo o destinatário de e-mail" checked={recipient} change={setRecipient} />
        </fieldset>
        <button type="button" className={buttonClass("primary", "md", "w-full")} disabled={!ready} onClick={approve}>Aprovar esta revisão</button>
      </>}
    </>}
  </section>;
}
