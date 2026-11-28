# Ajentir agent service

A separate, separately permissioned process. It is **not** part of the public web server (`server.ts`) and must not be imported by it: the web process holds no model credential and runs no agent. See "Existing limitations" in `SELF_HOSTED_DEPLOYMENT.md`.

## Design

- **Untrusted model output.** `workflowMap.ts` validates every reply against a strict schema. Failures are fed back once; after `maxAttempts` the run fails. Demand evidence is not in the schema: only a human can evidence willingness to pay.
- **Deterministic analysis.** `constraints.ts` computes the binding constraint, the next constraint it exposes, and automation that buys no throughput. The model supplies per-step estimates; code does the arithmetic. Assumption (CONJECTURE): a serial line, no queues or parallel branches.
- **Authority layer** (`authority/`). Who may act and who may decide are separate, and agents get only the toolbox, never the authority:
  - `approvers.ts`: the humans (owner, admin). The first is an owner added by whoever holds the database file; every later one needs an owner. An id is an approver or an agent, never both.
  - `registry.ts`: agent identities and grants (scopes, daily external cap, daily model budget). Caps default to **zero**. Only an owner registers or changes a grant; any approver may suspend.
  - `approvals.ts`: the T2 queue. An approval names one agent, one tool and the digest of the exact input; it is single-use and expires. It is never auto-approved.
  - `drafts.ts`: immutable drafts. A revision is a new draft, so an approval can bind to a digest of text a human saw.
  - `guardian.ts`: identity, grant, kill switch (stops external action; reading and drafting continue; any approver engages, only an owner releases) and daily caps.
- **Capability policy.** `policy.ts` is the toolbox. Every call passes the guardian. An `external` call must present an approval for this agent, this tool and exactly this input. A tool that fails still spends its approval.
- **Model budget.** `meteredModel.ts` reserves worst-case tokens before every model call and refuses when the day's allowance is gone.
- **Tamper-evident ledger.** `ledger.ts` is an append-only, hash-chained SQLite log. It stores digests of prompts and replies, not client text. It is tamper-evident, not tamper-proof: anchor the head hash somewhere the writer cannot reach.

## Run

```sh
ANTHROPIC_API_KEY=... npx tsx agent/cli.ts --org "Acme Ltd" --file workflow.txt --out report.json
npm run test:agent
```

Optional: `AJENTIR_AGENT_MODEL` (default `claude-sonnet-5-5`), `AJENTIR_LEDGER_PATH` (default `agent-data/ledger.sqlite`), `AJENTIR_AUTHORITY_PATH` (default `agent-data/authority.sqlite`), `AJENTIR_OWNER_ID` (default `owner`), `AJENTIR_AGENT_DAILY_MODEL_UNITS` (default 200000).

The first run bootstraps the owner and registers the mapper with `read` and `write-internal` only. It never alters an existing grant. The authority database is the root of trust: whoever can write it can grant anything, so keep it on a host the agents' code cannot write to except through the toolbox.

## Not yet built

The event outbox (agents reacting to new inquiries) arrives with the Intake agent, where it can be tested against a real trigger. The authority is not yet exposed to an admin screen: approvals are decided in code until the Operator step adds the queue panel.

## Not yet verified

The Anthropic provider is tested against a fake `fetch` for the documented request shape. It has not been completed against the live API: a dummy key reaches Anthropic and gets HTTP 401, so a real key is all a live run needs.

Two layers each refuse a replayed approval (the status check and the `WHERE status = 'approved'` guard on the update). Tests cannot tell them apart, so the second layer, which matters only if two processes ever share this database file, is not independently tested.
