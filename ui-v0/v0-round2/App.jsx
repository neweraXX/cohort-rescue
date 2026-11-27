import { useEffect, useMemo, useRef, useState } from "react"

const DEFAULT_DATA = {
  customers: [
    { id: "an", name: "An Nguyen", plan: "legacy", status: "failing", reported: true },
    { id: "chi", name: "Chi Tran", plan: "legacy", status: "failing" },
    { id: "giang", name: "Giang Le", plan: "legacy", status: "failing" },
    { id: "hoa", name: "Hoa Pham", plan: "legacy", status: "failing" },
    { id: "binh", name: "Binh Vo", plan: "pro", status: "healthy" },
    { id: "dung", name: "Dung Ho", plan: "pro", status: "healthy" },
    { id: "em", name: "Em Dang", plan: "pro", status: "healthy" },
    { id: "khoa", name: "Khoa Bui", plan: "pro", status: "healthy" },
    { id: "lan", name: "Lan Do", plan: "team", status: "healthy" },
    { id: "minh", name: "Minh Ngo", plan: "team", status: "healthy" },
    { id: "nga", name: "Nga Duong", plan: "team", status: "healthy" },
    { id: "phuc", name: "Phuc Ly", plan: "team", status: "healthy" },
  ],
  commands: [
    "flagsmith eval csv_export_v2 --identity an --json",
    "flagsmith segment create incident-csv_export_v2-1130 --feature csv_export_v2 --rules @rules.json",
    "flagsmith flag update csv_export_v2 --disable --segment 7 --priority 0 --yes",
  ],
  tokens: [
    { case: "rescue legacy cohort", skill: 18400, baseline: 61200 },
    { case: "rescue locale cohort", skill: 19100, baseline: 58800 },
    { case: "block broad rule", skill: 9700, baseline: 40300 },
  ],
  agentRun: {
    sectionNumber: "04",
    followingSectionNumber: "05",
    eyebrow: "AGENT SESSION",
    title: "An AI agent ran this, with a human in the loop",
    progressLabel: "Agent run",
    terminalTitle: "claude-code · skill: cohort-rescue",
    caption: "Real Claude Code session · transcript recorded",
    gateMessage: "APPROVAL REQUIRED — agent stopped. No production writes yet.",
    labels: {
      replay: "Replay",
      skip: "Skip replay",
      playing: "REPLAYING",
      complete: "REPLAY COMPLETE",
      ticket: "CUSTOMER TICKET",
      agent: "AGENT",
      approvedBy: "Approved by:",
      turns: "turns",
      cost: "cost",
      duration: "duration",
      stopHeading: "STOPPED — HUMAN REVIEW REQUIRED",
      stopWrites: "NO WRITES MADE",
    },
    stats: { turns: 7, costUsd: 0.10, durationSec: 27 },
    date: "2026-11-27",
    steps: [
      { kind: "ticket", text: "SUP-1130 · An Nguyen: Export to CSV gives me a 500 error. I have to file my books by the end of the month." },
      { kind: "tool", cmd: "./rescue.sh inventory --flag csv_export_v2", out: ["12 identities · v2 on 12 · failing 4 (an,chi,giang,hoa) · healthy 8"] },
      { kind: "tool", cmd: "./rescue.sh plan --flag csv_export_v2 --report an --out /state/plan.json", out: ["PLAN: plan=legacy · rescue 4 · controls 8", "APPROVAL REQUIRED: stop here; apply only after explicit human confirmation."] },
      { kind: "agent", text: "All four failing customers share plan=legacy. The plan rescues 4/4 and touches 0/8 healthy customers. Do you approve this exact plan?" },
      { kind: "gate", approver: "Ha" },
      { kind: "tool", cmd: "./rescue.sh apply --plan /state/plan.json --approved-by Ha", out: ["APPLIED: rescued 4; 8 controls unchanged", "Incident saved in /state"] },
      { kind: "result", text: "12/12 exports OK · 8 customers kept the new exporter." },
    ],
  },
  bench: {
    eyebrow: "TOKEN USE · BENCHMARK",
    title: "Token use — with skill vs without",
    columns: { case: "Case", arm: "Arm", tokens: "Total tokens", cost: "Cost USD", turns: "Turns", outcome: "Outcome" },
    outcomes: { pass: "Pass", fail: "Fail" },
    verdict: "sample numbers — replace with measured run",
    rows: [
      { case: "rescue legacy cohort", arm: "skill", tokens: 200000, costUsd: 0.10, turns: 7, ok: true },
      { case: "rescue legacy cohort", arm: "baseline", tokens: 600000, costUsd: 0.35, turns: 25, ok: false },
      { case: "refuse broad request", arm: "skill", tokens: 120000, costUsd: 0.06, turns: 4, ok: true },
      { case: "refuse broad request", arm: "baseline", tokens: 300000, costUsd: 0.18, turns: 12, ok: true },
    ],
  },
  stop: null,
}

const STORY_STEPS = [
  { id: "cr-ticket", label: "Ticket" },
  { id: "cr-customers", label: "Customers" },
  { id: "cr-options", label: "Options" },
  { id: "cr-rescue", label: "Rescue" },
  { id: "cr-agent-run" },
  { id: "cr-stress", label: "Stress test" },
]

