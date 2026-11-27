import { useEffect, useMemo, useRef, useState } from "react"

const word = count => ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"][count] ?? count
const motion = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'

const STORY_STEPS = [
  { id: "cr-ticket", label: "Ticket" },
  { id: "cr-customers", label: "Customers" },
  { id: "cr-options", label: "Options" },
  { id: "cr-rescue", label: "Rescue" },
  { id: "cr-agent-run", label: "Agent run" },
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

function CustomerTile({ customer, status, flipIndex, preview }) {
  const initials = customer.name.split(" ").map((part) => part[0]).join("").slice(0, 2)
  const rescued = status === "rescued"
  const failing = status === "failing"
  const stateLabel = rescued ? "Fine · classic export" : failing ? "Broken · new export" : status === "healthy" ? "Fine · new export" : "Export unverified"

  return (
    <article
      className={`cr-customer-tile ${failing ? "cr-customer-tile--failing" : ""} ${rescued ? "cr-customer-tile--rescued" : ""} ${preview ? `cr-preview--${preview.tone}` : ""}`.trim()}
      style={rescued ? { "--cr-flip-delay": `${flipIndex * 70}ms` } : undefined}
      aria-label={`${customer.name}, ${customer.plan} plan. ${stateLabel}${customer.reported ? ". Reported this issue" : ""}.`}
    >
      <div className="cr-customer-topline">
        <span className={`cr-avatar ${failing ? "cr-avatar--coral" : rescued ? "cr-avatar--teal" : ""}`}>{initials}</span>
        <span className={`cr-status-icon ${status === 'unverified' ? 'cr-status-icon--unknown' : failing ? "cr-status-icon--bad" : "cr-status-icon--good"}`} aria-hidden="true">
          <Icon name={status === 'unverified' ? 'clock' : failing ? "close" : "check"} size={13} />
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
      {preview ? <p className="cr-preview-label">{preview.label}</p> : null}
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
  const labels = {
    replay: "Replay", skip: "Skip replay", playing: "REPLAYING", complete: "REPLAY COMPLETE",
    ticket: "CUSTOMER TICKET", agent: "AGENT", approvedBy: "Approved by:",
    turns: "turns", cost: "cost", duration: "duration",
  }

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
      <article className="cr-agent-terminal" ref={terminalRef} aria-label={agentRun.model}>
        <header className="cr-agent-terminal-header">
          <span className="cr-agent-window-dots" aria-hidden="true"><i /><i /><i /></span>
          <p className="cr-agent-terminal-title">{agentRun.model} · skill: cohort-rescue</p>{agentRun.sample ? <span className="cr-sample-label">Sample transcript</span> : null}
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
            if (line.kind === "gate") return <div className="cr-agent-line cr-agent-gate" key={line.key}><strong>{"APPROVAL REQUIRED — agent stopped. No production writes yet."}</strong><label>{labels.approvedBy}<input className="cr-agent-approver-field" type="text" value={line.approver ?? ""} readOnly aria-label={`${labels.approvedBy} ${line.approver ?? ""}`} /></label></div>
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
        <p className="cr-agent-caption">{agentRun.sample ? "Sample transcript ·" : "Recorded session ·"} <time dateTime={agentRun.date}>{agentRun.date}</time></p>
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
      <div className="cr-evidence-heading"><span className="cr-evidence-icon cr-evidence-icon--violet">Aa</span><div><p className="cr-micro-label">TOKEN USE · BENCHMARK</p><h3>Token use — with skill vs without</h3></div></div>
      <p className="cr-bench-meta">{bench.sample ? "Sample numbers · " : ""}{bench.model}{bench.measuredAt ? ` · ${bench.measuredAt}` : ""}</p>
      <div className="cr-bench-table-wrap">
        <table className="cr-bench-table">
          <thead><tr><th scope="col">Case</th><th scope="col">Arm</th><th scope="col">Total tokens</th><th scope="col">Cost USD</th><th scope="col">Turns</th><th scope="col">Duration</th><th scope="col">Outcome</th></tr></thead>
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
                <td>{row.turns}</td><td>{row.durationSec == null ? "—" : `${row.durationSec}s`}</td>
                <td><span className={`cr-bench-outcome ${passed ? "cr-bench-outcome--pass" : "cr-bench-outcome--fail"}`} role="img" aria-label={passed ? "Pass" : "Fail"}>{passed ? "✓" : "✗"}</span></td>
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
  data,
  onSimulate = () => {},
  onPlan = () => {},
  onApprove = () => {},
  onBroad = () => {},
  onReset = () => {},
  onReload = () => {},
  onNoisy,
}) {
  const [customers, setCustomers] = useState(data.customers)
  const [preparingApply, setPreparingApply] = useState(false)
  const commands = data.commands || []
  const agentRun = data.agentRun
  const storySteps = useMemo(() => STORY_STEPS.filter(step => step.id !== 'cr-agent-run' || Boolean(agentRun)), [Boolean(agentRun)])
  const unavailable = !data.loading && !data.connected && !customers.length
  const failingCustomers = useMemo(() => customers.filter((customer) => customer.status === "failing"), [customers])
  const healthyCustomers = useMemo(() => customers.filter((customer) => customer.status === "healthy"), [customers])
  const hiddenBrokenCustomers = customers.filter(c => data.simulations?.['only-reporter']?.stillFailing.includes(c.id))
  const broadRuleCustomers = customers.filter(c => data.broad?.ids.includes(c.id))
  const reporter = customers.find((customer) => customer.reported) ?? customers[0]

  const simulations = data.simulations || {}
  const planVisible = Boolean(data.plan || data.applied)
  const rescuedIds = customers.filter(c => c.status === 'rescued').map(c => c.id)
  const applyComplete = rescuedIds.length > 0 && !customers.some(c => !['rescued', 'healthy'].includes(c.status))
  const isApplying = preparingApply || data.busy === 'apply'
  const broadBlocked = Boolean(data.broad)
  const stop = data.broad?.code === 4
  const disabled = Boolean(preparingApply || data.loading || data.busy || !data.connected || data.serverBusy)
  const plan = data.plan || data.applied
  const [preview, setPreview] = useState(null)
  const [tourActive, setTourActive] = useState(false)
  const [activeStep, setActiveStep] = useState(0)
  const timeoutRef = useRef([])
  const judgesRef = useRef(null)
  const stressResultRef = useRef(null)
  const bannerRef = useRef(null)
  useEffect(() => {
    const banner = bannerRef.current
    if (!banner) return
    const measure = () => banner.parentElement.style.setProperty('--cr-banner-height', `${banner.offsetHeight}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(banner)
    return () => observer.disconnect()
  }, [data.pages, data.mode])
  useEffect(() => {
    if (!data.broad) return
    const frame = requestAnimationFrame(() => stressResultRef.current?.scrollIntoView({ behavior: motion(), block: 'center' }))
    return () => cancelAnimationFrame(frame)
  }, [data.broad])

  useEffect(() => {
    if ((preview === 'plan' && !data.plan) || (preview === 'broad' && !data.broad) ||
      (['only-reporter', 'all-off'].includes(preview) && !simulations[preview])) setPreview(null)
  }, [preview, data.plan, data.broad, data.simulations])

  useEffect(() => {
    const changed = data.customers.filter(c => c.status === 'rescued' && customers.find(before => before.id === c.id)?.status === 'failing')
    if (!changed.length || motion() === 'instant') { setCustomers(data.customers); return }
    const timers = changed.map((customer, index) => window.setTimeout(() => {
      setCustomers(current => current.map(c => c.id === customer.id ? customer : c))
    }, 100 + index * 350))
    timers.push(window.setTimeout(() => setCustomers(data.customers), 100 + changed.length * 350))
    return () => timers.forEach(window.clearTimeout)
  }, [data.customers])

  const showGrid = () => new Promise(resolve => {
    // Wait for the preview DOM to settle before measuring. Scroll anchoring must
    // not keep focus on an action card while the grid above changes height.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const grid = document.getElementById('cr-customers')
      if (!grid) { resolve(); return }
      window.scrollTo({ top: window.scrollY + grid.getBoundingClientRect().top - 90 - (bannerRef.current?.offsetHeight || 0), behavior: motion() })
      // Presentation pacing only: the API has not been called at this point.
      const timer = window.setTimeout(resolve, motion() === 'instant' ? 0 : 650)
      timeoutRef.current.push(timer)
    }))
  })
  const previewFor = customer => {
    if (preview === 'only-reporter') {
      const result = simulations[preview]
      if (result?.stillFailing.includes(customer.id)) return { tone: 'broken', label: 'never reported · still broken' }
      if (customer.reported && result?.customers.find(c => c.identifier === customer.id)?.status === 200) return { tone: 'recover', label: 'would recover' }
    }
    if (preview === 'all-off' && simulations[preview]?.lostV2.includes(customer.id)) return { tone: 'lost', label: 'loses new export' }
    if (preview === 'plan' && data.plan?.changes.includes(customer.id)) return { tone: 'recover', label: 'matches rescue rule' }
    if (preview === 'broad' && data.broad?.ids.includes(customer.id)) return { tone: 'touched', label: 'would be touched' }
    return null
  }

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

  useEffect(() => () => timeoutRef.current.forEach((timer) => window.clearTimeout(timer)), [])

  const clearTimers = () => {
    timeoutRef.current.forEach((timer) => window.clearTimeout(timer))
    timeoutRef.current = []
  }

  const startStory = () => {
    clearTimers()
    setTourActive(true)
    const steps = storySteps.map((step) => step.id)
    document.getElementById(steps[0])?.scrollIntoView({ behavior: motion(), block: "start" })
    steps.slice(1).forEach((id, index) => {
      const timer = window.setTimeout(() => {
        document.getElementById(id)?.scrollIntoView({ behavior: motion(), block: "center" })
        if (index === steps.length - 2) setTourActive(false)
      }, (index + 1) * 9000)
      timeoutRef.current.push(timer)
    })
  }

  const stopStory = () => {
    clearTimers()
    setTourActive(false)
  }

  const runSimulation = async (mode) => {
    if (await onSimulate(mode)) { setPreview(mode); await showGrid() }
  }

  const createPlan = async () => {
    if (await onPlan()) { setPreview('plan'); await showGrid() }
  }

  const applyPlan = async () => {
    if (disabled || applyComplete || !data.plan) return
    clearTimers()
    setTourActive(false)
    setPreparingApply(true)
    setPreview(null)
    await showGrid()
    try { await onApprove() }
    finally { setPreparingApply(false) }
  }

  const blockBroadRule = async () => {
    if (await onBroad()) setPreview('broad')
  }

  const resetStory = async () => {
    clearTimers()
    setTourActive(false)
    setPreview(null)
    setActiveStep(0)
    if (await onReset()) window.scrollTo({ top: 0, behavior: motion() })
  }

  const openJudges = (event) => {
    event.preventDefault()
    if (judgesRef.current) {
      judgesRef.current.open = true
      judgesRef.current.scrollIntoView({ behavior: motion(), block: "start" })
    }
  }

  const rescuedCount = rescuedIds.length
  const brokenCount = failingCustomers.length
  const counterText = applyComplete
    ? `0 broken · ${healthyCustomers.length} still on the new export`
    : data.loading ? 'Checking customer exports…' : unavailable ? 'Customer status unavailable' : `${brokenCount} broken · ${healthyCustomers.length} fine${rescuedCount ? ` · ${rescuedCount} rescued` : ""}${customers.some(c => c.status === 'unverified') ? ' · unverified exports' : ''}`

  return (
    <main className={`cr-shell${data.pages || data.mode === 'live' ? ' cr-shell--pages' : ''}`}>
      {data.pages ? <div className="cr-recorded-banner" ref={bannerRef}>Recorded from a real run against self-hosted Flagsmith on 27 Nov 2026 · nothing here writes to Flagsmith · run it yourself: <a href="README.md">see README</a></div> : data.mode === 'live' ? <div className="cr-recorded-banner" ref={bannerRef}>Live: writes to a demo Flagsmith Cloud project · shared with other visitors · press Reset story if someone else is mid-way</div> : null}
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
            <span className={`cr-connection ${!data.connected ? 'cr-text-coral' : ''}`}><i className="cr-connection-dot" /> {data.mock ? 'Sample preview · no writes' : data.loading ? 'Connecting to Flagsmith…' : data.connected ? 'Flagsmith connected' : 'Flagsmith unreachable'}</span>
          </div>
        </header>

        <section className="cr-hero" id="top" aria-labelledby="cr-hero-title">
          <div className="cr-hero-copy">
            <p className="cr-eyebrow cr-hero-eyebrow"><span className="cr-eyebrow-pip" />FEATURE FLAG INCIDENT <span className="cr-eyebrow-divider">·</span> FLAGSMITH</p>
            <h1 id="cr-hero-title">One customer reported it.<br /><span className={rescuedCount && !brokenCount ? 'cr-text-teal' : 'cr-text-coral'}>{data.loading ? 'Checking the impact.' : unavailable ? 'Status unavailable.' : rescuedCount && !brokenCount ? `${word(rescuedCount)} are safe again.` : `${word(brokenCount)} are broken.`}</span><br /><span className="cr-text-teal">{data.loading || unavailable ? 'Every export matters.' : `${word(healthyCustomers.length)} ${rescuedCount ? 'kept their upgrade.' : 'are fine.'}`}</span></h1>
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
              <span className="cr-impact-id">DEMO</span>
            </div>
            <div className="cr-impact-flag-row">
              <span className="cr-flag-icon"><Icon name="spark" size={18} /></span>
              <div><p className="cr-micro-label">FEATURE FLAG</p><strong>csv_export_v2</strong></div>
              <span className="cr-enabled-pill">ENABLED</span>
            </div>
            <div className="cr-impact-divider" />
            <div className="cr-impact-count-row">
              <div><strong className="cr-impact-count cr-text-coral">{data.loading || unavailable ? '—' : failingCustomers.length}</strong><span>broken</span></div>
              <span className="cr-impact-count-divider">/</span>
              <div><strong className="cr-impact-count cr-text-teal">{data.loading || unavailable ? '—' : healthyCustomers.length}</strong><span>healthy</span></div>
              <div className="cr-impact-total"><strong>{customers.length}</strong><span>identities checked</span></div>
            </div>
            <div className="cr-impact-meter" role="img" aria-label={`${failingCustomers.length} failing and ${healthyCustomers.length} healthy customers`}>
              {customers.map((customer) => <i key={customer.id} className={`cr-meter-segment ${customer.status === 'failing' ? 'cr-meter-segment--bad' : customer.status === 'unverified' ? 'cr-meter-segment--unknown' : ''}`} />)}
            </div>
            <p className="cr-impact-footnote"><Icon name="clock" size={13} /> Last evaluated <strong>{data.evaluatedAt ? new Date(data.evaluatedAt).toLocaleTimeString('en-GB') : 'not yet'}</strong></p>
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
          {data.error ? <div className="cr-blocked-result cr-load-error" role="alert"><p>{data.error}</p><button className="cr-button cr-button--secondary" disabled={Boolean(data.busy || data.loading)} onClick={onReload}>Reload customer status</button></div> : null}
          {data.busy ? <p className="cr-operation" role="status">{isApplying ? `Applying… checking ${customers.length} exports` : `${data.busy === 'simulate' ? 'Simulating alternatives' : data.busy === 'plan' ? 'Finding the broken cohort' : data.busy === 'reset' ? 'Resetting story' : 'Checking broad rule'}…`}</p> : null}
          <section className="cr-story-section cr-ticket-section" aria-labelledby="cr-ticket-title">
            <SectionHeading number="01" eyebrow="THE SUPPORT TICKET" title="The report was specific. The blast radius wasn’t." description="A single signal is a starting point, not a cohort." id="cr-ticket" />
            <article className="cr-ticket-card">
              <div className="cr-ticket-meta">
                <div className="cr-ticket-label"><span className="cr-ticket-icon"><Icon name="terminal" size={15} /></span><span>SUPPORT TICKET</span></div>
                <span className="cr-ticket-id">Demo ticket <span>·</span> <span className="cr-priority-dot" /> High priority</span>
              </div>
              <div className="cr-chat-row">
                <span className="cr-chat-avatar">{reporter?.name?.split(" ").map((part) => part[0]).join("").slice(0, 2) ?? "AN"}</span>
                <div className="cr-chat-content">
                  <div className="cr-chat-author-row"><strong>{reporter?.name ?? "Loading customer…"}</strong><span>Customer · {reporter?.plan ? `${reporter.plan[0].toUpperCase()}${reporter.plan.slice(1)}` : 'Unknown'} plan</span></div>
                  <blockquote>“Export to CSV gives me a 500 error. I have to file my books by the end of the month.”</blockquote>
                </div>
              </div>
              <div className="cr-ticket-assignee"><span className="cr-assignee-avatar">M</span><span>Assigned to <strong>Mai</strong> <span className="cr-ticket-team">· Support</span></span><span className="cr-ticket-open"><i /> Investigating</span></div>
            </article>
          </section>

          <div className="cr-stage">
          <section className="cr-story-section cr-customers-section" aria-labelledby="cr-customers-title">
            <SectionHeading number="02" eyebrow="THE CUSTOMER COHORT" title={customers.length ? `One report. ${word(customers.length)} identities.` : 'One report. Checking the cohort.'} description="Compare the same flag evaluation across every customer — not just the one who wrote in." id="cr-customers" />
            <div className="cr-cohort-panel" aria-busy={Boolean(data.loading || isApplying)}>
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
              {preview ? <div className="cr-preview-toolbar"><span>Preview only · {preview === 'broad' ? 'plan = pro' : preview === 'plan' ? `${data.plan?.rule.key} = ${data.plan?.rule.value}` : preview === 'all-off' ? 'Everyone off' : 'Only fix An'}</span><button className="cr-text-link" onClick={() => setPreview(null)}>Clear preview ×</button></div> : null}
              <div className="cr-customer-grid">
                {data.loading ? Array.from({ length: 12 }, (_, i) => <div className="cr-customer-tile cr-skeleton" key={i} aria-label="Loading customer" />) : null}
                {customers.map((customer, index) => {
                  const rescued = rescuedIds.includes(customer.id)
                  const status = rescued ? "rescued" : customer.status
                  const flipIndex = rescued ? rescuedIds.indexOf(customer.id) : index
                  return !data.loading && <CustomerTile key={customer.id} customer={customer} status={status} flipIndex={flipIndex} preview={previewFor(customer)} />
                })}
              </div>
              <div className="cr-cohort-foot"><Icon name="shield" size={14} /><span>Flag <code>csv_export_v2</code> · evaluation scoped to one identity at a time</span></div>
            </div>
          </section>

          <div className="cr-action-column">
          <section className="cr-story-section" aria-labelledby="cr-options-title">
            <SectionHeading number="03" eyebrow="THREE WAYS TO RESPOND" title="A quick fix can create a bigger incident." description="Try the obvious options first. See exactly who each one leaves behind." id="cr-options" />
            <div className="cr-option-grid">
              <article className="cr-option-card">
                <div className="cr-option-topline"><span className="cr-option-index">01</span><span className="cr-mode-badge">SIMULATION · NO WRITES</span></div>
                <div className="cr-option-icon cr-option-icon--amber"><Icon name="spark" size={17} /></div>
                <h3>Only fix {reporter?.name?.split(" ")[0] ?? "An"}</h3>
                <p className="cr-option-description">Target the person who raised the ticket. Everyone else stays on the new export.</p>
                <button disabled={disabled} className="cr-button cr-button--secondary cr-option-button" type="button" onClick={() => runSimulation("only-reporter")}>
                  Simulate customer fix <Icon name="arrow" size={14} />
                </button>
                <div className="cr-option-result-slot">
                  {simulations['only-reporter'] ? <SimulationResult>Still broken: {hiddenBrokenCustomers.length} customers who never reported ({hiddenBrokenCustomers.map(c => c.name.split(' ')[0]).join(', ') || 'none'})</SimulationResult> : <p className="cr-result-prompt">The unseen cohort stays out of scope.</p>}
                </div>
              </article>

              <article className="cr-option-card">
                <div className="cr-option-topline"><span className="cr-option-index">02</span><span className="cr-mode-badge">SIMULATION · NO WRITES</span></div>
                <div className="cr-option-icon cr-option-icon--amber"><Icon name="close" size={17} /></div>
                <h3>Turn it off for everyone</h3>
                <p className="cr-option-description">Disable the feature globally. It stops the errors, but rolls back the healthy cohort too.</p>
                <button disabled={disabled} className="cr-button cr-button--secondary cr-option-button" type="button" onClick={() => runSimulation("all-off")}>
                  Simulate global off <Icon name="arrow" size={14} />
                </button>
                <div className="cr-option-result-slot">
                  {simulations['all-off'] ? <SimulationResult>{simulations['all-off'].lostV2.length} healthy customers lose the new export</SimulationResult> : <p className="cr-result-prompt">A broad rollback has a cost.</p>}
                </div>
              </article>

              <article className="cr-option-card cr-option-card--featured" id="cr-rescue">
                <div className="cr-option-topline"><span className="cr-option-index cr-option-index--teal">03</span><span className="cr-mode-badge cr-mode-badge--teal">{data.mock ? 'SAMPLE · NO WRITES' : 'WRITES AFTER APPROVAL'}</span></div>
                <div className="cr-option-icon cr-option-icon--teal"><Icon name="shield" size={18} /></div>
                <h3>Cohort Rescue</h3>
                <p className="cr-option-description">Match the failing plan only. Healthy customers keep the version that works.</p>
                <button disabled={disabled || !failingCustomers.length} className="cr-button cr-button--teal cr-option-button" type="button" onClick={createPlan}>
                  {planVisible ? "Refresh rescue plan" : "Find the broken cohort"} <Icon name="arrow" size={14} />
                </button>
                <div className="cr-option-result-slot cr-option-result-slot--plan">
                  {planVisible ? (
                    <div className="cr-rescue-plan" role="region" aria-label="Cohort rescue plan">
                      <div className="cr-plan-rule-row"><span className="cr-plan-step">{data.applied ? 'APPLIED RULE' : 'PROPOSED RULE'}</span><code>{plan.rule.key} = {plan.rule.value}</code></div>
                      <div className="cr-plan-chips"><span className="cr-plan-chip cr-plan-chip--changes">changes {plan.changes.length}</span><span className="cr-plan-chip">leaves {plan.controls.length} untouched</span></div>
                      <div className="cr-plan-approver"><span className="cr-approver-avatar">M</span><span>Approver <strong>Mai</strong></span><span className="cr-approval-status">{data.applied || applyComplete ? "APPLIED" : isApplying ? "APPLYING" : "REVIEW REQUIRED"}</span></div>
                      <button className="cr-button cr-button--approve" type="button" onClick={applyPlan} disabled={disabled || applyComplete || !data.plan}>
                        <Icon name={data.applied || applyComplete ? "check" : "shield"} size={15} />
                        {isApplying ? `Applying… checking ${customers.length} exports` : data.applied || applyComplete ? "Rescue applied" : "Approve & apply"}
                      </button>
                    </div>
                  ) : <p className="cr-result-prompt cr-result-prompt--teal">Preview the exact segment before any change.</p>}
                </div>
                {data.applied ? <div className="cr-receipt" role="status"><p className="cr-micro-label">FLAGSMITH RECEIPT{data.mock ? ' · CAPTURED SAMPLE' : ''}</p><code>{data.applied.rule.key} = {data.applied.rule.value}</code><span>↓ segment <span title={data.applied.resource.name}>{middleTruncate(data.applied.resource.name)}</span> (ID {data.applied.resource.id})</span><span>↓ {data.applied.flag} override · disabled · priority 0</span><strong>{data.applied.after.customers.filter(c => c.probe.status === 200).length}/{data.applied.after.customers.length} exports OK</strong><time dateTime={data.applied.appliedAt}>{data.applied.appliedAt}</time></div> : null}
              </article>
            </div>
            <div className="cr-scoreboard"><table><caption>Compare the consequences · API snapshots</caption><thead><tr><th>Impact</th><th>Only fix An</th><th>Everyone off</th><th>Cohort Rescue</th></tr></thead><tbody>{[
              ['Still broken', simulations['only-reporter']?.stillFailing.length, simulations['all-off']?.stillFailing.length, plan ? plan.before.customers.filter(c => c.probe.status >= 400 && !plan.changes.includes(c.identifier)).length : undefined],
              ['Healthy customers losing v2', simulations['only-reporter']?.lostV2.length, simulations['all-off']?.lostV2.length, plan ? plan.controls.filter(c => plan.changes.includes(c.identifier)).length : undefined],
              ['Customers touched', simulations['only-reporter']?.customersTouched, simulations['all-off']?.customersTouched, plan?.changes.length],
            ].map(([label, ...values]) => <tr key={label}><th scope="row">{label}</th>{values.map((value, i) => <td key={i}>{value ?? '—'}</td>)}</tr>)}</tbody></table></div>
          </section>

          {agentRun ? <section className="cr-story-section cr-agent-run-section" aria-labelledby="cr-agent-run">
            <SectionHeading number="04" eyebrow="AGENT SESSION" title="An AI agent ran this, with a human in the loop" id="cr-agent-run" />
            <AgentRunReplay key={JSON.stringify(agentRun)} agentRun={agentRun} />
          </section> : null}

          <section className="cr-story-section cr-stress-section" aria-labelledby="cr-stress-title">
            <SectionHeading number={agentRun ? "05" : "04"} eyebrow="GUARDRAILS BEFORE WRITE" title="The broad rule gets stopped." description="A rescue should be precise. This one fails the safety check before it can touch Flagsmith." id="cr-stress" />
            <article className={`cr-stress-card ${broadBlocked ? stop ? "cr-stress-card--stop" : "cr-stress-card--blocked" : ""}`}>
              <div className="cr-stress-main">
                <span className="cr-stress-icon"><Icon name="shield" size={19} /></span>
                <div><p className="cr-stress-kicker">STRESS TEST <span>·</span> {stop ? 'STOP' : 'BLOCKED RULE'}</p><h3>What if the segment is too broad?</h3><p className="cr-stress-copy">A guardrail previews the blast radius before any write is allowed.</p></div>
              </div>
              <button disabled={disabled} className="cr-button cr-button--danger" type="button" onClick={blockBroadRule}>
                Try a rule that&apos;s too broad <Icon name="arrow" size={14} />
              </button>
              {onNoisy ? <button disabled={disabled} className="cr-button cr-button--danger cr-noisy-button" type="button" onClick={() => { setPreview(null); onNoisy() }}>Try the noisy scenario</button> : null}
              {broadBlocked ? (
                <div className={`cr-blocked-result ${stop ? "cr-blocked-result--stop" : ""}`} role="alert" ref={stressResultRef}>
                  {stop ? <><div className="cr-blocked-result-heading"><Icon name="shield" size={15} /><strong>STOPPED — HUMAN REVIEW REQUIRED</strong><span>NO WRITES MADE</span></div><p>{data.broad.message}</p></> : <>
                  <div className="cr-blocked-result-heading"><Icon name="close" size={15} /><strong>BLOCKED BEFORE WRITE</strong><span>0 writes made</span></div>
                  <p>Rule <code>plan = pro</code> would touch {broadRuleCustomers.length} healthy customers ({broadRuleCustomers.map((customer) => customer.name.split(" ")[0]).join(", ")}). <strong>Code BLOCKED.</strong></p></>}
                </div>
              ) : null}
            </article>
          </section>
          </div>
          </div>

          <div className="cr-reset-row">
            <button disabled={disabled} className="cr-reset-button" type="button" onClick={resetStory}><Icon name="reset" size={14} /> Reset story</button>
            <span>Demo state only · no customer data is stored</span>
          </div>

          <details className="cr-judges" id="cr-judges" ref={judgesRef}>
            <summary className="cr-judges-summary">
              <span className="cr-judges-summary-icon"><Icon name="terminal" size={17} /></span>
              <span className="cr-judges-summary-copy"><strong>For judges</strong><small>Commands, segment logic, timeline, and recorded evidence</small></span>
              <span className="cr-judges-toggle"><span>View evidence</span><Icon name="chevron" size={16} /></span>
            </summary>
            <div className="cr-judges-content">
              <div className="cr-evidence-grid">
                <section className="cr-evidence-card cr-evidence-card--commands">
                  <div className="cr-evidence-heading"><span className="cr-evidence-icon"><Icon name="terminal" size={15} /></span><div><p className="cr-micro-label">CLI TRACE</p><h3>Commands that ran</h3></div></div>
                  {!commands.length ? <p className="cr-section-description">{data.markdown ? 'This captured incident has no executed CLI command log. See the original note below.' : 'No rescue applied yet'}</p> : null}
                  <ol className="cr-command-list">
                    {commands.map((command, index) => <li key={`${index}-${command}`}><span className="cr-command-number">0{index + 1}</span><code>{command}</code><button className="cr-copy-button" type="button" aria-label={`Copy command ${index + 1}`} onClick={() => navigator.clipboard?.writeText(command).catch(() => {})}>Copy</button></li>)}
                  </ol>
                </section>
                <section className="cr-evidence-card">
                  <div className="cr-evidence-heading"><span className="cr-evidence-icon cr-evidence-icon--teal"><Icon name="shield" size={15} /></span><div><p className="cr-micro-label">SEGMENT CONFIG</p><h3>Rule JSON</h3></div></div>
                  <pre className="cr-rule-json"><code>{plan ? JSON.stringify({ type: 'ALL', rules: [{ type: 'ANY', conditions: [{ property: plan.rule.key, operator: 'EQUAL', value: plan.rule.value }] }] }, null, 2) : 'Generate a rescue plan to inspect its rule.'}</code></pre>
                </section>
              </div>

              <section className="cr-timeline-card">
                <div className="cr-evidence-heading"><span className="cr-evidence-icon cr-evidence-icon--amber"><Icon name="clock" size={15} /></span><div><p className="cr-micro-label">INCIDENT TIMELINE · UTC</p><h3>From report to safe action</h3></div></div>
                <ol className="cr-timeline-list">
                  {data.time ? <li><time dateTime={data.time}>{new Date(data.time).toLocaleString('en-GB', { timeZone: 'UTC' })} UTC</time><span className="cr-timeline-marker cr-timeline-marker--teal" /><div><strong>Approved by {data.approvedBy}</strong><small>Recorded rescue · {data.mock ? 'captured sample' : 'incident evidence'}</small></div></li> : <li>No rescue applied yet</li>}
                </ol>
                <pre className="cr-rule-json cr-incident-note">{data.evidenceError ? `Evidence unavailable: ${data.evidenceError}` : data.markdown || 'No rescue applied yet'}</pre>
              </section>

              <BenchmarkCard bench={data.bench} />
            </div>
          </details>

          <footer className="cr-footer"><span className="cr-footer-brand"><span className="cr-footer-mark"><Icon name="shield" size={13} /></span>COHORT RESCUE</span><span>{data.mock ? 'Captured API samples · no Flagsmith writes' : 'Customer data simulated · HTTP and Flagsmith API calls are real'}</span><span>Built for safer rollbacks</span></footer>
        </div>
      </div>
    </main>
  )
}
