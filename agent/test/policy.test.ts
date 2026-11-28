import test from "node:test";
import assert from "node:assert/strict";
import { createToolbox, ToolDeniedError } from "../policy";
import { fixture } from "./authorityFixture";

function setup(maxExternalPerDay = 5) {
  const f = fixture([{ id: "mailer", scopes: ["read", "write-internal", "external"], maxExternalPerDay }]);
  const sent: unknown[] = [];
  const box = createToolbox({ ledger: f.ledger, authority: f.authority, agent: "mailer" });
  box.register({ name: "lookup", scope: "read", async run(x: string) { return x.toUpperCase(); } });
  box.register({ name: "sendEmail", scope: "external", async run(x: { to: string; draftId: string }) { sent.push(x); return "sent"; } });
  box.register({ name: "flaky", scope: "external", async run(_: { n: number }): Promise<void> { throw new Error("smtp down"); } });
  return { ...f, box, sent };
}
const mail = { to: "a@b.co", draftId: "d1" };
const kinds = (f: ReturnType<typeof setup>) => f.ledger.events("run").map((e) => e.kind);

test("a granted read tool runs and is attributed to the agent", async () => {
  const f = setup();
  assert.equal(await f.box.call("run", "lookup", "ok"), "OK");
  assert.deepEqual(f.ledger.events("run").map((e) => [e.kind, e.actor]), [["tool_allowed", "mailer"]]);
});
test("unknown tools, ungranted scopes and suspended agents are denied", async () => {
  const f = setup();
  await assert.rejects(f.box.call("run", "nope", 1), /unknown tool/);
  f.authority.registry.setGrant("mailer", { scopes: ["read"] }, "owner");
  await assert.rejects(f.box.call("run", "sendEmail", mail, "x"), /scope "external" is not granted/);
  f.authority.registry.suspend("mailer", "owner", "x");
  await assert.rejects(f.box.call("run", "lookup", "a"), /suspended/);
  assert.ok(kinds(f).every((k) => k === "tool_denied"));
});
test("an external call without an approval is denied and does nothing", async () => {
  const f = setup();
  await assert.rejects(f.box.call("run", "sendEmail", mail), /approved request/);
  assert.deepEqual(f.sent, []);
});
test("the full flow: request, human approves, runs once, replay is refused", async () => {
  const f = setup();
  const id = f.box.requestApproval("sendEmail", "Reply to a@b.co", mail);
  await assert.rejects(f.box.call("run", "sendEmail", mail, id), /approval is pending/);
  f.authority.approvals.decide(id, { by: "owner", decision: "approved" });
  assert.equal(await f.box.call("run", "sendEmail", mail, id), "sent");
  await assert.rejects(f.box.call("run", "sendEmail", mail, id), /approval is consumed/);
  assert.equal(f.sent.length, 1);
  assert.equal(f.authority.guardian.usage("mailer").external, 1);
});
test("changing the input after approval is refused, and the approval stays usable for the real one", async () => {
  const f = setup();
  const id = f.box.requestApproval("sendEmail", "Reply", mail);
  f.authority.approvals.decide(id, { by: "owner", decision: "approved" });
  await assert.rejects(f.box.call("run", "sendEmail", { ...mail, to: "evil@x.co" }, id), /payload differs/);
  assert.deepEqual(f.sent, []);
  assert.equal(await f.box.call("run", "sendEmail", mail, id), "sent");
});
test("forged, rejected, expired and another agent's approvals are refused", async () => {
  const f = setup();
  await assert.rejects(f.box.call("run", "sendEmail", mail, "forged-id"), /unknown approval/);
  const rej = f.box.requestApproval("sendEmail", "Reply", mail);
  f.authority.approvals.decide(rej, { by: "owner", decision: "rejected" });
  await assert.rejects(f.box.call("run", "sendEmail", mail, rej), /rejected/);
  const exp = f.box.requestApproval("sendEmail", "Reply", mail, 60_000);
  f.authority.approvals.decide(exp, { by: "owner", decision: "approved" });
  f.clock.advance(61_000);
  await assert.rejects(f.box.call("run", "sendEmail", mail, exp), /expired/);
  f.authority.registry.register({ id: "rival", scopes: ["external"], maxExternalPerDay: 5 }, "owner");
  const theirs = f.authority.approvals.request({ agentId: "rival", tool: "sendEmail", summary: "x", payload: mail }).id;
  f.authority.approvals.decide(theirs, { by: "owner", decision: "approved" });
  await assert.rejects(f.box.call("run", "sendEmail", mail, theirs), /different agent/);
  assert.deepEqual(f.sent, []);
});
test("the kill switch refuses external calls and leaves the approval unspent", async () => {
  const f = setup();
  const id = f.box.requestApproval("sendEmail", "Reply", mail);
  f.authority.approvals.decide(id, { by: "owner", decision: "approved" });
  f.authority.guardian.engageKillSwitch("admin1", "stop");
  await assert.rejects(f.box.call("run", "sendEmail", mail, id), /kill switch/);
  assert.equal(f.authority.approvals.get(id)?.status, "approved");
  assert.equal(await f.box.call("run", "lookup", "still reads"), "STILL READS");
  f.authority.guardian.releaseKillSwitch("owner");
  assert.equal(await f.box.call("run", "sendEmail", mail, id), "sent");
});
test("the daily cap refuses before an approval is spent", async () => {
  const f = setup(1);
  const ids = [1, 2].map((n) => f.box.requestApproval("sendEmail", `Reply ${n}`, { ...mail, draftId: `d${n}` }));
  ids.forEach((id) => f.authority.approvals.decide(id, { by: "owner", decision: "approved" }));
  assert.equal(await f.box.call("run", "sendEmail", { ...mail, draftId: "d1" }, ids[0]), "sent");
  await assert.rejects(f.box.call("run", "sendEmail", { ...mail, draftId: "d2" }, ids[1]), /cap reached/);
  assert.equal(f.authority.approvals.get(ids[1])?.status, "approved");
});
test("a tool that fails still spends its approval and is logged", async () => {
  const f = setup();
  const id = f.box.requestApproval("flaky", "Try", { n: 1 });
  f.authority.approvals.decide(id, { by: "owner", decision: "approved" });
  await assert.rejects(f.box.call("run", "flaky", { n: 1 }, id), /smtp down/);
  await assert.rejects(f.box.call("run", "flaky", { n: 1 }, id), /approval is consumed/);
  assert.ok(kinds(f).includes("tool_failed"));
});
test("an agent cannot approve its own request or reach the authority through its toolbox", () => {
  const f = setup();
  const id = f.box.requestApproval("sendEmail", "Reply", mail);
  assert.throws(() => f.authority.approvals.decide(id, { by: "mailer", decision: "approved" }), /not a registered approver/);
  assert.deepEqual(Object.keys(f.box).sort(), ["call", "register", "requestApproval"]);
  assert.throws(() => f.box.register({ name: "lookup", scope: "read", async run() {} }), /already registered/);
});
test("every denial, approval and call is in one intact ledger", async () => {
  const f = setup();
  const id = f.box.requestApproval("sendEmail", "Reply", mail);
  f.authority.approvals.decide(id, { by: "owner", decision: "approved" });
  await f.box.call("run", "sendEmail", mail, id);
  await assert.rejects(f.box.call("run", "sendEmail", mail, id), ToolDeniedError);
  const all = f.ledger.events().map((e) => e.kind);
  for (const k of ["approval_requested", "approval_decided", "approval_consumed", "tool_allowed", "tool_denied"]) assert.ok(all.includes(k as never), k);
  assert.ok(f.ledger.verify().ok);
});
