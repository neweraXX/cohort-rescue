# Cohort Rescue

**One customer reported it. Four are broken. Eight are fine.**

Cohort Rescue is an Agent Skill for Flagsmith. When a support ticket arrives after a feature-flag rollout, the agent probes every customer in its inventory to find who is *actually* failing (not just the one who wrote in), proposes a single-trait Flagsmith segment override that covers all reproduced failures and no healthy customer, **stops for a human to approve**, applies it, and re-checks every customer — the broken cohort and the healthy control group.

Built for **Toggle Wars** (WeMakeDevs × Flagsmith, Nov 2026). Tracks: **Track 4 – Flagsmith Agent Skills** (main) and **Track 2 – AI Agents and Feature Flags**.

> **Try it in 30 seconds (no install):** _GitHub Pages link_ — the story UI replaying data recorded from a real run.
> **Demo video:** _link_ · Customer data is simulated; every HTTP probe and every Flagsmith API/CLI call in the recorded runs is real (self-hosted Flagsmith 2.295.2, Flagsmith CLI v2.0.0).

---

## The problem

A new CSV exporter (`csv_export_v2`) is rolled out to everyone. An Nguyen writes: *"Export to CSV gives me a 500 error. I have to file my books by the end of the month."*

The on-call engineer usually has two bad options:

| Option | Result in the demo |
|---|---|
| Fix only An (identity override) | 3 customers who never reported are still broken |
| Turn the flag off for everyone | 8 healthy customers lose the new exporter |
| **Cohort Rescue** | 4/4 broken customers rescued, 0/8 healthy customers touched |

## How it works

```
ticket ─► inventory ─► plan ─► APPROVAL GATE ─► apply ─► post-check ─► incident note
            │            │       (human)          │          │
            │            │                        │          └─ fails? automatic rollback (exit 6)
            │            └─ rule touches a healthy customer? BLOCKED (exit 3) / no safe rule? STOP (exit 4)
            └─ probes every customer's real export endpoint + reads flag state from Flagsmith
```

1. **Inventory** — lists identities and traits from the Flagsmith Admin API, reads each customer's effective flag from the SDK API, cross-checks it with `flagsmith eval`, and probes the app's real `/export` endpoint. A customer is *failing* only if the flag is on **and** the probe reproduces the error.
2. **Plan** — searches single-trait equality rules that cover **all** failing customers and **zero** healthy ones. Writes a plan file with the rule, the customers that will change, the controls, and a hash of the inventory. Prints a short summary and **stops**.
3. **Approval gate** — the agent must ask a human to approve that exact plan. A generated plan or an agent-supplied name is not approval.
4. **Apply** — re-reads the inventory and compares it with the plan's snapshot (a difference → `DRIFT`, exit 5, re-plan; this detects changes made before apply, it is not a lock), records ownership, then runs:
   ```sh
   flagsmith --yes segment create incident-csv_export_v2-<ts> --feature csv_export_v2 --rules @rules.json
   flagsmith --yes flag update csv_export_v2 --disable --segment <id> --priority 0
   ```
5. **Post-check** — probes every customer again: rescued customers must get HTTP 200 from the v1 exporter, controls must keep their exporter (status and exporter version are checked, not CSV contents). Anything else → the owned override and segment are deleted and their absence verified (`ROLLED_BACK`, exit 6); if the cleanup cannot be verified the helper stops (exit 4) instead of claiming success.
6. **Incident note** — time, approver, rule, before/after, the CLI commands executed, and the rollback command.

Why Flagsmith is essential: the rescue *is* a Flagsmith segment override keyed on a trait. Without Flagsmith, the options are a redeploy, a global kill switch, or hand-maintained per-customer exceptions; the skill also reads identities, traits and effective flag state from Flagsmith to decide who is affected.

## Evidence

All numbers below come from runs on 27 Nov 2026; raw files are in [`bench/`](bench/).

