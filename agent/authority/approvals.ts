import { createHash, randomUUID } from "node:crypto";
import { canonicalJson, type Ledger } from "../ledger";
import type { Approvers } from "./approvers";
import type { Registry } from "./registry";
import type { AuthorityDatabase } from "./schema";
import { AUTHORITY_RUN_ID, AuthorityError, type Decision } from "./types";

export const DEFAULT_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_APPROVAL_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired" | "consumed";

export interface ApprovalRecord {
  id: string;
  agentId: string;
  tool: string;
  summary: string;
  payloadSha256: string;
  status: ApprovalStatus;
  requestedAt: string;
  expiresAt: string;
  decidedBy: string | null;
  decisionNote: string;
}

/** Digest of exactly what will be executed. An approval is valid only for this digest. */
export function payloadDigest(payload: unknown): string {
  return createHash("sha256").update(canonicalJson(payload)).digest("hex");
}

type Row = {
  id: string; agent_id: string; tool: string; summary: string; payload_sha256: string; status: ApprovalStatus;
  requested_at: string; expires_at: string; decided_by: string | null; decision_note: string;
};
const fromRow = (r: Row): ApprovalRecord => ({
  id: r.id, agentId: r.agent_id, tool: r.tool, summary: r.summary, payloadSha256: r.payload_sha256, status: r.status,
  requestedAt: r.requested_at, expiresAt: r.expires_at, decidedBy: r.decided_by, decisionNote: r.decision_note,
});

/**
 * Approval queue for T2 actions. An approval names one agent, one tool and one
 * payload digest; it is single-use and expires. It is never auto-approved: if
 * nobody decides in time it expires and the action does not happen.
 */
export function createApprovals(db: AuthorityDatabase, ledger: Ledger, approvers: Approvers, registry: Registry, now: () => string) {
  const COLS = "id, agent_id, tool, summary, payload_sha256, status, requested_at, expires_at, decided_by, decision_note";
  const find = db.prepare(`SELECT ${COLS} FROM approvals WHERE id = ?`);
  const pendingRows = db.prepare(`SELECT ${COLS} FROM approvals WHERE status = 'pending' AND expires_at > ? ORDER BY requested_at`);
  const get = (id: string) => {
    const r = find.get(id) as Row | undefined;
    return r && fromRow(r);
  };
  const expire = (id: string) => {
    const changed = db.prepare("UPDATE approvals SET status = 'expired' WHERE id = ? AND status IN ('pending','approved')").run(id).changes;
    if (changed === 1) ledger.append(AUTHORITY_RUN_ID, "approval_expired", "authority", { id });
  };

  return {
    get,
    /** Pending requests still inside their window: the owner's queue. */
    pending: (): ApprovalRecord[] => (pendingRows.all(now()) as Row[]).map(fromRow),
    request(input: { agentId: string; tool: string; summary: string; payload: unknown; ttlMs?: number }): ApprovalRecord {
      const agent = registry.get(input.agentId);
      if (!agent || agent.status !== "active") throw new AuthorityError(`agent "${input.agentId}" is not active`);
      if (!agent.scopes.includes("external")) throw new AuthorityError(`agent "${input.agentId}" has no external scope to approve`);
      const summary = input.summary.trim();
      if (summary.length < 1 || summary.length > 600) throw new AuthorityError("summary must be 1-600 characters");
      const ttl = input.ttlMs ?? DEFAULT_APPROVAL_TTL_MS;
      if (!Number.isInteger(ttl) || ttl < 60_000 || ttl > MAX_APPROVAL_TTL_MS) throw new AuthorityError("ttl must be between 1 minute and 7 days");
      const id = randomUUID();
      const requestedAt = now();
      const expiresAt = new Date(Date.parse(requestedAt) + ttl).toISOString();
      const digest = payloadDigest(input.payload);
      db.prepare("INSERT INTO approvals (id, agent_id, tool, summary, payload_sha256, status, requested_at, expires_at) VALUES (?,?,?,?,?,'pending',?,?)")
        .run(id, input.agentId, input.tool, summary, digest, requestedAt, expiresAt);
      ledger.append(AUTHORITY_RUN_ID, "approval_requested", input.agentId, { id, tool: input.tool, summary, payloadSha256: digest, expiresAt });
      return get(id)!;
    },
    decide(id: string, input: { by: string; decision: "approved" | "rejected"; note?: string }): ApprovalRecord {
      approvers.require(input.by);
      const row = get(id);
      if (!row) throw new AuthorityError("unknown approval");
      if (row.status === "pending" && row.expiresAt <= now()) {
        expire(id);
        throw new AuthorityError("approval expired before it was decided");
      }
      const changed = db.prepare("UPDATE approvals SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ? AND status = 'pending'")
        .run(input.decision, input.by, now(), (input.note ?? "").slice(0, 600), id).changes;
      if (changed !== 1) throw new AuthorityError(`approval is already ${row.status}`);
      ledger.append(AUTHORITY_RUN_ID, "approval_decided", input.by, { id, decision: input.decision, note: input.note ?? "" });
      return get(id)!;
    },
    /**
     * Atomically spend an approval. Succeeds only for the same agent, tool and
     * payload digest that were approved, once, before expiry.
     */
    consume(input: { id: string; agentId: string; tool: string; payload: unknown }): Decision {
      const row = get(input.id);
      if (!row) return { ok: false, reason: "unknown approval" };
      if (row.agentId !== input.agentId) return { ok: false, reason: "approval was issued to a different agent" };
      if (row.tool !== input.tool) return { ok: false, reason: "approval is for a different tool" };
      if (row.payloadSha256 !== payloadDigest(input.payload)) return { ok: false, reason: "payload differs from what was approved" };
      if (row.status !== "approved") return { ok: false, reason: `approval is ${row.status}` };
      const at = now();
      const changed = db.prepare("UPDATE approvals SET status = 'consumed', consumed_at = ? WHERE id = ? AND status = 'approved' AND expires_at > ?").run(at, input.id, at).changes;
      if (changed !== 1) {
        // Lost the race, or the window closed between the check and the update. Report what is true now.
        const current = get(input.id);
        if (current?.status === "approved") expire(input.id);
        return { ok: false, reason: current?.status === "approved" ? "approval expired" : `approval is ${current?.status ?? "gone"}` };
      }
      ledger.append(AUTHORITY_RUN_ID, "approval_consumed", input.agentId, { id: input.id, tool: input.tool, payloadSha256: row.payloadSha256 });
      return { ok: true };
    },
    /** Marks everything past its window as expired. Returns how many. */
    sweepExpired(): number {
      const rows = db.prepare("SELECT id FROM approvals WHERE status IN ('pending','approved') AND expires_at <= ?").all(now()) as { id: string }[];
      rows.forEach((r) => expire(r.id));
      return rows.length;
    },
  };
}

export type Approvals = ReturnType<typeof createApprovals>;
