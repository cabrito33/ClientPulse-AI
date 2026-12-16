"use client";

import { useEffect, useRef, useState } from "react";
import { ButtonLink, buttonClass } from "@/components/ui/button";
import { exclusionLabels, previewMessages, previewStatuses, previewWindow, readPreview, readPreviewError,
  type PreviewCode } from "@/lib/report-preview";
import { options, sectionNames, type Current, type Template } from "@/lib/report-settings";

type Preview = NonNullable<ReturnType<typeof readPreview>>;
type View = { status: "idle" | "loading" | "reloading" } | { status: "error"; code: PreviewCode } | { status: "ready"; result: Preview };
const date = new Intl.DateTimeFormat("pt-PT", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" });
const revision = (id: string, number?: number) => number === undefined ? id : `Revisão ${number}`;
const taskCount = (count: number) => `${count} ${count === 1 ? "tarefa elegível" : "tarefas elegíveis"}`;
const actions = { idle: "Pré-visualizar tarefas", loading: "Cancelar pedido", reloading: "A recarregar…", ready: "Atualizar pré-visualização" };
const recover: Partial<Record<PreviewCode, string>> = { config_stale: "Recarregar configuração", assignment_changed: actions.ready };

export function ReportPreview({ id, name, saved, template, dirty, blocked, reload }: {
  id: string; name: string; saved: Current | null; template?: Template; dirty: boolean; blocked: boolean;
  reload: () => Promise<PreviewCode | null>;
}) {
  const [view, setView] = useState<View>({ status: "idle" });
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function act() {
    if (!saved || blocked) return;
    if (view.status === "loading") {
      active.current?.abort();
      setView({ status: "idle" });
      return;
    }
    if (view.status === "error" && view.code === "config_stale") {
      setView({ status: "reloading" });
      const code = await reload();
      setView(code ? { status: "error", code } : { status: "idle" });
      return;
    }
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    setView({ status: "loading" });
    try {
      const response = await fetch("/api/report-preview", {
        method: "POST", cache: "no-store", signal: request.signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: id, configVersionId: saved.id, window: previewWindow }),
      });
      const body: unknown = await response.json();
      if (request.signal.aborted) return;
      const result = response.ok ? readPreview(body, saved.id) : null;
      setView(result?.templateVersionId === saved.template_version_id ? { status: "ready", result }
        : { status: "error", code: response.ok ? "unavailable" : readPreviewError(body) });
    } catch {
      if (!request.signal.aborted) setView({ status: "error", code: "unavailable" });
    }
  }

  const action = view.status === "error"
    ? recover[view.code] ?? "Tentar novamente"
    : actions[view.status];
  const busy = view.status === "loading" || view.status === "reloading";
  const status = view.status === "loading" ? "A consultar as tarefas…" : view.status === "reloading" ? "A recarregar a configuração guardada…"
    : view.status === "ready" ? taskCount(view.result.eligibleTaskCount) : "";
  return <><section aria-labelledby="report-preview" className="min-w-0 space-y-4 rounded-2xl border border-line bg-surface p-4 sm:p-5">
    <header className="space-y-1">
      <h2 id="report-preview" className="font-display text-xl text-ink">Pré-visualização das tarefas</h2>
      <p className="text-sm text-muted [overflow-wrap:anywhere]">{name}</p>
    </header>
    {saved && dirty && <p className="rounded-lg bg-gold-soft px-3 py-2 text-sm text-ink">Alterações por guardar. A consulta usa a configuração guardada.</p>}
    {!saved ? <p className="text-sm text-muted">Guarda uma configuração para poderes pré-visualizar as tarefas.</p>
      : <div className="space-y-2">
        <button type="button" className={buttonClass("secondary", "md", "w-full border-accent text-ink motion-reduce:transition-none sm:w-auto")}
          disabled={blocked || view.status === "reloading"} onClick={() => void act()}>{action}</button>
        {blocked && <p className="text-sm text-muted">Conclui a gravação ou resolve o conflito para consultar as tarefas.</p>}
        {view.status === "idle" && !blocked && <p className="text-sm text-muted">Pede uma pré-visualização para consultar as tarefas da configuração guardada.</p>}
      </div>}
    <p aria-live="polite" aria-atomic="true" className={busy ? "text-sm text-muted" : "sr-only"}>{status}</p>
    {view.status === "error" && <p role="alert" className="rounded-lg bg-gold-soft px-3 py-2 text-sm text-ink">{previewMessages[view.code]}</p>}
    {view.status === "ready" && saved && <PreviewDetails result={view.result} saved={saved} template={template} />}
  </section>
  {view.status === "ready" && <ButtonLink variant="secondary" prefetch={false}
    href={`/dashboard/clients/${id}/report-review?${new URLSearchParams({ start: view.result.window.start, end: view.result.window.end })}`}>
    Abrir revisão deste período
  </ButtonLink>}
  </>;
}

function PreviewDetails({ result, saved, template }: { result: Preview; saved: Current; template?: Template }) {
  const { window, presentation, tasks, exclusions, eligibleTaskCount } = result;
  const total = Object.values(exclusions).reduce((sum, count) => sum + count, 0);
  return <div className="space-y-4 border-t border-line pt-4 text-sm">
    <dl className="space-y-2 rounded-lg bg-paper p-3 text-ink">
      <div className="grid grid-cols-2 gap-3">
        <div className="min-w-0"><dt className="text-muted">Configuração guardada</dt><dd className="font-medium">{revision(result.configVersionId, saved.revision)}</dd></div>
        <div className="min-w-0"><dt className="text-muted">Modelo associado</dt><dd className="font-medium [overflow-wrap:anywhere]">{revision(result.templateVersionId, template?.revision)}</dd></div>
      </div>
      <div><dt className="text-muted">Período (UTC)</dt><dd className="font-medium">
        <time dateTime={window.start}>{date.format(new Date(window.start))}</time>{" até "}<time dateTime={window.end}>{date.format(new Date(window.end))}</time>
      </dd></div>
      <div><dt className="text-muted">Idioma, tom e detalhe</dt><dd className="font-medium">{options.language[presentation.language]} · {options.tone[presentation.tone]} · {options.detail[presentation.detail]}</dd></div>
    </dl>
    <div><h3 className="font-semibold">Secções do relatório</h3>
      <ol aria-label="Secções do relatório" className="list-decimal space-y-1 pl-5 text-muted">
        {presentation.sections.map(section => <li key={section}>{sectionNames[section]}</li>)}
      </ol>
    </div>
    <h3 className="rounded-lg bg-teal-soft px-3 py-2 font-semibold text-teal">{taskCount(eligibleTaskCount)}</h3>
    {tasks.length ? <ul aria-label="Tarefas elegíveis" className="divide-y divide-line border-b border-line">
      {tasks.map(task => <li key={task.evidenceId} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2">
        <span className="min-w-0 grow basis-40 [overflow-wrap:anywhere]">{task.title}</span><span className="text-muted">{previewStatuses[task.status]}</span>
      </li>)}
    </ul> : <p className="text-muted">Não há tarefas elegíveis para este período.</p>}
    <details open={!tasks.length} className="rounded-lg bg-sand px-3">
      <summary className="flex-none cursor-pointer py-3 font-medium">Exclusões ({total})</summary>
      <dl className="space-y-1 pb-3 text-ink">{Object.entries(exclusionLabels).map(([key, label]) =>
        <div className="flex justify-between gap-3" key={key}><dt>{label}</dt><dd>{exclusions[key]}</dd></div>)}</dl>
    </details>
  </div>;
}
