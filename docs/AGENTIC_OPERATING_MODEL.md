# Ajentir Ventures: agentic operating model

Status: **proposal v0.1, 28 Nov 2026.** Author of record: Kiprop arap Yego. Drafted with Claude from the repository at `00e4ee3`.

Claim tags: **[ESTABLISHED]** verified in this repository's code or docs. **[CONJECTURE]** a design or business judgement that could be wrong. **[OPEN]** a decision only the owner can make.

## 1. Goal and the one rule that governs everything

Ajentir's daily functions (intake, qualification, mapping, scoring, onboarding, research, marketing, billing, reporting) are performed by AI agents. The human owner supervises through an approval queue instead of operating the system.

**The rule: intelligence must not confer authority.** A model may propose any action. Whether the action is permitted is decided by deterministic code that the model cannot edit, and every action leaves tamper-evident evidence. **[ESTABLISHED]** The repository already has the first two parts of this: `agent/policy.ts` (scoped tools, external tools need a recorded named approval) and `agent/ledger.ts` (hash-chained, append-only). `SELF_HOSTED_DEPLOYMENT.md` also requires that agents run in a separately permissioned process, not in the public web server.

### Autonomy tiers

"Fully autonomous" is achievable for most of the work and unsafe for the rest. The tiers draw that line.

| Tier | Meaning | Examples |
|---|---|---|
| **T0 Autonomous** | Reads, analysis, drafts, and reversible writes to Ajentir's own records. No review needed; all logged. | Triage an inquiry, map a workflow, score an opportunity, draft a reply or research note, build a digest |
| **T1 Autonomous within limits** | Leaves the system, but only from pre-approved templates, to people who asked, under rate and spend caps. Reviewed after the fact. | Acknowledge an inquiry the sender just submitted; send a scheduled reminder in an engagement already approved |
| **T2 Human approves first** | Anything that reaches someone who did not just ask, speaks publicly for Ajentir, or sets money or terms. | Outbound outreach batches, publishing research, sending a quote or invoice, moving an opportunity to Validate |
| **T3 Humans only** | Never delegated. | Committing capital (pipeline stage Incubate / Invest), signing contracts, setting prices and equity terms, regulatory filings, moving money, editing or deleting audit records |

**[CONJECTURE]** An approver who is unreachable must produce *no action*: T2 requests expire after a set time and are never auto-approved.

## 2. Users of the system

Lanes and tracks below are the real inquiry model **[ESTABLISHED]** (`server/validation.ts`, `src/data/memorandum.ts`).

| User | Entry point | What they want | What agents do for them | Success measure |
|---|---|---|---|---|
| **Founder** (lane `founder`: investment, incubation) | Inquiry form | Capital or incubation for an agentic venture | Triage, qualify against the scorecard, request missing evidence, brief the owner | Qualified founder reaches a human decision with evidence attached |
| **SME leader** (lane `training`: governance, workflow, workshop) | Inquiry form | A briefing on AI governance and SME workflows | Schedule, prepare tailored material, follow up, convert to a discovery lead | Briefing delivered; follow-up conversion |
| **Organisation / design partner** (lane `partner`: discovery) | Inquiry form | Their workflows mapped and improved | Onboard, collect workflow descriptions, run the mapper, deliver the report | Time to first report; confirmed time saved |
| **Ecosystem partner** (lane `partner`: model-provider, bank, enterprise) | Inquiry form | Pilots, credits, distribution | Draft intros, track commitments | Signed pilot or credit commitment |
| **Reader** | Research section | Credible, usable thinking | Publish approved research; route interested readers to the matching inquiry preset | Reader-to-inquiry rate |
| **Owner (principal)** | Admin portal, digest | Run the firm without operating it | Daily digest, approval queue, anomaly alerts, kill switch | Decisions per day made on evidence, not chasing |
| **Admin / team member** | Admin portal (`team_members`) | Review and approve in the owner's absence | Same queue, narrower rights | Approval latency |
| **Partner agents** (later) | MCP / A2A endpoints | Call Ajentir capabilities programmatically | Same policy engine; no special trust | **[OPEN]** not before the internal system is stable |

