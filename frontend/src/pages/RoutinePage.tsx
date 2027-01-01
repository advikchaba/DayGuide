import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { TaskRow } from '../components/TaskRow'
import { RewardBurst } from '../components/RewardBurst'
import { ReminderSyncCard } from '../components/ReminderSyncCard'
import { Avatar, Badge, Button, Card, CoinPill, EmptyState, Modal, ProgressBar, SectionTitle, Spinner } from '../components/ui'
import { api, ApiError } from '../lib/api'
import {
  compareTaskSchedule,
  findSpacingConflict,
  localDateString,
  localTimeString,
  nextFreeSlot,
  nextSlot,
  spacingConflictMessage,
} from '../lib/time'
import { emitTasksChanged } from '../lib/notifications'
import type { Reward, Routine, RoutineProofResult, Task, TaskCompleteResponse } from '../lib/types'
import { useAuth } from '../state/AuthContext'
import { useToast } from '../state/ToastContext'

function timingLabel(delta: number): string {
  if (delta === 0) return 'right on schedule'
  return `${delta} min from schedule`
}

export function RoutinePage() {
  const { profile, refresh } = useAuth()
  const { push } = useToast()

  const [routines, setRoutines] = useState<Routine[]>([])
  const [activeId, setActiveId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [busyTask, setBusyTask] = useState<number | null>(null)
  const [proofBusyTask, setProofBusyTask] = useState<number | null>(null)
  const [reward, setReward] = useState<Reward | null>(null)
  const [rewardOpen, setRewardOpen] = useState(false)
  const [newTask, setNewTask] = useState('')
  const [newTaskTime, setNewTaskTime] = useState(nextSlot())
  const [adding, setAdding] = useState(false)
  const [routineToDelete, setRoutineToDelete] = useState<Routine | null>(null)
  const [deletingRoutine, setDeletingRoutine] = useState(false)

  const active = useMemo(
    () => routines.find((routine) => routine.id === activeId) ?? routines[0] ?? null,
    [routines, activeId],
  )

  const orderedTasks = useMemo(
    () => [...(active?.tasks ?? [])].sort(compareTaskSchedule),
    [active],
  )

  const firstIncomplete = useMemo(
    () => orderedTasks.find((task) => !task.completed_today) ?? null,
    [orderedTasks],
  )

  const routineLocked = active?.locked_today ?? false
  const lockedByRoutineId = active?.locked_by_routine_id ?? null
  const firstRoutineId = routines[0]?.id ?? null
  const activeIsFirstRoutine = active?.id === firstRoutineId

  const lockedTasks = useMemo(() => {
    const locked = new Map<number, string>()
    if (!active) return locked

    if (active.locked_today) {
      const reason = active.locked_by_routine ?? 'another routine'
      for (const task of orderedTasks) {
        if (!task.completed_today) locked.set(task.id, reason)
      }
      return locked
    }

    if (!firstIncomplete) return locked
    for (const task of orderedTasks) {
      if (!task.completed_today && compareTaskSchedule(task, firstIncomplete) > 0) {
        locked.set(task.id, firstIncomplete.title)
      }
    }
    return locked
  }, [active, orderedTasks, firstIncomplete])

  const load = useCallback(async () => {
    try {
      const all = await api.get<Routine[]>(`/routines?local_date=${localDateString()}`)
      // Show the routines that belong to today. If none is scheduled for today
      // (for example every routine runs on weekdays and today is Sunday), fall
      // back to the full list so the page is never blank.
      const todays = all.filter((routine) => routine.active_today !== false)
      const data = todays.length > 0 ? todays : all
      setRoutines(data)
      setActiveId((current) =>
        current !== null && data.some((routine) => routine.id === current)
          ? current
          : data[0]?.id ?? null,
      )
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not load your routines.', 'error')
    } finally {
      setLoading(false)
    }
  }, [push])

  useEffect(() => {
    void load()
  }, [load])

  const replaceRoutine = (next: Routine) => {
    setRoutines((current) => {
      const updated = current.map((routine) => (routine.id === next.id ? next : routine))
      const started = updated.find((routine) =>
        routine.tasks.some((task) => task.completed_today),
      )
      return updated.map((routine) => {
        const locked = Boolean(started && started.id !== routine.id)
        return {
          ...routine,
          locked_today: locked,
          locked_by_routine_id: locked && started ? started.id : null,
          locked_by_routine: locked && started ? started.name : null,
        }
      })
    })
    emitTasksChanged()
  }

  const handleToggle = async (task: Task) => {
    const wasCompleted = task.completed_today
    setBusyTask(task.id)
    try {
      const result = wasCompleted
        ? await api.del<TaskCompleteResponse>(
            `/tasks/${task.id}/complete?local_date=${localDateString()}`,
          )
        : await api.post<TaskCompleteResponse>(`/tasks/${task.id}/complete`, {
            local_time: localTimeString(),
            local_date: localDateString(),
          })

      replaceRoutine(result.routine)

      if (!wasCompleted) {
        if (result.reward.perfect) {
          setReward(result.reward)
          setRewardOpen(true)
        } else if (result.reward.on_time) {
          push(
            `+${result.reward.coins} coins · +${result.reward.elo} ELO · ${timingLabel(result.reward.time_delta_minutes)}`,
            'coins',
          )
        } else {
          const floorNote =
            result.reward.elo === 0 && result.reward.new_elo <= 100
              ? ' · ELO already at the 100 floor'
              : ''
          push(
            `${timingLabel(result.reward.time_delta_minutes)} · ${result.reward.elo} ELO${floorNote} · no coins`,
            'error',
          )
        }
      } else {
        push('Task unchecked — its coins and ELO were reversed.', 'info')
      }

      await refresh()
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not update that task.', 'error')
    } finally {
      setBusyTask(null)
    }
  }

  const handleProof = async (task: Task, file: File) => {
    setProofBusyTask(task.id)
    try {
      const form = new FormData()
      form.append('file', file)
      form.append('local_time', localTimeString())
      form.append('local_date', localDateString())
      const result = await api.upload<RoutineProofResult>(`/tasks/${task.id}/proof`, form)
      if (result.approved) {
        replaceRoutine(result.routine)
        push(`Photo verified! +${result.elo_awarded} ELO.`, 'success')
      } else if (result.work_in_progress) {
        push(result.reason || 'AI photo checking is a work in progress.', 'info')
        await load()
      } else if (result.status === 'pending') {
        push(result.reason || 'Photo saved and waiting for review.', 'info')
        await load()
      } else {
        push(result.reason || 'The photo did not match the task.', 'error')
      }
      await refresh()
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not check that photo.', 'error')
    } finally {
      setProofBusyTask(null)
    }
  }

  const handleQuickAdd = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!active || !newTask.trim()) return

    const conflict = activeIsFirstRoutine
      ? findSpacingConflict(active.tasks, newTaskTime)
      : null
    if (conflict) {
      push(spacingConflictMessage(newTaskTime, conflict), 'error')
      return
    }

    setAdding(true)
    try {
      const updated = await api.post<Routine>(
        `/routines/${active.id}/tasks?local_date=${localDateString()}`,
        {
          title: newTask.trim(),
          scheduled_time: newTaskTime,
          coin_value: 10,
        },
      )
      replaceRoutine(updated)
      setNewTask('')
      setNewTaskTime(
        nextFreeSlot(
          routines[0]?.id === updated.id ? updated.tasks : [],
        ),
      )
      push('Task added to today’s checklist.', 'success')
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not add that task.', 'error')
    } finally {
      setAdding(false)
    }
  }

  const handleDeleteTask = async (task: Task) => {
    try {
      await api.del(`/tasks/${task.id}`)
      await load()
      emitTasksChanged()
      push('Task removed.', 'info')
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not remove that task.', 'error')
    }
  }

  const handleDeleteRoutine = async () => {
    if (!routineToDelete) return
    const deletedName = routineToDelete.name
    setDeletingRoutine(true)
    try {
      await api.del(`/routines/${routineToDelete.id}`)
      setRoutineToDelete(null)
      setActiveId(null)
      await load()
      emitTasksChanged()
      push(`Routine “${deletedName}” deleted.`, 'success')
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not delete that routine.', 'error')
    } finally {
      setDeletingRoutine(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-3 text-muted">
        <Spinner /> Loading your checklist…
      </div>
    )
  }

  const doneToday = active?.perfect_today ?? false

  return (
    <div className="space-y-6">
      {/* Hero stats */}
      <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.24em] text-muted">Today</p>
              <h1 className="mt-1 text-3xl tracking-tight">
                Hey {profile?.username ? `@${profile.username}` : 'there'}
              </h1>
              <p className="mt-1 max-w-md text-sm text-muted">
                {doneToday
                  ? 'Every task landed on time. Your perfect-day coins are banked.'
                  : 'Check in exactly on time for the full +50 ELO. Each minute off costs 1 ELO; outside the 20-minute window it costs 2 per minute.'}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <Avatar
                slug={profile?.avatar_slug}
                size={52}
                src={profile?.avatar_url}
                animation={profile?.animation_slug}
              />
              <Link
                to="/leaderboard"
                className="focus-ring group -m-1.5 rounded-lg p-1.5 transition hover:bg-surface-2"
                title="Open the ladder"
              >
                <p className="text-sm font-bold group-hover:underline">
                  {profile?.routine_rank?.name ?? 'Copper'} · {profile?.routine_elo ?? profile?.elo ?? 0} routine ELO
                </p>
                <p className="text-xs font-bold text-muted">
                  {profile?.duel_rank?.name ?? 'Copper'} · {profile?.duel_elo ?? 100} duel ELO
                </p>
                <p className="mt-1 text-xs text-muted">Tap your rank to open the ladder.</p>
              </Link>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <CoinPill coins={profile?.coins ?? 0} />
            <Badge tone="accent">{profile?.streak ?? 0} day streak</Badge>
            <Badge tone="neutral">{profile?.routines_completed ?? 0} perfect routines</Badge>
            <Badge tone="neutral">{profile?.tasks_completed ?? 0} tasks done</Badge>
          </div>
        </Card>

        {/* Today's progress card */}
        <Card className="flex flex-col justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.24em] text-muted">{active?.name ?? 'No routine'}</p>
            <p className="mt-2 text-4xl font-bold">
              {active?.done ?? 0}
              <span className="text-xl text-muted">/{active?.total ?? 0}</span>
            </p>
            <p className="text-sm text-muted">tasks done today</p>
          </div>

          <div className="mt-4 space-y-3">
            <ProgressBar value={active?.percent ?? 0} />
            <div className="flex gap-2">
              <Link to="/routines/new" className="flex-1">
                <Button variant="secondary" size="sm" full>
                  New routine
                </Button>
              </Link>
              <Link to="/leaderboard" className="flex-1">
                <Button size="sm" full>
                  View ladder
                </Button>
              </Link>
            </div>
          </div>
        </Card>
      </div>

      <ReminderSyncCard routines={routines} />

      {/* Routine switcher */}
      {routines.length > 1 ? (
        <div className="flex flex-wrap gap-2">
          {routines.map((routine) => (
            <div key={routine.id} className="group relative">
              <button
                type="button"
                onClick={() => setActiveId(routine.id)}
                className={[
                  'focus-ring rounded-lg px-3 py-2 text-sm font-bold transition',
                  routine.id === active?.id ? 'bg-surface-2 text-ink' : 'bg-surface text-muted hover:text-ink',
                ].join(' ')}
              >
                {routine.name}
                <span className="ml-2 text-xs text-muted">
                  {routine.done}/{routine.total}
                </span>
                {routine.locked_today ? (
                  <span className="ml-1.5 text-[10px] font-bold uppercase tracking-wide text-amber-200/80">
                    locked
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  setRoutineToDelete(routine)
                }}
                className="focus-ring absolute -right-1 -top-1 hidden rounded-full bg-surface-solid px-1.5 py-0.5 text-[9px] font-bold text-muted transition hover:text-rose-300 group-hover:block"
                title="Delete routine"
                aria-label="Delete routine"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {/* Checklist */}
      {active ? (
        <section>
          <SectionTitle
            title={active.name}
            subtitle="Tap a task when you do it. Tasks unlock in scheduled order, so finish the first open one before checking the next."
            action={
              <div className="flex flex-wrap items-center justify-end gap-2">
                {active.perfect_today ? (
                  <Badge tone="success">Perfect today</Badge>
                ) : (
                  <Badge tone="neutral">{active.total - active.done} left</Badge>
                )}
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={() => setRoutineToDelete(active)}
                >
                  Delete routine
                </Button>
              </div>
            }
          />

          {routineLocked ? (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-amber-400/10 px-3 py-2.5 text-xs font-medium text-amber-100/85">
              <span>
                Only one routine can be checked in per day. You already started “
                {active?.locked_by_routine ?? 'another routine'}”. Finish it before checking tasks
                here.
              </span>
              {lockedByRoutineId ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setActiveId(lockedByRoutineId)}
                >
                  Open that routine
                </Button>
              ) : null}
            </div>
          ) : lockedTasks.size > 0 && firstIncomplete ? (
            <div className="mb-3 rounded-lg bg-amber-400/10 px-3 py-2.5 text-xs font-medium text-amber-100/85">
              Finish “{firstIncomplete.title}” first. Later tasks stay locked until every earlier
              task is checked.
            </div>
          ) : null}

          <ul className="space-y-2.5">
            {orderedTasks.map((task) => (
              <div key={task.id} className="group relative">
                <TaskRow
                  task={task}
                  busy={busyTask === task.id}
                  locked={lockedTasks.has(task.id)}
                  lockReason={lockedTasks.get(task.id)}
                  onToggle={handleToggle}
                  onProof={handleProof}
                  proofBusy={proofBusyTask === task.id}
                />
                <button
                  type="button"
                  onClick={() => handleDeleteTask(task)}
                  className="focus-ring absolute -top-1.5 right-2 hidden rounded-md bg-surface-solid px-2 py-0.5 text-[10px] font-bold text-muted transition hover:text-rose-300 group-hover:block"
                  title="Remove task"
                >
                  remove
                </button>
              </div>
            ))}
          </ul>

          <form onSubmit={handleQuickAdd} className="mt-3 flex flex-wrap gap-2">
            <input
              value={newTask}
              onChange={(event) => setNewTask(event.target.value)}
              placeholder="Add another task to this routine…"
              maxLength={120}
              className="focus-ring min-w-[200px] flex-1 rounded-lg bg-surface-2 px-4 py-2.5 text-sm"
            />
            <input
              type="time"
              value={newTaskTime}
              onChange={(event) => setNewTaskTime(event.target.value)}
              required
              aria-label="Scheduled time"
              className="focus-ring rounded-lg bg-surface-2 px-3 py-2.5 text-sm"
            />
            <Button type="submit" variant="secondary" loading={adding} disabled={!newTask.trim()}>
              Add
            </Button>
          </form>
          <p className="mt-2 text-xs text-muted">
            {activeIsFirstRoutine
              ? 'This is your first routine, so its tasks stay at least 30 minutes apart.'
              : 'Additional routines can use any times; the 30-minute spacing rule only applies to your first routine.'}
          </p>
        </section>
      ) : (
        <EmptyState
          title="No routine yet"
          body="Start with a name, a few tasks, and the times you want to do them. You can add more later."
          action={
            <Link to="/routines/new">
              <Button>Create a routine</Button>
            </Link>
          }
        />
      )}

      <Modal
        open={routineToDelete !== null}
        onClose={() => setRoutineToDelete(null)}
        title="Delete this routine?"
        footer={
          <>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setRoutineToDelete(null)}
              disabled={deletingRoutine}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              loading={deletingRoutine}
              onClick={handleDeleteRoutine}
            >
              Delete routine
            </Button>
          </>
        }
      >
        <p>
          This permanently removes <strong>{routineToDelete?.name}</strong> and all of its tasks.
          Completion history for this routine will no longer appear in reports.
        </p>
      </Modal>

      <RewardBurst reward={reward} open={rewardOpen} onClose={() => setRewardOpen(false)} />
    </div>
  )
}
