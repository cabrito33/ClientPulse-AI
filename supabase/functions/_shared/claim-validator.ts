const sectionTypes = ["done", "blockers", "next_steps"] as const;
type SectionType = typeof sectionTypes[number];

const limits = { bytes: 32_768, claimsPerSection: 10, referencesPerClaim: 6, textLength: 600, evidenceEntries: 9_999 };
const evidenceId = /^task-[1-9][0-9]{0,3}$/;
const fingerprint = /^v1\.[a-f0-9]{64}$/;

type Claim = { text: string; evidenceIds: string[] };
export type Candidate = { sections: { type: SectionType; claims: Claim[] }[] };
type Diagnostic = "invalid_schema" | "limit_exceeded" | "invalid_snapshot" | "unsupported_section" | "section_mismatch"
  | "missing_evidence" | "invalid_evidence_id" | "duplicate_evidence" | "unknown_evidence";

// The caller passes the same server-selected object that produced the provider input.
// Its fingerprint binds the eligible projection to the tenant, configuration and reporting window.
export type CandidateEvidence = {
  readonly presentation: { readonly sections: readonly string[] };
  readonly tasks: readonly { readonly evidenceId: string }[];
};
type TrustedEvidenceSnapshot = CandidateEvidence & { readonly previewFingerprint: string };

type Validation = { outcome: "invalid"; code: Diagnostic }
  | { outcome: "requires_semantic_review"; snapshotFingerprint: string; candidate: Candidate };

const invalid = (code: Diagnostic): Validation => ({ outcome: "invalid", code });
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const isSection = (value: unknown): value is SectionType => sectionTypes.some(type => type === value);
const onlyKeys = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).every(key => keys.includes(key));

export { evidenceId as candidateEvidenceId, limits as candidateLimits, sectionTypes as candidateSectionTypes };

export function validateCandidate(raw: unknown, snapshot: TrustedEvidenceSnapshot): Validation {
  const result = validateStructuredCandidate(raw, snapshot, fingerprint.test(snapshot.previewFingerprint));
  return result.outcome === "invalid" ? result : { ...result, snapshotFingerprint: snapshot.previewFingerprint };
}

// Persisted revisions are bound by database scope and revision ID, including scheduled drafts with no preview.
export function validateStructuredCandidate(raw: unknown, snapshot: CandidateEvidence, validBinding = true):
  Extract<Validation, { outcome: "invalid" }> | { outcome: "requires_semantic_review"; candidate: Candidate } {
  if (typeof raw !== "string") return invalid("invalid_schema");
  if (raw.length > limits.bytes || new TextEncoder().encode(raw).byteLength > limits.bytes) return invalid("limit_exceeded");
  let root: unknown;
  try {
    root = JSON.parse(raw);
  } catch {
    return invalid("invalid_schema");
  }
  if (!isRecord(root) || !onlyKeys(root, ["sections"]) || !Array.isArray(root.sections)) return invalid("invalid_schema");
  if (root.sections.length > sectionTypes.length) return invalid("limit_exceeded");

  const pinned = snapshot.presentation.sections;
  if (!validBinding || !pinned.length || pinned.length > sectionTypes.length ||
      !pinned.every(isSection) || new Set(pinned).size !== pinned.length || snapshot.tasks.length > limits.evidenceEntries) {
    return invalid("invalid_snapshot");
  }
  const eligible = new Set<string>();
  for (const task of snapshot.tasks) {
    if (typeof task.evidenceId !== "string" || !evidenceId.test(task.evidenceId) || eligible.has(task.evidenceId)) {
      return invalid("invalid_snapshot");
    }
    eligible.add(task.evidenceId);
  }
  if (root.sections.length !== pinned.length) return invalid("section_mismatch");

  const sections: Candidate["sections"] = [];
  for (const [index, section] of root.sections.entries()) {
    if (!isRecord(section) || !onlyKeys(section, ["type", "claims"]) || !Object.hasOwn(section, "type") || !Array.isArray(section.claims)) {
      return invalid("invalid_schema");
    }
    if (!isSection(section.type)) return invalid("unsupported_section");
    if (section.type !== pinned[index]) return invalid("section_mismatch");
    if (section.claims.length > limits.claimsPerSection) return invalid("limit_exceeded");

    const claims: Claim[] = [];
    for (const claim of section.claims) {
      if (!isRecord(claim) || !onlyKeys(claim, ["text", "evidenceIds"]) || typeof claim.text !== "string" || !claim.text.trim()) {
        return invalid("invalid_schema");
      }
      if (claim.text.length > limits.textLength) return invalid("limit_exceeded");
      if (!Object.hasOwn(claim, "evidenceIds")) return invalid("missing_evidence");
      if (!Array.isArray(claim.evidenceIds)) return invalid("invalid_schema");
      if (!claim.evidenceIds.length) return invalid("missing_evidence");
      if (claim.evidenceIds.length > limits.referencesPerClaim) return invalid("limit_exceeded");
      const references = new Set<string>();
      for (const reference of claim.evidenceIds) {
        if (typeof reference !== "string" || !evidenceId.test(reference)) return invalid("invalid_evidence_id");
        if (references.has(reference)) return invalid("duplicate_evidence");
        if (!eligible.has(reference)) return invalid("unknown_evidence");
        references.add(reference);
      }
      claims.push({ text: claim.text, evidenceIds: [...references] });
    }
    sections.push({ type: section.type, claims });
  }
  return { outcome: "requires_semantic_review", candidate: { sections } };
}
