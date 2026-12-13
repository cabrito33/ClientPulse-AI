"use client";

import { useRef, useState } from "react";
import { buttonClass } from "@/components/ui/button";
import { defaults, options, orderedSections, sectionNames, sections, type Current, type Presentation,
  type Section, type Template } from "@/lib/report-settings";
import { renderReportBlocks } from "@/lib/report-utils";
import { readReportSettings, saveReportSettings, saveTemplateSettings } from "./actions";
import { ReportPreview } from "./report-preview";
import type { PreviewCode } from "@/lib/report-preview";

const style = "min-h-11 w-full rounded-lg border border-line-strong bg-surface px-3 text-ink";
const label = (template: Template) => `Modelo ${template.template_id.slice(0, 8)} · revisão ${template.revision}`;
const errors: Record<string, string> = {
  denied: "Sem autorização. Confirma a sessão e a agência.",
  invalid: "Revê o modelo, a ordem das secções e as opções selecionadas.",
  error: "Não foi possível guardar. As alterações continuam no formulário.",
};
type SettingsOperation = "reload" | "save" | null;

export function SettingsForm({ id, name, templates: initialTemplates, initial }: {
  id: string; name: string; templates: Template[]; initial: Current | null;
}) {
  const initialTemplate = initialTemplates.find(item => item.id === initial?.template_version_id);
  const [templates, setTemplates] = useState(initialTemplates);
  const [saved, setSaved] = useState(initial);
  const [selected, setSelected] = useState(initialTemplate?.id ?? "");
  const [values, setValues] = useState<Presentation>(initial ?? defaults);
  const [order, setOrder] = useState<Section[]>(initialTemplate?.sections ?? sections);
  const [pending, setPending] = useState<SettingsOperation>(null);
  const operation = useRef<SettingsOperation>(null);
  const [previewReset, setPreviewReset] = useState(0);
  const [message, setMessage] = useState({ text: "", error: false });
  const [conflict, setConflict] = useState<{ saved: Current | null; templates: Template[] } | null>(null);
  const template = templates.find(item => item.id === selected);
  const savedTemplate = templates.find(item => item.id === saved?.template_version_id);
  const orderChanged = order.join(",") !== template?.sections.join(",");
  const dirty = Boolean(saved && (selected !== saved.template_version_id || orderChanged ||
    values.language !== saved.language || values.tone !== saved.tone || values.detail !== saved.detail));

  function setOperation(next: SettingsOperation) {
    // Reserve the operation synchronously, including events fired before React updates the form.
    operation.current = next;
    setPending(next);
  }

  async function reloadSaved(): Promise<PreviewCode | null> {
    if (operation.current || conflict) return "unavailable";
    setOperation("reload");
    try {
      const current = await readReportSettings(id);
      if (current.status !== "ok") return current.status === "denied" ? "not_found" : "unavailable";
      setSaved(current.saved);
      setTemplates(current.templates);
      return null;
    } catch {
      return "unavailable";
    } finally {
      setOperation(null);
    }
  }

  function choose(value: string) {
    const next = templates.find(item => item.id === value);
    setSelected(value);
    setOrder(next?.sections ?? sections);
    setValues(next ?? defaults);
    setMessage({ text: "", error: false });
  }

  function move(index: number, next: number) {
    const updated = [...order];
    [updated[index], updated[next]] = [updated[next], updated[index]];
    setOrder(updated);
  }

  async function save(kind: "template" | "config") {
    if (operation.current || conflict) return;
    if (!orderedSections(order) || (kind === "config" && (!selected || orderChanged))) {
      setMessage({ text: errors.invalid, error: true });
      return;
    }
    const presentation = { language: values.language, tone: values.tone, detail: values.detail };
    if (kind === "config") setPreviewReset(value => value + 1);
    setOperation("save");
    setMessage({ text: "", error: false });
    try {
      if (kind === "template") {
        const response = await saveTemplateSettings(id, { ...presentation, base: selected || null, sections: order });
        if (response.status === "denied") setPreviewReset(value => value + 1);
        if (response.status !== "ok") return setMessage({ text: errors[response.status], error: true });
        setTemplates(list => [response.template, ...list]);
        setSelected(response.template.id);
        setMessage({ text: "Revisão do modelo criada. Guarda a configuração para a associar ao cliente.", error: false });
      } else {
        const response = await saveReportSettings(id, { ...presentation, expected: saved?.id ?? null, template: selected });
        if (response.status === "conflict") return setConflict(response);
        if (response.status !== "ok") return setMessage({ text: errors[response.status], error: true });
        setSaved(response.saved);
        setMessage({ text: `Configuração v${response.saved.revision} guardada.`, error: false });
      }
    } catch {
      setMessage({ text: errors.error, error: true });
    } finally {
      setOperation(null);
    }
  }

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <form className="rounded-2xl border border-line bg-surface p-4 sm:p-5"
        onSubmit={event => { event.preventDefault(); void save("config"); }}>
        <fieldset disabled={Boolean(pending || conflict)} className="min-w-0 space-y-4">
          <legend className="font-display text-xl text-ink">Definições do cliente</legend>
          <label className="block space-y-1.5 text-sm font-medium">
            <span>Revisão do modelo</span>
            <select className={style} value={selected} onChange={event => choose(event.target.value)}>
              <option value="">Novo modelo</option>
              {templates.map(item => <option key={item.id} value={item.id}>{label(item)}</option>)}
            </select>
          </label>
          {!templates.length && <p className="text-sm text-muted">Ainda não há modelos. Escolhe as secções abaixo e guarda o primeiro modelo.</p>}
          <div className="grid gap-3 sm:grid-cols-3">
            {([["language", "Idioma"], ["tone", "Tom"], ["detail", "Detalhe"]] as const).map(([key, title]) =>
              <label key={key} className="block space-y-1.5 text-sm font-medium">
                <span id={`report-setting-${key}`}>{title}</span>
                <select aria-labelledby={`report-setting-${key}`} className={style} value={values[key]} onChange={event =>
                  setValues(old => ({ ...old, [key]: event.target.value }))}>
                  {Object.entries(options[key]).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                </select>
              </label>)}
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">Secções e ordem</legend>
            {[...order, ...sections.filter(section => !order.includes(section))].map(section => {
              const index = order.indexOf(section);
              return <div key={section} className="flex items-center justify-between gap-2 rounded-lg border border-line px-2">
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" checked={index >= 0} onChange={event => setOrder(previous => event.target.checked
                    ? [...previous, section] : previous.filter(item => item !== section))} />
                  {sectionNames[section]}
                </label>
                {index >= 0 && <div className="flex shrink-0">
                  <button type="button" className="min-h-11 min-w-11 disabled:opacity-40"
                    aria-label={`Subir ${sectionNames[section]}`} disabled={index === 0} onClick={() => move(index, index - 1)}>↑</button>
                  <button type="button" className="min-h-11 min-w-11 disabled:opacity-40"
                    aria-label={`Descer ${sectionNames[section]}`} disabled={index === order.length - 1} onClick={() => move(index, index + 1)}>↓</button>
                </div>}
              </div>;
            })}
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonClass("secondary")} disabled={!order.length}
              onClick={() => void save("template")}>{selected ? "Criar revisão do modelo" : "Guardar modelo"}</button>
            <button className={buttonClass()} disabled={!selected || orderChanged}>Guardar configuração</button>
          </div>
          {orderChanged && <p className="text-sm text-muted">Guarda as secções numa revisão do modelo antes de as associar ao cliente.</p>}
        </fieldset>
        {pending === "save" && <p role="status" className="mt-4 text-sm">A guardar…</p>}
        {message.text && <p role={message.error ? "alert" : "status"} className="mt-4 text-sm font-medium">{message.text}</p>}
        {conflict && <div className="mt-4 space-y-2 rounded-lg border border-line-strong bg-sand p-3 text-sm">
          <p role="alert">A configuração mudou enquanto editavas. Revê a versão atual ao lado antes de continuar.</p>
          <button type="button" className={buttonClass("secondary")} onClick={() => {
            setSaved(conflict.saved); setTemplates(conflict.templates); setConflict(null);
            setMessage({ text: "Base atualizada. Revê as tuas alterações antes de guardar novamente.", error: false });
          }}>Usar a revisão atual como base</button>
        </div>}
      </form>
      <div className="min-w-0 space-y-5">
        <ReportPreview key={`${saved?.id ?? "none"}:${previewReset}`} id={id} name={name} saved={saved} template={savedTemplate}
          dirty={dirty} blocked={pending === "save" || Boolean(conflict)} reload={reloadSaved} />
        <SavedExample saved={conflict ? conflict.saved : saved} template={conflict
          ? conflict.templates.find(item => item.id === conflict.saved?.template_version_id) : savedTemplate} />
      </div>
    </div>
  );
}

