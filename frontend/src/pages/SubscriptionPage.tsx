import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Badge, Button, Card, Field, Spinner } from '../components/ui'
import { api, ApiError } from '../lib/api'
import type { SubscriptionInfo } from '../lib/types'
import { useAuth } from '../state/AuthContext'
import { useToast } from '../state/ToastContext'

function formatDateTime(value: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function normalizeReference(value: string): string {
  return value.replace(/\s+/g, '').toUpperCase()
}

function referenceError(value: string): string | null {
  if (!/^[A-Z0-9-]{6,30}$/.test(value)) {
    return 'Enter the UPI reference / UTR number from your payment app. Use 6 to 30 letters or digits.'
  }
  return null
}

const STATUS_LABEL: Record<string, string> = {
  pending: 'Under review',
  approved: 'Approved',
  rejected: 'Not approved',
  cancelled: 'Cancelled',
}

function ClaimStatusBadge({ status }: { status: string }) {
  const tone = status === 'approved' ? 'success' : status === 'rejected' ? 'danger' : status === 'pending' ? 'gold' : 'neutral'
  return <Badge tone={tone}>{STATUS_LABEL[status] ?? status}</Badge>
}

const FEATURES = [
  {
    icon: '🎯',
    title: 'Concentration mode',
    body: 'Start a study session and keep games and entertainment off your phone and computer.',
  },
  {
    icon: '▶️',
    title: 'Smart YouTube checks',
    body: 'Study videos stay open. Game and entertainment videos are blocked by title.',
  },
  {
    icon: '🛡️',
    title: 'ELO protection',
    body: 'You get a 2 minute warning before ELO drops. A blocked app in the background costs nothing.',
  },
  {
    icon: '💻',
    title: 'Phone and computer',
    body: 'Use the Android app or website and connect your Windows computer with the small helper.',
  },
]

export function SubscriptionPage() {
  const { profile, refresh } = useAuth()
  const { push } = useToast()

  const [info, setInfo] = useState<SubscriptionInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [checking, setChecking] = useState(false)
  const [region, setRegion] = useState<'india' | 'international'>('india')
  const [plan, setPlan] = useState<'month' | 'year'>('year')
  const [reference, setReference] = useState('')
  const [busySub, setBusySub] = useState(false)
  const [cancelling, setCancelling] = useState<string | null>(null)

  const [packSlug, setPackSlug] = useState('coins-500')
  const [coinReference, setCoinReference] = useState('')
  const [busyCoins, setBusyCoins] = useState(false)

  const subscribedRef = useRef<boolean | null>(profile?.is_subscribed ?? null)

  const load = useCallback(
    async (silent = false): Promise<boolean> => {
      try {
        const next = await api.get<SubscriptionInfo>('/subscription')
        setInfo(next)
        if (subscribedRef.current === null) {
          subscribedRef.current = next.subscribed
        } else if (subscribedRef.current !== next.subscribed) {
          subscribedRef.current = next.subscribed
          await refresh()
        }
        return true
      } catch (error) {
        if (!silent) {
          push(error instanceof ApiError ? error.detail : 'Could not load subscription plans.', 'error')
        }
        return false
      } finally {
        setLoading(false)
      }
    },
    [push, refresh],
  )

  useEffect(() => {
    void load()
  }, [load])

  const pendingSub = info?.requests.find((row) => row.status === 'pending')
  const pendingCoins = info?.coin_orders.find((row) => row.status === 'pending')
  const hasPending = Boolean(pendingSub || pendingCoins)

  // Check for an admin decision in the background while a claim is waiting.
  useEffect(() => {
    if (!hasPending) return
    const timer = window.setInterval(() => {
      void load(true)
    }, 15000)
    return () => window.clearInterval(timer)
  }, [hasPending, load])

  const checkStatus = async () => {
    setChecking(true)
    try {
      const ok = await load(true)
      await refresh()
      push(
        ok ? 'Status refreshed.' : 'Could not refresh the status. Check your connection and try again.',
        ok ? 'success' : 'error',
      )
    } finally {
      setChecking(false)
    }
  }

  const price = info?.plans[plan]?.[region] ?? {
    amount: region === 'india' ? 50 : 1,
    currency: region === 'india' ? 'INR' : 'USD',
  }
  const paymentLink = info?.payment_links?.[plan]?.[region] ?? null
  const canPay = Boolean(info?.upi_configured && paymentLink)

  const selectedPack = useMemo(
    () => info?.coin_packs.find((pack) => pack.slug === packSlug) ?? info?.coin_packs[0],
    [info, packSlug],
  )
  const coinLink = selectedPack ? info?.coin_links?.[selectedPack.slug] ?? null : null
  const canPayCoins = Boolean(info?.upi_configured && coinLink)

  const submitSubscription = async () => {
    if (pendingSub) {
      push('Your last claim is still waiting for review.', 'error')
      return
    }
    const clean = normalizeReference(reference)
    const invalid = referenceError(clean)
    if (invalid) {
      push(invalid, 'error')
      return
    }
    setBusySub(true)
    try {
      await api.post('/subscription/request', {
        plan,
        region,
        method: 'upi',
        reference: clean,
      })
      push('Claim sent. The result will show on this page.', 'success')
      setReference('')
      await load()
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not send the payment claim.', 'error')
    } finally {
      setBusySub(false)
    }
  }

  const submitCoins = async () => {
    if (!selectedPack) return
    if (pendingCoins) {
      push('Your last coin order is still waiting for review.', 'error')
      return
    }
    const clean = normalizeReference(coinReference)
    const invalid = referenceError(clean)
    if (invalid) {
      push(invalid, 'error')
      return
    }
    setBusyCoins(true)
    try {
      await api.post('/coins/request', {
        pack_slug: selectedPack.slug,
        method: 'upi',
        reference: clean,
      })
      push('Coin order sent. The result will show on this page.', 'success')
      setCoinReference('')
      await load()
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not send the coin order.', 'error')
    } finally {
      setBusyCoins(false)
    }
  }

  const cancelSubscription = async (id: number) => {
    setCancelling(`sub-${id}`)
    try {
      await api.del(`/subscription/requests/${id}`)
      push('Claim cancelled. You can send a new one with the correct UTR.', 'success')
      setCancelling(null)
      await load()
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not cancel the claim.', 'error')
    } finally {
      setCancelling(null)
    }
  }

  const cancelCoins = async (id: number) => {
    setCancelling(`coins-${id}`)
    try {
      await api.del(`/coins/orders/${id}`)
      push('Coin order cancelled. You can send a new one with the correct UTR.', 'success')
      setCancelling(null)
      await load()
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not cancel the order.', 'error')
    } finally {
      setCancelling(null)
    }
  }

  if (loading || !info) {
    return (
      <div className="flex items-center gap-3 text-muted">
        <Spinner /> Loading plans…
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Hero */}
      <div
        className="relative overflow-hidden rounded-2xl border border-white/10 p-6 sm:p-9"
        style={{
          background:
            'radial-gradient(circle at 12% 15%, rgba(245, 196, 0, 0.32), transparent 42%), radial-gradient(circle at 88% 20%, rgba(30, 215, 96, 0.24), transparent 45%), linear-gradient(135deg, #1c1c1f, #141416)',
        }}
      >
        <Badge tone="gold">DAYGUIDE PLUS</Badge>
        <h1 className="mt-4 max-w-2xl text-4xl font-extrabold leading-[1.05] tracking-tight text-white sm:text-5xl">
          Study with full focus.
        </h1>
        <p className="mt-3 max-w-xl text-sm text-neutral-300 sm:text-base">
          One plan turns on Concentration mode in Focus. Block games and entertainment, keep study videos, and
          protect your ELO while you work.
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-2 text-sm font-bold">
          <span className="rounded-full bg-black/35 px-3 py-1.5 text-white">₹50 / month in India</span>
          <span className="rounded-full bg-black/35 px-3 py-1.5 text-white">About $1 / month in USA</span>
          <span className="rounded-full bg-black/35 px-3 py-1.5 text-amber-200">Yearly: 2 months free</span>
        </div>
      </div>

      {hasPending ? (
        <Card className="space-y-2 border border-amber-400/40 bg-amber-400/10">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="font-bold text-amber-200">Payment check in progress</p>
              <p className="text-sm text-muted">
                An admin is checking your UTR against the bank statement. You can keep using DayGuide. Focus mode
                turns on here as soon as the plan is approved.
              </p>
            </div>
            <Button size="sm" variant="secondary" loading={checking} onClick={() => void checkStatus()}>
              Check status
            </Button>
          </div>
        </Card>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1.25fr_1fr]">
        <Card className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-2xl font-bold tracking-tight">Pick your plan</h2>
              <p className="text-sm text-muted">Cancel anytime by not renewing. Payments are checked by an admin.</p>
            </div>
            <div className="flex gap-1 rounded-lg bg-surface-2 p-1">
              {(['india', 'international'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setRegion(option)}
                  className={[
                    'focus-ring rounded-md px-3 py-1.5 text-xs font-bold transition',
                    region === option ? 'bg-surface-solid text-ink' : 'text-muted',
                  ].join(' ')}
                >
                  {option === 'india' ? 'India (₹)' : 'USA / Global ($)'}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {(['month', 'year'] as const).map((option) => {
              const optionPrice = info.plans[option][region]
              const active = plan === option
              return (
                <button
                  key={option}
                  type="button"
                  onClick={() => setPlan(option)}
                  className={[
                    'focus-ring relative rounded-xl p-5 text-left transition',
                    active
                      ? 'bg-surface-2 ring-2 ring-[var(--accent)]'
                      : 'bg-surface-2/50 ring-1 ring-white/5 hover:bg-surface-2',
                  ].join(' ')}
                >
                  {option === 'year' ? (
                    <span className="absolute right-3 top-3 rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-200">
                      2 months free
                    </span>
                  ) : null}
                  <p className="text-xs font-bold uppercase tracking-wider text-muted">
                    {option === 'month' ? 'Monthly' : 'Yearly'}
                  </p>
                  <p className="mt-2 text-3xl font-extrabold">
                    {optionPrice.currency === 'INR' ? '₹' : '$'}
                    {optionPrice.amount}
                    <span className="text-sm font-normal text-muted">
                      {option === 'month' ? ' / month' : ' / year'}
                    </span>
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    {option === 'month'
                      ? region === 'india'
                        ? '50 rupees per month for India'
                        : 'About 1 dollar per month'
                      : region === 'india'
                        ? '500 rupees per year'
                        : '10 dollars per year'}
                  </p>
                  <p className={['mt-3 text-xs font-bold', active ? 'text-ink' : 'text-muted'].join(' ')}>
                    {active ? '✓ Selected' : 'Choose this plan'}
                  </p>
                </button>
              )
            })}
          </div>

          <div className="glass-2 space-y-3 p-4">
            <p className="text-sm font-bold">Pay with UPI</p>
            {pendingSub ? (
              <div className="space-y-2 rounded-lg border border-amber-400/40 bg-amber-400/10 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-bold text-amber-200">Subscription claim under review</p>
                  <ClaimStatusBadge status="pending" />
                </div>
                <p className="text-xs text-muted">
                  {pendingSub.plan === 'year' ? 'Yearly' : 'Monthly'} plan ·{' '}
                  {pendingSub.currency === 'INR' ? `₹${pendingSub.amount}` : `$${pendingSub.amount}`} · UTR{' '}
                  <span className="font-mono text-ink">{pendingSub.reference}</span> · sent{' '}
                  {formatDateTime(pendingSub.created_at)}
                </p>
                <p className="text-xs text-muted">
                  Wait for approval, or cancel this claim if the UTR is wrong. You can send a new claim after it is
                  cancelled.
                </p>
                {cancelling === `sub-${pendingSub.id}` ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="danger" loading={cancelling !== null} onClick={() => void cancelSubscription(pendingSub.id)}>
                      Yes, cancel claim
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setCancelling(null)}>
                      Keep claim
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" loading={checking} onClick={() => void checkStatus()}>
                      Check status
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setCancelling(`sub-${pendingSub.id}`)}>
                      Cancel claim
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <>
                <p className="text-sm text-muted">
                  Pay{' '}
                  <strong className="text-ink">
                    {price.currency === 'INR' ? `₹${price.amount}` : `$${price.amount}`}
                  </strong>{' '}
                  with any UPI app. Tap the button below, then paste the exact UTR from your payment receipt.
                </p>
                {canPay && paymentLink ? (
                  <a
                    href={paymentLink}
                    className="focus-ring inline-flex w-full items-center justify-center rounded-xl bg-[var(--accent)] px-4 py-3 text-sm font-bold text-[var(--accent-ink)] transition hover:brightness-110"
                  >
                    Pay {price.currency === 'INR' ? `₹${price.amount}` : `$${price.amount}`} with UPI
                  </a>
                ) : (
                  <p className="rounded-lg border border-amber-400/40 bg-amber-400/10 p-3 text-sm text-muted">
                    UPI payment is not available right now. Please try again later.
                  </p>
                )}
                <Field
                  label="UPI reference / UTR"
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                  placeholder="e.g. 402913847291"
                  autoComplete="off"
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    loading={busySub}
                    disabled={Boolean(pendingSub) || !canPay}
                    onClick={() => void submitSubscription()}
                  >
                    I paid — send for confirmation
                  </Button>
                  <Button variant="secondary" disabled title="Card payment is coming soon">
                    Pay by card — coming soon
                  </Button>
                </div>
                <p className="text-xs text-muted">
                  Use a UTR only once. You can have one subscription claim waiting at a time.
                </p>
              </>
            )}
          </div>

          <div className="space-y-1 text-xs text-muted">
            <p className="font-bold text-ink">How the payment check works</p>
            <p>1. Tap the pay button and pay the exact amount in your UPI app.</p>
            <p>2. Paste the UTR from your payment receipt and send the claim.</p>
            <p>3. An admin matches the UTR and amount with the bank statement.</p>
            <p>
              When approved, your plan turns on and this page changes to Focus mode. If it is not approved, you will
              see the reason here and can send a new claim.
            </p>
          </div>
        </Card>

        <div className="space-y-4">
          <Card className="space-y-3">
            <h2 className="text-2xl font-bold tracking-tight">What you get</h2>
            <div className="grid gap-2">
              {FEATURES.map((feature) => (
                <div key={feature.title} className="glass-2 flex gap-3 p-3">
                  <span aria-hidden="true" className="text-xl">
                    {feature.icon}
                  </span>
                  <div>
                    <p className="text-sm font-bold">{feature.title}</p>
                    <p className="text-xs text-muted">{feature.body}</p>
                  </div>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted">
              Concentration mode is included with Plus. The free plan still gives you routines, coins and both ELO
              ladders.
            </p>
          </Card>

          <Card className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold">Your payment claims</h3>
              <Button type="button" size="sm" variant="secondary" loading={checking} onClick={() => void checkStatus()}>
                Refresh
              </Button>
            </div>
            {info.requests.length === 0 ? (
              <p className="text-sm text-muted">No claims yet. Your claims and results will appear here.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {info.requests.map((row) => (
                  <li key={row.id} className="glass-2 space-y-1 p-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block font-bold capitalize">{row.plan} plan</span>
                        <span className="block text-xs text-muted">
                          {row.currency === 'INR' ? `₹${row.amount}` : `$${row.amount}`} · ref{' '}
                          <span className="font-mono">{row.reference}</span>
                        </span>
                        <span className="block text-xs text-muted">
                          Sent {formatDateTime(row.created_at)}
                          {row.reviewed_at ? ` · Checked ${formatDateTime(row.reviewed_at)}` : ''}
                        </span>
                      </span>
                      <ClaimStatusBadge status={row.status} />
                    </div>
                    {row.review_note && row.status !== 'approved' ? (
                      <p className={row.status === 'rejected' ? 'text-xs text-rose-300' : 'text-xs text-muted'}>
                        {row.status === 'rejected' ? 'Reason: ' : ''}
                        {row.review_note}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-2xl font-bold tracking-tight">Buy coins</h2>
            <p className="text-sm text-muted">Coins unlock themes, profile animations, app logos and reminder styles.</p>
          </div>
          <Badge tone="gold">{profile?.coins ?? 0} coins</Badge>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {info.coin_packs.map((pack) => {
            const selected = pack.slug === selectedPack?.slug
            return (
              <button
                key={pack.slug}
                type="button"
                onClick={() => setPackSlug(pack.slug)}
                className={[
                  'focus-ring rounded-xl p-4 text-left transition',
                  selected
                    ? 'bg-surface-2 ring-2 ring-[var(--accent)]'
                    : 'bg-surface-2/50 ring-1 ring-white/5 hover:bg-surface-2',
                ].join(' ')}
              >
                <p className="text-xs font-bold uppercase tracking-wider text-muted">{pack.name}</p>
                <p className="mt-1 text-xl font-bold">{pack.coins.toLocaleString()} coins</p>
                <p className="text-sm text-muted">₹{pack.amount_inr}</p>
              </button>
            )
          })}
        </div>
        {pendingCoins ? (
          <div className="glass-2 space-y-2 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-bold text-amber-200">Coin order under review</p>
              <ClaimStatusBadge status="pending" />
            </div>
            <p className="text-xs text-muted">
              {pendingCoins.coins.toLocaleString()} coins · ₹{pendingCoins.amount_inr} · UTR{' '}
              <span className="font-mono text-ink">{pendingCoins.reference}</span> · sent{' '}
              {formatDateTime(pendingCoins.created_at)}
            </p>
            <p className="text-xs text-muted">
              Wait for approval, or cancel this order if the UTR is wrong. You can send a new order after it is
              cancelled.
            </p>
            {cancelling === `coins-${pendingCoins.id}` ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="danger" loading={cancelling !== null} onClick={() => void cancelCoins(pendingCoins.id)}>
                  Yes, cancel order
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setCancelling(null)}>
                  Keep order
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" loading={checking} onClick={() => void checkStatus()}>
                  Check status
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setCancelling(`coins-${pendingCoins.id}`)}>
                  Cancel order
                </Button>
              </div>
            )}
          </div>
        ) : selectedPack ? (
          <div className="glass-2 space-y-3 p-4">
            <p className="text-sm text-muted">
              Pay <strong className="text-ink">₹{selectedPack.amount_inr}</strong> for{' '}
              {selectedPack.coins.toLocaleString()} coins with any UPI app, then paste the exact UTR from your
              payment receipt.
            </p>
            {canPayCoins && coinLink ? (
              <a
                href={coinLink}
                className="focus-ring inline-flex w-full items-center justify-center rounded-xl bg-[var(--accent)] px-4 py-3 text-sm font-bold text-[var(--accent-ink)] transition hover:brightness-110"
              >
                Pay ₹{selectedPack.amount_inr} with UPI
              </a>
            ) : (
              <p className="rounded-lg border border-amber-400/40 bg-amber-400/10 p-3 text-sm text-muted">
                UPI payment is not available right now. Please try again later.
              </p>
            )}
            <Field
              label="UPI reference / UTR"
              value={coinReference}
              onChange={(event) => setCoinReference(event.target.value)}
              placeholder="e.g. 402913847291"
              autoComplete="off"
            />
            <div className="flex flex-wrap gap-2">
              <Button
                variant="coin"
                loading={busyCoins}
                disabled={Boolean(pendingCoins) || !canPayCoins}
                onClick={() => void submitCoins()}
              >
                I paid — send coin order
              </Button>
              <Button variant="secondary" disabled title="Card payment is coming soon">
                Pay by card — coming soon
              </Button>
            </div>
            <p className="text-xs text-muted">
              Use a UTR only once. You can have one coin order waiting at a time.
            </p>
          </div>
        ) : null}
        {info.coin_orders.length > 0 ? (
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-muted">Coin orders</p>
            <ul className="space-y-2 text-sm">
              {info.coin_orders.map((row) => (
                <li key={row.id} className="glass-2 space-y-1 p-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block font-bold">{row.coins.toLocaleString()} coins</span>
                      <span className="block text-xs text-muted">
                        ₹{row.amount_inr} · ref <span className="font-mono">{row.reference}</span>
                      </span>
                      <span className="block text-xs text-muted">
                        Sent {formatDateTime(row.created_at)}
                        {row.reviewed_at ? ` · Checked ${formatDateTime(row.reviewed_at)}` : ''}
                      </span>
                    </span>
                    <ClaimStatusBadge status={row.status} />
                  </div>
                  {row.review_note && row.status !== 'approved' ? (
                    <p className={row.status === 'rejected' ? 'text-xs text-rose-300' : 'text-xs text-muted'}>
                      {row.status === 'rejected' ? 'Reason: ' : ''}
                      {row.review_note}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Card>
    </div>
  )
}
