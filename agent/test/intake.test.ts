import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createAgentApp } from "../http";
import { openLedger } from "../ledger";
import { scriptedProvider } from "../model";

const key = "intake-service-test-key-with-more-than-32-characters";
const assessment = JSON.stringify({
  leadType: "workflow-discovery",
  fit: "strong",
  fitScore: 82,
  priority: "normal",
  summary: "The organisation describes a repeatable operational workflow suitable for discovery.",
  qualificationReasons: ["A concrete workflow is described", "The request aligns with discovery services"],
  missingInformation: ["Current monthly transaction volume"],
  recommendedNextStep: "Ask for a short discovery call and baseline process metrics."
});
const ledger = openLedger(":memory:");
const app = createAgentApp({ apiKey: key, model: scriptedProvider([assessment]), ledger });
let server: ReturnType<typeof app.listen>;
let origin = "";

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("test server did not bind");
  origin = `http://127.0.0.1:${address.port}`;
});
after(() => { server.close(); ledger.close(); });

test("intake assessment requires authentication", async () => {
  const response = await fetch(`${origin}/v1/intake-assessments`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ inquiryId: "inquiry-1", lane: "partner", subTrack: "discovery" })
  });
  assert.equal(response.status, 401);
});

test("intake assessment validates and returns a human-review result", async () => {
  const response = await fetch(`${origin}/v1/intake-assessments`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      inquiryId: "inquiry-1", lane: "partner", subTrack: "discovery",
      organisation: "Acme Ltd", website: "", teamSize: "",
      message: "We need help mapping our order fulfilment workflow."
    })
  });
  assert.equal(response.status, 201);
  const body = await response.json() as { ok: boolean; assessment: { fitScore: number; requiresHumanReview: boolean; ledgerHead: string } };
  assert.equal(body.ok, true);
  assert.equal(body.assessment.fitScore, 82);
  assert.equal(body.assessment.requiresHumanReview, true);
  assert.match(body.assessment.ledgerHead, /^[a-f0-9]{64}$/);
  assert.equal(ledger.verify().ok, true);
});
