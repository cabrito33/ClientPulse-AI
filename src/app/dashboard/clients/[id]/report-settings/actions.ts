"use server";

import { createClient } from "@/lib/supabase/server";
import { orderedSections, presentation, type Current, type Template } from "@/lib/report-settings";

const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);

async function scope(id: unknown) {
  if (!uuid(id)) return null;
  const session = await createClient();
  const { data: { user }, error } = await session.auth.getUser();
  if (error || !user) return null;
  const db = session.schema("public");
  const agency = await db.from("agencies").select("id").eq("user_id", user.id).maybeSingle();
  if (agency.error) throw agency.error;
  if (!agency.data) return null;
  const client = await db.from("clients").select("id, name, schedule_day_of_week, schedule_hour_utc")
    .eq("agency_id", agency.data.id).eq("id", id).maybeSingle();
  if (client.error) throw client.error;
  return client.data ? { db, client: client.data, agency: agency.data.id } : null;
}

type Scope = NonNullable<Awaited<ReturnType<typeof scope>>>;

async function current({ db, agency, client }: Scope) {
  // Read the pointer first, then its immutable revision. Concurrent saves can't change that revision.
  const pointer = await db.from("report_config_current").select("version_id")
    .eq("agency_id", agency).eq("client_id", client.id).maybeSingle();
  if (pointer.error) throw pointer.error;
  if (!pointer.data) return null;
  const result = await db.from("report_config_versions")
    .select("id, revision, template_version_id, language, tone, detail, weekly_day, weekly_hour_utc, project_id, selector_field_id, selector_option_id")
    .eq("agency_id", agency).eq("client_id", client.id).eq("id", pointer.data.version_id).single();
  if (result.error) throw result.error;
  const settings = presentation(result.data);
  if (!settings) throw new Error("Unsupported saved configuration");
  return { ...result.data, ...settings };
}

function publicCurrent(row: Awaited<ReturnType<typeof current>>): Current | null {
  return row && { id: row.id, revision: row.revision, template_version_id: row.template_version_id,
    language: row.language, tone: row.tone, detail: row.detail };
}

const templateFields = "id, template_id, revision, sections, language, tone, detail";

function readTemplate(row: { sections: unknown; id: string; template_id: string; revision: number }): Template {
  const values = presentation(row);
  if (!values || !orderedSections(row.sections)) throw new Error("Unsupported saved template");
  return { ...row, ...values, sections: row.sections };
}

async function getTemplate({ db, agency }: Scope, id: string) {
  const result = await db.from("report_template_versions").select(templateFields)
    .eq("agency_id", agency).eq("id", id).single();
  if (result.error) throw result.error;
  return readTemplate(result.data);
}

async function listTemplates(owner: Scope, pinned?: string) {
  const result = await owner.db.from("report_template_versions").select(templateFields)
    .eq("agency_id", owner.agency).order("created_at", { ascending: false });
  if (result.error) throw result.error;
  const templates = result.data.map(readTemplate);
  if (pinned && !templates.some(template => template.id === pinned)) templates.push(await getTemplate(owner, pinned));
  return templates;
}

export async function readReportSettings(id: string) {
  try {
    const owner = await scope(id);
    if (!owner) return { status: "denied" as const };
    const saved = await current(owner);
    const templates = await listTemplates(owner, saved?.template_version_id);
    return { status: "ok" as const, name: owner.client.name, saved: publicCurrent(saved), templates };
  } catch {
    return { status: "error" as const };
  }
}

function rpcError(code: string | undefined) {
  if (code === "42501") return { status: "denied" as const };
  if (code === "23514" || code === "22023") return { status: "invalid" as const };
  return { status: "error" as const };
}

function fields(payload: unknown, keys: string[]): Record<string, unknown> | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const actual = Object.keys(payload);
  return actual.length === keys.length && keys.every(key => Object.hasOwn(payload, key))
    ? payload as Record<string, unknown> : null;
}

export async function saveReportSettings(id: string, payload: unknown) {
  const body = fields(payload, ["language", "tone", "detail", "expected", "template"]);
  const settings = body && presentation(body);
  if (!body || !settings || !uuid(body.template) || (body.expected !== null && !uuid(body.expected)))
    return { status: "invalid" as const };
  try {
    const owner = await scope(id);
    if (!owner) return { status: "denied" as const };
    const { db, client } = owner;
    const before = await current(owner);
    if ((before?.id ?? null) !== body.expected)
      return { status: "conflict" as const, saved: publicCurrent(before), templates: await listTemplates(owner, before?.template_version_id) };
    const result = await db.rpc("save_report_configuration", {
      p_client_id: client.id, p_expected_version_id: body.expected, p_template_version_id: body.template,
      p_language: settings.language, p_tone: settings.tone, p_detail: settings.detail,
      p_weekly_day: before?.weekly_day ?? client.schedule_day_of_week,
      p_weekly_hour_utc: before?.weekly_hour_utc ?? client.schedule_hour_utc,
      p_project_id: before?.project_id ?? undefined, p_selector_field_id: before?.selector_field_id ?? undefined,
      p_selector_option_id: before?.selector_option_id ?? undefined,
    });
    if (result.error?.code === "40001") {
      const latest = await current(owner);
      return { status: "conflict" as const, saved: publicCurrent(latest), templates: await listTemplates(owner, latest?.template_version_id) };
    }
    if (result.error) return rpcError(result.error.code);
    return { status: "ok" as const, saved: { ...settings, id: result.data, revision: (before?.revision ?? 0) + 1,
      template_version_id: body.template } satisfies Current };
  } catch {
    return { status: "error" as const };
  }
}

export async function saveTemplateSettings(id: string, payload: unknown) {
  const body = fields(payload, ["language", "tone", "detail", "base", "sections"]);
  const settings = body && presentation(body);
  if (!body || !settings || (body.base !== null && !uuid(body.base)) || !orderedSections(body.sections))
    return { status: "invalid" as const };
  try {
    const owner = await scope(id);
    if (!owner) return { status: "denied" as const };
    const { db, agency } = owner;
    let family: string | null = null;
    if (body.base !== null) {
      const base = await db.from("report_template_versions").select("template_id")
        .eq("agency_id", agency).eq("id", body.base).maybeSingle();
      if (base.error) throw base.error;
      if (!base.data) return { status: "denied" as const };
      family = base.data.template_id;
    }
    const result = await db.rpc("save_report_template", { p_template_id: family, p_sections: body.sections,
      p_language: settings.language, p_tone: settings.tone, p_detail: settings.detail });
    if (result.error) return rpcError(result.error.code);
    return { status: "ok" as const, template: await getTemplate(owner, result.data) };
  } catch {
    return { status: "error" as const };
  }
}
