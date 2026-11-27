# Setup and operating contract

The repository's `docs/ARCHITECTURE.md` defines the story. Fixtures are simulated
customers; HTTP probes and Flagsmith writes are real in the self-host demo.
Node 22 built-ins only. Keep the repository's Docker-runner restrictions.

Environment variables:

| Variable | Purpose |
| --- | --- |
| `FLAGSMITH_API_URL` | Host root, e.g. `http://flagsmith:8000`; no `/api/v1` suffix. |
| `FLAGSMITH_PROJECT` | Project name or ID. |
| `FLAGSMITH_ENVIRONMENT` | Production client SDK key. |
| `FS_ADMIN_KEY` | Local self-host admin API key; never put it in chat or git. |
| `FLAGSMITH_BIN` | CLI binary, default `flagsmith`. Compose mounts `bin/flagsmith`. |
| `DEMO_PUBLIC_URL` | Reachable Ledgerly base URL, default `http://127.0.0.1:3000`. |
| `STATE_DIR` | Writable plans/incident notes, default `state`; compose `/state`. |
| `SCENARIO` | Demo fixture: `default` (fallback), `migrated`, or `noisy`; consumed by seed/reset. |
| `DEMO_FAULT` | Demo server only: `postcheck` fails one healthy control while an incident override is effective; unset by default. |

The helper derives the admin-key variable from the API host (`-` → `__`, `.`
and `:` → `_`) and injects it only into the CLI child environment. CLI calls
use execFile, no shell, `--no-input --json -p … -e …`; every write has `--yes`.
Seed's project/environment bootstrap necessarily omits `-e` until the key exists.
Do not run against a cloud environment for this demo.

# Workflow and approval

Run inventory, then plan. With the supplied fixtures the summary must show
four reproduced failures (an, chi, giang, hoa), eight controls, rule `plan=legacy`,
coverage 4/4 and healthy matches 0/8. Failure means v2 enabled and an HTTP 500;
a successful export requires HTTP 200 and `X-Exporter: v1|v2`. Other HTTP results,
transport failures, missing flags and inconsistent CLI/SDK data stop the workflow.

**The agent MUST stop after producing the plan.** Show rule, all affected
identifiers, controls, snapshot hash and plan file path. Obtain an explicit
human confirmation of this exact proposal before running apply. Never infer
approval from a request to investigate/fix, from a successful plan, or from an
`approvedBy` value invented by the agent. A replacement plan needs new approval.
The helper requires a nonempty approver name but cannot authenticate human intent;
the agent and UI own that gate. Demo POST `/api/apply` accepts `{approvedBy}` only
after this server has produced a pending plan. A plan file changed after being
shown invalidates that pending approval.

Planning reads paginated identities, traits separately, SDK flag states, CLI
evaluation reasons and real probes. A single trait EQUAL rule must cover every
failure and touch no healthy customer. The consistency re-check (CLI eval vs SDK)
evaluates each customer's existing trait with no `--persist`. Proposed membership
is simulated by pure logic on the already-probed inventory. This does not evaluate
an uncreated segment inside Flagsmith. Existing identity overrides stop planning.

## Evidence scenarios (no additional UI)

CSV v2 fails on ledger `schema=v1`, independently of the customer's plan name.
The scenario JSON files contain both physical ledger schema and the list of
traits exposed to Flagsmith; noisy still has physical schemas, but seeds only plan.

| Scenario | Customers | Selected rule / outcome |
| --- | --- | --- |
| `default` | Original 12; 4 schema v1 | `plan=legacy`, 4/4 failures, 0/8 healthy (alphabetical key order). |
| `migrated` | Original 12 + Quan (legacy plan, schema v2, healthy) | `schema=v1`, 4/4 failures, 0/9 healthy; plan=legacy would touch Quan. |
| `noisy` | Same 13, only plan seeded | Exit 4: `STOP: no safe single-trait rule — plan=legacy would touch 1 healthy (quan); ask an operator`. |

When no safe rule exists, the diagnostic chooses candidates covering every
failure, minimizes healthy matches, and breaks ties by alphabetical trait key.
No full-coverage candidate yields an explicit STOP with that reason. Explicit
unsafe `--rule` requests remain BLOCKED exit 3.

Use `SCENARIO=migrated node bin/reset.mjs` (inside the Docker runner) to switch.
Seed also accepts SCENARIO when bootstrapping. Both reconcile demo identities
and traits, then publish `{name}` atomically to `STATE_DIR/scenario.json`.
The server reads that file on every customer/export request; env SCENARIO is
only a fallback before the file exists. POST `/api/scenario` with `{name}` resets
and seeds the selected scenario, invalidates pending approval, and requires no
restart. POST `/api/reset` preserves the persisted selection.

To demonstrate rollback, start the demo server with `DEMO_FAULT=postcheck`, then
plan and explicitly approve/apply as usual. Before override, all controls work.
After the incident segment exists and SDK confirms a rescued schema-v1 customer
has v2 disabled, the first schema-v2 customer (Binh) returns HTTP 500 while the
override is effective. Apply must exit 6 ROLLED_BACK, remove its override and
segment, and restore Binh's successful export. No fault is enabled by default.

