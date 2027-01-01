import { useCallback, useEffect, useState } from 'react'
import { Avatar, Card, RankBadge, RankMark, SectionTitle, Spinner } from '../components/ui'
import { api, ApiError } from '../lib/api'
import { RANK_TIERS, type Leaderboard, type LeaderboardEntry } from '../lib/types'
import { useToast } from '../state/ToastContext'
import { useAuth } from '../state/AuthContext'

const METRICS = [
  { key: 'elo', label: 'Routine ELO' },
  { key: 'duel_elo', label: 'Duel ELO' },
  { key: 'coins', label: 'Coins' },
  { key: 'streak', label: 'Best streak' },
] as const

type Metric = (typeof METRICS)[number]['key']

export function LeaderboardPage() {
  const { profile } = useAuth()
  const { push } = useToast()

  const [metric, setMetric] = useState<Metric>('elo')
  const [board, setBoard] = useState<Leaderboard | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(
    async (next: Metric) => {
      setLoading(true)
      try {
        setBoard(await api.get<Leaderboard>(`/leaderboard?limit=50&metric=${next}`))
      } catch (error) {
        push(error instanceof ApiError ? error.detail : 'Could not load the ladder.', 'error')
      } finally {
        setLoading(false)
      }
    },
    [push],
  )

  useEffect(() => {
    void load(metric)
  }, [metric, load])

  const metricValue = (entry: LeaderboardEntry): string => {
    switch (metric) {
      case 'coins':
        return `${entry.coins.toLocaleString()} coins`
      case 'streak':
        return `${entry.streak} day streak`
      case 'duel_elo':
        return `${entry.duel_elo ?? 100} duel ELO`
      default:
        return `${entry.elo} routine ELO`
    }
  }

  return (
    <div className="space-y-6">
      <SectionTitle
        title="Global ladder"
        subtitle="Two ladders: daily routine ELO and duel ELO. Six tiers each, everyone starts at 100."
      />

      {/* Tier strip — the only place rank marks live. */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {RANK_TIERS.map((tier) => {
          const mine = profile?.routine_rank?.name === tier.name || profile?.duel_rank?.name === tier.name
          return (
            <div
              key={tier.name}
              className={[
                'flex flex-col items-center gap-2 rounded-lg px-3 py-4 text-center transition',
                mine ? 'bg-surface-2' : 'bg-surface',
              ].join(' ')}
            >
              <RankMark name={tier.name} size={22} />
              <p className="text-xs font-bold" style={{ color: tier.color }}>
                {tier.name}
              </p>
              <p className="text-[11px] text-muted">
                {tier.min_elo}–{tier.max_elo}
              </p>
            </div>
          )
        })}
      </div>

      <div className="flex flex-wrap gap-2">
        {METRICS.map((option) => (
          <button
            key={option.key}
            type="button"
            onClick={() => setMetric(option.key)}
            className={[
              'focus-ring rounded-lg px-3 py-2 text-sm font-bold transition',
              metric === option.key ? 'bg-surface-2 text-ink' : 'bg-surface text-muted hover:text-ink',
            ].join(' ')}
          >
            {option.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex items-center gap-3 text-muted">
          <Spinner /> Counting the ladder…
        </div>
      ) : (
        <>
          {board?.you ? (
            <Card className="flex flex-wrap items-center gap-4">
              <span className="text-sm font-bold text-muted">Your position</span>
              <span className="text-2xl font-bold">#{board.you.position}</span>
              <Avatar slug={board.you.avatar_slug} size={36} src={board.you.avatar_url} />
              <span className="font-bold">@{board.you.username}</span>
              <RankBadge
                rank={{ name: metric === 'duel_elo' ? board.you.duel_rank_name ?? board.you.rank_name : board.you.rank_name }}
                elo={metric === 'duel_elo' ? board.you.duel_elo ?? 100 : board.you.elo}
              />
              <span className="ml-auto text-sm font-bold">{metricValue(board.you)}</span>
              <span className="w-full text-xs text-muted sm:w-auto">of {board.total_players} ranked players</span>
            </Card>
          ) : null}

          <Card className="overflow-hidden p-2">
            <ul className="space-y-1">
              {board?.entries.map((entry) => (
                <li
                  key={entry.user_id}
                  className={[
                    'flex flex-wrap items-center gap-3 rounded-lg px-3 py-3 transition',
                    entry.is_you ? 'bg-accent-soft' : 'hover:bg-surface-2',
                  ].join(' ')}
                >
                  <span className="w-9 text-center text-sm font-bold text-muted">#{entry.position}</span>
                  <Avatar slug={entry.avatar_slug} size={38} src={entry.avatar_url} />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold">
                      @{entry.username}
                      {entry.is_you ? <span className="ml-2 text-xs text-muted">you</span> : null}
                    </p>
                    <p className="text-xs text-muted">
                      {entry.routine_elo ?? entry.elo} routine · {entry.duel_elo ?? 100} duel ELO ·{' '}
                      {entry.coins.toLocaleString()} coins
                    </p>
                  </div>
                  <div className="ml-auto flex items-center gap-3">
                    <RankBadge
                      rank={{
                        name: metric === 'duel_elo' ? entry.duel_rank_name ?? entry.rank_name : entry.rank_name,
                      }}
                      size="sm"
                    />
                    <span className="hidden text-sm font-bold sm:inline">{metricValue(entry)}</span>
                  </div>
                </li>
              ))}

              {board && board.entries.length === 0 ? (
                <li className="px-4 py-10 text-center text-sm text-muted">No ranked players yet. Be the first.</li>
              ) : null}
            </ul>
          </Card>

          <p className="text-xs text-muted">
            Routine ELO comes from checking tasks in near their scheduled time. Inside 20 minutes earns +30 to +50 ELO;
            outside it, every minute off costs 2 ELO (30 minutes late is -60). Duel ELO comes from friend duels and
            photo proofs.
          </p>
        </>
      )}
    </div>
  )
}
