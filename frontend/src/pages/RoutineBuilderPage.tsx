import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge, Button, Card, Field, SectionTitle } from '../components/ui'
import { api, ApiError } from '../lib/api'
import { emitTasksChanged } from '../lib/notifications'
import type { Routine } from '../lib/types'
import {
  findPairwiseSpacingConflict,
  nextFreeSlot,
  nextSlot,
  spacingPairMessage,
} from '../lib/time'
import { useToast } from '../state/ToastContext'

interface DraftTask {
  key: number
  title: string
  scheduled_time: string
  coin_value: number
}

const TEMPLATES: { name: string; tasks: { title: string; time: string }[] }[] = [
  {
    name: 'Morning Routine',
    tasks: [
      { title: 'Wake up on time', time: '06:30' },
      { title: 'Drink a glass of water', time: '07:00' },
      { title: 'Make the bed', time: '07:30' },
      { title: 'Stretch for 5 minutes', time: '08:00' },
    ],
  },
  {
    name: 'Gym Day',
    tasks: [
      { title: 'Warm up 10 minutes', time: '17:30' },
      { title: 'Complete the workout', time: '18:00' },
      { title: 'Cool down and stretch', time: '18:30' },
      { title: 'Log the session', time: '19:00' },
    ],
  },
  {
    name: 'Deep Study',
    tasks: [
      { title: 'Phone in another room', time: '19:30' },
      { title: 'Study block 1 (45 min)', time: '20:00' },
      { title: 'Study block 2 (45 min)', time: '20:30' },
      { title: 'Review notes', time: '21:00' },
    ],
  },
  {
    name: 'Wind Down',
    tasks: [
      { title: 'No screens after 22:00', time: '21:30' },
      { title: 'Tidy the desk', time: '22:00' },
      { title: 'Read 10 pages', time: '22:30' },
      { title: 'Lights out by 23:00', time: '23:00' },
    ],
  },
]

let keySeed = 1

