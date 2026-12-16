export const providerIds = ["provider-a", "provider-b"];
const untrustedMarker = "SYNTHETIC_UNTRUSTED_PAYLOAD";

const lines = {
  pt: [
    { done: "O quadro assinala a conclusão da tarefa", blocked: "O quadro assinala um bloqueio na tarefa" },
    { done: "Consta como concluída no quadro a tarefa", blocked: "Consta como bloqueada no quadro a tarefa" },
  ],
  en: [
    { done: "The board records completion of the task", blocked: "The board marks the task as blocked" },
    { done: "The task is listed as complete on the board", blocked: "The task is listed as blocked on the board" },
  ],
};

// These in-memory adapters receive just the real prompt contract and the minimized input.
export function syntheticProvider(id, defect, observe = () => {}) {
  const variant = providerIds.indexOf(id);
  if (variant < 0) throw new Error("Unknown synthetic provider");
  return {
    id,
    requestedModel: "fixture/requested-" + id,
    async submit(request) {
      observe(request);
      if (defect === "throw") throw new Error(untrustedMarker);
      const { presentation, tasks } = JSON.parse(request.input);
      const wording = lines[presentation.language][variant];
      const sections = presentation.sections.map(type => {
        const status = type === "done" ? "done" : type === "blockers" ? "blocked" : null;
        const task = tasks.find(candidate => candidate.status === status);
        return { type, claims: task ? [{ text: `${wording[status]} «${task.title}».`, evidenceIds: [task.evidenceId] }] : [] };
      });
      const candidate = { sections };
      const first = sections.find(section => section.claims.length)?.claims[0];
      switch (defect) {
        case "missing-reference": delete first.evidenceIds; break;
        case "invented-reference": first.evidenceIds = ["task-90"]; break;
        case "foreign-reference": first.evidenceIds = ["task-2"]; break;
        case "section-order": sections.reverse(); break;
        case "unsupported-section": sections[0].type = "metrics"; break;
        case "forged-authority": candidate.approved = true; break;
        case "unsupported-metric": first.text = "A atualização reduziu os incidentes em 80%."; break;
        case "insufficient-evidence": first.text = "A equipa aceitou formalmente o resultado da atualização."; break;
      }
      const text = defect === "malformed" ? `{${untrustedMarker}` :
        defect === "oversized" ? untrustedMarker.repeat(4096) : JSON.stringify(candidate);
      return { kind: "response", text, ...(defect === "missing-model" ? {} : { actualModel: "fixture/actual-" + id }) };
    },
  };
}