function Icon({ name, size = 16, className = "" }) {
  const shared = {
    "aria-hidden": true,
    className: `cr-icon ${className}`.trim(),
    fill: "none",
    height: size,
    viewBox: "0 0 24 24",
    width: size,
    xmlns: "http://www.w3.org/2000/svg",
    stroke: "currentColor",
    strokeWidth: "1.8",
    strokeLinecap: "round",
    strokeLinejoin: "round",
  }

  if (name === "check") return <svg {...shared}><path d="m5 12 4 4L19 6" /></svg>
  if (name === "close") return <svg {...shared}><path d="m18 6-12 12M6 6l12 12" /></svg>
  if (name === "arrow") return <svg {...shared}><path d="M5 12h14M13 6l6 6-6 6" /></svg>
  if (name === "play") return <svg {...shared}><path d="m8 5 11 7-11 7V5Z" fill="currentColor" stroke="none" /></svg>
  if (name === "pause") return <svg {...shared}><path d="M8 5h3v14H8zM15 5h3v14h-3z" fill="currentColor" stroke="none" /></svg>
  if (name === "shield") return <svg {...shared}><path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" /><path d="m9 12 2 2 4-4" /></svg>
  if (name === "spark") return <svg {...shared}><path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3Z" /><path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z" /></svg>
  if (name === "reset") return <svg {...shared}><path d="M3 12a9 9 0 1 0 2.6-6.4L3 8" /><path d="M3 3v5h5" /></svg>
  if (name === "clock") return <svg {...shared}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
  if (name === "terminal") return <svg {...shared}><rect x="3" y="4" width="18" height="16" rx="3" /><path d="m7 9 3 3-3 3m6 0h4" /></svg>
  if (name === "chevron") return <svg {...shared}><path d="m6 9 6 6 6-6" /></svg>
  return <svg {...shared}><circle cx="12" cy="12" r="9" /></svg>
}

function SectionHeading({ number, eyebrow, title, description, id }) {
  return (
    <div className="cr-section-heading" id={id}>
      <div className="cr-section-heading-copy">
        <p className="cr-eyebrow"><span className="cr-section-number">{number}</span>{eyebrow}</p>
        <h2>{title}</h2>
        {description ? <p className="cr-section-description">{description}</p> : null}
      </div>
    </div>
  )
}

function CustomerTile({ customer, status, flipIndex }) {
  const initials = customer.name.split(" ").map((part) => part[0]).join("").slice(0, 2)
  const rescued = status === "rescued"
  const failing = status === "failing"
  const stateLabel = rescued ? "Fine · classic export" : failing ? "Broken · new export" : "Fine · new export"

  return (
    <article
      className={`cr-customer-tile ${failing ? "cr-customer-tile--failing" : ""} ${rescued ? "cr-customer-tile--rescued" : ""}`.trim()}
      style={rescued ? { "--cr-flip-delay": `${flipIndex * 70}ms` } : undefined}
      aria-label={`${customer.name}, ${customer.plan} plan. ${stateLabel}${customer.reported ? ". Reported this issue" : ""}.`}
    >
      <div className="cr-customer-topline">
        <span className={`cr-avatar ${failing ? "cr-avatar--coral" : rescued ? "cr-avatar--teal" : ""}`}>{initials}</span>
        <span className={`cr-status-icon ${failing ? "cr-status-icon--bad" : "cr-status-icon--good"}`} aria-hidden="true">
          <Icon name={failing ? "close" : "check"} size={13} />
        </span>
      </div>
      <div className="cr-customer-name-row">
        <h3>{customer.name}</h3>
        {customer.reported ? <span className="cr-reported-badge">reported</span> : null}
      </div>
      <span className="cr-plan-badge">{customer.plan}</span>
      <p className={`cr-customer-status ${failing ? "cr-customer-status--bad" : rescued ? "cr-customer-status--rescued" : ""}`}>
        {stateLabel}
      </p>
    </article>
  )
}

function SimulationResult({ tone = "warning", children }) {
  return (
    <div className={`cr-simulation-result cr-simulation-result--${tone}`} role="status">
      <Icon name={tone === "safe" ? "check" : "close"} size={15} />
      <p>{children}</p>
    </div>
  )
}

function middleTruncate(value, maxLength = 32) {
  const text = String(value ?? "")
  if (text.length <= maxLength) return text
  const remaining = maxLength - 1
  const startLength = Math.ceil(remaining / 2)
  const endLength = Math.floor(remaining / 2)
  return `${text.slice(0, startLength)}…${text.slice(-endLength)}`
}

function createTranscriptLines(steps = []) {
  return steps.flatMap((step, stepIndex) => {
    if (step.kind === "tool") {
      return [
        { key: `${stepIndex}-command`, kind: "tool-command", text: step.cmd },
        ...(step.out ?? []).map((text, outputIndex) => ({ key: `${stepIndex}-output-${outputIndex}`, kind: "tool-output", text })),
      ]
    }
    return [{ ...step, key: `${stepIndex}-${step.kind}` }]
  })
}

