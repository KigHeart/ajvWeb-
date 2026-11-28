import type { Ledger } from "../ledger";
import { createApprovals } from "./approvals";
import { createApprovers } from "./approvers";
import { createDrafts } from "./drafts";
import { createGuardian } from "./guardian";
import { createRegistry } from "./registry";
import { openAuthorityDatabase } from "./schema";

export interface AuthorityOptions {
  /** Every state change is appended here. */
  ledger: Ledger;
  now?: () => string;
}

/**
 * The authority: who may act (registry), who may decide (approvers), what was
 * approved (approvals), what was written (drafts), and the stop button and
 * caps (guardian).
 *
 * Hold this object in the human-facing process only. Agents get the toolbox
 * (`../policy.ts`), never this object.
 */
export function openAuthority(filename: string, { ledger, now = () => new Date().toISOString() }: AuthorityOptions) {
  const db = openAuthorityDatabase(filename);
  const approvers = createApprovers(db, ledger, now);
  const registry = createRegistry(db, ledger, approvers, now);
  const approvals = createApprovals(db, ledger, approvers, registry, now);
  const drafts = createDrafts(db, ledger, registry, now);
  const guardian = createGuardian(db, ledger, approvers, registry, now);
  return { approvers, registry, approvals, drafts, guardian, now, unsafeDatabase: db, close: () => db.close() };
}

export type Authority = ReturnType<typeof openAuthority>;
export { AuthorityError, TOOL_SCOPES } from "./types";
export type { Decision, ToolScope } from "./types";
export { payloadDigest } from "./approvals";
export { draftDigest, DRAFT_KINDS } from "./drafts";