function SavedExample({ saved, template }: { saved: Current | null; template?: Template }) {
  const english = saved?.language === "en";
  const detailed = saved?.detail === "detailed";
  const intro = english
    ? { formal: "Please find the weekly update below.", executive: "Weekly overview.", casual: "Here’s how the week went." }
    : { formal: "Segue a atualização semanal.", executive: "Resumo executivo da semana.", casual: "Eis como correu a semana." };
  const sample = english ? { done: ["Delivered the initial review."], blocks: ["Awaiting confirmation."], next: ["Confirm the next milestone."] }
    : { done: ["Revisão inicial concluída."], blocks: ["A aguardar confirmação."], next: ["Confirmar o próximo marco."] };
  return <section className="space-y-3 rounded-2xl border border-line bg-surface p-4 sm:p-5" aria-labelledby="saved-config">
    <h2 id="saved-config" className="font-display text-xl">Configuração guardada</h2>
    {!saved ? <p className="text-sm text-muted">Este cliente ainda não tem uma configuração versionada.</p> : <>
      <p className="text-sm font-medium">Versão {saved.revision}{template && ` · ${label(template)}`}</p>
      <p className="text-sm text-muted">{options.language[saved.language]} · {options.tone[saved.tone]} · {options.detail[saved.detail]}</p>
      {template ? <div className="space-y-3 border-t border-line pt-3">
        <h3 className="text-sm font-semibold">Exemplo com dados fictícios</h3>
        <div lang={saved.language} className="space-y-3 text-sm">
          <p>{intro[saved.tone]}</p>
          {renderReportBlocks(sample, template.sections, saved.language).map(block =>
            <div key={block.section}>
              <h4 className="font-semibold">{block.heading.slice(3)}</h4>
              <p>{block.items[0]}</p>
              {detailed && <p className="text-muted">{english ? "Example period: 10–16 November." : "Período de exemplo: 10–16 de novembro."}</p>}
            </div>)}
        </div>
      </div> : <p className="text-sm">A revisão do modelo associado não está disponível.</p>}
    </>}
  </section>;
}
