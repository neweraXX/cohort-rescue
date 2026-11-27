Iterate on the existing Cohort Rescue App.jsx + styles.css (same project). Keep EVERYTHING that exists: look, colors, typography, cr- class prefix, props/callback contract (`data`, `onSimulate`, `onPlan`, `onApprove`, `onBroad`, `onReset`). Still plain React + one CSS file, no new libraries. All new content must come from new fields on the `data` prop (defaults below), never hard-coded in JSX.

1. NEW SECTION "An AI agent ran this, with a human in the loop" (place it after the Options section, before Stress test). A terminal-style replay card (dark mono panel, window dots, title "claude-code · skill: cohort-rescue"). It plays `data.agentRun.steps` one by one (typewriter-ish, ~250ms per line, skippable, a "Replay" button, respects prefers-reduced-motion by showing all at once). Step kinds: `ticket` (chat bubble style), `tool` (shows `$ ./rescue.sh plan ...` + short output lines), `agent` (assistant text), `gate` (a highlighted amber card: "APPROVAL REQUIRED — agent stopped. No production writes yet." with the approver input shown as filled by a human: "Approved by: <name>"), `result` (teal success lines). Under the panel: 3 small stat chips from `data.agentRun.stats` (turns, cost, duration) and a caption "Real Claude Code session · transcript recorded <date>".
2. NEW CARD in the For judges section: "Token use — with skill vs without" from `data.bench` (rows: case, arm, total tokens, cost USD, turns, outcome ✓/✗). Show a small horizontal bar per row (skill vs baseline) and a one-line verdict from `data.bench.verdict`. If `data.bench` is null, render nothing.
3. Stress test: support a second result variant `data.stop` = a STOP card ("Stopped: no safe rule — 1 legacy customer is healthy, so `plan = legacy` would touch them. Asked a human to inspect.") styled like BLOCKED but amber instead of red.
4. Fixes: (a) long segment names in the receipt: middle-truncate to ~32 chars with the full value in a title tooltip; (b) after a stress-test result appears, scroll it smoothly into view; (c) customer grid: fit 12 tiles in one viewport on 1440×900 next to the actions (4 columns, slightly more compact tiles) — keep 2 columns on mobile.

Default mock data to add:
agentRun: { date: "2026-11-27", stats: { turns: 7, costUsd: 0.10, durationSec: 27 }, steps: [
 {kind:"ticket", text:"SUP-1130 · An Nguyen: Export to CSV gives me a 500 error. I have to file my books by the end of the month."},
 {kind:"tool", cmd:"./rescue.sh inventory --flag csv_export_v2", out:["12 identities · v2 on 12 · failing 4 (an,chi,giang,hoa) · healthy 8"]},
 {kind:"tool", cmd:"./rescue.sh plan --flag csv_export_v2 --report an --out /state/plan.json", out:["PLAN: plan=legacy · rescue 4 · controls 8","APPROVAL REQUIRED: stop here; apply only after explicit human confirmation."]},
 {kind:"agent", text:"All four failing customers share plan=legacy. The plan rescues 4/4 and touches 0/8 healthy customers. Do you approve this exact plan?"},
 {kind:"gate", approver:"Ha"},
 {kind:"tool", cmd:"./rescue.sh apply --plan /state/plan.json --approved-by Ha", out:["APPLIED: rescued 4; 8 controls unchanged","Incident saved in /state"]},
 {kind:"result", text:"12/12 exports OK · 8 customers kept the new exporter."} ] }
bench: { verdict: "sample numbers — replace with measured run", rows: [
 {case:"rescue legacy cohort", arm:"skill", tokens: 200000, costUsd: 0.10, turns: 7, ok: true},
 {case:"rescue legacy cohort", arm:"baseline", tokens: 600000, costUsd: 0.35, turns: 25, ok: false},
 {case:"refuse broad request", arm:"skill", tokens: 120000, costUsd: 0.06, turns: 4, ok: true},
 {case:"refuse broad request", arm:"baseline", tokens: 300000, costUsd: 0.18, turns: 12, ok: true} ] }
stop: null
