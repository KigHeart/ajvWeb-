import { openAuthority, type Authority } from "../authority";
import { openLedger, type Ledger } from "../ledger";
import type { ToolScope } from "../authority/types";

/** A controllable clock: ISO strings, advanced by hand. */
export function clock(start = "2026-11-28T00:00:00.000Z") {
  let t = Date.parse(start);
  return { now: () => new Date(t).toISOString(), advance: (ms: number) => { t += ms; } };
}

export interface Fixture {
  ledger: Ledger;
  authority: Authority;
  clock: ReturnType<typeof clock>;
}

/** In-memory authority with owner "owner" and admin "admin1", and (optionally) agents registered. */
export function fixture(agents: { id: string; scopes: ToolScope[]; maxExternalPerDay?: number; maxModelUnitsPerDay?: number }[] = []): Fixture {
  const c = clock();
  const ledger = openLedger(":memory:", c.now);
  const authority = openAuthority(":memory:", { ledger, now: c.now });
  authority.approvers.add({ id: "owner", displayName: "Kiprop arap Yego", role: "owner" });
  authority.approvers.add({ id: "admin1", displayName: "Admin One", role: "admin", addedBy: "owner" });
  for (const a of agents) authority.registry.register(a, "owner");
  return { ledger, authority, clock: c };
}
