export type DeliveryTicket = { attemptId: string; providerKey: string; requestDigest: string; leaseUntil: string };
type Definite = "accepted" | "permanent_rejection" | "retryable_not_accepted";
export type DeliveryEvidence = Pick<DeliveryTicket, "attemptId" | "providerKey" | "requestDigest"> & {
  outcome: Definite;
  reference: string;
};
type SimulatedBehavior = Definite | "accept_then_timeout" | "reject_then_timeout" | "unknown";
type Result = { outcome: "unknown" | "timeout_after_possible_acceptance" } | { evidence: DeliveryEvidence };
type ProviderRecord = { ticket: DeliveryTicket; evidence: DeliveryEvidence | null };

export async function deliveryRequestDigest(body: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

function sameRequest(record: DeliveryTicket, ticket: DeliveryTicket) {
  return record.attemptId === ticket.attemptId && record.providerKey === ticket.providerKey &&
    record.requestDigest === ticket.requestDigest;
}

// Each instance owns a complete, isolated provider ledger. A replacement has a different account profile.
export class ReportDeliverySimulator {
  readonly profile = "sim-mail-" + crypto.randomUUID();
  readonly #behavior = new Map<string, SimulatedBehavior>();
  readonly #records = new Map<string, ProviderRecord>();
  readonly #accepted = new Map<string, { reference: string; digest: string; expiresAt: number }>();
  readonly #submissions: { ticket: DeliveryTicket; body: string }[] = [];

  constructor(readonly dedupSeconds: number | null = 3600) {}

  setBehavior(revisionId: string, behavior: SimulatedBehavior) {
    this.#behavior.set(revisionId, behavior);
  }

  get submissions() {
    return this.#submissions.map(({ ticket, body }) => ({ ticket: { ...ticket }, body }));
  }

  #record(ticket: DeliveryTicket, outcome: Definite, reference: string) {
    const { attemptId, providerKey, requestDigest } = ticket;
    const evidence = { attemptId, providerKey, requestDigest, outcome, reference };
    this.#records.set(attemptId, { ticket: { ...ticket }, evidence });
    return { ...evidence };
  }

  async submit(ticket: DeliveryTicket, body: string, signal: AbortSignal): Promise<Result> {
    const digest = await deliveryRequestDigest(body);
    if (signal.aborted || !(Date.parse(ticket.leaseUntil) > Date.now()) || digest !== ticket.requestDigest) {
      return { outcome: "unknown" };
    }
    this.#submissions.push({ ticket: { ...ticket }, body });
    const record = this.#records.get(ticket.attemptId);
    if (record) {
      return sameRequest(record.ticket, ticket) && record.evidence ? { evidence: { ...record.evidence } } : { outcome: "unknown" };
    }

    const now = Date.now();
    const accepted = this.#accepted.get(ticket.providerKey);
    if (accepted && accepted.expiresAt > now) {
      return accepted.digest === digest
        ? { evidence: this.#record(ticket, "accepted", accepted.reference) }
        : { outcome: "unknown" };
    }
    const behavior = this.#behavior.get(JSON.parse(body).revisionId) ?? "accepted";
    if (behavior === "unknown") {
      this.#records.set(ticket.attemptId, { ticket: { ...ticket }, evidence: null });
      return { outcome: "unknown" };
    }
    if (behavior === "accepted" || behavior === "accept_then_timeout") {
      const reference = "sim-receipt-" + ticket.attemptId;
      this.#accepted.set(ticket.providerKey, { reference, digest, expiresAt: now + (this.dedupSeconds ?? 0) * 1000 });
      const evidence = this.#record(ticket, "accepted", reference);
      return behavior === "accept_then_timeout" ? { outcome: "timeout_after_possible_acceptance" } : { evidence };
    }
    const outcome = behavior === "permanent_rejection" ? behavior : "retryable_not_accepted";
    const evidence = this.#record(ticket, outcome, "sim-rejection-" + ticket.attemptId);
    return behavior === "reject_then_timeout" ? { outcome: "timeout_after_possible_acceptance" } : { evidence };
  }

  reconcile(ticket: DeliveryTicket): DeliveryEvidence | null {
    const record = this.#records.get(ticket.attemptId);
    if (record) return sameRequest(record.ticket, ticket) && record.evidence ? { ...record.evidence } : null;
    if (!(Date.parse(ticket.leaseUntil) <= Date.now())) return null;
    // This account can close an expired attempt that never reached its ledger. A late submission cannot reopen it.
    return this.#record(ticket, "retryable_not_accepted", "sim-fenced-" + ticket.attemptId);
  }

  verify(ticket: DeliveryTicket, evidence: DeliveryEvidence) {
    const record = this.#records.get(ticket.attemptId);
    return record?.evidence && sameRequest(record.ticket, ticket) && evidence.attemptId === ticket.attemptId &&
      evidence.providerKey === ticket.providerKey && evidence.requestDigest === ticket.requestDigest &&
      evidence.reference === record.evidence.reference && evidence.outcome === record.evidence.outcome
      ? { ...record.evidence } : null;
  }
}
