import test from "node:test";
import assert from "node:assert/strict";
import { ModelBudgetError, estimateUnits, meteredProvider } from "../meteredModel";
import { scriptedProvider } from "../model";
import { fixture } from "./authorityFixture";

test("authorize checks identity, status and grant", () => {
  const { authority } = fixture([{ id: "scout", scopes: ["read"] }]);
  const g = authority.guardian;
  assert.deepEqual(g.authorize({ agentId: "scout", scope: "read" }), { ok: true });
  assert.match((g.authorize({ agentId: "scout", scope: "external" }) as any).reason, /not granted/);
  assert.match((g.authorize({ agentId: "ghost", scope: "read" }) as any).reason, /unknown agent/);
  authority.registry.suspend("scout", "owner", "x");
  assert.match((g.authorize({ agentId: "scout", scope: "read" }) as any).reason, /suspended/);
});
test("the kill switch stops external action only; any approver engages, only an owner releases", () => {
  const { authority } = fixture([{ id: "mailer", scopes: ["read", "write-internal", "external"], maxExternalPerDay: 9 }]);
  const g = authority.guardian;
  assert.deepEqual(g.authorize({ agentId: "mailer", scope: "external" }), { ok: true });
  assert.throws(() => g.engageKillSwitch("stranger", "x"), /not a registered approver/);
  g.engageKillSwitch("admin1", "suspicious batch");
  assert.equal(g.killSwitch().engaged, true);
  assert.match((g.authorize({ agentId: "mailer", scope: "external" }) as any).reason, /kill switch/);
  assert.deepEqual(g.authorize({ agentId: "mailer", scope: "read" }), { ok: true });
  assert.deepEqual(g.authorize({ agentId: "mailer", scope: "write-internal" }), { ok: true });
  assert.throws(() => g.releaseKillSwitch("admin1"), /lacks the role/);
  g.releaseKillSwitch("owner");
  assert.deepEqual(g.authorize({ agentId: "mailer", scope: "external" }), { ok: true });
});
test("the daily external cap defaults to zero, binds, and resets the next UTC day", () => {
  const { authority, clock, ledger } = fixture([{ id: "mailer", scopes: ["external"], maxExternalPerDay: 2 }, { id: "nocap", scopes: ["external"] }]);
  const g = authority.guardian;
  assert.match((g.authorize({ agentId: "nocap", scope: "external" }) as any).reason, /cap reached \(0\)/);
  assert.deepEqual(g.chargeExternal("mailer"), { ok: true });
  assert.deepEqual(g.chargeExternal("mailer"), { ok: true });
  assert.match((g.chargeExternal("mailer") as any).reason, /cap reached \(2\)/);
  assert.match((g.authorize({ agentId: "mailer", scope: "external" }) as any).reason, /cap reached/);
  assert.equal(g.usage("mailer").external, 2);
  assert.ok(ledger.events("authority").some((e) => e.kind === "cap_exceeded"));
  clock.advance(24 * 3600e3);
  assert.deepEqual(g.authorize({ agentId: "mailer", scope: "external" }), { ok: true });
  assert.equal(g.usage("mailer").external, 0);
});
test("model budget: reserved worst-case, refused over the cap, never partly spent", () => {
  const { authority } = fixture([{ id: "scout", scopes: ["read"], maxModelUnitsPerDay: 1000 }]);
  const g = authority.guardian;
  assert.deepEqual(g.chargeModelUnits("scout", 600), { ok: true });
  assert.match((g.chargeModelUnits("scout", 401) as any).reason, /budget exceeded/);
  assert.equal(g.usage("scout").modelUnits, 600);
  assert.deepEqual(g.chargeModelUnits("scout", 400), { ok: true });
  assert.match((g.chargeModelUnits("scout", 0) as any).reason, /positive integer/);
  authority.registry.suspend("scout", "owner", "x");
  assert.match((g.chargeModelUnits("scout", 1) as any).reason, /suspended/);
});
test("a metered provider refuses before calling the model when the budget is gone", async () => {
  const { authority } = fixture([{ id: "scout", scopes: ["read"], maxModelUnitsPerDay: 1500 }]);
  const inner = scriptedProvider(["one", "two"]);
  const metered = meteredProvider(inner, authority, "scout");
  const req = { system: "s".repeat(400), user: "u".repeat(400), maxTokens: 1000 }; // 200 + 1000 units
  assert.equal(estimateUnits(req), 1200);
  assert.equal(await metered.complete(req), "one");
  await assert.rejects(metered.complete(req), ModelBudgetError);
  assert.equal(inner.requests.length, 1);
});
