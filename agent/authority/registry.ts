import type { Ledger } from "../ledger";
import type { Approvers } from "./approvers";
import type { AuthorityDatabase } from "./schema";
import { AUTHORITY_RUN_ID, AuthorityError, ID_PATTERN, TOOL_SCOPES, type ToolScope } from "./types";

export interface AgentGrant {
  id: string;
  scopes: ToolScope[];
  maxExternalPerDay: number;
  maxModelUnitsPerDay: number;
  status: "active" | "suspended";
}

export interface GrantInput {
  id: string;
  scopes: ToolScope[];
  /** Default 0: an agent cannot act externally until an owner sets a cap. */
  maxExternalPerDay?: number;
  /** Default 0: a model cannot be called until an owner sets a budget. */
  maxModelUnitsPerDay?: number;
}

function checkScopes(scopes: unknown): ToolScope[] {
  if (!Array.isArray(scopes) || scopes.some((s) => !TOOL_SCOPES.includes(s))) {
    throw new AuthorityError(`scopes must be a subset of ${TOOL_SCOPES.join(", ")}`);
  }
  return [...new Set(scopes as ToolScope[])];
}

function checkCap(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 0 || value > 10_000_000) throw new AuthorityError(`${name} must be an integer from 0 to 10,000,000`);
  return value;
}

/** Agent identities and their grants. Changing a grant is an owner-only act. */
export function createRegistry(db: AuthorityDatabase, ledger: Ledger, approvers: Approvers, now: () => string) {
  type Row = { id: string; scopes: string; max_external_per_day: number; max_model_units_per_day: number; status: "active" | "suspended" };
  const find = db.prepare("SELECT id, scopes, max_external_per_day, max_model_units_per_day, status FROM agents WHERE id = ?");
  const all = db.prepare("SELECT id, scopes, max_external_per_day, max_model_units_per_day, status FROM agents ORDER BY id");
  const insert = db.prepare("INSERT INTO agents (id, scopes, max_external_per_day, max_model_units_per_day, status, created_at) VALUES (?,?,?,?, 'active', ?)");
  const isApprover = db.prepare("SELECT 1 FROM approvers WHERE id = ?");

  const fromRow = (r: Row): AgentGrant => ({
    id: r.id, scopes: JSON.parse(r.scopes), maxExternalPerDay: r.max_external_per_day,
    maxModelUnitsPerDay: r.max_model_units_per_day, status: r.status,
  });
  const get = (id: string) => {
    const r = find.get(id) as Row | undefined;
    return r && fromRow(r);
  };
  const mustGet = (id: string) => {
    const g = get(id);
    if (!g) throw new AuthorityError(`unknown agent "${id}"`);
    return g;
  };

  return {
    get,
    list: (): AgentGrant[] => (all.all() as Row[]).map(fromRow),
    register(input: GrantInput, by: string): AgentGrant {
      approvers.require(by, ["owner"]);
      if (!ID_PATTERN.test(input.id)) throw new AuthorityError("agent id must be 3-40 chars of a-z, 0-9 and hyphens");
      if (isApprover.get(input.id)) throw new AuthorityError(`"${input.id}" is an approver id`);
      if (get(input.id)) throw new AuthorityError(`agent "${input.id}" already exists`);
      const scopes = checkScopes(input.scopes);
      const ext = checkCap(input.maxExternalPerDay ?? 0, "maxExternalPerDay");
      const units = checkCap(input.maxModelUnitsPerDay ?? 0, "maxModelUnitsPerDay");
      insert.run(input.id, JSON.stringify(scopes), ext, units, now());
      ledger.append(AUTHORITY_RUN_ID, "agent_registered", by, { id: input.id, scopes, maxExternalPerDay: ext, maxModelUnitsPerDay: units });
      return mustGet(input.id);
    },
    /** Replaces the given fields; omitted fields keep their values. */
    setGrant(id: string, change: Partial<Omit<GrantInput, "id">>, by: string): AgentGrant {
      approvers.require(by, ["owner"]);
      const cur = mustGet(id);
      const scopes = change.scopes ? checkScopes(change.scopes) : cur.scopes;
      const ext = change.maxExternalPerDay === undefined ? cur.maxExternalPerDay : checkCap(change.maxExternalPerDay, "maxExternalPerDay");
      const units = change.maxModelUnitsPerDay === undefined ? cur.maxModelUnitsPerDay : checkCap(change.maxModelUnitsPerDay, "maxModelUnitsPerDay");
      db.prepare("UPDATE agents SET scopes = ?, max_external_per_day = ?, max_model_units_per_day = ? WHERE id = ?").run(JSON.stringify(scopes), ext, units, id);
      ledger.append(AUTHORITY_RUN_ID, "agent_grant_changed", by, {
        id, before: { scopes: cur.scopes, maxExternalPerDay: cur.maxExternalPerDay, maxModelUnitsPerDay: cur.maxModelUnitsPerDay },
        after: { scopes, maxExternalPerDay: ext, maxModelUnitsPerDay: units },
      });
      return mustGet(id);
    },
    /** Any approver may suspend; only an owner may reinstate. */
    suspend(id: string, by: string, reason: string): AgentGrant {
      approvers.require(by);
      mustGet(id);
      db.prepare("UPDATE agents SET status = 'suspended' WHERE id = ?").run(id);
      ledger.append(AUTHORITY_RUN_ID, "agent_suspended", by, { id, reason });
      return mustGet(id);
    },
    reinstate(id: string, by: string): AgentGrant {
      approvers.require(by, ["owner"]);
      mustGet(id);
      db.prepare("UPDATE agents SET status = 'active' WHERE id = ?").run(id);
      ledger.append(AUTHORITY_RUN_ID, "agent_reinstated", by, { id });
      return mustGet(id);
    },
  };
}

export type Registry = ReturnType<typeof createRegistry>;
