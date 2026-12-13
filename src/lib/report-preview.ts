import { orderedSections, presentation } from "./report-settings";

export const previewWindow = "latest_closed_week";
export const previewStatuses = { done: "Concluída", in_progress: "Em curso", blocked: "Bloqueada", other: "Outro estado" };
export const exclusionLabels = {
  missing_assignment: "Sem atribuição", ambiguous_assignment: "Atribuição ambígua", unknown_assignment_option: "Opção de atribuição desconhecida",
  unsupported_item_type: "Tipo de tarefa não suportado", invalid_activity: "Atividade inválida", out_of_period: "Fora do período",
  invalid_item_data: "Dados de tarefa inválidos",
};
const exclusionKeys = Object.keys(exclusionLabels) as (keyof typeof exclusionLabels)[];

export const previewMessages = {
  invalid_request: "O pedido de pré-visualização é inválido.",
  invalid_window: "O período selecionado não está disponível.",
  unauthenticated: "A sessão terminou. Volta a iniciar sessão para consultar as tarefas.",
  not_found: "Não tens acesso à pré-visualização deste cliente.",
  managed_assignment_required: "Este cliente ainda não tem uma atribuição ativa no board.",
  assignment_mismatch: "A atribuição ativa já não corresponde à configuração do cliente.",
  assignment_changed: "A atribuição mudou durante a consulta. Atualiza a pré-visualização.",
  config_stale: "A configuração guardada mudou. Recarrega a configuração antes de pedir outra pré-visualização.",
  selection_invalid: "A regra de seleção de tarefas é inválida. Revê a atribuição do cliente.",
  retrieval_failed: "Não foi possível ler todas as tarefas do board. Tenta novamente.",
  status_unavailable: "Os estados das tarefas não estão disponíveis no board.",
  integration_unavailable: "A ligação ao GitHub não está disponível para esta agência.",
  rollout_disabled: "A pré-visualização ainda não está ativa neste ambiente.",
  unavailable: "Não foi possível carregar a pré-visualização. Tenta novamente.",
};
export type PreviewCode = keyof typeof previewMessages;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

const uuid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const instant = (value: unknown): value is string => typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

export function readPreviewRequest(value: unknown) {
  const body = record(value);
  if (!body || Object.keys(body).length !== 3 || !uuid(body.clientId) || !uuid(body.configVersionId) || body.window !== previewWindow) return null;
  return { clientId: body.clientId.toLowerCase(), configVersionId: body.configVersionId.toLowerCase(), window: previewWindow };
}

export function readPreviewError(value: unknown): PreviewCode {
  const code = record(value)?.code;
  return typeof code === "string" && Object.hasOwn(previewMessages, code) ? code as PreviewCode : "unavailable";
}

export function readPreview(value: unknown, expected: string) {
  const row = record(value);
  const window = record(row?.window);
  const layout = record(row?.presentation);
  const settings = layout && presentation(layout);
  const sections = layout?.sections;
  const exclusions = record(row?.exclusions);
  if (!row || row.configVersionId !== expected || !uuid(row.templateVersionId) || !window || !instant(window.start) || !instant(window.end) ||
    Date.parse(window.end) - Date.parse(window.start) !== 604_800_000 || !settings || !orderedSections(sections) ||
    !exclusions || !exclusionKeys.every(key => Number.isSafeInteger(exclusions[key]) && Number(exclusions[key]) >= 0) ||
    !Array.isArray(row.tasks) || row.eligibleTaskCount !== row.tasks.length || row.outcome !== (row.tasks.length ? "eligible" : "empty") ||
    typeof row.previewFingerprint !== "string" || !/^v1\.[a-f0-9]{64}$/.test(row.previewFingerprint)) return null;

  const tasks: { evidenceId: string; title: string; status: keyof typeof previewStatuses }[] = [];
  for (const [index, raw] of row.tasks.entries()) {
    const task = record(raw);
    if (!task || task.evidenceId !== `task-${index + 1}` || typeof task.title !== "string" || !task.title.trim() || task.title.length > 160 ||
      typeof task.status !== "string" || !Object.hasOwn(previewStatuses, task.status)) return null;
    tasks.push({ evidenceId: task.evidenceId, title: task.title, status: task.status as keyof typeof previewStatuses });
  }
  return { configVersionId: expected, templateVersionId: row.templateVersionId, outcome: row.outcome, eligibleTaskCount: tasks.length,
    window: { start: window.start, end: window.end }, presentation: { ...settings, sections }, tasks,
    exclusions: Object.fromEntries(exclusionKeys.map(key => [key, exclusions[key] as number])), previewFingerprint: row.previewFingerprint };
}