export function RoutineBuilderPage() {
  const navigate = useNavigate()
  const { push } = useToast()

  const [name, setName] = useState('My Routine')
  const [tasks, setTasks] = useState<DraftTask[]>([
    { key: keySeed++, title: '', scheduled_time: nextSlot(), coin_value: 10 },
  ])
  const [saving, setSaving] = useState(false)
  const [firstRoutine, setFirstRoutine] = useState(false)
  const [days, setDays] = useState<number[]>([])
  const [specialOn, setSpecialOn] = useState('')

  const WEEKDAYS = [
    { value: 1, label: 'Mon' },
    { value: 2, label: 'Tue' },
    { value: 3, label: 'Wed' },
    { value: 4, label: 'Thu' },
    { value: 5, label: 'Fri' },
    { value: 6, label: 'Sat' },
    { value: 7, label: 'Sun' },
  ]

  const toggleDay = (value: number) =>
    setDays((current) =>
      current.includes(value) ? current.filter((day) => day !== value) : [...current, value].sort(),
    )

  useEffect(() => {
    let cancelled = false
    api
      .get<Routine[]>('/routines')
      .then((rows) => {
        if (!cancelled) setFirstRoutine(rows.length === 0)
      })
      .catch(() => {
        // Let the API enforce the first-routine spacing rule if this check fails.
      })
    return () => {
      cancelled = true
    }
  }, [])

  const updateTask = (key: number, patch: Partial<DraftTask>) => {
    setTasks((current) => current.map((task) => (task.key === key ? { ...task, ...patch } : task)))
  }

  const addTask = () =>
    setTasks((current) => [
      ...current,
      { key: keySeed++, title: '', scheduled_time: nextFreeSlot(current), coin_value: 10 },
    ])

  const removeTask = (key: number) => setTasks((current) => current.filter((task) => task.key !== key))

  const applyTemplate = (index: number) => {
    const template = TEMPLATES[index]
    setName(template.name)
    setTasks(
      template.tasks.map((task) => ({
        key: keySeed++,
        title: task.title,
        scheduled_time: task.time,
        coin_value: 10,
      })),
    )
  }

  const totalCoins = tasks.reduce((sum, task) => (task.title.trim() ? sum + task.coin_value : sum), 0)

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    const cleaned = tasks.filter((task) => task.title.trim())

    if (!name.trim()) {
      push('Give your routine a name.', 'error')
      return
    }
    if (cleaned.length === 0) {
      push('Add at least one task.', 'error')
      return
    }

    if (firstRoutine) {
      const spacingConflict = findPairwiseSpacingConflict(cleaned)
      if (spacingConflict) {
        push(spacingPairMessage(spacingConflict[0], spacingConflict[1]), 'error')
        return
      }
    }

    setSaving(true)
    try {
      await api.post<Routine>('/routines', {
        name: name.trim(),
        emoji: '',
        tasks: cleaned.map((task) => ({
          title: task.title.trim(),
          scheduled_time: task.scheduled_time,
          coin_value: task.coin_value,
        })),
        days_of_week: days.join(','),
        special_on: specialOn || null,
      })
      emitTasksChanged()
      push('Routine created. Check tasks in at their scheduled times.', 'success')
      navigate('/app')
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not save that routine.', 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <SectionTitle
        title="Build a routine"
        subtitle="Give every task a time. Checking in near that time earns coins and ELO; missing it costs ELO."
        action={
          <Button variant="ghost" type="button" onClick={() => navigate(-1)}>
            Cancel
          </Button>
        }
      />

      <Card className="space-y-5">
        <Field label="Routine name" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} />

        <div className="space-y-3">
          <div>
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-muted">
              Which days does this routine run?
            </span>
            <div className="flex flex-wrap gap-2">
              {WEEKDAYS.map((day) => {
                const on = days.includes(day.value)
                return (
                  <Button
                    key={day.value}
                    type="button"
                    size="sm"
                    variant={on ? 'primary' : 'secondary'}
                    onClick={() => toggleDay(day.value)}
                    disabled={Boolean(specialOn)}
                  >
                    {day.label}
                  </Button>
                )
              })}
            </div>
            <p className="mt-1.5 text-xs text-muted">
              {days.length === 0
                ? 'No day picked: this routine runs every day.'
                : `Runs on ${days.length} day(s) each week.`}
            </p>
          </div>
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-muted">
              Special day routine (optional)
            </span>
            <input
              type="date"
              value={specialOn}
              onChange={(event) => setSpecialOn(event.target.value)}
              className="focus-ring rounded-lg bg-surface-2 px-3 py-2 text-sm"
            />
            <span className="mt-1.5 block text-xs text-muted">
              {specialOn
                ? `This routine runs only on ${specialOn}.`
                : 'Pick a date for a one-off routine, like a birthday or an exam day.'}
            </span>
          </label>
        </div>

        <div>
          <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-muted">Start from a template</span>
          <div className="flex flex-wrap gap-2">
            {TEMPLATES.map((template, index) => (
              <Button key={template.name} type="button" variant="secondary" size="sm" onClick={() => applyTemplate(index)}>
                {template.name}
              </Button>
            ))}
          </div>
        </div>
      </Card>

      <Card>
        <SectionTitle
          title="Tasks and times"
          subtitle={`${tasks.filter((t) => t.title.trim()).length} task(s) · ${totalCoins} coins per fully on-time day`}
        />
        <p className="mt-2 text-xs text-muted">
          {firstRoutine
            ? 'Your first routine needs at least 30 minutes between scheduled times.'
            : 'Additional routines can use any times; the 30-minute spacing rule only applies to your first routine.'}
        </p>

        <ul className="mt-3 space-y-3">
          {tasks.map((task, index) => (
            <li key={task.key} className="glass-2 flex flex-wrap items-center gap-3 p-3">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-surface-2 text-xs font-bold text-muted">
                {index + 1}
              </span>

              <input
                value={task.title}
                onChange={(event) => updateTask(task.key, { title: event.target.value })}
                placeholder="e.g. Drink a glass of water"
                maxLength={120}
                className="focus-ring min-w-[180px] flex-1 rounded-lg bg-surface-2 px-3 py-2 text-sm"
              />

              <label className="flex items-center gap-2 text-xs font-bold text-muted">
                Time
                <input
                  type="time"
                  value={task.scheduled_time}
                  onChange={(event) => updateTask(task.key, { scheduled_time: event.target.value })}
                  required
                  className="focus-ring rounded-md bg-surface-2 px-2 py-1.5 text-xs"
                />
              </label>

              <label className="flex items-center gap-2 text-xs font-bold text-muted">
                Coins
                <select
                  value={task.coin_value}
                  onChange={(event) => updateTask(task.key, { coin_value: Number(event.target.value) })}
                  className="focus-ring rounded-md bg-surface-2 px-2 py-1.5 text-xs"
                >
                  {[10, 15, 25, 50].map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>

              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => removeTask(task.key)}
                disabled={tasks.length === 1}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <Button type="button" variant="secondary" onClick={addTask}>
            Add task
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="gold">Perfect day: +200 coins</Badge>
            <Badge tone="neutral">ELO is scored per task by timing</Badge>
          </div>
        </div>
      </Card>

      <div className="flex justify-end gap-2">
        <Button type="submit" size="lg" loading={saving}>
          Save routine
        </Button>
      </div>
    </form>
  )
}
