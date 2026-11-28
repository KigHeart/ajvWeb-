import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./authorityFixture";

const setup = () => fixture([{ id: "writer", scopes: ["write-internal"] }, { id: "reader", scopes: ["read"] }, { id: "other", scopes: ["write-internal"] }]);
const base = { agentId: "writer", kind: "reply", subject: "Re: your inquiry", body: "Thanks, we will be in touch." } as const;

test("drafts need an active agent with write-internal and valid sizes", () => {
  const { authority } = setup();
  assert.throws(() => authority.drafts.create({ ...base, agentId: "reader" }), /cannot write drafts/);
  assert.throws(() => authority.drafts.create({ ...base, agentId: "ghost" }), /not active/);
  assert.throws(() => authority.drafts.create({ ...base, subject: " " }), /subject/);
  assert.throws(() => authority.drafts.create({ ...base, body: "x".repeat(20_001) }), /body/);
  assert.throws(() => authority.drafts.create({ ...base, kind: "memo" as never }), /kind/);
  const d = authority.drafts.create(base);
  assert.equal(d.agentId, "writer");
  assert.match(d.contentSha256, /^[0-9a-f]{64}$/);
});
test("a digest covers kind, subject and body, and ignores surrounding whitespace", () => {
  const { authority } = setup();
  const a = authority.drafts.create(base);
  const b = authority.drafts.create({ ...base, body: `  ${base.body}\n` });
  const c = authority.drafts.create({ ...base, subject: "Re: another" });
  const d = authority.drafts.create({ ...base, kind: "report" });
  assert.equal(a.contentSha256, b.contentSha256);
  assert.equal(new Set([a, c, d].map((x) => x.contentSha256)).size, 3);
});
test("drafts are immutable at the database; a revision is a new draft naming what it supersedes", () => {
  const { authority } = setup();
  const v1 = authority.drafts.create(base);
  assert.throws(() => authority.unsafeDatabase.prepare("UPDATE drafts SET body = 'changed' WHERE id = ?").run(v1.id), /immutable/);
  assert.throws(() => authority.unsafeDatabase.prepare("DELETE FROM drafts WHERE id = ?").run(v1.id), /immutable/);
  const v2 = authority.drafts.create({ ...base, body: "Revised.", supersedes: v1.id });
  assert.equal(v2.supersedes, v1.id);
  assert.equal(authority.drafts.get(v1.id)?.body, base.body);
});
test("supersession cannot cross agents or kinds, or name a missing draft", () => {
  const { authority } = setup();
  const v1 = authority.drafts.create(base);
  assert.throws(() => authority.drafts.create({ ...base, agentId: "other", supersedes: v1.id }), /same agent/);
  assert.throws(() => authority.drafts.create({ ...base, kind: "report", supersedes: v1.id }), /same agent/);
  assert.throws(() => authority.drafts.create({ ...base, supersedes: "nope" }), /does not exist/);
});
test("listing is newest first and per agent; creation is audited", () => {
  const { authority, ledger, clock } = setup();
  const a = authority.drafts.create(base);
  clock.advance(1000);
  const b = authority.drafts.create({ ...base, subject: "second" });
  authority.drafts.create({ ...base, agentId: "other" });
  assert.deepEqual(authority.drafts.listByAgent("writer").map((d) => d.id), [b.id, a.id]);
  assert.equal(ledger.events("authority").filter((e) => e.kind === "draft_created").length, 3);
});
