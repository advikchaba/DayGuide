import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Button, Card, SectionTitle, Spinner } from '../components/ui'
import { api, ApiError } from '../lib/api'
import type { ConcentrationRules, ConcentrationState } from '../lib/types'
import { useAuth } from '../state/AuthContext'
import { useToast } from '../state/ToastContext'

const DURATIONS = [15, 25, 45, 60, 90]

function formatSeconds(total: number): string {
  const safe = Math.max(0, Math.floor(total))
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  return `${minutes}:${seconds.toString().padStart(2, '0')}`
}

export function ConcentrationPage() {
  const { profile, refresh } = useAuth()
  const { push } = useToast()

  const [state, setState] = useState<ConcentrationState | null>(null)
  const [rules, setRules] = useState<ConcentrationRules | null>(null)
  const [loading, setLoading] = useState(true)
  const [minutes, setMinutes] = useState(25)
  const [busy, setBusy] = useState(false)
  const [clock, setClock] = useState(Date.now())
  const lastTick = useRef(Date.now())
  const lastWarning = useRef('')
  const appHidden = useRef(false)
  const hiddenStart = useRef<number | null>(null)
  const backgroundSeconds = useRef(0)

  // The Android WebView wrapper reports when the app goes to the background.
  useEffect(() => {
    const onVisibility = (event: Event) => {
      appHidden.current = Boolean((event as CustomEvent<boolean>).detail)
    }
    window.addEventListener('dayguide-visibility', onVisibility)
    ;(window as unknown as { __dayguideSetHidden?: (hidden: boolean) => void }).__dayguideSetHidden = (
      hidden: boolean,
    ) => {
      const now = Date.now()
      if (hidden) {
        if (hiddenStart.current === null) hiddenStart.current = now
      } else if (hiddenStart.current !== null) {
        backgroundSeconds.current += Math.max(0, (now - hiddenStart.current) / 1000)
        hiddenStart.current = null
      }
      appHidden.current = hidden
      window.dispatchEvent(new CustomEvent('dayguide-visibility', { detail: hidden }))
    }
    return () => {
      window.removeEventListener('dayguide-visibility', onVisibility)
      delete (window as unknown as { __dayguideSetHidden?: (hidden: boolean) => void }).__dayguideSetHidden
    }
  }, [])

  const load = useCallback(async () => {
    try {
      const [nextState, nextRules] = await Promise.all([
        api.get<ConcentrationState>('/concentration/state'),
        api.get<ConcentrationRules>('/concentration/rules'),
      ])
      setState(nextState)
      setRules(nextRules)
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not load Concentration mode.', 'error')
    } finally {
      setLoading(false)
    }
  }, [push])

  useEffect(() => {
    void load()
  }, [load])

  // Tick the local timer every second.
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const active = state?.active && state.session
  const sessionId = state?.session?.id
  const sessionMode = state?.session?.mode

  // Report this device's foreground state every few seconds while the browser/
  // app session is active. The server ignores this when the desktop agent is
  // reporting, so the same second is never counted twice.
  useEffect(() => {
    if (!active || sessionMode === 'agent') {
      lastTick.current = Date.now()
      return
    }
    lastTick.current = Date.now()
    let stopped = false

    const beat = async () => {
      if (stopped) return
      const now = Date.now()
      const hidden = document.hidden || appHidden.current
      const seconds = Math.max(1, Math.min(hidden ? 900 : 90, Math.round((now - lastTick.current) / 1000)))
      lastTick.current = now
      const observations: Array<Record<string, unknown>> = []
      if (backgroundSeconds.current >= 1) {
        observations.push({
          app: 'browser',
          title: 'DayGuide was in the background',
          url: '',
          hidden: true,
          seconds: Math.max(1, Math.min(900, Math.round(backgroundSeconds.current))),
        })
        backgroundSeconds.current = 0
      }
      observations.push({
        app: 'browser',
        title: document.title,
        url: window.location.href,
        hidden,
        seconds,
      })
      try {
        const result = await api.post<ConcentrationState>('/concentration/heartbeat', {
          source: 'web',
          observations,
        })
        if (!stopped) setState(result)
      } catch {
        // Keep trying; a short network drop should not end the session.
      }
    }

    const timer = window.setInterval(() => void beat(), 3000)
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [active, sessionMode, sessionId])

  const warning = state?.session?.warning ?? ''
  useEffect(() => {
    if (warning && warning !== lastWarning.current) {
      lastWarning.current = warning
      push(warning, 'info')
      if ('vibrate' in navigator) navigator.vibrate?.([200, 100, 200])
    }
    if (!warning) lastWarning.current = ''
  }, [warning, push])

  const start = async () => {
    setBusy(true)
    try {
      const next = await api.post<ConcentrationState>('/concentration/start', { minutes, mode: 'browser' })
      setState(next)
      push('Concentration mode started. Stay on study work.', 'success')
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not start concentration mode.', 'error')
    } finally {
      setBusy(false)
    }
  }

  const stop = async () => {
    setBusy(true)
    try {
      const next = await api.post<ConcentrationState>('/concentration/stop')
      setState(next)
      lastWarning.current = ''
      push('Session ended.', 'info')
      await refresh()
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not stop the session.', 'error')
    } finally {
      setBusy(false)
    }
  }

  if (loading || !state || !rules) {
    return (
      <div className="flex items-center gap-3 text-muted">
        <Spinner /> Loading focus mode…
      </div>
    )
  }

  const subscribed = profile?.is_subscribed || state.subscribed

  if (!subscribed) {
    return (
      <div className="space-y-6">
        <SectionTitle
          title="Concentration mode"
          subtitle="A Plus feature for study time: block games and entertainment on your phone and computer."
        />
        <Card className="space-y-3">
          <Badge tone="gold">Plus only</Badge>
          <p className="text-sm text-muted">
            Concentration mode needs an active plan. Plans are ₹50 per month in India and about $1 per month in
            the USA.
          </p>
          <Link to="/subscription">
            <Button>See plans</Button>
          </Link>
        </Card>
      </div>
    )
  }

  const session = state.session
  const secondsLeft = session?.ends_at
    ? Math.max(0, Math.round((new Date(session.ends_at).getTime() - clock) / 1000))
    : 0

  return (
    <div className="space-y-6">
      <SectionTitle
        title="Concentration mode"
        subtitle="Study sessions that keep games and entertainment out, while study material stays allowed."
        action={<Badge tone={active ? 'success' : 'neutral'}>{active ? 'Session on' : 'Not running'}</Badge>}
      />

      {warning ? (
        <div className="rounded-lg bg-amber-400/10 px-4 py-3 text-sm font-medium text-amber-100/90">
          {warning}
        </div>
      ) : null}

      {active && session ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-muted">Session ends in</p>
              <p className="text-4xl font-bold">{formatSeconds(secondsLeft)}</p>
            </div>
            <div className="text-right text-sm">
              <p className="text-muted">
                Blocked time: <strong className="text-ink">{session.blocked_seconds}s</strong>
              </p>
              <p className="text-muted">
                ELO lost: <strong className={session.elo_deducted > 0 ? 'text-rose-300' : 'text-ink'}>{session.elo_deducted}</strong>
              </p>
            </div>
          </div>

          {session.in_grace ? (
            <div className="rounded-lg bg-amber-400/10 px-3 py-2.5 text-sm text-amber-100/90">
              Warning: come back to DayGuide. ELO starts dropping in {session.grace_seconds_left} seconds.
            </div>
          ) : session.blocked_seconds > state.grace_seconds ? (
            <div className="rounded-lg bg-rose-500/10 px-3 py-2.5 text-sm text-rose-200">
              ELO is dropping: 1 ELO for every {state.elo_every_seconds} seconds a blocked app stays open.
            </div>
          ) : (
            <p className="text-sm text-muted">
              You are in the clear. If a blocked app opens, you get {state.grace_seconds} seconds to close it
              before ELO drops. Keep DayGuide open in front and a blocked app in the background costs nothing.
            </p>
          )}

          {state.blocked_now && state.blocked_reason ? (
            <p className="text-sm font-medium text-rose-200">Blocked: {state.blocked_reason}</p>
          ) : null}

          <Button variant="danger" loading={busy} onClick={() => void stop()}>
            End session
          </Button>
        </Card>
      ) : (
        <Card className="space-y-4">
          <h3 className="font-bold">Start a study session</h3>
          <p className="text-sm text-muted">
            Pick how long you will study. While the session runs, DayGuide watches for blocked apps and
            entertainment. You lose 1 ELO for every {state.elo_every_seconds} seconds a blocked app stays open
            after the first {state.grace_seconds} seconds (2 minutes).
          </p>
          <div className="flex flex-wrap gap-2">
            {DURATIONS.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setMinutes(option)}
                className={[
                  'focus-ring rounded-lg px-3 py-2 text-sm font-bold transition',
                  minutes === option ? 'bg-surface-2 text-ink' : 'bg-surface text-muted hover:text-ink',
                ].join(' ')}
              >
                {option} min
              </button>
            ))}
          </div>
          <Button loading={busy} onClick={() => void start()}>
            Start concentration mode
          </Button>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3">
          <h3 className="font-bold">What is blocked</h3>
          <p className="text-sm text-muted">
            Games and entertainment apps such as {rules.blacklisted_apps.slice(0, 12).join(', ')}, and more.
          </p>
          <p className="text-sm text-muted">{rules.youtube_policy}</p>
          <ul className="space-y-1 text-xs text-muted">
            <li>• Study keywords allowed: lecture, tutorial, course, exam, math, physics, coding, neet, jee and more.</li>
            <li>• Browser tabs with game or entertainment words are blocked.</li>
            <li>• Keep the DayGuide tab open in front. A blocked app in the background does not count.</li>
          </ul>
        </Card>

        <Card className="space-y-3">
          <h3 className="font-bold">Connect your computer</h3>
          <p className="text-sm text-muted">
            The website and Android app watch their own screen. To check the active program and YouTube video
            title on a Windows computer, run the small helper from the project folder:
          </p>
          <pre className="overflow-x-auto rounded-lg bg-surface-2 p-3 text-xs text-ink">
            python tools/concentration_agent.py --email you@example.com --password your-password
          </pre>
          <p className="text-sm text-muted">
            The helper starts a session on its own, checks the program in front every few seconds, and shows a
            warning window when a blocked app is open. It never sends your files anywhere.
          </p>
          <p className="text-xs text-muted">
            The phone app and the computer helper can run together. The computer check takes priority while it
            is active.
          </p>
        </Card>
      </div>
    </div>
  )
}
