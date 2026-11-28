import test from "node:test";
import assert from "node:assert/strict";
import { AuthorityError } from "../authority";
import { openAuthority } from "../authority";
import { openLedger } from "../ledger";
import { fixture } from "./authorityFixture";

test("the first approver must be an owner, added without a sponsor; later ones need an owner", () => {
  const ledger = openLedger(":memory:");
  const a = openAuthority(":memory:", { ledger });
  assert.throws(() => a.approvers.add({ id: "adm", displayName: "x", role: "admin" }), /first approver must be an owner/);
  a.approvers.add({ id: "owner", displayName: "Kiprop", role: "owner" });
  assert.throws(() => a.approvers.add({ id: "adm", displayName: "x", role: "admin" }), /existing owner must add/);
  a.approvers.add({ id: "adm", displayName: "Admin", role: "admin", addedBy: "owner" });
  assert.throws(() => a.approvers.add({ id: "adm2", displayName: "x", role: "admin", addedBy: "adm" }), /lacks the role/);
  assert.throws(() => a.approvers.add({ id: "owner", displayName: "dup", role: "owner", addedBy: "owner" }), /already exists/);
  assert.throws(() => a.approvers.add({ id: "Bad ID", displayName: "x", role: "admin", addedBy: "owner" }), /approver id/);
});
test("an id cannot be both an agent and an approver", () => {
  const { authority } = fixture([{ id: "mailer", scopes: ["external"] }]);
  assert.throws(() => authority.approvers.add({ id: "mailer", displayName: "x", role: "admin", addedBy: "owner" }), /is an agent id/);
  assert.throws(() => authority.registry.register({ id: "admin1", scopes: ["read"] }, "owner"), /approver id/);
});
test("only an owner registers agents; scopes and caps are validated; defaults grant no spend", () => {
  const { authority } = fixture();
  assert.throws(() => authority.registry.register({ id: "scout", scopes: ["read"] }, "admin1"), /lacks the role/);
  assert.throws(() => authority.registry.register({ id: "scout", scopes: ["read"] }, "nobody"), /not a registered approver/);
  assert.throws(() => authority.registry.register({ id: "scout", scopes: ["root" as never] }, "owner"), /subset of/);
  assert.throws(() => authority.registry.register({ id: "scout", scopes: ["read"], maxExternalPerDay: -1 }, "owner"), AuthorityError);
  assert.throws(() => authority.registry.register({ id: "Scout", scopes: ["read"] }, "owner"), /agent id/);
  const g = authority.registry.register({ id: "scout", scopes: ["read", "read", "external"] }, "owner");
  assert.deepEqual(g.scopes, ["read", "external"]);
  assert.equal(g.maxExternalPerDay, 0);
  assert.equal(g.maxModelUnitsPerDay, 0);
  assert.equal(g.status, "active");
  assert.throws(() => authority.registry.register({ id: "scout", scopes: ["read"] }, "owner"), /already exists/);
});
test("grant changes are owner-only and audited with before and after", () => {
  const { authority, ledger } = fixture([{ id: "scout", scopes: ["read"] }]);
  assert.throws(() => authority.registry.setGrant("scout", { scopes: ["read", "external"] }, "admin1"), /lacks the role/);
  const g = authority.registry.setGrant("scout", { scopes: ["read", "external"], maxExternalPerDay: 3 }, "owner");
  assert.deepEqual([g.scopes, g.maxExternalPerDay], [["read", "external"], 3]);
  const e = ledger.events("authority").find((x) => x.kind === "agent_grant_changed");
  assert.deepEqual((e?.payload as any).before.scopes, ["read"]);
  assert.deepEqual((e?.payload as any).after.scopes, ["read", "external"]);
  assert.equal(e?.actor, "owner");
});
test("any approver may suspend; only an owner may reinstate", () => {
  const { authority } = fixture([{ id: "scout", scopes: ["read"] }]);
  authority.registry.suspend("scout", "admin1", "odd behaviour");
  assert.equal(authority.registry.get("scout")?.status, "suspended");
  assert.throws(() => authority.registry.reinstate("scout", "admin1"), /lacks the role/);
  authority.registry.reinstate("scout", "owner");
  assert.equal(authority.registry.get("scout")?.status, "active");
  assert.throws(() => authority.registry.suspend("ghost", "owner", "x"), /unknown agent/);
});
test("every authority change is in a verifiable ledger", () => {
  const { authority, ledger } = fixture([{ id: "scout", scopes: ["read"] }]);
  authority.registry.suspend("scout", "owner", "test");
  const kinds = ledger.events("authority").map((e) => e.kind);
  assert.deepEqual(kinds, ["approver_added", "approver_added", "agent_registered", "agent_suspended"]);
  assert.ok(ledger.verify().ok);
});
