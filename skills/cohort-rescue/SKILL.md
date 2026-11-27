---
name: cohort-rescue
description: Find a reproduced failing customer cohort after a Flagsmith feature rollout, propose a safe single-trait rule, and apply a scoped rescue only after explicit human approval. Use when a support ticket reports CSV export failures in Ledgerly and healthy customers must retain CSV v2. Includes drift detection, post-checks, incident notes and rollback.
---

# Cohort Rescue

Run the helper from the repository root. Use Node 22 inside the project's Docker
runner. No npm install is needed. See [runbook](references/runbook.md) for setup,
CLI details and recovery. Require a configured project, Production SDK key,
self-host admin key and reachable Ledgerly export endpoint.

1. Reproduce: run `inventory --flag csv_export_v2`. Read the short summary.
2. Plan: run `plan --flag csv_export_v2 --report an --out "$STATE_DIR/plan.json"`.
   The helper finds an equality rule, checks its scope with pure logic over the
   probed inventory, then performs a consistency re-check (CLI eval vs SDK)
   using existing traits without persisting them. It does not simulate an
   uncreated segment in Flagsmith.
3. **APPROVAL GATE — STOP AFTER PLAN.** Print the rule, affected identifiers,
   number of failures covered, healthy controls touched (must be zero), and plan
   path. Ask the user to explicitly confirm this exact plan. Do not run apply
   in the same autonomous sequence. A generated plan, a task asking for a fix,
   or an approver name supplied by the agent is not human approval.
4. Only after explicit confirmation: run `apply --plan "$STATE_DIR/plan.json"
   --approved-by '<human name>'`. A new or changed plan requires fresh approval.
5. Report the result and incident note. Use `rollback --plan "$STATE_DIR/plan.json"`
   when rollback is requested. Never create ad hoc overrides to bypass a stop.

All subcommands use `node skills/cohort-rescue/scripts/rescue.mjs <subcommand>`.
In Codex, put the whole command inside the authorized `drun.sh` invocation.

| Exit | Required action |
| --- | --- |
| 0 | Continue to the next workflow step, respecting the approval gate. |
| 2 | Fix arguments/configuration; do not apply. |
| 3 BLOCKED | Explain which healthy users the rule touches; do not write. |
| 4 STOP | Stop and ask an operator to inspect overrides/state/CLI/probes. |
| 5 DRIFT | Regenerate the plan, summarize changes, obtain fresh approval. |
| 6 ROLLED_BACK | Explain the failed apply/post-check and automatic cleanup; stop. |

Keep token use low: default output is at most eight lines. Do not dump raw
inventory/plan JSON into chat. Use `--json` only for programmatic inspection;
summarize cohort coverage, controls, drift and outcome. Read the runbook only
when the short workflow is insufficient.

The rule is inferred from observed traits, not a fixed `plan` key. Demo scenarios:
`default` selects `plan=legacy`; `migrated` selects `schema=v1` because healthy
Quan also has the legacy plan; `noisy` omits the schema trait and must STOP,
naming the best full-coverage candidate and healthy customers it would touch.
Do not broaden the rule or invent traits to bypass this STOP.
