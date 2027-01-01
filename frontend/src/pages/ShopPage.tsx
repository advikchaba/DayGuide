import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Button, Card, CoinPill, SectionTitle, Spinner } from '../components/ui'
import { api, ApiError } from '../lib/api'
import { getTheme } from '../lib/themes'
import type { Profile, ShopItem, ShopPayload } from '../lib/types'
import { useAuth } from '../state/AuthContext'
import { useTheme } from '../state/ThemeContext'
import { useToast } from '../state/ToastContext'

const RARITY_TONES = {
  common: 'neutral',
  rare: 'accent',
  epic: 'gold',
} as const

const TABS = [
  { kind: 'theme', label: 'Themes' },
  { kind: 'animation', label: 'Animations' },
  { kind: 'logo', label: 'App logos' },
  { kind: 'notification', label: 'Reminders' },
] as const

type TabKind = (typeof TABS)[number]['kind']

function ShopPreview({ item }: { item: ShopItem }) {
  if (item.kind === 'theme') {
    const theme = getTheme(item.slug)
    const background = theme.vars['--bg'] ?? item.meta.accent ?? '#101011'
    const surface = theme.vars['--surface'] ?? '#1a1a1d'
    const primary = theme.vars['--accent'] ?? item.meta.accent ?? '#dcdcdc'
    const secondary = theme.vars['--accent-2'] ?? item.meta.accent2 ?? '#d3d3d3'
    return (
      <div className="relative h-36 overflow-hidden rounded-lg" style={{ background }}>
        {theme.image ? (
          <>
            <img
              src={theme.image}
              alt=""
              className="absolute inset-0 h-full w-full object-cover"
              style={{ objectPosition: theme.imagePosition ?? 'center' }}
              loading="lazy"
            />
            <span className="absolute inset-x-0 bottom-0 h-20 bg-black/55" aria-hidden />
          </>
        ) : (
          <>
            <span className="absolute inset-y-0 left-0 w-2/3" style={{ background: surface }} aria-hidden />
            <span className="absolute inset-y-0 right-0 w-1/3" style={{ background: primary }} aria-hidden />
            <span
              className="absolute left-5 top-4 text-3xl font-black"
              style={{ color: theme.vars['--text'] }}
              aria-hidden
            >
              Aa
            </span>
            <span
              className="absolute bottom-6 left-5 h-1.5 w-16 rounded-full"
              style={{ background: secondary }}
              aria-hidden
            />
          </>
        )}
        <span className="absolute bottom-3 left-3 rounded bg-black/55 px-2 py-1 text-xs font-bold text-white">
          {theme.name}
        </span>
      </div>
    )
  }

  if (item.kind === 'animation') {
    const css = item.meta.css || ''
    return (
      <div className="grid h-36 place-items-center rounded-lg bg-surface-2">
        <span className={`avatar-anim-wrap ${css}`}>
          <span
            className="inline-flex h-16 w-16 items-center justify-center rounded-lg text-xl font-black"
            style={{ background: 'var(--surface-solid)', color: 'var(--text)' }}
          >
            DG
          </span>
        </span>
        <span className="mt-2 text-xs font-bold text-muted">{item.name}</span>
      </div>
    )
  }

  if (item.kind === 'logo') {
    const color = item.meta.color ?? '#ffffff'
    const bg = item.meta.bg ?? '#242427'
    return (
      <div className="grid h-36 place-items-center rounded-lg bg-surface-2">
        <span className="grid h-16 w-16 place-items-center rounded-2xl" style={{ background: bg, color }}>
          <svg viewBox="0 0 100 100" className="h-11 w-11" aria-hidden>
            <path
              d="M50 4 C54 30 70 46 96 50 C70 54 54 70 50 96 C46 70 30 54 4 50 C30 46 46 30 50 4 Z"
              fill="currentColor"
            />
            <circle cx="50" cy="50" r="8.5" fill={bg} />
          </svg>
        </span>
        <span className="mt-2 text-xs font-bold text-muted">{item.name}</span>
      </div>
    )
  }

  const emoji = item.meta.emoji || '🔔'
  return (
    <div className="grid h-36 place-items-center gap-2 rounded-lg bg-surface-2">
      <span className="text-4xl" aria-hidden>
        {emoji}
      </span>
      <span className="text-xs font-bold text-muted">{item.name}</span>
    </div>
  )
}