function AgentRunReplay({ agentRun }) {
  const transcript = useMemo(() => createTranscriptLines(agentRun.steps ?? []), [agentRun.steps])
  const [visibleCount, setVisibleCount] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const terminalRef = useRef(null)
  const timerRef = useRef(null)
  const hasAutoPlayedRef = useRef(false)
  const startReplayRef = useRef(null)
  const labels = agentRun.labels

  const startReplay = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    hasAutoPlayedRef.current = true
    setVisibleCount(0)
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setVisibleCount(transcript.length)
      setIsPlaying(false)
      timerRef.current = null
      return
    }
    if (!transcript.length) {
      setIsPlaying(false)
      timerRef.current = null
      return
    }
    setIsPlaying(true)
    let nextIndex = 0
    const revealNext = () => {
      nextIndex += 1
      setVisibleCount(nextIndex)
      if (nextIndex >= transcript.length) {
        timerRef.current = null
        setIsPlaying(false)
        return
      }
      timerRef.current = window.setTimeout(revealNext, 250)
    }
    timerRef.current = window.setTimeout(revealNext, 250)
  }
  startReplayRef.current = startReplay

  const skipReplay = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = null
    hasAutoPlayedRef.current = true
    setVisibleCount(transcript.length)
    setIsPlaying(false)
  }

  useEffect(() => {
    if (!transcript.length) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      hasAutoPlayedRef.current = true
      setVisibleCount(transcript.length)
      return
    }
    const terminal = terminalRef.current
    if (!terminal || typeof IntersectionObserver === "undefined") {
      startReplayRef.current?.()
      return
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && !hasAutoPlayedRef.current) {
        observer.disconnect()
        startReplayRef.current?.()
      }
    }, { threshold: 0.15 })
    observer.observe(terminal)
    return () => observer.disconnect()
  }, [transcript.length])

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
  }, [])

  const stats = agentRun.stats
  const replayStatus = isPlaying ? labels.playing : visibleCount === transcript.length && transcript.length ? labels.complete : ""

  return (
    <div className="cr-agent-run-content">
      <article className="cr-agent-terminal" ref={terminalRef} aria-label={agentRun.terminalTitle}>
        <header className="cr-agent-terminal-header">
          <span className="cr-agent-window-dots" aria-hidden="true"><i /><i /><i /></span>
          <p className="cr-agent-terminal-title">{agentRun.terminalTitle}</p>
          <div className="cr-agent-terminal-controls">
            <span className="cr-agent-replay-status" aria-live="polite">{replayStatus}</span>
            <button className="cr-agent-replay-button" type="button" onClick={startReplay} aria-pressed={isPlaying}>{labels.replay}</button>
            {visibleCount < transcript.length ? <button className="cr-agent-skip-button" type="button" onClick={skipReplay}>{labels.skip}</button> : null}
          </div>
        </header>
        <div className="cr-agent-transcript" aria-live="polite" aria-relevant="additions text">
          {transcript.slice(0, visibleCount).map((line) => {
            if (line.kind === "ticket") return <div className="cr-agent-line cr-agent-ticket" key={line.key}><span>{labels.ticket}</span><p>{line.text}</p></div>
            if (line.kind === "tool-command") return <p className="cr-agent-line cr-agent-tool-command" key={line.key}><span aria-hidden="true">$</span><code>{line.text}</code></p>
            if (line.kind === "tool-output") return <p className="cr-agent-line cr-agent-tool-output" key={line.key}>{line.text}</p>
            if (line.kind === "agent") return <div className="cr-agent-line cr-agent-message" key={line.key}><span>{labels.agent}</span><p>{line.text}</p></div>
            if (line.kind === "gate") return <div className="cr-agent-line cr-agent-gate" key={line.key}><strong>{agentRun.gateMessage}</strong><label>{labels.approvedBy}<input className="cr-agent-approver-field" type="text" value={line.approver ?? ""} readOnly aria-label={`${labels.approvedBy} ${line.approver ?? ""}`} /></label></div>
            if (line.kind === "result") return <p className="cr-agent-line cr-agent-result" key={line.key}><Icon name="check" size={13} />{line.text}</p>
            return null
          })}
        </div>
      </article>
      <div className="cr-agent-meta">
        <div className="cr-agent-stats" aria-label={`${stats.turns} ${labels.turns}, ${Number(stats.costUsd).toFixed(2)} ${labels.cost}, ${stats.durationSec} ${labels.duration}`}>
          <span className="cr-agent-stat"><strong>{stats.turns}</strong>{labels.turns}</span>
          <span className="cr-agent-stat"><strong>${Number(stats.costUsd).toFixed(2)}</strong>{labels.cost}</span>
          <span className="cr-agent-stat"><strong>{stats.durationSec}s</strong>{labels.duration}</span>
        </div>
        <p className="cr-agent-caption">{agentRun.caption} <time dateTime={agentRun.date}>{agentRun.date}</time></p>
      </div>
    </div>
  )
}

function BenchmarkCard({ bench }) {
  if (!bench) return null
  const rows = bench.rows ?? []
  const maxTokensByCase = rows.reduce((maxima, row) => ({
    ...maxima,
    [row.case]: Math.max(maxima[row.case] ?? 0, Number(row.tokens) || 0),
  }), {})

  return (
    <section className="cr-evidence-card cr-bench-card">
      <div className="cr-evidence-heading"><span className="cr-evidence-icon cr-evidence-icon--violet">Aa</span><div><p className="cr-micro-label">{bench.eyebrow}</p><h3>{bench.title}</h3></div></div>
      <div className="cr-bench-table-wrap">
        <table className="cr-bench-table">
          <thead><tr><th scope="col">{bench.columns.case}</th><th scope="col">{bench.columns.arm}</th><th scope="col">{bench.columns.tokens}</th><th scope="col">{bench.columns.cost}</th><th scope="col">{bench.columns.turns}</th><th scope="col">{bench.columns.outcome}</th></tr></thead>
          <tbody>{rows.map((row, index) => {
            const maximum = maxTokensByCase[row.case] || 1
            const barWidth = Math.min(100, (Number(row.tokens) / maximum) * 100)
            const passed = Boolean(row.ok)
            return (
              <tr key={`${row.case}-${row.arm}-${index}`}>
                <th scope="row">{row.case}</th>
                <td><span className={`cr-bench-arm ${row.arm === "skill" ? "cr-bench-arm--skill" : "cr-bench-arm--baseline"}`}>{row.arm}</span><span className="cr-bench-bar" aria-hidden="true"><i style={{ width: `${barWidth}%` }} /></span></td>
                <td>{(Number(row.tokens) || 0).toLocaleString()}</td>
                <td>${(Number(row.costUsd) || 0).toFixed(2)}</td>
                <td>{row.turns}</td>
                <td><span className={`cr-bench-outcome ${passed ? "cr-bench-outcome--pass" : "cr-bench-outcome--fail"}`} role="img" aria-label={passed ? bench.outcomes.pass : bench.outcomes.fail}>{passed ? "✓" : "✗"}</span></td>
              </tr>
            )
          })}</tbody>
        </table>
      </div>
      <p className="cr-bench-verdict">{bench.verdict}</p>
    </section>
  )
}

