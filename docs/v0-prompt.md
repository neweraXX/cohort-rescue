Build a single-page, story-driven demo UI called "Cohort Rescue" (a feature-flag incident tool built on Flagsmith).

TECH: plain React (one file, App.jsx, no Next.js-specific APIs) + ONE plain CSS file (styles.css). NO Tailwind, NO shadcn, NO external UI or animation libraries, NO icon packs (use inline SVG or emoji). Prefix every CSS class with `cr-`. All data comes from one `data` prop (use the mock object below as the default value) and callbacks props (`onSimulate(mode)`, `onPlan()`, `onApprove()`, `onBroad()`, `onReset()`); I will wire real APIs later. Respect prefers-reduced-motion. Must look great at 1440px and at 390px mobile (no horizontal scroll).

LOOK: dark, premium dev-tool feel. Deep background (#0b0f17) with soft glowing radial gradients (violet + teal). Max 3 accent colors as CSS variables: teal (safe / rescued), coral (failing), amber (warning). Type scale with clamp(); small uppercase letter-spaced eyebrows; big bold headlines; muted gray sub-lines. Cards: 1px translucent white border, 16px radius, soft shadow, slight glass background, generous spacing.

STORY (one vertical scroll, with a slim 5-step progress indicator: Ticket → Customers → Options → Rescue → Stress test):
1. Hero. Eyebrow "FEATURE FLAG INCIDENT · FLAGSMITH". Headline "One customer reported it. Four are broken. Eight are fine." Sub-line "Cohort Rescue finds exactly who is failing and turns the new version off for just them — after you approve." Primary button "Watch the story (~40s)", secondary link "For judges →".
2. Ticket card (chat style): from An Nguyen, plan "Legacy": "Export to CSV gives me a 500 error. I have to file my books by the end of the month." Assigned to Mai · Support.
3. Customer grid: 12 tiles (avatar initial, name, plan badge). Status shown by color AND icon: failing "Broken · new export", healthy "Fine · new export", rescued "Fine · classic export". An has a small "reported" badge. Counter above the grid: "4 broken · 8 fine".
4. Three option cards side by side (stack on mobile), result appears INSIDE the card right under its button:
   - "Only fix An" (label: simulation, nothing written) → result: "Still broken: 3 customers who never reported (Chi, Giang, Hoa)" in amber.
   - "Turn it off for everyone" (simulation) → "8 healthy customers lose the new export" in amber.
   - "Cohort Rescue" (highlighted card, label: writes to Flagsmith) → button "Find the broken cohort" shows a plan: rule `plan = legacy`, chips "changes 4 · leaves 8 untouched", approver "Mai", then button "Approve & apply".
   On apply: the 4 coral tiles flip one by one into teal "Fine · classic export" tiles, and the counter animates to "0 broken · 8 still on the new export". This flip + counting moment is the hero animation.
5. Stress test card: button "Try a rule that's too broad" → red result "Blocked before writing: rule `plan != team` would touch 4 healthy customers (Binh, Dung, Em, Khoa). Code BLOCKED."
6. "Reset story" button.
7. Collapsible "For judges" section: CLI commands that ran (monospace list), the segment rule JSON, timestamps, a token-usage table (skill vs no-skill, 3 cases), and the footnote "Customer data simulated · HTTP and Flagsmith API calls are real".

MOCK DATA (default prop):
customers: an/An Nguyen/legacy/failing (reported), chi/Chi Tran/legacy/failing, giang/Giang Le/legacy/failing, hoa/Hoa Pham/legacy/failing, binh/Binh Vo/pro/healthy, dung/Dung Ho/pro/healthy, em/Em Dang/pro/healthy, khoa/Khoa Bui/pro/healthy, lan/Lan Do/team/healthy, minh/Minh Ngo/team/healthy, nga/Nga Duong/team/healthy, phuc/Phuc Ly/team/healthy.
commands: ["flagsmith eval csv_export_v2 --identity an --json", "flagsmith segment create incident-csv_export_v2-1130 --feature csv_export_v2 --rules @rules.json", "flagsmith flag update csv_export_v2 --disable --segment 7 --priority 0 --yes"].
tokens: [{case:"rescue legacy cohort", skill: 18400, baseline: 61200}, {case:"rescue locale cohort", skill: 19100, baseline: 58800}, {case:"block broad rule", skill: 9700, baseline: 40300}] (placeholder numbers, label them "sample").
