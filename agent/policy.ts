import type { Authority } from "./authority";
import type { ToolScope } from "./authority/types";
import type { Ledger } from "./ledger";

export type { ToolScope } from "./authority/types";

export interface ToolSpec<I, O> {
  name: string;
  scope: ToolScope;
  run(input: I): Promise<O>;
}

export class ToolDeniedError extends Error {
  constructor(public readonly tool: string, public readonly reason: string) {
    super(`tool "${tool}" denied: ${reason}`);
  }
}

export interface ToolboxOptions {
  ledger: Ledger;
  authority: Authority;
  /** The registered agent this toolbox acts for; every event is attributed to it. */
  agent: string;
}

/**
 * The only way an agent acts. Each call passes the guardian (identity, grant,
 * kill switch, caps); an `external` call must also present an approval that a
 * human granted for this agent, this tool and exactly this input, once.
 *
 * The toolbox deliberately exposes no way to decide approvals or change
 * grants: those live on the Authority, which agents never receive.
 */
export function createToolbox({ ledger, authority, agent }: ToolboxOptions) {
  const tools = new Map<string, ToolSpec<never, unknown>>();

  return {
    register<I, O>(tool: ToolSpec<I, O>) {
      if (tools.has(tool.name)) throw new Error(`tool "${tool.name}" already registered`);
      tools.set(tool.name, tool as unknown as ToolSpec<never, unknown>);
    },
    /**
     * Ask a human to approve running `tool` with exactly `input`. Returns the
     * approval id to present later; the request waits in the owner's queue.
     */
    requestApproval(tool: string, summary: string, input: unknown, ttlMs?: number): string {
      return authority.approvals.request({ agentId: agent, tool, summary, payload: input, ttlMs }).id;
    },
    async call<I, O>(runId: string, name: string, input: I, approvalId?: string): Promise<O> {
      const tool = tools.get(name) as ToolSpec<I, O> | undefined;
      const deny = (reason: string): never => {
        ledger.append(runId, "tool_denied", agent, { tool: name, reason });
        throw new ToolDeniedError(name, reason);
      };
      if (!tool) return deny("unknown tool");
      const allowed = authority.guardian.authorize({ agentId: agent, scope: tool.scope });
      if (!allowed.ok) return deny(allowed.reason);
      if (tool.scope === "external") {
        if (!approvalId) return deny("external tools need an approved request");
        const spent = authority.approvals.consume({ id: approvalId, agentId: agent, tool: name, payload: input });
        if (!spent.ok) return deny(spent.reason);
        // authorize() just verified the cap and nothing awaited since, so this cannot fail on a race.
        const charged = authority.guardian.chargeExternal(agent);
        if (!charged.ok) return deny(charged.reason);
      }
      ledger.append(runId, "tool_allowed", agent, { tool: name, scope: tool.scope, ...(approvalId ? { approvalId } : {}) });
      try {
        return await tool.run(input);
      } catch (error) {
        // An approval is single-use even when the tool fails: a retry needs a fresh human decision.
        ledger.append(runId, "tool_failed", agent, { tool: name, error: String(error instanceof Error ? error.message : error) });
        throw error;
      }
    },
  };
}
