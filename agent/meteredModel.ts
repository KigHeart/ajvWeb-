import type { Authority } from "./authority";
import type { ModelProvider } from "./model";

export class ModelBudgetError extends Error {
  constructor(public readonly reason: string) {
    super(`model call refused: ${reason}`);
    this.name = "ModelBudgetError";
  }
}

/** Worst-case token estimate: about four characters per input token, plus the full output allowance. */
export function estimateUnits(request: { system: string; user: string; maxTokens: number }): number {
  return Math.ceil((request.system.length + request.user.length) / 4) + request.maxTokens;
}

/**
 * Wraps a provider so every call first reserves budget from the agent's daily
 * allowance. Reserving worst-case before the call means an overspend cannot
 * happen, at the price of slightly under-using the allowance.
 */
export function meteredProvider(inner: ModelProvider, authority: Authority, agentId: string): ModelProvider {
  return {
    id: inner.id,
    async complete(request) {
      const charge = authority.guardian.chargeModelUnits(agentId, estimateUnits(request));
      if (!charge.ok) throw new ModelBudgetError(charge.reason);
      return inner.complete(request);
    },
  };
}
