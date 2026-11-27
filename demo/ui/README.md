# Cohort Rescue · UI A

One scrolling story, plain HTML + one stylesheet + one ES module. No runtime
packages, CDN, font downloads or build step. `demo/server.mjs` serves this folder.
No `docs/v0*` inputs are used.

## Preview and data

- Live: open the demo at `http://127.0.0.1:3000/` after the existing self-host setup.
- Offline: serve this folder and open `index.html?mock=1`.
- Captured rescued state: `index.html?mock=1&stage=after`.

The preview is visibly labelled and **never calls live `/api/*` routes**. JSON
in `samples/` is copied byte-for-byte from `docs/api-samples/*.json` and
`fixtures/customers.json`. `mock-data.js` adapts those responses to the same
endpoint shapes and tracks a session-local plan/apply/reset flow.

All customer counts, names, plans, simulation outcomes and rules come from the
API or captured responses. An export that could not be checked stays unverified.
Approval is a separate click and sends `{ "approvedBy": "Mai" }`. Apply reloads
`/api/state`, then animates only verified changes. Reduced motion skips the
flips and smooth scroll. Mutations are never automatically retried.

Two read-only endpoints supply data missing from the original API:
`GET /api/customers` returns the fixture; `GET /api/bench` returns
`{ results: <bench/results.json contents> }`, or `{ results: null }` when absent.
Benchmark arrays (or an object with a `results` array) become a table; other
JSON is shown verbatim. Missing benchmark files hide the panel.

The broad-rule endpoint checks real healthy customers even after apply, so
the final safety scene still demonstrates BLOCKED. It clears a pending plan,
as did the original endpoint. The UI requires a fresh plan afterward.

Judge evidence is collapsed initially. CLI commands are extracted only from
the incident note. New incident notes record the successful Flagsmith write
subcommands with shared context omitted. The captured older note has only a
rollback instruction; the UI explicitly discloses the missing executed log.
Timeline entries distinguish this session from a previously recorded incident.

## Verification

This is variant A (served at `/classic/`), kept for comparison with the main UI.

```sh
docker run --rm -v "$PWD:/work:ro" -w /work node:22-bookworm-slim node --test test/
```

`test/ui-browser.mjs` runs Playwright checks (simulations, approval, reset, mobile, reduced motion, failed loads, drift) against captured API samples; run it inside the `mcr.microsoft.com/playwright:v1.58.0-noble` image with `PLAYWRIGHT_MODULE` pointing at a Playwright install.
