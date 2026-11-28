/**
 * read: no side effects. write-internal: changes only this service's own data.
 * external: leaves the system (email, payments, third-party APIs).
 */
export type ToolScope = "read" | "write-internal" | "external";
export const TOOL_SCOPES: readonly ToolScope[] = ["read", "write-internal", "external"];

export type Decision = { ok: true } | { ok: false; reason: string };

/** Thrown for caller mistakes and refused operations on the authority store. */
export class AuthorityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthorityError";
  }
}

/** The ledger run id under which all authority state changes are recorded. */
export const AUTHORITY_RUN_ID = "authority";

export const ID_PATTERN = /^[a-z][a-z0-9-]{2,39}$/;
