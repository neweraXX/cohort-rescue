# Cohort Rescue

**One customer reported it. Four are broken. Eight are fine.**

Cohort Rescue is an Agent Skill for Flagsmith. When a support ticket arrives after a feature-flag rollout, the agent probes every customer in its inventory to find who is *actually* failing (not just the one who wrote in), proposes a single-trait Flagsmith segment override that covers all reproduced failures and no healthy customer, **stops for a human to approve**, applies it, and re-checks every customer — the broken cohort and the healthy control group.

Built for **Toggle Wars** (WeMakeDevs × Flagsmith, Nov 2026). Tracks: **Track 4 – Flagsmith Agent Skills** (main) and **Track 2 – AI Agents and Feature Flags**.

> **Live demo:** https://cohort-rescue.vercel.app/ — runs on a shared Flagsmith Cloud demo project, so anyone who presses *Apply* changes the demo for everyone; press *Reset story* when you finish.
> **Demo video:** https://youtu.be/gD8vJuPREuc · Customer data is simulated; every HTTP probe and every Flagsmith API/CLI call in the recorded runs is real (self-hosted Flagsmith 2.295.2, Flagsmith CLI v2.0.0).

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

## Live demo on Vercel + Flagsmith Cloud

Use a **dedicated demo Cloud project**: visitors share its flags, identities and
segments. The existing Docker/self-hosted configuration stays in local mode.

1. Create a Flagsmith Cloud project and its Production environment. Use its
   project ID and SDK environment key below. Create an Organisation API key
   with permission to manage that demo project.
2. Import the repository into Vercel. Set Framework Preset to **Other**, Root
   Directory to the repository root, Build Command to empty (override the
   default), Output Directory to **`.`** (repository root), and Node to **22.x**.
   `vercel.json` serves the committed `demo/ui-v0/` build and routes `/api/*` and
   `/export` to the same function (60-second maximum).
3. Set these Vercel environment variables, then deploy:

   | Variable | Value |
   |---|---|
   | `FLAGSMITH_API_URL` | `https://api.flagsmith.com` |
   | `FLAGSMITH_SDK_URL` | `https://edge.api.flagsmith.com` |
   | `FS_ADMIN_KEY` | Organisation API key (secret) |
   | `FLAGSMITH_PROJECT` | Dedicated demo project ID |
   | `FLAGSMITH_ENVIRONMENT` | Production SDK key (client-side or server-side) |
   | `PLAN_SIGNING_SECRET` | A long, random secret; also protects initial seed |
   | `DEMO_MODE` | `live` |

   Do not set `FLAGSMITH_BIN`, `STATE_DIR`, or `DEMO_PUBLIC_URL`: the entry point
   copies the packaged CLI to `/tmp/cohort/flagsmith`, uses `/tmp/cohort` for
   transient artifacts, and probes `/export` on the incoming deployment origin.
   SDK URL defaults to Admin API URL when omitted; the Cloud edge URL is recommended.
4. **Owner only, once after deployment:** send `POST https://<deployment>/api/admin/seed`
   with header `x-seed-token: <PLAN_SIGNING_SECRET>` and an empty JSON object.
   This creates `csv_export_v2` if missing, enables it, and seeds default identities
   and traits. Keep secrets out of shell history and repository files.
5. Open the deployment URL, confirm the Live banner, then run **Watch the story**,
   plan, approve/apply, broad-rule guardrail, and **Reset story**. A protected
   preview deployment must allow the function's unauthenticated `/export` probes;
   use the public production deployment for judging.

Live plans carry an HMAC-SHA256 signature over canonical JSON. The browser sends
the complete signed plan back with approval; apply still validates its context,
inventory hash, drift and all post-checks. The incident note comes directly from
the apply response. Refreshing a page can lose that note; `/api/incident` only
returns the last note from the current warm instance.

Scenario selection is the `__demo_scenario` trait on the demo's `an` identity;
`POST /api/scenario` accepts only `default`, `migrated`, or `noisy`. Reset reads
every segment page, deletes only `incident-csv_export_v2-*` segments (their
feature overrides cascade), re-enables the flag, and reseeds the selected
scenario without reading any previous plan. `/api/state` resets a story when
an incident timestamp is older than ten minutes. POSTs reject foreign Origins
and allow at most 30 actions per IP per ten minutes **per warm instance**.
Concurrent visitors can still cause drift; there is no distributed lock.

The Linux amd64 CLI v2.0.0 is included in `vercel-bin/flagsmith` (add it to the
reviewer's commit with these changes). It is downloaded from the official
Flagsmith release and checked against its published SHA256 before extraction.
To refresh it, run **inside Docker**:

```sh
bash infra/get-cli.sh --arch amd64 --out vercel-bin/flagsmith
```

Rebuild committed UI assets after editing `ui-v0/src/`: `npm ci --prefix ui-v0`
then `npm run build --prefix ui-v0`, both inside Docker. Offline unit/integration
tests are `node --test test/`. The optional `test/live-browser.mjs` checks the
built UI with intercepted local API fixtures, never a real Cloud project.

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
