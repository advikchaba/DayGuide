import { useCallback, useEffect, useRef, useState } from 'react'
import { Avatar, Badge, Button, Card, EmptyState, Field, Modal, SectionTitle, Spinner } from '../components/ui'
import { api, ApiError } from '../lib/api'
import type {
  CommonRoutine,
  Duel,
  DuelProofResult,
  Friend,
  FriendRequests,
  FriendSearchResult,
} from '../lib/types'
import { useAuth } from '../state/AuthContext'
import { useToast } from '../state/ToastContext'

export function FriendsPage() {
  const { profile } = useAuth()
  const { push } = useToast()

  const [query, setQuery] = useState('')
  const [results, setResults] = useState<FriendSearchResult[]>([])
  const [searching, setSearching] = useState(false)
  const searchSeq = useRef(0)

  const [requests, setRequests] = useState<FriendRequests>({ incoming: [], outgoing: [] })
  const [friends, setFriends] = useState<Friend[]>([])
  const [routines, setRoutines] = useState<CommonRoutine[]>([])
  const [duels, setDuels] = useState<Duel[]>([])
  const [loading, setLoading] = useState(true)
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const [showRoutine, setShowRoutine] = useState(false)
  const [routineFriend, setRoutineFriend] = useState('')
  const [routineName, setRoutineName] = useState('')
  const [routineTasks, setRoutineTasks] = useState<{ title: string; time: string }[]>([
    { title: '', time: '09:00' },
  ])

  const load = useCallback(async () => {
    try {
      const [reqs, fr, cr, du] = await Promise.all([
        api.get<FriendRequests>('/friends/requests'),
        api.get<Friend[]>('/friends'),
        api.get<CommonRoutine[]>('/friends/routines'),
        api.get<Duel[]>('/friends/duels'),
      ])
      setRequests(reqs)
      setFriends(fr)
      setRoutines(cr)
      setDuels(du)
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not load friends.', 'error')
    } finally {
      setLoading(false)
    }
  }, [push])

  const runSearch = useCallback(
    async (raw: string) => {
      const seq = ++searchSeq.current
      setSearching(true)
      try {
        const data = await api.get<FriendSearchResult[]>(
          `/friends/search?q=${encodeURIComponent(raw.trim())}`,
        )
        if (seq === searchSeq.current) setResults(data)
      } catch (error) {
        if (seq === searchSeq.current) {
          push(error instanceof ApiError ? error.detail : 'Search failed.', 'error')
        }
      } finally {
        if (seq === searchSeq.current) setSearching(false)
      }
    },
    [push],
  )

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const timer = window.setTimeout(() => void runSearch(query), query ? 250 : 0)
    return () => window.clearTimeout(timer)
  }, [query, runSearch])

  // Refresh when the tab comes back, in case the other person acted.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') {
        void load()
        void runSearch(query)
      }
    }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [load, runSearch, query])

  const act = async (key: string, fn: () => Promise<void>) => {
    setBusyKey(key)
    try {
      await fn()
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Something went wrong.', 'error')
    } finally {
      setBusyKey(null)
    }
  }

  const refreshAll = async () => {
    await load()
    await runSearch(query)
  }

  const addFriend = (username: string) =>
    act(`add-${username}`, async () => {
      try {
        await api.post('/friends/request', { username })
        push(`Friend request sent to @${username}.`, 'success')
      } catch (error) {
        push(error instanceof ApiError ? error.detail : 'Could not send request.', 'error')
      }
      await refreshAll()
    })

  const acceptRequest = (id: number) =>
    act(`accept-${id}`, async () => {
      await api.post(`/friends/requests/${id}/accept`)
      push('Friend added.', 'success')
      await refreshAll()
    })

  const declineRequest = (id: number) =>
    act(`decline-${id}`, async () => {
      await api.post(`/friends/requests/${id}/decline`)
      push('Request removed.', 'info')
      await refreshAll()
    })

  const removeFriend = (friendId: string) =>
    act(`remove-${friendId}`, async () => {
      await api.del(`/friends/${friendId}`)
      push('Friend removed.', 'info')
      await refreshAll()
    })

  const createRoutine = () =>
    act('create-routine', async () => {
      const tasks = routineTasks
        .filter((t) => t.title.trim())
        .map((t) => ({ title: t.title.trim(), scheduled_time: t.time || '09:00' }))
      if (!routineFriend || !routineName.trim() || tasks.length === 0) {
        push('Pick a friend, type a name and add one task.', 'error')
        return
      }
      await api.post('/friends/routines', {
        friend_username: routineFriend,
        name: routineName.trim(),
        emoji: '',
        tasks,
      })
      push('Shared routine created.', 'success')
      setShowRoutine(false)
      setRoutineName('')
      setRoutineTasks([{ title: '', time: '09:00' }])
      await load()
    })

  const deleteRoutine = (routineId: number) =>
    act(`routine-${routineId}`, async () => {
      await api.del(`/friends/routines/${routineId}`)
      push('Shared routine deleted.', 'info')
      await load()
    })

  const startDuel = (routineId: number) =>
    act(`duel-${routineId}`, async () => {
      await api.post('/friends/duels', { common_routine_id: routineId })
      push('Duel started! Tick your tasks faster than your friend.', 'success')
      await load()
    })

  const completeTask = (duelId: number, taskId: number) =>
    act(`done-${duelId}-${taskId}`, async () => {
      await api.post(`/friends/duels/${duelId}/tasks/${taskId}/complete`, {
        local_time: new Date().toTimeString().slice(0, 5),
      })
      push('Task done.', 'success')
      await load()
    })

  const sendProof = (duelId: number, taskId: number, file: File) => {
    const form = new FormData()
    form.append('file', file)
    form.append('local_time', new Date().toTimeString().slice(0, 5))
    return act(`proof-${duelId}-${taskId}`, async () => {
      const result = await api.upload<DuelProofResult>(
        `/friends/duels/${duelId}/tasks/${taskId}/proof`,
        form,
      )
      if (result.approved) {
        push(`Photo verified! +${result.elo_awarded} duel ELO.`, 'success')
      } else if (result.status === 'pending') {
        push(result.reason || 'Photo saved. AI checking is a work in progress.', 'info')
      } else {
        push(result.reason || 'The photo did not match the task.', 'error')
      }
      await load()
    })
  }

  if (loading) {
    return (
      <div className="flex items-center gap-3 text-muted">
        <Spinner /> Loading friends…
      </div>
    )
  }

  const incoming = requests.incoming
  const outgoing = requests.outgoing
  const activeDuels = duels.filter((d) => d.status !== 'finished')
  const finishedDuels = duels.filter((d) => d.status === 'finished')

  return (
    <div className="space-y-6">
      <SectionTitle
        title="Friends"
        subtitle="Add friends, share a routine, and race each other in a duel. Photos earn +50 duel ELO. AI photo checking is a work in progress."
      />

      {/* Find users */}
      <Card className="space-y-3">
        <h3 className="font-bold">Find users</h3>
        <div className="flex gap-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by username…"
            className="focus-ring flex-1 rounded-lg bg-surface-2 px-4 py-2.5 text-sm"
          />
          {searching ? <Spinner className="h-5 w-5 self-center" /> : null}
        </div>
        {results.length === 0 ? (
          <p className="text-sm text-muted">
            {query.trim() ? `No users match "${query.trim()}".` : 'No other users yet.'}
          </p>
        ) : (
          <ul className="space-y-2">
            {results.map((user) => (
              <li
                key={user.id}
                className="glass-2 flex items-center justify-between gap-3 px-3 py-2.5"
              >
                <div className="flex items-center gap-3">
                  <Avatar slug={user.avatar_slug} size={32} src={user.avatar_url} />
                  <div>
                    <p className="text-sm font-bold">@{user.username}</p>
                    <p className="text-xs text-muted">{user.elo} ELO</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {user.relationship === 'friends' ? (
                    <Badge tone="gold">Friends</Badge>
                  ) : user.relationship === 'sent' ? (
                    <Badge tone="neutral">Request sent</Badge>
                  ) : user.relationship === 'received' && user.request_id ? (
                    <>
                      <Button
                        size="sm"
                        title="Accept"
                        aria-label={`Accept request from @${user.username}`}
                        loading={busyKey === `accept-${user.request_id}`}
                        onClick={() => void acceptRequest(user.request_id!)}
                      >
                        ✓
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        title="Decline"
                        aria-label={`Decline request from @${user.username}`}
                        loading={busyKey === `decline-${user.request_id}`}
                        onClick={() => void declineRequest(user.request_id!)}
                      >
                        ✕
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      loading={busyKey === `add-${user.username}`}
                      onClick={() => void addFriend(user.username!)}
                    >
                      Add friend
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Incoming requests */}
      {incoming.length > 0 ? (
        <Card className="space-y-3">
          <h3 className="font-bold">Friend requests ({incoming.length})</h3>
          <ul className="space-y-2">
            {incoming.map((req) => (
              <li
                key={req.id}
                className="glass-2 flex items-center justify-between gap-3 px-3 py-2.5"
              >
                <div className="flex items-center gap-3">
                  <Avatar slug={req.avatar_slug} size={32} src={req.avatar_url} />
                  <div>
                    <p className="text-sm font-bold">@{req.username}</p>
                    <p className="text-xs text-muted">wants to be your friend</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    title="Accept"
                    aria-label={`Accept request from @${req.username}`}
                    loading={busyKey === `accept-${req.id}`}
                    onClick={() => void acceptRequest(req.id)}
                  >
                    ✓
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    title="Decline"
                    aria-label={`Decline request from @${req.username}`}
                    loading={busyKey === `decline-${req.id}`}
                    onClick={() => void declineRequest(req.id)}
                  >
                    ✕
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {/* Outgoing requests */}
      {outgoing.length > 0 ? (
        <Card className="space-y-3">
          <h3 className="font-bold">Sent requests ({outgoing.length})</h3>
          <ul className="space-y-2">
            {outgoing.map((req) => (
              <li
                key={req.id}
                className="glass-2 flex items-center justify-between gap-3 px-3 py-2.5"
              >
                <div className="flex items-center gap-3">
                  <Avatar slug={req.avatar_slug} size={32} src={req.avatar_url} />
                  <p className="text-sm font-bold">@{req.username}</p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  loading={busyKey === `decline-${req.id}`}
                  onClick={() => void declineRequest(req.id)}
                >
                  Cancel
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {/* Friends */}
      <Card className="space-y-3">
        <h3 className="font-bold">Your friends ({friends.length})</h3>
        {friends.length === 0 ? (
          <EmptyState
            title="No friends yet"
            body="Search for a username above and press Add friend."
          />
        ) : (
          <ul className="space-y-2">
            {friends.map((friend) => (
              <li
                key={friend.id}
                className="glass-2 flex items-center justify-between gap-3 px-3 py-2.5"
              >
                <div className="flex items-center gap-3">
                  <Avatar slug={friend.avatar_slug} size={32} src={friend.avatar_url} />
                  <div>
                    <p className="text-sm font-bold">@{friend.username}</p>
                    <p className="text-xs text-muted">{friend.elo} ELO</p>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  loading={busyKey === `remove-${friend.friend_id}`}
                  onClick={() => void removeFriend(friend.friend_id)}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Shared routines */}
      <Card className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-bold">Shared routines</h3>
          <Button
            size="sm"
            disabled={friends.length === 0}
            onClick={() => {
              setRoutineFriend(friends[0]?.username ?? '')
              setShowRoutine(true)
            }}
          >
            New shared routine
          </Button>
        </div>
        {routines.length === 0 ? (
          <p className="text-sm text-muted">
            {friends.length === 0
              ? 'Add a friend first. Then you can share a routine and duel.'
              : 'Create a routine with a friend. Then start a duel on it.'}
          </p>
        ) : (
          <ul className="space-y-2">
            {routines.map((routine) => {
              const other =
                routine.creator_username === profile?.username
                  ? routine.friend_username
                  : routine.creator_username
              const hasLiveDuel = activeDuels.some((d) => d.common_routine_id === routine.id)
              return (
                <li key={routine.id} className="glass-2 space-y-2 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-bold">{routine.name}</p>
                      <p className="text-xs text-muted">with @{other}</p>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        disabled={hasLiveDuel}
                        loading={busyKey === `duel-${routine.id}`}
                        onClick={() => void startDuel(routine.id)}
                      >
                        {hasLiveDuel ? 'Duel running' : 'Start duel'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={busyKey === `routine-${routine.id}`}
                        onClick={() => void deleteRoutine(routine.id)}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                  <ul className="space-y-0.5 text-xs text-muted">
                    {routine.tasks.map((task) => (
                      <li key={task.id}>
                        {task.title} · {task.scheduled_time}
                      </li>
                    ))}
                  </ul>
                </li>
              )
            })}
          </ul>
        )}
      </Card>

      {/* Active duels */}
      {activeDuels.length > 0 ? (
        <Card className="space-y-3">
          <h3 className="font-bold">Active duels</h3>
          <ul className="space-y-3">
            {activeDuels.map((duel) => (
              <li key={duel.id} className="glass-2 space-y-3 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="font-bold">{duel.common_routine_name}</p>
                    <p className="text-xs text-muted">
                      vs @{duel.opponent_username ?? 'friend'}
                    </p>
                  </div>
                  <p className="text-xs font-bold text-muted">
                    You {duel.my_progress}/{duel.total_tasks} · Them{' '}
                    {duel.opponent_progress}/{duel.total_tasks}
                  </p>
                </div>
                <ul className="space-y-2">
                  {duel.tasks.map((task) => (
                    <li key={task.id} className="space-y-1 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          {task.title} · {task.scheduled_time}
                          {task.completed_by_me ? ' ✓' : ''}
                          {task.verified_by_me ? ' 📸' : ''}
                          {task.completed_by_opponent ? ' · friend done' : ''}
                        </span>
                        {!task.completed_by_me ? (
                          <span className="flex items-center gap-2">
                            <Button
                              size="sm"
                              variant="secondary"
                              loading={busyKey === `done-${duel.id}-${task.id}`}
                              onClick={() => void completeTask(duel.id, task.id)}
                            >
                              Done
                            </Button>
                            <label className="focus-ring cursor-pointer rounded-lg bg-surface-2 px-3 py-1.5 text-xs font-bold">
                              {busyKey === `proof-${duel.id}-${task.id}`
                                ? 'Checking…'
                                : 'Photo check (+50)'}
                              <input
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                                className="hidden"
                                onChange={(e) => {
                                  const file = e.target.files?.[0]
                                  if (file) void sendProof(duel.id, task.id, file)
                                  e.target.value = ''
                                }}
                              />
                            </label>
                          </span>
                        ) : null}
                      </div>
                      {task.proof_status === 'rejected' && task.proof_reason ? (
                        <p className="text-xs text-rose-300">Photo rejected: {task.proof_reason}</p>
                      ) : null}
                      {task.proof_status === 'pending' ? (
                        <p className="text-xs text-amber-300">
                          Photo saved. AI photo checking is a work in progress, so the task was not ticked.
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {/* Finished duels */}
      {finishedDuels.length > 0 ? (
        <Card className="space-y-3">
          <h3 className="font-bold">Past duels</h3>
          <ul className="space-y-2">
            {finishedDuels.map((duel) => (
              <li key={duel.id} className="glass-2 space-y-1 p-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="font-bold">{duel.common_routine_name}</p>
                  <Badge tone={duel.you_won ? 'success' : 'neutral'}>
                    {duel.you_won ? 'You won' : `@${duel.winner_username ?? 'friend'} won`}
                  </Badge>
                </div>
                <p className="text-xs text-muted">
                  vs @{duel.opponent_username ?? 'friend'} ·{' '}
                  {duel.players
                    .map(
                      (p) =>
                        `${p.is_you ? 'You' : `@${p.username}`}: ${
                          p.elo_delta > 0 ? '+' : ''
                        }${p.elo_delta} ELO, ${p.coins_won} coins`,
                    )
                    .join(' · ')}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {/* New shared routine modal */}
      <Modal
        open={showRoutine}
        onClose={() => setShowRoutine(false)}
        title="New shared routine"
        footer={
          <>
            <Button variant="ghost" onClick={() => setShowRoutine(false)}>
              Cancel
            </Button>
            <Button loading={busyKey === 'create-routine'} onClick={() => void createRoutine()}>
              Create
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-muted">
              Friend
            </span>
            <select
              value={routineFriend}
              onChange={(e) => setRoutineFriend(e.target.value)}
              className="focus-ring w-full rounded-lg bg-surface-2 px-4 py-3 text-sm text-ink"
            >
              {friends.map((f) => (
                <option key={f.friend_id} value={f.username ?? ''}>
                  @{f.username}
                </option>
              ))}
            </select>
          </label>
          <Field
            label="Routine name"
            value={routineName}
            onChange={(e) => setRoutineName(e.target.value)}
            placeholder="Morning routine"
          />
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-muted">Tasks</p>
            {routineTasks.map((task, index) => (
              <div key={index} className="flex gap-2">
                <input
                  value={task.title}
                  onChange={(e) => {
                    const next = [...routineTasks]
                    next[index] = { ...next[index], title: e.target.value }
                    setRoutineTasks(next)
                  }}
                  placeholder={`Task ${index + 1}`}
                  className="focus-ring flex-1 rounded-lg bg-surface-2 px-4 py-2.5 text-sm"
                />
                <input
                  type="time"
                  value={task.time}
                  onChange={(e) => {
                    const next = [...routineTasks]
                    next[index] = { ...next[index], time: e.target.value }
                    setRoutineTasks(next)
                  }}
                  className="focus-ring rounded-lg bg-surface-2 px-3 py-2.5 text-sm"
                />
                {routineTasks.length > 1 ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Remove task"
                    onClick={() => setRoutineTasks(routineTasks.filter((_, i) => i !== index))}
                  >
                    ✕
                  </Button>
                ) : null}
              </div>
            ))}
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                setRoutineTasks([...routineTasks, { title: '', time: '09:00' }])
              }
            >
              + Add task
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
