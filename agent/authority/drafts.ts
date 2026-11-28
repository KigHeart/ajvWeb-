import { createHash, randomUUID } from "node:crypto";
import { canonicalJson, type Ledger } from "../ledger";
import type { Registry } from "./registry";
import type { AuthorityDatabase } from "./schema";
import { AUTHORITY_RUN_ID, AuthorityError } from "./types";

export const DRAFT_KINDS = ["reply", "research_note", "outreach", "quote", "invoice", "report"] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];

export interface Draft {
  id: string;
  agentId: string;
  kind: DraftKind;
  subject: string;
  body: string;
  contentSha256: string;
  supersedes: string | null;
  createdAt: string;
}

export const draftDigest = (d: { kind: string; subject: string; body: string }) =>
  createHash("sha256").update(canonicalJson({ kind: d.kind, subject: d.subject, body: d.body })).digest("hex");

/**
 * Immutable draft store. A draft never changes: a revision is a new draft that
 * names what it supersedes. An approval can therefore bind to a digest and be
 * sure the text sent is the text a human saw.
 */
export function createDrafts(db: AuthorityDatabase, ledger: Ledger, registry: Registry, now: () => string) {
  type Row = { id: string; agent_id: string; kind: DraftKind; subject: string; body: string; content_sha256: string; supersedes: string | null; created_at: string };
  const fromRow = (r: Row): Draft => ({
    id: r.id, agentId: r.agent_id, kind: r.kind, subject: r.subject, body: r.body,
    contentSha256: r.content_sha256, supersedes: r.supersedes, createdAt: r.created_at,
  });
  const find = db.prepare("SELECT * FROM drafts WHERE id = ?");
  const byAgent = db.prepare("SELECT * FROM drafts WHERE agent_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?");

  const get = (id: string) => {
    const r = find.get(id) as Row | undefined;
    return r && fromRow(r);
  };

  return {
    get,
    listByAgent: (agentId: string, limit = 50): Draft[] => (byAgent.all(agentId, Math.min(Math.max(limit, 1), 200)) as Row[]).map(fromRow),
    create(input: { agentId: string; kind: DraftKind; subject: string; body: string; supersedes?: string }): Draft {
      const agent = registry.get(input.agentId);
      if (!agent || agent.status !== "active") throw new AuthorityError(`agent "${input.agentId}" is not active`);
      if (!agent.scopes.includes("write-internal")) throw new AuthorityError(`agent "${input.agentId}" cannot write drafts`);
      if (!DRAFT_KINDS.includes(input.kind)) throw new AuthorityError("unknown draft kind");
      const subject = input.subject.trim();
      const body = input.body.trim();
      if (subject.length < 1 || subject.length > 200) throw new AuthorityError("subject must be 1-200 characters");
      if (body.length < 1 || body.length > 20_000) throw new AuthorityError("body must be 1-20,000 characters");
      if (input.supersedes) {
        const prior = get(input.supersedes);
        if (!prior) throw new AuthorityError("superseded draft does not exist");
        if (prior.agentId !== input.agentId || prior.kind !== input.kind) throw new AuthorityError("a draft may only supersede the same agent's draft of the same kind");
      }
      const id = randomUUID();
      const digest = draftDigest({ kind: input.kind, subject, body });
      db.prepare("INSERT INTO drafts (id, agent_id, kind, subject, body, content_sha256, supersedes, created_at) VALUES (?,?,?,?,?,?,?,?)")
        .run(id, input.agentId, input.kind, subject, body, digest, input.supersedes ?? null, now());
      ledger.append(AUTHORITY_RUN_ID, "draft_created", input.agentId, { id, kind: input.kind, contentSha256: digest, supersedes: input.supersedes ?? null });
      return get(id)!;
    },
  };
}

export type Drafts = ReturnType<typeof createDrafts>;
