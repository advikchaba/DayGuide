import { useCallback, useEffect, useMemo, useState } from 'react'
import { Badge, Button, Card, SectionTitle, Spinner } from '../components/ui'
import { api, ApiError } from '../lib/api'
import { localDateString } from '../lib/time'
import type { CalendarDay, CalendarMonth } from '../lib/types'
import { useToast } from '../state/ToastContext'

const WEEKDAY_HEADS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function shiftMonth(key: string, delta: number): string {
  const [year, month] = key.split('-').map(Number)
  const shifted = new Date(year, month - 1 + delta, 1)
  return monthKey(shifted)
}

function summarise(day: CalendarDay): string {
  const parts: string[] = []
  if (day.tasks) parts.push(`${day.tasks} task${day.tasks === 1 ? '' : 's'}`)
  if (day.perfect) parts.push(`${day.perfect} perfect routine${day.perfect === 1 ? '' : 's'}`)
  if (day.duel_tasks) parts.push(`${day.duel_tasks} duel task${day.duel_tasks === 1 ? '' : 's'}`)
  if (day.proofs) parts.push(`${day.proofs} photo proof${day.proofs === 1 ? '' : 's'}`)
  if (day.coins) parts.push(`${day.coins} coins`)
  if (day.elo) parts.push(`${day.elo > 0 ? '+' : ''}${day.elo} ELO`)
  return parts.join(' · ') || 'No activity'
}

export function CalendarPage() {
  const { push } = useToast()
  const [month, setMonth] = useState(() => monthKey(new Date()))
  const [data, setData] = useState<CalendarMonth | null>(null)
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<string | null>(null)

  const load = useCallback(
    async (key: string) => {
      setLoading(true)
      try {
        const payload = await api.get<CalendarMonth>(
          `/reports/calendar?month=${key}&local_date=${localDateString()}`,
        )
        setData(payload)
      } catch (error) {
        push(error instanceof ApiError ? error.detail : 'Could not load your calendar.', 'error')
      } finally {
        setLoading(false)
      }
    },
    [push],
  )

  useEffect(() => {
    void load(month)
  }, [load, month])

  const todayKey = localDateString()
  const byDate = useMemo(() => {
    const map = new Map<string, CalendarDay>()
    for (const day of data?.days ?? []) map.set(day.date, day)
    return map
  }, [data])

  const selectedDay = selected ? byDate.get(selected) ?? null : null
  const leadingBlanks = data ? Math.max(0, data.first_weekday - 1) : 0

  const goToday = () => setMonth(monthKey(new Date()))

  return (
    <div className="space-y-6">
      <SectionTitle
        title="Calendar"
        subtitle="Every day you used the app, the routines you finished and what you earned."
        action={
          <Button variant="secondary" size="sm" onClick={goToday}>
            This month
          </Button>
        }
      />

      <Card className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <Button variant="ghost" size="sm" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">
            ← Prev
          </Button>
          <p className="text-lg font-extrabold">{data?.label ?? month}</p>
          <Button variant="ghost" size="sm" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month">
            Next →
          </Button>
        </div>

        {loading ? (
          <div className="flex items-center gap-3 py-10 text-muted">
            <Spinner /> Loading calendar…
          </div>
        ) : (
          <>
            <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase tracking-wider text-muted">
              {WEEKDAY_HEADS.map((head) => (
                <span key={head}>{head}</span>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {Array.from({ length: leadingBlanks }).map((_, index) => (
                <span key={`blank-${index}`} aria-hidden="true" />
              ))}
              {(data?.days ?? []).map((day) => {
                const isToday = day.date === todayKey
                const isSelected = day.date === selected
                return (
                  <button
                    key={day.date}
                    type="button"
                    onClick={() => setSelected(day.date)}
                    title={`${day.date} · ${summarise(day)}`}
                    className={[
                      'focus-ring flex h-16 flex-col items-center justify-center rounded-lg text-xs transition',
                      day.active ? 'bg-surface-2 text-ink' : 'text-muted',
                      isSelected ? 'ring-2 ring-ink' : '',
                      isToday ? 'outline outline-1 outline-offset-1 outline-muted' : '',
                    ].join(' ')}
                  >
                    <span className="font-bold">{day.day}</span>
                    <span className="mt-1 flex items-center gap-1">
                      {day.tasks ? <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> : null}
                      {day.perfect ? <span className="h-1.5 w-1.5 rounded-full bg-amber-300" /> : null}
                      {day.proofs || day.duel_tasks ? (
                        <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
                      ) : null}
                    </span>
                  </button>
                )
              })}
            </div>
            <div className="flex flex-wrap gap-2 text-xs text-muted">
              <Badge tone="neutral">Green dot: tasks ticked</Badge>
              <Badge tone="gold">Gold dot: routine finished</Badge>
              <Badge tone="neutral">Blue dot: duel task or photo proof</Badge>
            </div>
          </>
        )}
      </Card>

      {data ? (
        <div className="grid gap-4 sm:grid-cols-3">
          <Card>
            <p className="text-xs font-bold uppercase tracking-wider text-muted">Days used</p>
            <p className="text-2xl font-extrabold">{data.summary.active_days}</p>
          </Card>
          <Card>
            <p className="text-xs font-bold uppercase tracking-wider text-muted">Routines finished</p>
            <p className="text-2xl font-extrabold">{data.summary.perfect_routines}</p>
          </Card>
          <Card>
            <p className="text-xs font-bold uppercase tracking-wider text-muted">Coins · ELO</p>
            <p className="text-2xl font-extrabold">
              {data.summary.coins} · {data.summary.elo > 0 ? '+' : ''}
              {data.summary.elo}
            </p>
          </Card>
        </div>
      ) : null}

      <Card className="space-y-3">
        <h3 className="font-bold">{selectedDay ? `${selectedDay.date} (${selectedDay.weekday})` : 'Pick a day'}</h3>
        {selectedDay ? (
          <div className="space-y-2 text-sm">
            <p className="text-muted">{summarise(selectedDay)}</p>
            {Object.keys(selectedDay.routine_tasks).length > 0 ? (
              <ul className="space-y-1">
                {Object.entries(selectedDay.routine_tasks).map(([name, count]) => (
                  <li key={name} className="flex justify-between gap-2">
                    <span>{name}</span>
                    <span className="text-muted">{count} task(s) done</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">You did not tick a task on this day.</p>
            )}
            {selectedDay.perfect_routines.length > 0 ? (
              <p className="text-xs text-amber-300">
                Finished routines: {selectedDay.perfect_routines.join(', ')}
              </p>
            ) : null}
            <p className="text-xs text-muted">
              On time: {selectedDay.on_time} · Late: {selectedDay.late} · Duel tasks: {selectedDay.duel_tasks} ·
              Photo proofs: {selectedDay.proofs}
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted">Select a day in the grid to see its details.</p>
        )}
      </Card>
    </div>
  )
}
