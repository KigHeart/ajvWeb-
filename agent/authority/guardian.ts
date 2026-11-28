import type { Ledger } from "../ledger";
import type { Approvers } from "./approvers";
import type { Registry } from "./registry";
import type { AuthorityDatabase } from "./schema";
import { AUTHORITY_RUN_ID, type Decision, type ToolScope } from "./types";

export interface KillSwitchState {
  engaged: boolean;
  by?: string;
  at?: string;
  reason?: string;
}

/**
 * Deterministic gate in front of every tool call: identity, grants, kill
 * switch and daily caps. No model output reaches this code as an instruction.
 * Check-then-charge pairs run synchronously (SQLite is single-writer here), so
 * one process cannot interleave them.
 */
export function createGuardian(db: AuthorityDatabase, ledger: Ledger, approvers: Approvers, registry: Registry, now: () => string) {
  const day = () => now().slice(0, 10);
  const readUsage = db.prepare("SELECT amount FROM usage WHERE agent_id = ? AND day = ? AND kind = ?");
  const addUsage = db.prepare(
    "INSERT INTO usage (agent_id, day, kind, amount) VALUES (?,?,?,?) ON CONFLICT(agent_id, day, kind) DO UPDATE SET amount = amount + excluded.amount",
  );
  const used = (agentId: string, kind: "external" | "model_units") =>
    ((readUsage.get(agentId, day(), kind) as { amount: number } | undefined)?.amount) ?? 0;

  const killSwitch = (): KillSwitchState => {
    const row = db.prepare("SELECT value FROM control WHERE key = 'kill_switch'").get() as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as KillSwitchState) : { engaged: false };
  };
  const setSwitch = (state: KillSwitchState) =>
    db.prepare("INSERT INTO control (key, value) VALUES ('kill_switch', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(state));

  return {
    killSwitch,
    /** Any approver can stop external action immediately. Reading and drafting continue. */
    engageKillSwitch(by: string, reason: string): KillSwitchState {
      approvers.require(by);
      const state = { engaged: true, by, at: now(), reason };
      setSwitch(state);
      ledger.append(AUTHORITY_RUN_ID, "kill_switch_engaged", by, { reason });
      return state;
    },
    /** Only an owner can resume. */
    releaseKillSwitch(by: string): KillSwitchState {
      approvers.require(by, ["owner"]);
      const state = { engaged: false };
      setSwitch(state);
      ledger.append(AUTHORITY_RUN_ID, "kill_switch_released", by, {});
      return state;
    },
    usage: (agentId: string) => ({ day: day(), external: used(agentId, "external"), modelUnits: used(agentId, "model_units") }),
    /** Non-mutating: may this agent use this scope right now? */
    authorize(input: { agentId: string; scope: ToolScope }): Decision {
      const agent = registry.get(input.agentId);
      if (!agent) return { ok: false, reason: `unknown agent "${input.agentId}"` };
      if (agent.status !== "active") return { ok: false, reason: `agent "${agent.id}" is suspended` };
      if (!agent.scopes.includes(input.scope)) return { ok: false, reason: `scope "${input.scope}" is not granted to ${agent.id}` };
      if (input.scope === "external") {
        if (killSwitch().engaged) return { ok: false, reason: "kill switch engaged" };
        if (used(agent.id, "external") >= agent.maxExternalPerDay) return { ok: false, reason: `daily external cap reached (${agent.maxExternalPerDay})` };
      }
      return { ok: true };
    },
    chargeExternal(agentId: string): Decision {
      const agent = registry.get(agentId);
      if (!agent) return { ok: false, reason: `unknown agent "${agentId}"` };
      if (used(agentId, "external") >= agent.maxExternalPerDay) {
        ledger.append(AUTHORITY_RUN_ID, "cap_exceeded", agentId, { kind: "external", cap: agent.maxExternalPerDay });
        return { ok: false, reason: `daily external cap reached (${agent.maxExternalPerDay})` };
      }
      addUsage.run(agentId, day(), "external", 1);
      return { ok: true };
    },
    /** Reserve model budget before a call. Units are estimated tokens, charged worst-case. */
    chargeModelUnits(agentId: string, units: number): Decision {
      const agent = registry.get(agentId);
      if (!agent) return { ok: false, reason: `unknown agent "${agentId}"` };
      if (agent.status !== "active") return { ok: false, reason: `agent "${agentId}" is suspended` };
      if (!Number.isInteger(units) || units < 1) return { ok: false, reason: "units must be a positive integer" };
      if (used(agentId, "model_units") + units > agent.maxModelUnitsPerDay) {
        ledger.append(AUTHORITY_RUN_ID, "cap_exceeded", agentId, { kind: "model_units", cap: agent.maxModelUnitsPerDay, requested: units });
        return { ok: false, reason: `daily model budget exceeded (${agent.maxModelUnitsPerDay})` };
      }
      addUsage.run(agentId, day(), "model_units", units);
      return { ok: true };
    },
  };
}

export type Guardian = ReturnType<typeof createGuardian>;
