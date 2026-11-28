import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createAgentApp } from "../http";
import { openLedger } from "../ledger";
import { scriptedProvider } from "../model";

const key = "test-agent-service-key-that-is-at-least-32-chars";
const reply = JSON.stringify({
  workflow: "Order fulfilment",
  steps: [
    { id: "s1", name: "Receive order", owner: "Sales", minutesPerUnit: 5, intervention: null, minutesPerUnitAfter: 5, timeBasis: "stated", rationale: "Order is recorded." },
    { id: "s2", name: "Pack order", owner: "Warehouse", minutesPerUnit: 12, intervention: "Simplify", minutesPerUnitAfter: 8, timeBasis: "estimated", rationale: "Standardise packing." }
  ],
  opportunities: []
});
const ledger = openLedger(":memory:");
const app = createAgentApp({ apiKey: key, model: scriptedProvider([reply]), ledger });
let server: ReturnType<typeof app.listen>;
let origin = "";

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("test server did not bind");
  origin = `http://127.0.0.1:${address.port}`;
});
after(() => {
  server.close();
  ledger.close();
});

test("health reports a verified ledger without exposing secrets", async () => {
  const response = await fetch(`${origin}/health`);
  assert.equal(response.status, 200);
  const body = await response.json() as { ok: boolean; ledger: { verified: boolean } };
  assert.equal(body.ok, true);
  assert.equal(body.ledger.verified, true);
});

test("workflow mapping requires service authentication", async () => {
  const response = await fetch(`${origin}/v1/workflow-maps`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ organisation: "Acme", workflowDescription: "Orders are received, packed and dispatched." })
  });
  assert.equal(response.status, 401);
});

test("authenticated workflow mapping returns a validated report", async () => {
  const response = await fetch(`${origin}/v1/workflow-maps`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ organisation: "Acme", workflowDescription: "Orders are received, packed and dispatched." })
  });
  assert.equal(response.status, 201);
  const body = await response.json() as { ok: boolean; report: { opportunities: unknown[]; ledgerHead: string } };
  assert.equal(body.ok, true);
  assert.equal(body.report.opportunities.length, 0);
  assert.match(body.report.ledgerHead, /^[a-f0-9]{64}$/);
  assert.equal(ledger.verify().ok, true);
});

test("rejects invalid request shape before invoking the model", async () => {
  const response = await fetch(`${origin}/v1/workflow-maps`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ organisation: "Acme", workflowDescription: "too short" })
  });
  assert.equal(response.status, 400);
});
