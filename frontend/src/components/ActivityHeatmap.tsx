import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, Card, Spinner } from './ui'
import { api } from '../lib/api'
import { localDateString } from '../lib/time'
import type { CalendarDay, HeatmapPayload } from '../lib/types'

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const LEVELS = ['#2b2b2e', '#4a4a22', '#77771f', '#b7b629', '#f2e642']

function parseLocalDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day)
}

function isoDate(value: Date): string {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
}

function addDays(value: Date, amount: number): Date {
  const next = new Date(value)
  next.setDate(next.getDate() + amount)
  return next
}

function monthLabel(value: string): string {
  return MONTHS[parseLocalDate(value).getMonth()] ?? ''
}

function levelFor(day: CalendarDay | null): number {
  if (!day || !day.active) return 0
  const score = day.tasks + day.perfect * 2 + day.proofs + day.duel_tasks
  if (score >= 8) return 4
  if (score >= 5) return 3
  if (score >= 2) return 2
  return 1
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

export function ActivityHeatmap() {
  const [data, setData] = useState<HeatmapPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setFailed(false)
    try {
      setData(await api.get<HeatmapPayload>(`/reports/heatmap?local_date=${localDateString()}`))
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const byDate = useMemo(() => {
    const map = new Map<string, CalendarDay>()
    for (const day of data?.days ?? []) map.set(day.date, day)
    return map
  }, [data])

  const todayKey = data?.today ?? localDateString()

  const weeks = useMemo(() => {
    if (!data) return [] as Array<Array<CalendarDay | null>>
    const start = parseLocalDate(data.start)
    const end = parseLocalDate(data.end)
    const columns: Array<Array<CalendarDay | null>> = []
    for (let cursor = new Date(start); cursor <= end; cursor = addDays(cursor, 7)) {
      const column: Array<CalendarDay | null> = []
      for (let i = 0; i < 7; i += 1) {
        const key = isoDate(addDays(cursor, i))
        column.push(byDate.get(key) ?? null)
      }
      columns.push(column)
    }
    return columns
  }, [data, byDate])

  const monthLabels = useMemo(() => {
    return weeks.map((week, index) => {
      const first = week.find((day) => day && day.day === 1)
      if (first) return monthLabel(first.date)
      if (index === 0) {
        const anyDay = week.find((day): day is CalendarDay => Boolean(day))
        if (!anyDay) return ''
        const firstMonth = parseLocalDate(anyDay.date).getMonth()
        const repeatsLater = weeks
          .slice(1)
          .some((other) =>
            other.some(
              (day) =>
                day &&
                day.day === 1 &&
                parseLocalDate(day.date).getMonth() === firstMonth,
            ),
          )
        return repeatsLater ? '' : monthLabel(anyDay.date)
      }
      return ''
    })
  }, [weeks])

  const selectedDay = selected ? byDate.get(selected) ?? null : null
  const summary = data?.summary

  if (loading && !data) {
    return (
      <Card className="flex items-center gap-3 text-muted">
        <Spinner /> Loading your activity…
      </Card>
    )
  }

  if (!data) {
    return (
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Could not load your activity right now.</p>
        <Button size="sm" variant="secondary" onClick={() => void load()}>
          Try again
        </Button>
      </Card>
    )
  }

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-xl font-bold">Activity</h3>
          <p className="text-sm text-muted">Your routine work over the last 12 months.</p>
        </div>
        {failed ? (
          <span className="text-xs text-rose-300">Could not refresh. Showing the last loaded data.</span>
        ) : null}
      </div>

      <div className="rounded-2xl border border-white/5 bg-[#1c1c1e] p-4 text-neutral-300 sm:p-5">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#2a2a2c] px-3 py-1.5 text-sm text-neutral-200">
              Last 12 months
              <span aria-hidden="true" className="text-neutral-500">
                ⌄
              </span>
            </span>
            <span className="text-sm text-neutral-400">
              {(summary?.tasks ?? 0).toLocaleString()} task{summary?.tasks === 1 ? '' : 's'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 text-xs text-neutral-400">
            <span className="mr-1">less</span>
            {LEVELS.map((color) => (
              <span key={color} aria-hidden="true" className="h-3 w-3 rounded-[2px]" style={{ backgroundColor: color }} />
            ))}
            <span className="ml-1">more</span>
          </div>
        </div>

        <div className="overflow-x-auto pb-2">
          <div className="min-w-max">
            <div
              className="mb-2 grid gap-[3px] pl-[70px] text-[10px] text-neutral-500"
              style={{ gridTemplateColumns: `repeat(${weeks.length}, 12px)` }}
            >
              {monthLabels.map((label, index) => (
                <span key={index} className="whitespace-nowrap">
                  {label}
                </span>
              ))}
            </div>

            <div className="flex gap-2">
              <div className="hidden w-[62px] shrink-0 grid-rows-[repeat(7,12px)] gap-[3px] text-right text-[10px] leading-3 text-neutral-500 sm:grid">
                <span aria-hidden="true" />
                <span>monday</span>
                <span aria-hidden="true" />
                <span>wednesday</span>
                <span aria-hidden="true" />
                <span>friday</span>
                <span aria-hidden="true" />
              </div>

              <div
                className="grid grid-flow-col grid-rows-[repeat(7,12px)] gap-[3px]"
                style={{ gridTemplateColumns: `repeat(${weeks.length}, 12px)` }}
              >
                {weeks.flatMap((week, weekIndex) =>
                  week.map((day, dayIndex) => {
                    if (!day || day.date > todayKey) {
                      return (
                        <span
                          key={`${weekIndex}-${dayIndex}`}
                          aria-hidden="true"
                          className="h-3 w-3 rounded-[2px]"
                          style={{ backgroundColor: '#252527' }}
                        />
                      )
                    }
                    const level = levelFor(day)
                    const isSelected = selected === day.date
                    return (
                      <button
                        key={day.date}
                        type="button"
                        title={`${day.date} · ${summarise(day)}`}
                        aria-label={`${day.date}: ${summarise(day)}`}
                        onClick={() => setSelected(day.date)}
                        className={[
                          'focus-ring h-3 w-3 rounded-[2px] transition hover:brightness-125',
                          isSelected ? 'ring-2 ring-white/80 ring-offset-1 ring-offset-[#1c1c1e]' : '',
                        ].join(' ')}
                        style={{ backgroundColor: LEVELS[level] }}
                      />
                    )
                  }),
                )}
              </div>
            </div>
          </div>
        </div>

        <p className="mt-4 text-center text-[10px] tracking-wide text-neutral-500">{data.note}</p>

        {selectedDay ? (
          <p className="mt-3 rounded-lg bg-white/5 px-3 py-2 text-xs text-neutral-300">
            <strong>{selectedDay.date}</strong> · {summarise(selectedDay)}
          </p>
        ) : null}
      </div>
    </Card>
  )
}