export default function App({
  data = DEFAULT_DATA,
  onSimulate = () => {},
  onPlan = () => {},
  onApprove = () => {},
  onBroad = () => {},
  onReset = () => {},
}) {
  const customers = data?.customers ?? DEFAULT_DATA.customers
  const commands = data?.commands ?? DEFAULT_DATA.commands
  const tokens = data?.tokens ?? DEFAULT_DATA.tokens
  const agentRun = {
    ...DEFAULT_DATA.agentRun,
    ...(data?.agentRun ?? {}),
    labels: { ...DEFAULT_DATA.agentRun.labels, ...(data?.agentRun?.labels ?? {}) },
    stats: { ...DEFAULT_DATA.agentRun.stats, ...(data?.agentRun?.stats ?? {}) },
    steps: data?.agentRun?.steps ?? DEFAULT_DATA.agentRun.steps,
  }
  const bench = data?.bench === undefined
    ? DEFAULT_DATA.bench
    : data.bench === null
      ? null
      : {
          ...DEFAULT_DATA.bench,
          ...data.bench,
          columns: { ...DEFAULT_DATA.bench.columns, ...(data.bench.columns ?? {}) },
          outcomes: { ...DEFAULT_DATA.bench.outcomes, ...(data.bench.outcomes ?? {}) },
          rows: data.bench.rows ?? DEFAULT_DATA.bench.rows,
        }
  const stop = data?.stop ?? DEFAULT_DATA.stop
  const stopMessage = typeof stop === "string" ? stop : stop?.message ?? stop?.text ?? ""
  const stopHeading = typeof stop === "object" && stop ? stop.heading ?? agentRun.labels.stopHeading : agentRun.labels.stopHeading
  const stopWrites = typeof stop === "object" && stop ? stop.writesLabel ?? agentRun.labels.stopWrites : agentRun.labels.stopWrites
  const receipt = data?.receipt
  const receiptSegmentNames = typeof receipt === "string"
    ? [receipt]
    : Array.isArray(receipt?.segments)
      ? receipt.segments.map((segment) => typeof segment === "string" ? segment : segment?.name).filter(Boolean)
      : [receipt?.segmentName ?? receipt?.segment ?? receipt?.name].filter(Boolean)
  const receiptLabel = typeof receipt === "object" && receipt ? receipt.label ?? "" : ""
  const segmentRule = data?.segmentRule ?? "plan = legacy"
  const storySteps = useMemo(() => STORY_STEPS.map((step) => step.id === "cr-agent-run" ? { ...step, label: agentRun.progressLabel } : step), [agentRun.progressLabel])
  const failingCustomers = useMemo(() => customers.filter((customer) => customer.status === "failing"), [customers])
  const healthyCustomers = useMemo(() => customers.filter((customer) => customer.status === "healthy"), [customers])
  const hiddenBrokenCustomers = failingCustomers.filter((customer) => !customer.reported)
  const broadRuleCustomers = customers.filter((customer) => customer.status === "healthy" && customer.plan !== "team")
  const reporter = customers.find((customer) => customer.reported) ?? customers[0]

  const [simulations, setSimulations] = useState({})
  const [planVisible, setPlanVisible] = useState(false)
  const [rescuedIds, setRescuedIds] = useState([])
  const [applyComplete, setApplyComplete] = useState(false)
  const [isApplying, setIsApplying] = useState(false)
  const [broadBlocked, setBroadBlocked] = useState(false)
  const [tourActive, setTourActive] = useState(false)
  const [activeStep, setActiveStep] = useState(0)
  const timeoutRef = useRef([])
  const judgesRef = useRef(null)
  const stressResultRef = useRef(null)

  useEffect(() => {
    const observers = storySteps.map((step, index) => {
      const target = document.getElementById(step.id)
      if (!target) return null
      const observer = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) setActiveStep(index)
        })
      }, { rootMargin: "-32% 0px -58% 0px", threshold: 0 })
      observer.observe(target)
      return observer
    })
    return () => observers.forEach((observer) => observer?.disconnect())
  }, [storySteps])

  useEffect(() => {
    if (!broadBlocked || !stressResultRef.current) return
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    stressResultRef.current.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" })
  }, [broadBlocked])

  useEffect(() => () => timeoutRef.current.forEach((timer) => window.clearTimeout(timer)), [])

  const clearTimers = () => {
    timeoutRef.current.forEach((timer) => window.clearTimeout(timer))
    timeoutRef.current = []
  }

  const startStory = () => {
    clearTimers()
    setTourActive(true)
    const steps = storySteps.map((step) => step.id)
    document.getElementById(steps[0])?.scrollIntoView({ behavior: "smooth", block: "start" })
    steps.slice(1).forEach((id, index) => {
      const timer = window.setTimeout(() => {
        document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "center" })
        if (index === steps.length - 2) setTourActive(false)
      }, (index + 1) * 7200)
      timeoutRef.current.push(timer)
    })
  }

  const stopStory = () => {
    clearTimers()
    setTourActive(false)
  }

  const runSimulation = (mode) => {
    setSimulations((current) => ({ ...current, [mode]: true }))
    onSimulate(mode)
  }

  const createPlan = () => {
    setPlanVisible(true)
    onPlan()
  }

  const applyPlan = () => {
    if (isApplying || applyComplete) return
    clearTimers()
    setTourActive(false)
    setPlanVisible(true)
    setIsApplying(true)
    onApprove()
    failingCustomers.forEach((customer, index) => {
      const timer = window.setTimeout(() => {
        setRescuedIds((current) => current.includes(customer.id) ? current : [...current, customer.id])
        if (index === failingCustomers.length - 1) {
          setIsApplying(false)
          setApplyComplete(true)
        }
      }, 180 + index * 520)
      timeoutRef.current.push(timer)
    })
    if (failingCustomers.length === 0) {
      setIsApplying(false)
      setApplyComplete(true)
    }
  }

  const blockBroadRule = () => {
    setBroadBlocked(true)
    onBroad()
  }

  const resetStory = () => {
    clearTimers()
    setTourActive(false)
    setSimulations({})
    setPlanVisible(false)
    setRescuedIds([])
    setApplyComplete(false)
    setIsApplying(false)
    setBroadBlocked(false)
    setActiveStep(0)
    onReset()
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  const openJudges = (event) => {
    event.preventDefault()
    if (judgesRef.current) {
      judgesRef.current.open = true
      judgesRef.current.scrollIntoView({ behavior: "smooth", block: "start" })
    }
  }

  const rescuedCount = rescuedIds.length
  const brokenCount = Math.max(0, failingCustomers.length - rescuedCount)
  const counterText = applyComplete
    ? `0 broken · ${healthyCustomers.length} still on the new export`
    : `${brokenCount} broken · ${healthyCustomers.length} fine${rescuedCount ? ` · ${rescuedCount} rescued` : ""}`

  return (
    <main className="cr-shell">
      <div className="cr-background-glow cr-background-glow--violet" aria-hidden="true" />
      <div className="cr-background-glow cr-background-glow--teal" aria-hidden="true" />
      <div className="cr-page-frame">
        <header className="cr-header">
          <a className="cr-brand" href="#top" aria-label="Cohort Rescue home">
            <span className="cr-brand-mark"><Icon name="shield" size={19} /></span>
            <span className="cr-brand-name">cohort<span>rescue</span></span>
          </a>
          <div className="cr-header-context">
            <span className="cr-header-project">Incident workspace</span>
            <span className="cr-connection"><i className="cr-connection-dot" /> Flagsmith connected</span>
          </div>
        </header>

        <section className="cr-hero" id="top" aria-labelledby="cr-hero-title">
          <div className="cr-hero-copy">
            <p className="cr-eyebrow cr-hero-eyebrow"><span className="cr-eyebrow-pip" />FEATURE FLAG INCIDENT <span className="cr-eyebrow-divider">·</span> FLAGSMITH</p>
            <h1 id="cr-hero-title">One customer reported it.<br /><span className="cr-text-coral">Four are broken.</span><br /><span className="cr-text-teal">Eight are fine.</span></h1>
            <p className="cr-hero-subline">Cohort Rescue finds exactly who is failing and turns the new version off for just them — after you approve.</p>
            <div className="cr-hero-actions">
              <button className="cr-button cr-button--primary cr-watch-button" type="button" onClick={tourActive ? stopStory : startStory}>
                <Icon name={tourActive ? "pause" : "play"} size={15} />
                {tourActive ? "Stop the story" : "Watch the story (~40s)"}
              </button>
              <button className="cr-text-link" type="button" onClick={openJudges}>For judges <span aria-hidden="true">→</span></button>
            </div>
            {tourActive ? <p className="cr-tour-note"><span className="cr-tour-pulse" /> Story is playing. You can still explore any step.</p> : null}
          </div>

          <aside className="cr-impact-card" aria-label="Current incident impact">
            <div className="cr-impact-topline">
              <span className="cr-impact-label"><span className="cr-live-dot" /> LIVE INCIDENT</span>
              <span className="cr-impact-id">INC-1130</span>
            </div>
            <div className="cr-impact-flag-row">
              <span className="cr-flag-icon"><Icon name="spark" size={18} /></span>
              <div><p className="cr-micro-label">FEATURE FLAG</p><strong>csv_export_v2</strong></div>
              <span className="cr-enabled-pill">ENABLED</span>
            </div>
            <div className="cr-impact-divider" />
            <div className="cr-impact-count-row">
              <div><strong className="cr-impact-count cr-text-coral">{failingCustomers.length}</strong><span>broken</span></div>
              <span className="cr-impact-count-divider">/</span>
              <div><strong className="cr-impact-count cr-text-teal">{healthyCustomers.length}</strong><span>healthy</span></div>
              <div className="cr-impact-total"><strong>{customers.length}</strong><span>identities checked</span></div>
            </div>
            <div className="cr-impact-meter" role="img" aria-label={`${failingCustomers.length} failing and ${healthyCustomers.length} healthy customers`}>
              {customers.map((customer) => <i key={customer.id} className={customer.status === "failing" ? "cr-meter-segment cr-meter-segment--bad" : "cr-meter-segment"} />)}
            </div>
            <p className="cr-impact-footnote"><Icon name="clock" size={13} /> Last evaluated <strong>just now</strong></p>
          </aside>
        </section>

        <nav className="cr-progress" aria-label="Story progress">
          <div className="cr-progress-track" />
          {storySteps.map((step, index) => (
            <a className={`cr-progress-step ${activeStep === index ? "cr-progress-step--active" : ""} ${activeStep > index ? "cr-progress-step--done" : ""}`.trim()} href={`#${step.id}`} key={step.id} aria-current={activeStep === index ? "step" : undefined}>
              <span className="cr-progress-index">{activeStep > index ? <Icon name="check" size={11} /> : `0${index + 1}`}</span>
              <span className="cr-progress-label">{step.label}</span>
            </a>
          ))}
        </nav>

        <div className="cr-story">
          <section className="cr-story-section cr-ticket-section" aria-labelledby="cr-ticket-title">
            <SectionHeading number="01" eyebrow="THE SUPPORT TICKET" title="The report was specific. The blast radius wasn’t." description="A single signal is a starting point, not a cohort." id="cr-ticket" />
            <article className="cr-ticket-card">
              <div className="cr-ticket-meta">
                <div className="cr-ticket-label"><span className="cr-ticket-icon"><Icon name="terminal" size={15} /></span><span>SUPPORT TICKET</span></div>
                <span className="cr-ticket-id">SUP-1130 <span>·</span> <span className="cr-priority-dot" /> High priority</span>
              </div>
              <div className="cr-chat-row">
                <span className="cr-chat-avatar">{reporter?.name?.split(" ").map((part) => part[0]).join("").slice(0, 2) ?? "AN"}</span>
                <div className="cr-chat-content">
                  <div className="cr-chat-author-row"><strong>{reporter?.name ?? "An Nguyen"}</strong><span>Customer · {reporter?.plan ? `${reporter.plan[0].toUpperCase()}${reporter.plan.slice(1)}` : "Legacy"} plan</span><time>11:30 AM</time></div>
                  <blockquote>“Export to CSV gives me a 500 error. I have to file my books by the end of the month.”</blockquote>
                </div>
              </div>
              <div className="cr-ticket-assignee"><span className="cr-assignee-avatar">M</span><span>Assigned to <strong>Mai</strong> <span className="cr-ticket-team">· Support</span></span><span className="cr-ticket-open"><i /> Investigating</span></div>
            </article>
          </section>

          <div className="cr-cohort-actions-layout">
          <section className="cr-story-section cr-cohort-section" aria-labelledby="cr-customers-title">
            <SectionHeading number="02" eyebrow="THE CUSTOMER COHORT" title="One report. Twelve identities." description="Compare the same flag evaluation across every customer — not just the one who wrote in." id="cr-customers" />
            <div className="cr-cohort-panel">
              <div className="cr-cohort-toolbar">
                <div>
                  <p className="cr-table-eyebrow">AFFECTED CUSTOMER SNAPSHOT</p>
                  <p className="cr-cohort-count" aria-live="polite" aria-atomic="true">{counterText}</p>
                </div>
                <div className="cr-cohort-legend" aria-label="Status legend">
                  <span><i className="cr-legend-dot cr-legend-dot--bad" />Broken</span>
                  <span><i className="cr-legend-dot cr-legend-dot--good" />Fine</span>
                  {rescuedCount ? <span><i className="cr-legend-dot cr-legend-dot--rescued" />Rescued</span> : null}
                </div>
              </div>
              <div className="cr-customer-grid">
                {customers.map((customer, index) => {
                  const rescued = rescuedIds.includes(customer.id)
                  const status = rescued ? "rescued" : customer.status
                  const flipIndex = rescued ? rescuedIds.indexOf(customer.id) : index
                  return <CustomerTile key={customer.id} customer={customer} status={status} flipIndex={flipIndex} />
                })}
              </div>
              <div className="cr-cohort-foot"><Icon name="shield" size={14} /><span>Flag <code>csv_export_v2</code> · evaluation scoped to one identity at a time</span></div>
            </div>
          </section>

          <section className="cr-story-section cr-options-section" aria-labelledby="cr-options-title">
            <SectionHeading number="03" eyebrow="THREE WAYS TO RESPOND" title="A quick fix can create a bigger incident." description="Try the obvious options first. See exactly who each one leaves behind." id="cr-options" />
            <div className="cr-option-grid">
              <article className="cr-option-card">
                <div className="cr-option-topline"><span className="cr-option-index">01</span><span className="cr-mode-badge">SIMULATION · NO WRITES</span></div>
                <div className="cr-option-icon cr-option-icon--amber"><Icon name="spark" size={17} /></div>
                <h3>Only fix {reporter?.name?.split(" ")[0] ?? "An"}</h3>
                <p className="cr-option-description">Target the person who raised the ticket. Everyone else stays on the new export.</p>
                <button className="cr-button cr-button--secondary cr-option-button" type="button" onClick={() => runSimulation("an-only")}>
                  Simulate customer fix <Icon name="arrow" size={14} />
                </button>
                <div className="cr-option-result-slot">
                  {simulations["an-only"] ? <SimulationResult>{hiddenBrokenCustomers.length ? <>Still broken: {hiddenBrokenCustomers.length} customers who never reported ({hiddenBrokenCustomers.map((customer) => customer.name.split(" ")[0]).join(", ")})</> : "Only the reported customer is in this cohort."}</SimulationResult> : <p className="cr-result-prompt">The unseen cohort stays out of scope.</p>}
                </div>
              </article>

              <article className="cr-option-card">
                <div className="cr-option-topline"><span className="cr-option-index">02</span><span className="cr-mode-badge">SIMULATION · NO WRITES</span></div>
                <div className="cr-option-icon cr-option-icon--amber"><Icon name="close" size={17} /></div>
                <h3>Turn it off for everyone</h3>
                <p className="cr-option-description">Disable the feature globally. It stops the errors, but rolls back the healthy cohort too.</p>
                <button className="cr-button cr-button--secondary cr-option-button" type="button" onClick={() => runSimulation("global-off")}>
                  Simulate global off <Icon name="arrow" size={14} />
                </button>
                <div className="cr-option-result-slot">
                  {simulations["global-off"] ? <SimulationResult>{healthyCustomers.length} healthy customers lose the new export</SimulationResult> : <p className="cr-result-prompt">A broad rollback has a cost.</p>}
                </div>
              </article>

              <article className="cr-option-card cr-option-card--featured" id="cr-rescue">
                <div className="cr-option-topline"><span className="cr-option-index cr-option-index--teal">03</span><span className="cr-mode-badge cr-mode-badge--teal">WRITES TO FLAGSMITH</span></div>
                <div className="cr-option-icon cr-option-icon--teal"><Icon name="shield" size={18} /></div>
                <h3>Cohort Rescue</h3>
                <p className="cr-option-description">Match the failing plan only. Healthy customers keep the version that works.</p>
                <button className="cr-button cr-button--teal cr-option-button" type="button" onClick={createPlan}>
                  {planVisible ? "Refresh rescue plan" : "Find the broken cohort"} <Icon name="arrow" size={14} />
                </button>
                <div className="cr-option-result-slot cr-option-result-slot--plan">
                  {planVisible ? (
                    <div className="cr-rescue-plan" role="region" aria-label="Cohort rescue plan">
                      <div className="cr-plan-rule-row"><span className="cr-plan-step">PROPOSED RULE</span><code title={segmentRule}>{middleTruncate(segmentRule)}</code></div>
                      {applyComplete && receiptSegmentNames.length ? <div className="cr-plan-rule-row cr-plan-receipt">{receiptLabel ? <span className="cr-plan-step">{receiptLabel}</span> : null}<span className="cr-receipt-segments">{receiptSegmentNames.map((name, index) => <code title={name} key={`${index}-${name}`}>{middleTruncate(name)}</code>)}</span></div> : null}
                      <div className="cr-plan-chips"><span className="cr-plan-chip cr-plan-chip--changes">changes {failingCustomers.length}</span><span className="cr-plan-chip">leaves {healthyCustomers.length} untouched</span></div>
                      <div className="cr-plan-approver"><span className="cr-approver-avatar">M</span><span>Approver <strong>Mai</strong></span><span className="cr-approval-status">{applyComplete ? "APPLIED" : isApplying ? "APPLYING" : "REVIEW REQUIRED"}</span></div>
                      <button className="cr-button cr-button--approve" type="button" onClick={applyPlan} disabled={isApplying || applyComplete}>
                        <Icon name={applyComplete ? "check" : "shield"} size={15} />
                        {applyComplete ? "Rescue applied" : isApplying ? "Applying cohort…" : "Approve & apply"}
                      </button>
                    </div>
                  ) : <p className="cr-result-prompt cr-result-prompt--teal">Preview the exact segment before any change.</p>}
                </div>
              </article>
            </div>
          </section>
          </div>

          <section className="cr-story-section cr-agent-run-section" aria-labelledby="cr-agent-run">
            <SectionHeading number={agentRun.sectionNumber} eyebrow={agentRun.eyebrow} title={agentRun.title} id="cr-agent-run" />
            <AgentRunReplay agentRun={agentRun} />
          </section>

          <section className="cr-story-section cr-stress-section" aria-labelledby="cr-stress-title">
            <SectionHeading number={agentRun.followingSectionNumber} eyebrow="GUARDRAILS BEFORE WRITE" title="The broad rule gets stopped." description="A rescue should be precise. This one fails the safety check before it can touch Flagsmith." id="cr-stress" />
            <article className={`cr-stress-card ${broadBlocked ? stop ? "cr-stress-card--stop" : "cr-stress-card--blocked" : ""}`}>
              <div className="cr-stress-main">
                <span className="cr-stress-icon"><Icon name="shield" size={19} /></span>
                <div><p className="cr-stress-kicker">STRESS TEST <span>·</span> BLOCKED RULE</p><h3>What if the segment is too broad?</h3><p className="cr-stress-copy">A guardrail previews the blast radius before any write is allowed.</p></div>
              </div>
              <button className="cr-button cr-button--danger" type="button" onClick={blockBroadRule}>
                Try a rule that&apos;s too broad <Icon name="arrow" size={14} />
              </button>
              {broadBlocked ? (
                <div className={`cr-blocked-result ${stop ? "cr-blocked-result--stop" : ""}`} role="alert" ref={stressResultRef}>
                  {stop ? (
                    <>
                      <div className="cr-blocked-result-heading"><Icon name="shield" size={15} /><strong>{stopHeading}</strong><span>{stopWrites}</span></div>
                      {stopMessage ? <p>{stopMessage}</p> : null}
                    </>
                  ) : (
                    <>
                      <div className="cr-blocked-result-heading"><Icon name="close" size={15} /><strong>BLOCKED BEFORE WRITE</strong><span>0 writes made</span></div>
                      <p>Rule <code>plan != team</code> would touch {broadRuleCustomers.length} healthy customers ({broadRuleCustomers.map((customer) => customer.name.split(" ")[0]).join(", ")}). <strong>Code BLOCKED.</strong></p>
                    </>
                  )}
                </div>
              ) : null}
            </article>
          </section>

          <div className="cr-reset-row">
            <button className="cr-reset-button" type="button" onClick={resetStory}><Icon name="reset" size={14} /> Reset story</button>
            <span>Demo state only · no customer data is stored</span>
          </div>

          <details className="cr-judges" id="cr-judges" ref={judgesRef}>
            <summary className="cr-judges-summary">
              <span className="cr-judges-summary-icon"><Icon name="terminal" size={17} /></span>
              <span className="cr-judges-summary-copy"><strong>For judges</strong><small>Commands, segment logic, timeline, and sample token usage</small></span>
              <span className="cr-judges-toggle"><span>View evidence</span><Icon name="chevron" size={16} /></span>
            </summary>
            <div className="cr-judges-content">
              <div className="cr-evidence-grid">
                <section className="cr-evidence-card cr-evidence-card--commands">
                  <div className="cr-evidence-heading"><span className="cr-evidence-icon"><Icon name="terminal" size={15} /></span><div><p className="cr-micro-label">CLI TRACE</p><h3>Commands that ran</h3></div></div>
                  <ol className="cr-command-list">
                    {commands.map((command, index) => <li key={`${index}-${command}`}><span className="cr-command-number">0{index + 1}</span><code>{command}</code><button className="cr-copy-button" type="button" aria-label={`Copy command ${index + 1}`} onClick={() => navigator.clipboard?.writeText(command).catch(() => {})}>Copy</button></li>)}
                  </ol>
                </section>
                <section className="cr-evidence-card">
                  <div className="cr-evidence-heading"><span className="cr-evidence-icon cr-evidence-icon--teal"><Icon name="shield" size={15} /></span><div><p className="cr-micro-label">SEGMENT CONFIG</p><h3>Rule JSON</h3></div></div>
                  <pre className="cr-rule-json"><code>{JSON.stringify({ rules: [{ property: "plan", operator: "EQUAL", value: "legacy" }] }, null, 2)}</code></pre>
                </section>
              </div>

              <section className="cr-timeline-card">
                <div className="cr-evidence-heading"><span className="cr-evidence-icon cr-evidence-icon--amber"><Icon name="clock" size={15} /></span><div><p className="cr-micro-label">INCIDENT TIMELINE · UTC</p><h3>From report to safe action</h3></div></div>
                <ol className="cr-timeline-list">
                  <li><time>11:30:00</time><span className="cr-timeline-marker cr-timeline-marker--bad" /><div><strong>Ticket received</strong><small>{reporter?.name ?? "An Nguyen"} reports CSV export returning HTTP 500</small></div></li>
                  <li><time>11:30:08</time><span className="cr-timeline-marker" /><div><strong>12 identities evaluated</strong><small>{failingCustomers.length} failing · {healthyCustomers.length} healthy · cohort isolated</small></div></li>
                  <li><time>11:30:16</time><span className="cr-timeline-marker cr-timeline-marker--teal" /><div><strong>Approval checkpoint</strong><small>Mai reviews the legacy-only segment before applying</small></div></li>
                </ol>
              </section>

              <section className="cr-evidence-card cr-token-card">
                <div className="cr-evidence-heading"><span className="cr-evidence-icon cr-evidence-icon--violet">Aa</span><div><p className="cr-micro-label">TOKEN USAGE · SAMPLE</p><h3>With skill vs. baseline</h3></div><span className="cr-sample-label">SAMPLE NUMBERS</span></div>
                <div className="cr-token-table-wrap">
                  <table className="cr-token-table">
                    <thead><tr><th scope="col">Case</th><th scope="col">Skill</th><th scope="col">No skill</th><th scope="col">Saved</th></tr></thead>
                    <tbody>{tokens.map((item) => {
                      const saved = item.baseline > 0 ? Math.round((1 - item.skill / item.baseline) * 100) : 0
                      return <tr key={item.case}><th scope="row">{item.case}</th><td>{Number(item.skill).toLocaleString()}</td><td>{Number(item.baseline).toLocaleString()}</td><td className="cr-token-saved">{saved}%</td></tr>
                    })}</tbody>
                  </table>
                </div>
                <p className="cr-token-note">Illustrative sample only. Token counts are not measured live.</p>
              </section>

              <BenchmarkCard bench={bench} />
            </div>
          </details>

          <footer className="cr-footer"><span className="cr-footer-brand"><span className="cr-footer-mark"><Icon name="shield" size={13} /></span>COHORT RESCUE</span><span>Customer data simulated · HTTP and Flagsmith API calls are real</span><span>Built for safer rollbacks</span></footer>
        </div>
      </div>
    </main>
  )
}