Apply checks the inventory hash before writing. It journals a unique owned
segment in the plan before creation, creates a feature-specific segment from a
rules file, resolves its ID with `segment list --include-feature-specific` and disables only that segment at
priority 0. Post-check requires every rescued customer to export with v1, and
every control to keep its previous exporter and enabled state. Any failure after
writing triggers rollback. Incident notes record approver, rule, before/after
counts, segment and an exact rollback command.

# Stop codes and recovery

Never continue through a nonzero exit:

- 2: fix input/environment; no apply.
- 3 BLOCKED: rule intersects healthy users. Show affected identifiers; no write.
- 4 STOP: existing identity override, no safe rule, unavailable/malformed input,
  failed CLI, or incomplete rollback. Operator must inspect before proceeding.
- 5 DRIFT: make a new plan and obtain fresh confirmation; never patch the hash.
- 6 ROLLED_BACK: cleanup completed after apply/post-check failure. Inspect cause;
  do not retry apply automatically.

Rollback uses CLI `flag delete F --segment ID`, then `segment delete ID` (both
confirmed by this binary's help). It only targets the name/ID journaled in the
plan, and is repeatable after completion. If the process dies mid-apply, run
rollback with that plan before doing anything else. An interrupted delete can
require operator inspection: live CLI behavior for deleting a missing override
is not yet integration-tested. Do not guess REST deletion endpoints.

Reset is a demo-only operation: rollback journaled `plan*.json` in STATE_DIR,
remove remaining `incident-*` segments in the configured project, enable the
global flag. This prefix is reserved for this demo. Unrelated identity overrides
are retained and will cause planning to stop. Keep all plans under STATE_DIR so
reset can discover them; manual rollback accepts a plan at any path. Reset does
not erase historical incident notes. Read timestamps to distinguish old notes.
Reset then reconciles scenario traits (removing non-scenario traits on fixture
identities so stale data cannot supply a spurious safe rule), creates missing demo identities, and
deletes only excess identities owned by these fixtures (e.g. Quan on return to
default). Unrelated identities/overrides are preserved. A scenario switch is not
a transaction across Flagsmith writes; if it fails, stop and retry reset after
operator inspection. The selection file updates only after successful seeding.

# HTTP API for M2

- GET `/export?user=X`: SDK-backed CSV/500, unknown fixture user 404, SDK failure 502.
- GET `/api/state`: inventory plus summary, pendingPlan and busy.
- POST `/api/simulate`: `{mode:"only-reporter"|"all-off"}`; read-only current-trait consistency re-check plus pure scope simulation,
  returns customers, stillFailing and healthy customers who lost v2 (`lostV2`).
- POST `/api/plan`: generate plan for An, return plan + approvalRequired.
- POST `/api/plan-broad`: force `plan=pro`; expect HTTP 409, code 3 BLOCKED.
- POST `/api/apply`: `{approvedBy:"Mai"}` after explicit approval of pending plan.
- POST `/api/reset`: demo reset, invalidates pending approval.
- POST `/api/scenario`: `{name:"default"|"migrated"|"noisy"}`; reset and seed scenario.
- GET `/api/customers`: current scenario's physical customer records, including schema.
- GET `/api/incident`: `{incident:null|{name,markdown}}` for latest successful apply.

Mutation routes reject overlapping actions and cross-origin browser writes.
HTTP errors include helper `code` and short `message` (400 usage, 409 guardrails,
503 STOP). Default CLI messages remain short; machine consumers can use `--json`.
API JSON contains the local SDK key; this demo must stay bound to loopback.

# Integration checks still required

Run seed → inventory → plan → explicit approval → apply → export → reset twice
on self-host 2.295.2 / CLI 2.0.0. No integration API calls are made by unit tests.
The helper does not depend on `segment create --json` response shape; it lists
segments afterwards with `--include-feature-specific` (confirmed by CLI help).
Verified 27/11 on self-host: environment defaults report `STATIC` with SDK `identity: null`;
an identity override sets `identity` (eval reason `segment=identity_overrides`). Also verified: SDK flag response, paginated Admin API lists, rules tree,
CLI deletion behavior and segment-deletion cascade. There are no guessed REST
DELETE paths for segment rollback. New scenario cleanup uses `api <path> -X DELETE`
(method syntax confirmed from CLI help), with identity/trait IDs returned by the
paginated Admin API. Claude must verify nested identity and trait DELETE routes
on the live self-host: `/api/v1/environments/<key>/identities/<id>/` and
`.../<id>/traits/<trait-id>/`. Unit fakes validate the intended contract, not
the live route implementation. Re-run all three scenario transitions twice,
including migrated → noisy (schema trait removal), migrated → default (Quan
deletion), and DEMO_FAULT rollback with zero incident segments afterwards.
