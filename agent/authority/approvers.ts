import type { Ledger } from "../ledger";
import type { AuthorityDatabase } from "./schema";
import { AUTHORITY_RUN_ID, AuthorityError, ID_PATTERN } from "./types";

export type ApproverRole = "owner" | "admin";
export interface Approver {
  id: string;
  displayName: string;
  role: ApproverRole;
}

/**
 * Humans who may approve, reject, and change grants. Agents never appear here:
 * an id may be an approver or an agent, not both. Agents are given the toolbox
 * only, never this object.
 */
export function createApprovers(db: AuthorityDatabase, ledger: Ledger, now: () => string) {
  const find = db.prepare("SELECT id, display_name, role FROM approvers WHERE id = ?");
  const count = db.prepare("SELECT COUNT(*) AS n FROM approvers");
  const isAgent = db.prepare("SELECT 1 FROM agents WHERE id = ?");
  const insert = db.prepare("INSERT INTO approvers (id, display_name, role, created_at) VALUES (?,?,?,?)");

  const get = (id: string): Approver | undefined => {
    const r = find.get(id) as { id: string; display_name: string; role: ApproverRole } | undefined;
    return r && { id: r.id, displayName: r.display_name, role: r.role };
  };

  return {
    get,
    /** Throws unless `id` is a registered approver (with one of `roles`, if given). */
    require(id: string, roles: readonly ApproverRole[] = ["owner", "admin"]): Approver {
      const a = get(id);
      if (!a) throw new AuthorityError(`"${id}" is not a registered approver`);
      if (!roles.includes(a.role)) throw new AuthorityError(`"${id}" lacks the role required (${roles.join(" or ")})`);
      return a;
    },
    /**
     * The first approver must be an owner and is added without a sponsor: the
     * person with write access to this database file is the root of trust.
     * Every later approver must be added by an owner.
     */
    add(input: { id: string; displayName: string; role: ApproverRole; addedBy?: string }): Approver {
      if (!ID_PATTERN.test(input.id)) throw new AuthorityError("approver id must be 3-40 chars of a-z, 0-9 and hyphens");
      if (isAgent.get(input.id)) throw new AuthorityError(`"${input.id}" is an agent id`);
      if (get(input.id)) throw new AuthorityError(`approver "${input.id}" already exists`);
      const first = (count.get() as { n: number }).n === 0;
      if (first) {
        if (input.role !== "owner") throw new AuthorityError("the first approver must be an owner");
      } else {
        if (!input.addedBy) throw new AuthorityError("an existing owner must add approvers");
        this.require(input.addedBy, ["owner"]);
      }
      insert.run(input.id, input.displayName, input.role, now());
      ledger.append(AUTHORITY_RUN_ID, "approver_added", input.addedBy ?? "bootstrap", { id: input.id, role: input.role });
      return { id: input.id, displayName: input.displayName, role: input.role };
    },
  };
}

export type Approvers = ReturnType<typeof createApprovers>;