## 3. The agent roster

Each agent has one job, a fixed tool set, and a tier ceiling enforced by `policy.ts`, not by its prompt.

| # | Agent | Trigger | Output | Ceiling | Status |
|---|---|---|---|---|---|
| 1 | **Workflow Mapper** | A workflow description arrives | Step map, bottleneck analysis, scored opportunities | T0 | **Built** (PR #22) |
| 2 | **Intake** | New row in `inquiries` | Triage record (lane check, completeness, spam/injection flag), draft acknowledgement | T0; acknowledgement T1 | Design |
| 3 | **Qualifier** | Intake marks an inquiry worth pursuing | One-page brief: who they are, fit, recommended next step, open questions | T0 | Design |
| 4 | **Engagement** (onboarding) | Org moves to `Access` | Drives an org through `Access → Mapping → Decomposing → Completed`: questionnaires, document requests, runs the Mapper, assembles the report | T1 inside an approved script; first contact T2 | Design |
| 5 | **Venture Scorer** | New or changed opportunity | Scorecard, recommended `pipeline_stage`, list of missing evidence | `Reject` / `Investigate` T0; `Validate` T2; `Incubate` / `Invest` recommendation only (T3) | Design |
| 6 | **Evidence** | Opportunity at `Validate` | Candidate willingness-to-pay evidence with source links, for a human to confirm | T0 | Design |
| 7 | **Research** | Weekly, and on new mapping insights | Draft `research_notes` (`published = 0`), claim-tagged | Draft T0; publish T2 | Design |
| 8 | **Outreach** (marketing) | Weekly target list | Sector target lists from public sources and drafted outreach batches | Drafts T0; every send T2 | Design, gated by section 8 |
| 9 | **Billing** | Engagement approved | Quote and invoice drafts from the owner's rate card; receivables tracking | Drafts T0; send T2; no payment credentials ever | Design |
| 10 | **Operator** (chief of staff) | Daily | Digest, approval queue, anomaly alerts, KPI report, re-map scheduling | T0 | Design |
| — | **Guardian** (not an LLM) | Every tool call | Allow/deny, spend and rate caps, kill switch, ledger append | n/a | **Partly built** (`policy.ts`, `ledger.ts`) |

### End-to-end flows

```
Inbound:   form -> Intake -> Qualifier -> [owner: engage?] -> Engagement
             -> Mapper -> Scorer -> Evidence -> [owner: Validate / Incubate / Invest]

Content:   Research draft -> [owner: publish] -> site -> Reader -> inquiry preset -> Intake

Outbound:  Outreach list + drafts -> [owner: approve batch] -> send -> replies -> Intake

Money:     Engagement approved -> Billing draft -> [owner: send] -> Operator tracks payment
```

Brackets are T2/T3 gates. **[CONJECTURE]** Roughly two human touches per engagement (engage, then stage decision) is the target; the rest is agent work.

## 4. Tools the agents need

Scopes are `read`, `write-internal`, `external` as in `agent/policy.ts`.

| Tool | Scope | Used by | Exists? |
|---|---|---|---|
| Read inquiries, orgs, opportunities, research | read | all | **API exists** **[ESTABLISHED]** (`/api/inquiries`, `/api/discovery/*`, `/api/research`) but is admin-session or bearer-key auth only; agents need their own scoped identities |
| Write triage fields, org status, opportunity scores | write-internal | Intake, Engagement, Scorer | API exists (`PATCH /api/inquiries/:id`, `/api/discovery/*`); needs agent-scoped write permission and field-level limits |
| Draft store (replies, notes, quotes, outreach) | write-internal | most | **Missing** |
| Approval queue (request, approve, reject, expire) | write-internal | Guardian, Operator | **Missing**, plus a panel in the admin portal |
| Event outbox (new inquiry, status change, approval granted) | write-internal | triggers | **Missing** (agents would poll a table; no message broker needed at this scale) |
| Web search / fetch | read | Qualifier, Evidence, Research, Outreach | Available to the agent host |
| Send email | external | Intake (T1), Engagement, Outreach | **Partly**: Resend alerting exists in `server.ts`; needs a verified sender domain, unsubscribe handling and per-recipient caps |
| Calendar read / book | read / external | Training scheduling | Missing |
| Publish research note | external | Research | Admin API exists; needs the approval gate in front of it |
| Mapper, scorecard, constraint analysis | write-internal | Mapper, Scorer | **Built** (`agent/`) |
| Ledger append / verify | write-internal | all | **Built** |
| Spend and rate caps, kill switch | enforcement | Guardian | **Missing** |

Not tools, by design: payment credentials, signing keys, database admin, deletion of ledger records.

**[CONJECTURE]** Exposing these capabilities over MCP, and agent-to-agent delegation over A2A, is a later step. The agent-discovery trust boundary (an agent's self-description is untrusted input) must be designed before either is opened to outsiders.

## 5. Outputs

| Output | Producer | Consumer | Form |
|---|---|---|---|
| Triage record | Intake | Owner, Qualifier | Fields on the inquiry row |
| Qualification brief | Qualifier | Owner | One page |
| Workflow map report | Mapper + Engagement | Client | Structured report (JSON now; a client-facing PDF/HTML view is **[OPEN]**) |
| Scored opportunity | Scorer | Owner | Existing `venture_opportunities` row |
| Evidence pack | Evidence | Owner | Linked sources, unverified until a human confirms |
| Research note draft | Research | Owner, readers | Existing `research_notes` row, unpublished |
| Outreach batch | Outreach | Owner | Approval request with every message visible |
| Quote / invoice draft | Billing | Owner, client | Draft in the draft store |
| Daily digest and weekly KPIs | Operator | Owner | Email and admin panel |
| Audit trail | Guardian | Owner, counsel | Hash-chained ledger, head hash anchored off-host |

## 6. Revenue

No prices are assumed here. **[OPEN]** The owner must set the rate card; the agents can only run it.

| Stream | Who pays | Mechanism | What the agents change |
|---|---|---|---|
| **Workflow Discovery** | Organisation | Fee per workflow mapped, or discounted in exchange for design-partner rights | Cuts delivery cost; the Mapper produces the first draft, a human reviews |
| **Executive Training** | SME leaders or their organisations | Fee per briefing or cohort | Agents handle scheduling, preparation, follow-up |
| **Re-mapping subscription** | Past discovery clients | Recurring fee to re-run mapping as models improve | **[CONJECTURE]** Natural fit with the INSEAD finding that the opportunity space keeps changing; untested with customers |
| **Incubation** | Ventures | Fees and/or equity | Agents prepare evidence and reporting; terms are T3 |
| **Venture Investment** | n/a (Ajentir invests) | Returns on equity | Agents surface and score; returns are slow, not agent-generated revenue, and capital commitment is T3 |
| **Ecosystem partnerships** | Banks, model providers, enterprises | Referral, sponsorship, pooled-credit arrangements | Agents track and report; terms are T3 |

**[CONJECTURE]** Near-term cash comes from Discovery, Training and re-mapping, because they sell labour that agents can mostly perform. Investment and incubation are the reason the engine exists, not its early revenue.

Contribution per engagement: `fee − (model cost + human review hours × hourly value + delivery cost)`. The system should record every term of that for every engagement so the owner sees real unit economics rather than assumed ones.

KPIs the Operator reports weekly: inquiries → qualified → engaged → paid; time to first report; cost per mapped workflow; draft rejection rate by agent; approval latency; revenue per human hour; agent cost versus revenue.

## 7. Autonomy controls

- **Per-agent identity**, a distinct key per agent, so the ledger attributes every action.
- **Scopes enforced in code**, as now in `policy.ts`; `external` is never granted by default.
- **Caps** on messages per day per agent, per-recipient frequency, and model spend per day.
- **Kill switch**: one action halts all external scopes; read and draft continue.
- **Default deny**: unknown tool, unknown scope, expired approval, ledger verification failure all stop the agent.
- **Untrusted inputs**: inquiry text, client descriptions, web pages and agent self-descriptions are data, never instructions. Model output is schema-validated before it touches any record.
- **Evidence integrity**: `has_paid_demand_evidence` is set only by a human; the Mapper cannot emit it (enforced by schema).
- **Off-host anchor**: the ledger head hash must be stored somewhere the agent host cannot write.
- **Evaluation**: a standing adversarial suite (injected inquiry text, forged approvals, replayed requests, tool calls out of scope) must pass before any agent's ceiling is raised.

## 8. Legal and compliance gates

Not legal advice; **[OPEN]** each needs counsel before the relevant agent goes live.

- **Personal data.** Kenya's Data Protection Act 2019 applies to inquiry data. Registration with the Office of the Data Protection Commissioner, a privacy notice on the form, and a lawful basis for processing need confirming. Sending client workflow text to a model provider is a disclosure to a third party, and possibly a cross-border transfer; the form needs a notice and the provider needs suitable terms.
- **Outbound marketing.** Cold email needs a lawful basis, an unsubscribe path and suppression-list handling in each recipient's jurisdiction. Most social platforms prohibit automated messaging outside their official APIs, so the Outreach agent should use email and content, not platform automation.
- **Investment activity.** Soliciting investors or running a pooled fund can be a regulated activity. The `FundISection` content and any agent that discusses capital raising should be reviewed before the Outreach agent touches it. Until then no agent writes about returns, fund terms or investor solicitation.
- **Claims in published research.** Baseline notes are labelled conceptual; agents may not state measured outcomes they cannot source. Claim tags (ESTABLISHED / CONJECTURE / OPEN) are mandatory in drafts.

## 9. Build order

One verified step at a time, ordered by value and by risk.

| Step | Deliverable | Why this order |
|---|---|---|
| 1 | Workflow Mapper | **Done** (PR #22) |
| 2 | **Authority layer**: agent identities and scoped tokens, approval queue, draft store, event outbox, caps and kill switch | Every later agent depends on it; it is also the part that is safe to build before any agent can act |
| 3 | **Intake** agent on the outbox, T0 triage and draft acknowledgements | Smallest agent with real daily value |
| 4 | **Operator**: digest, approval panel in the admin portal | Makes the human side of T2 usable |
| 5 | **Engagement** + report view: first agent-run onboarding with one real design partner | Tests the Mapper on real client text |
| 6 | **Qualifier**, **Scorer**, **Evidence** | Feed the pipeline once there is real flow |
| 7 | **Research** | Marketing asset built from real mapping insight |
| 8 | **Billing** drafts | After the owner sets a rate card |
| 9 | **Outreach** | Last: highest legal exposure, needs the sender domain, consent flow and counsel review |

## 10. Decisions needed from the owner

1. **Rate card** for Discovery, Training and re-mapping, in KES and USD.
2. **First design-partner sector** (the discovery sectors are financial services, agriculture, logistics, healthcare, retail & distribution, professional services, construction).
3. **Approver and fallback.** Who approves when the owner is away? Default proposed: nobody, and requests expire.
4. **Approval channel**: admin portal only, or also email/phone prompts.
5. **Agent host** (the deployment doc requires a separate process; where does it run, and who holds the model key).
6. **Model provider and data terms** for client text.
7. **Sender domain** for email (currently the Resend sandbox sender).
8. **Which of the two databases is authoritative.** Today `data/ajentir.sqlite` (inquiries, discovery, research) and `data/venture-desk.sqlite` (Venture Desk items) are separate; agents need one view.

## Sources and limits

- Repository facts come from `server.ts`, `server/database.ts`, `server/validation.ts`, `server/ventureDeskRouter.ts`, `src/data/memorandum.ts`, `src/data/research.ts`, `src/lib/discovery.ts` and `SELF_HOSTED_DEPLOYMENT.md` at commit `00e4ee3`.
- The INSEAD/HBS paper: Kim, Kim and Koning, *Mapping AI into Production: A Field Experiment on Firm Performance*, INSEAD WP 2026/20/STR.
- The architectural principle (intelligence ≠ authority; identity, delegated authority and execution provenance as separate layers) is taken from the owner's weekly brief. That brief's specific figures and citations (for example the Agent Card study and the Duco token numbers) were **not independently verified here** and are not relied on.
