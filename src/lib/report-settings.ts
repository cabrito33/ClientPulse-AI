export const options = {
  language: { pt: "Português", en: "Inglês" },
  tone: { formal: "Formal", executive: "Executivo", casual: "Informal" },
  detail: { brief: "Breve", detailed: "Detalhado" },
} as const;

export const sectionNames = {
  done: "Conclusões",
  blockers: "Bloqueios",
  next_steps: "Próximos passos",
} as const;

export type Section = keyof typeof sectionNames;
export type Presentation = { [K in keyof typeof options]: keyof (typeof options)[K] };
export const defaults: Presentation = { language: "pt", tone: "executive", detail: "brief" };
export type Template = Presentation & { id: string; template_id: string; revision: number; sections: Section[] };
export type Current = Presentation & { id: string; revision: number; template_version_id: string };
export const sections = Object.keys(sectionNames) as Section[];

function oneOf<T extends object>(value: unknown, values: T): value is keyof T {
  return typeof value === "string" && Object.hasOwn(values, value);
}

export function presentation(value: Record<string, unknown>): Presentation | null {
  const { language, tone, detail } = value;
  return oneOf(language, options.language) && oneOf(tone, options.tone) && oneOf(detail, options.detail)
    ? { language, tone, detail } : null;
}

export function orderedSections(value: unknown): value is Section[] {
  return Array.isArray(value) && value.length > 0 && value.length <= sections.length &&
    [...value].every(key => oneOf(key, sectionNames)) && new Set(value).size === value.length;
}