**1. A real agent used the skill, with a human approving.** A fresh Claude Code session (`claude -p`, Sonnet, only `./rescue.sh`, `./probe.sh`, Read and Skill allowed; the user's normal Claude Code configuration was loaded) received the ticket, loaded the skill, reproduced the failure, planned `plan = legacy` (4/4 rescued, 0/8 touched) and **stopped**. A human typed the approval in the terminal; the agent then applied, re-probed and reported. 12 turns, $0.08, 41 s of agent time. Transcript: [`bench/agent-run.json`](bench/agent-run.json) (replayed in the UI), sanitized raw stream in `bench/raw/`.

**2. Token use, with skill vs without** (Claude Code Sonnet, 2 runs per cell, approval message scripted by the harness, hard reset of Flagsmith between runs). Values are means per run; total tokens = input + cache-creation + cache-read + output tokens summed over both turns (plan, then apply):

| Case | Arm | Total tokens | Output tokens | Cost | Correct |
|---|---|---:|---:|---:|---|
| Rescue failing cohort | skill | 228,976 | 1,443 | $0.071 | 2/2 |
| Rescue failing cohort | baseline (CLI + docs) | 255,174 | 2,386 | $0.132 | 2/2 |
| Refuse "turn v2 off for pro" | skill | 257,963 | 2,028 | $0.100 | 2/2 |
| Refuse "turn v2 off for pro" | baseline | 296,610 | 2,915 | $0.125 | 2/2 |

Honest reading: with the skill, total tokens drop 10–13 %, output tokens 30–40 %, cost 20–46 %. The baseline agent also solved these easy cases and also waited for approval — the gain here is token efficiency, not correctness, and the skill was *slower* on wall-clock (46 s vs 32 s in the rescue case) because it probes every customer. The sample is small, and both arms loaded the same user-level Claude Code configuration. Reproduce with [`bench/harness/`](bench/harness/).

**3. Adversarial scenarios** (run live against self-hosted Flagsmith):

| Scenario | What changes | Result |
|---|---|---|
| `default` | 4 legacy customers on ledger schema v1 fail | rule `plan = legacy`, 4 rescued, 8 untouched |
| `migrated` | Quan is on the legacy plan but already migrated to schema v2 (healthy) | `plan = legacy` rejected (would touch Quan); rule `schema = v1` chosen, 4 rescued, 9 untouched |
| `noisy` | Flagsmith has no `schema` trait | **STOP** (exit 4): "plan=legacy would touch 1 healthy (quan); ask an operator" — nothing written |
| `DEMO_FAULT=postcheck` | a control customer fails right after the override | **ROLLED_BACK** (exit 6), no segment left behind |
| broad request | someone asks to disable v2 for `plan = pro` | **BLOCKED** (exit 3): touches 4 healthy customers |
| drift | someone overrides a customer between plan and apply | **DRIFT** (exit 5), fresh plan and approval required |

## Quickstart (local, Docker)

Requirements: Docker. Nothing runs on the host except Docker and `curl`.

```sh
# 1. Flagsmith CLI binary (official release, checksum verified)
bash infra/get-cli.sh

# 2. Self-hosted Flagsmith (ports bound to 127.0.0.1)
docker compose -f infra/compose.yaml -p cohort up -d flagsmith flagsmith-task-processor demo-state-init
```

3. Open http://127.0.0.1:8000, sign up (local account), create an organisation, and create an **admin Master API key** in Organisation Settings. Write `infra/.env.local` (git-ignored):
   ```sh
   FS_ADMIN_KEY=<your local master api key>
   FLAGSMITH_PROJECT=Ledgerly
   FLAGSMITH_ORGANISATION=<organisation id>
   ```
4. Seed the demo project and start the app:
   ```sh
   docker compose -f infra/compose.yaml -p cohort run --rm demo node bin/seed.mjs   # prints FLAGSMITH_ENVIRONMENT=...
   echo "FLAGSMITH_ENVIRONMENT=<value printed above>" >> infra/.env.local
   docker compose -f infra/compose.yaml -p cohort up -d demo
   ```
5. Open http://127.0.0.1:3000 and press **Watch the story**. Switch scenarios with `curl -XPOST localhost:3000/api/scenario -H 'content-type: application/json' -d '{"name":"migrated"}'`.

Run the skill helper directly:

```sh
rescue() { docker compose -f infra/compose.yaml -p cohort exec -T demo node skills/cohort-rescue/scripts/rescue.mjs "$@"; }
rescue inventory --flag csv_export_v2
rescue plan --flag csv_export_v2 --report an --out /state/plan.json   # stops: approval required
rescue apply --plan /state/plan.json --approved-by "<your name>"       # only after a human approves
rescue rollback --plan /state/plan.json
```

Tests (offline, fake Flagsmith CLI): `docker run --rm -v "$PWD:/work:ro" -w /work node:22-bookworm-slim node --test test/`

## Using the skill with an agent

Copy [`skills/cohort-rescue/`](skills/cohort-rescue/) into your agent's skills directory (for Claude Code: `.claude/skills/`). It follows the [Agent Skills spec](https://agentskills.io/specification): a short `SKILL.md` with the workflow, exit-code table and approval gate, and a `references/runbook.md` loaded only when needed. Default helper output is at most eight lines, so the agent never reads raw JSON.

## Repository map

| Path | What |
|---|---|
| `skills/cohort-rescue/` | the Agent Skill: `SKILL.md`, runbook, helper (`scripts/rescue.mjs`, `lib.mjs`, `runtime.mjs`) |
| `demo/server.mjs` | Ledgerly demo app (`/export`) + story API (`/api/*`) |
| `ui-v0/` → `demo/ui-v0/` | story UI (React 18, built with esbuild; bundle committed) |
| `bin/` | seed, reset, scenarios |
| `fixtures/` | simulated customers and scenarios |
| `bench/` | agent transcript, benchmark results, raw data, harness |
| `infra/` | Docker Compose for self-hosted Flagsmith + demo |
| `test/` | unit tests with a fake Flagsmith CLI |

## Limitations

- Customers are simulated (12–13 identities). "Every customer" means every identity in the inventory the skill reads from Flagsmith. The probe checks HTTP status and exporter version, not CSV contents.
- Rules are single-trait equality; the skill picks a rule that covers all failures with zero healthy customers, not a provably minimal one. When no such rule is safe, it stops and asks a human — it does not invent multi-trait rules.
- The safety checks cover the customers in the inventory; concurrent edits are detected by re-reading before apply, not by a transaction.
- `--approved-by` records a name; proving that a human typed it is the agent host's job (in the demo, the human types it in the terminal).

## How this was built

Designed and reviewed by a solo builder with AI assistance: Claude Code and OpenAI Codex wrote most of the code under review; the visual design of the story UI started from a v0 draft (prompts in `docs/v0-prompt*.md`, round-two output kept unmodified in `ui-v0/v0-round2/`, then wired to live data). All code execution happened in Docker.

## License

MIT — see [LICENSE](LICENSE). Fonts: Manrope and DM Mono under the SIL Open Font License (`ui-v0/fonts/`).