export function ShopPage() {
  const { profile, refresh, applyProfile, mode } = useAuth()
  const { setTheme } = useTheme()
  const { push } = useToast()

  const [shop, setShop] = useState<ShopPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [busySlug, setBusySlug] = useState<string | null>(null)
  const [tab, setTab] = useState<TabKind>('theme')

  const load = useCallback(async () => {
    try {
      setShop(await api.get<ShopPayload>('/shop'))
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not load the shop.', 'error')
    } finally {
      setLoading(false)
    }
  }, [push])

  useEffect(() => {
    void load()
  }, [load])

  const handleBuy = async (item: ShopItem) => {
    setBusySlug(item.slug)
    try {
      const updated = await api.post<ShopPayload>(`/shop/${item.slug}/buy`)
      setShop(updated)
      if (item.kind === 'theme') setTheme(item.slug)
      push(`Unlocked ${item.name}.`, 'success')
      const me = await refresh()
      if (me) applyProfile(me)
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Purchase failed.', 'error')
    } finally {
      setBusySlug(null)
    }
  }

  const handleEquip = async (item: ShopItem) => {
    setBusySlug(item.slug)
    try {
      const me = await api.post<Profile>(`/shop/${item.slug}/equip`)
      applyProfile(me)
      setShop((current) =>
        current
          ? {
              ...current,
              coins: me.coins,
              items: current.items.map((existing) => ({
                ...existing,
                equipped:
                  existing.kind === item.kind ? existing.slug === item.slug : existing.equipped,
              })),
            }
          : current,
      )
      if (item.kind === 'theme') setTheme(item.slug)
      push(`${item.name} equipped.`, 'success')
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not equip that item.', 'error')
    } finally {
      setBusySlug(null)
    }
  }

  const handleDevGrant = async () => {
    try {
      const me = await api.post<Profile>('/auth/dev/grant', { coins: 10_000, elo: 0 })
      applyProfile(me)
      await load()
      push('+10,000 test coins added.', 'coins')
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Dev grant failed.', 'error')
    }
  }

  const items = useMemo(
    () => (shop ? shop.items.filter((item) => item.kind === tab) : []),
    [shop, tab],
  )

  if (loading || !shop) {
    return (
      <div className="flex items-center gap-3 text-muted">
        <Spinner /> Opening the shop…
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <SectionTitle
        title="Shop"
        subtitle="Spend coins on themes, profile animations, app logo colours and reminder styles. Buy coins with UPI on the Plan page."
        action={<CoinPill coins={profile?.coins ?? shop.coins} />}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {TABS.map((option) => (
            <button
              key={option.kind}
              type="button"
              onClick={() => setTab(option.kind)}
              className={[
                'focus-ring rounded-lg px-3 py-2 text-sm font-bold transition',
                tab === option.kind ? 'bg-surface-2 text-ink' : 'bg-surface text-muted hover:text-ink',
              ].join(' ')}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          {mode === 'dev' ? (
            <Button variant="coin" size="sm" onClick={handleDevGrant}>
              Dev: +10,000 coins
            </Button>
          ) : null}
          <Link to="/subscription">
            <Button variant="coin" size="sm">
              Buy coins with UPI
            </Button>
          </Link>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item) => {
          const isEquipped = item.equipped
          const affordable = (profile?.coins ?? 0) >= item.price

          return (
            <Card key={item.slug} className="flex flex-col gap-3">
              <div className="relative">
                <ShopPreview item={item} />
                {isEquipped ? (
                  <span className="absolute right-2 top-2">
                    <Badge tone="success">equipped</Badge>
                  </span>
                ) : null}
              </div>

              <div className="flex-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-bold">{item.name}</h3>
                  <Badge tone={RARITY_TONES[item.rarity]}>{item.rarity}</Badge>
                </div>
                <p className="mt-1 text-xs text-muted">{item.description}</p>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold">
                  {item.is_free ? <span className="text-emerald-300">Free</span> : <>{item.price.toLocaleString()} coins</>}
                </span>

                {item.owned ? (
                  isEquipped ? (
                    <Button size="sm" variant="ghost" disabled>
                      In use
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={busySlug === item.slug}
                      onClick={() => handleEquip(item)}
                    >
                      Equip
                    </Button>
                  )
                ) : (
                  <Button
                    size="sm"
                    loading={busySlug === item.slug}
                    disabled={!affordable}
                    onClick={() => handleBuy(item)}
                    title={affordable ? undefined : 'Not enough coins yet'}
                  >
                    {affordable ? 'Unlock' : `Need ${(item.price - (profile?.coins ?? 0)).toLocaleString()} more`}
                  </Button>
                )}
              </div>
            </Card>
          )
        })}
      </div>

      <Card className="text-sm text-muted">
        <p className="font-bold text-ink">How to earn coins</p>
        <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
          <li>Coins for every task checked in on time</li>
          <li>Up to +50 ELO for exact timing; outside 20 minutes it costs 2 ELO per minute</li>
          <li>+200 coins for a perfect routine, plus streak bonuses</li>
          <li>Buy coin packs with UPI on the Plan page</li>
          <li>Un-ticking a task reverses its coins and ELO</li>
        </ul>
      </Card>

      {profile ? (
        <p className="text-xs text-muted">Currently using {getTheme(profile.theme_slug).name} theme.</p>
      ) : null}
    </div>
  )
}
