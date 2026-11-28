import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./authorityFixture";

const setup = () => {
  const f = fixture([{ id: "mailer", scopes: ["external", "write-internal"], maxExternalPerDay: 5 }, { id: "scout", scopes: ["read"] }]);
  const payload = { to: "a@b.co", draftId: "d1", sha: "abc" };
  const ask = (over: Record<string, unknown> = {}) => f.authority.approvals.request({ agentId: "mailer", tool: "sendEmail", summary: "Reply to a@b.co", payload, ...over } as any);
  return { ...f, payload, ask };
};

test("only active agents holding the external scope can ask; inputs are bounded", () => {
  const { authority, ask } = setup();
  assert.throws(() => authority.approvals.request({ agentId: "scout", tool: "t", summary: "s", payload: {} }), /no external scope/);
  assert.throws(() => authority.approvals.request({ agentId: "ghost", tool: "t", summary: "s", payload: {} }), /not active/);
  assert.throws(() => ask({ summary: "  " }), /summary/);
  assert.throws(() => ask({ ttlMs: 1000 }), /ttl/);
  assert.throws(() => ask({ ttlMs: 8 * 24 * 3600e3 }), /ttl/);
  authority.registry.suspend("mailer", "owner", "x");
  assert.throws(() => ask(), /not active/);
});
test("approving needs a registered human; an agent id cannot decide, and nothing is auto-approved", () => {
  const { authority, ask } = setup();
  const r = ask();
  assert.equal(r.status, "pending");
  assert.throws(() => authority.approvals.decide(r.id, { by: "mailer", decision: "approved" }), /not a registered approver/);
  assert.throws(() => authority.approvals.decide(r.id, { by: "stranger", decision: "approved" }), /not a registered approver/);
  assert.equal(authority.approvals.get(r.id)?.status, "pending");
  const d = authority.approvals.decide(r.id, { by: "admin1", decision: "approved", note: "ok" });
  assert.deepEqual([d.status, d.decidedBy], ["approved", "admin1"]);
  assert.throws(() => authority.approvals.decide(r.id, { by: "owner", decision: "rejected" }), /already approved/);
});
test("a request that outlives its window can no longer be approved", () => {
  const { authority, ask, clock } = setup();
  const r = ask({ ttlMs: 60_000 });
  clock.advance(61_000);
  assert.throws(() => authority.approvals.decide(r.id, { by: "owner", decision: "approved" }), /expired/);
  assert.equal(authority.approvals.get(r.id)?.status, "expired");
});
test("an approval is spent once, only for the exact agent, tool and payload", () => {
  const { authority, ask, payload } = setup();
  const r = ask();
  const use = (over: Record<string, unknown> = {}) => authority.approvals.consume({ id: r.id, agentId: "mailer", tool: "sendEmail", payload, ...over } as any);
  assert.deepEqual(use(), { ok: false, reason: "approval is pending" });
  authority.approvals.decide(r.id, { by: "owner", decision: "approved" });
  assert.match((use({ payload: { ...payload, to: "evil@x.co" } }) as any).reason, /payload differs/);
  assert.match((use({ tool: "wireMoney" }) as any).reason, /different tool/);
  assert.match((use({ agentId: "scout" }) as any).reason, /different agent/);
  assert.match((authority.approvals.consume({ id: "nope", agentId: "mailer", tool: "sendEmail", payload }) as any).reason, /unknown approval/);
  assert.deepEqual(use({ payload: { sha: "abc", draftId: "d1", to: "a@b.co" } }), { ok: true }); // key order is irrelevant
  assert.deepEqual(use(), { ok: false, reason: "approval is consumed" }); // replay
});
test("rejected and expired approvals cannot be spent", () => {
  const { authority, ask, payload, clock } = setup();
  const rej = ask();
  authority.approvals.decide(rej.id, { by: "owner", decision: "rejected", note: "no" });
  assert.match((authority.approvals.consume({ id: rej.id, agentId: "mailer", tool: "sendEmail", payload }) as any).reason, /rejected/);
  const exp = ask({ ttlMs: 60_000 });
  authority.approvals.decide(exp.id, { by: "owner", decision: "approved" });
  clock.advance(61_000);
  assert.match((authority.approvals.consume({ id: exp.id, agentId: "mailer", tool: "sendEmail", payload }) as any).reason, /expired/);
  assert.equal(authority.approvals.get(exp.id)?.status, "expired");
});
test("the queue lists only live pending requests; sweep marks the rest expired", () => {
  const { authority, ask, clock, ledger } = setup();
  const a = ask({ ttlMs: 60_000 });
  const b = ask({ ttlMs: 3600_000 });
  const c = ask();
  authority.approvals.decide(c.id, { by: "owner", decision: "approved" });
  assert.deepEqual(authority.approvals.pending().map((x) => x.id).sort(), [a.id, b.id].sort());
  clock.advance(120_000);
  assert.deepEqual(authority.approvals.pending().map((x) => x.id), [b.id]);
  assert.equal(authority.approvals.sweepExpired(), 1);
  assert.equal(authority.approvals.sweepExpired(), 0);
  assert.ok(ledger.events("authority").some((e) => e.kind === "approval_expired"));
});
