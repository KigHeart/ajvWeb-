import express, { type Request, type Response } from "express";
import crypto from "node:crypto";
import type { Ledger } from "./ledger";
import type { ModelProvider } from "./model";
import { AGENT_NAME, runWorkflowMapper } from "./workflowMapper";
import { assessIntake, type IntakeRequest } from "./intake";

export interface AgentServiceDependencies {
  apiKey: string;
  model: ModelProvider;
  ledger: Ledger;
}

function safeEqual(candidate: string, expected: string): boolean {
  const a = crypto.createHash("sha256").update(candidate).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function bearer(req: Request): string {
  const header = req.header("authorization") ?? "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

export function createAgentApp({ apiKey, model, ledger }: AgentServiceDependencies) {
  if (apiKey.trim().length < 32) throw new Error("AJENTIR_AGENT_API_KEY must contain at least 32 characters");
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "16kb", strict: true }));
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });

  app.get("/health", (_req, res) => {
    const check = ledger.verify();
    res.status(check.ok ? 200 : 503).json({
      ok: check.ok,
      service: "ajentir-agent-runtime",
      agent: AGENT_NAME,
      ledger: { verified: check.ok, events: check.events, head: check.head },
    });
  });

  app.post("/v1/workflow-maps", async (req: Request, res: Response) => {
    if (!safeEqual(bearer(req), apiKey)) {
      res.status(401).json({ ok: false, error: "Agent service authentication required" });
      return;
    }
    const body = req.body as Record<string, unknown> | null;
    const organisation = typeof body?.organisation === "string" ? body.organisation.trim() : "";
    const workflowDescription = typeof body?.workflowDescription === "string" ? body.workflowDescription.trim() : "";
    if (!organisation || organisation.length > 140 || workflowDescription.length < 20 || workflowDescription.length > 10_000) {
      res.status(400).json({ ok: false, error: "Provide an organisation (1–140 characters) and workflow description (20–10000 characters)" });
      return;
    }
    try {
      const report = await runWorkflowMapper({ model, ledger }, { organisation, workflowDescription });
      res.status(201).json({ ok: true, report });
    } catch (error) {
      // Do not return provider messages, prompts, or client content to callers.
      const message = error instanceof Error && /at least 20 characters/.test(error.message)
        ? error.message
        : "Workflow mapping failed; inspect the run ledger using the service operator account";
      res.status(422).json({ ok: false, error: message });
    }
  });


  app.post("/v1/intake-assessments", async (req: Request, res: Response) => {
    if (!safeEqual(bearer(req), apiKey)) {
      res.status(401).json({ ok: false, error: "Agent service authentication required" });
      return;
    }
    const body = req.body as Record<string, unknown> | null;
    const lane = body?.lane;
    const inquiryId = typeof body?.inquiryId === "string" ? body.inquiryId.trim() : "";
    const subTrack = typeof body?.subTrack === "string" ? body.subTrack.trim() : "";
    const organisation = typeof body?.organisation === "string" ? body.organisation.trim() : "";
    const website = typeof body?.website === "string" ? body.website.trim() : "";
    const teamSize = typeof body?.teamSize === "string" ? body.teamSize.trim() : "";
    const message = typeof body?.message === "string" ? body.message.trim() : "";
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(inquiryId) ||
        (lane !== "founder" && lane !== "training" && lane !== "partner") ||
        !subTrack || subTrack.length > 40 || organisation.length > 140 ||
        website.length > 300 || teamSize.length > 40 || message.length > 2000) {
      res.status(400).json({ ok: false, error: "Invalid intake assessment payload" });
      return;
    }
    try {
      const assessment = await assessIntake(
        { model, ledger },
        { inquiryId, lane, subTrack, organisation, website, teamSize, message } satisfies IntakeRequest,
      );
      res.status(201).json({ ok: true, assessment });
    } catch {
      res.status(422).json({ ok: false, error: "Intake assessment failed schema validation or model execution" });
    }
  });
  return app;
}
