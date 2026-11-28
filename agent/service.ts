import "dotenv/config";
import path from "node:path";
import { openLedger } from "./ledger";
import { anthropicProvider } from "./model";
import { createAgentApp } from "./http";

const apiKey = process.env.AJENTIR_AGENT_API_KEY?.trim() ?? "";
const modelKey = process.env.ANTHROPIC_API_KEY?.trim() ?? "";
if (!apiKey || apiKey.length < 32) throw new Error("Set AJENTIR_AGENT_API_KEY to a random secret of at least 32 characters");
if (!modelKey) throw new Error("Set ANTHROPIC_API_KEY before starting the agent runtime");

const ledger = openLedger(process.env.AJENTIR_LEDGER_PATH || path.resolve("agent-data", "ledger.sqlite"));
const model = anthropicProvider({
  apiKey: modelKey,
  model: process.env.AJENTIR_AGENT_MODEL || "claude-sonnet-5-5",
});
const app = createAgentApp({ apiKey, model, ledger });
const port = Number(process.env.AGENT_PORT) || 3100;
const server = app.listen(port, "0.0.0.0", () => {
  console.log(`Ajentir agent runtime listening on 0.0.0.0:${port}`);
});

const shutdown = () => server.close(() => {
  ledger.close();
  process.exit(0);
});
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
