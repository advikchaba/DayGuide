import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Button, Card, Field, SectionTitle, Spinner } from '../components/ui'
import { api, ApiError } from '../lib/api'
import type { SubscriptionInfo } from '../lib/types'
import { useAuth } from '../state/AuthContext'
import { useToast } from '../state/ToastContext'

function formatDate(value: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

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

export function SubscriptionPage() {
  const { profile, refresh } = useAuth()
  const { push } = useToast()

  const [info, setInfo] = useState<SubscriptionInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [checking, setChecking] = useState(false)
  const [region, setRegion] = useState<'india' | 'international'>('india')
  const [plan, setPlan] = useState<'month' | 'year'>('month')
  const [reference, setReference] = useState('')
  const [busySub, setBusySub] = useState(false)
  const [cancelling, setCancelling] = useState<string | null>(null)

  const [packSlug, setPackSlug] = useState('coins-500')
  const [coinReference, setCoinReference] = useState('')
  const [busyCoins, setBusyCoins] = useState(false)

  const subscribedRef = useRef<boolean | null>(null)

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

  const price = info?.plans[plan]?.[region] ?? { amount: region === 'india' ? 50 : 1, currency: region === 'india' ? 'INR' : 'USD' }
  const upiId = info?.upi_id ?? '9319203757@fam'
  const inrAmount = price.currency === 'INR' ? price.amount : Math.round(price.amount * 85)
  const subLink = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent('DayGuide')}&am=${inrAmount}&cu=INR&tn=${encodeURIComponent(`DayGuide ${plan} plan`)}`

  const selectedPack = useMemo(
    () => info?.coin_packs.find((pack) => pack.slug === packSlug) ?? info?.coin_packs[0],
    [info, packSlug],
  )
  const coinLink = selectedPack
    ? `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent('DayGuide')}&am=${selectedPack.amount_inr}&cu=INR&tn=${encodeURIComponent(`DayGuide ${selectedPack.coins} coins`)}`
    : '#'

  const copyUpi = async () => {
    try {
      await navigator.clipboard.writeText(upiId)
      push('UPI ID copied.', 'success')
    } catch {
      push(`Copy the UPI ID manually: ${upiId}`, 'error')
    }
  }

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
      <SectionTitle
        title="Plans"
        subtitle="Unlock Concentration mode: study sessions that block games and entertainment, check YouTube study videos, and protect your ELO."
        action={<Badge tone={info.subscribed ? 'success' : 'neutral'}>{info.subscribed ? 'Subscribed' : 'Free plan'}</Badge>}
      />

      <Card className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {info.subscribed ? (
            <>
              <p className="font-bold text-emerald-300">Your subscription is active</p>
              <p className="text-sm text-muted">
                Plan: {info.subscription_plan} · until {formatDate(info.subscription_until)}
              </p>
            </>
          ) : (
            <>
              <p className="font-bold">You are on the free plan</p>
              <p className="text-sm text-muted">Subscribe to turn on Concentration mode in Focus.</p>
            </>
          )}
        </div>
        <Link to="/concentration">
          <Button variant={info.subscribed ? 'primary' : 'secondary'}>Open Focus</Button>
        </Link>
      </Card>

      {hasPending ? (
        <Card className="space-y-2 border border-amber-400/40 bg-amber-400/10">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="font-bold text-amber-200">Payment check in progress</p>
              <p className="text-sm text-muted">
                An admin is checking your UTR against the bank statement. You can keep using DayGuide. This page
                checks again automatically every 15 seconds.
              </p>
            </div>
            <Button size="sm" variant="secondary" loading={checking} onClick={() => void checkStatus()}>
              Check status
            </Button>
          </div>
        </Card>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold">DayGuide Plus</h3>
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
                    'focus-ring rounded-lg p-4 text-left transition',
                    active ? 'bg-surface-2 ring-2 ring-[var(--accent)]' : 'bg-surface-2/60 hover:bg-surface-2',
                  ].join(' ')}
                >
                  <p className="text-xs font-bold uppercase tracking-wider text-muted">
                    {option === 'month' ? 'Monthly' : 'Yearly'}
                  </p>
                  <p className="mt-1 text-2xl font-bold">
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
                      : 'Two months free when you pay for a year'}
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
                  {pendingSub.plan === 'year' ? 'Yearly' : 'Monthly'} plan · {pendingSub.currency === 'INR' ? `₹${pendingSub.amount}` : `$${pendingSub.amount}`} · UTR{' '}
                  <span className="font-mono text-ink">{pendingSub.reference}</span> · sent {formatDateTime(pendingSub.created_at)}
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
                  Send{' '}
                  <strong className="text-ink">
                    {price.currency === 'INR' ? `₹${price.amount}` : `$${price.amount} (about ₹${inrAmount})`}
                  </strong>{' '}
                  to UPI ID <strong className="text-ink">{upiId}</strong>. Then paste the exact UPI reference / UTR
                  number from the payment receipt.
                </p>
                <a
                  href={subLink}
                  className="focus-ring inline-flex w-full items-center justify-center rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-[var(--accent-ink)] transition hover:brightness-110"
                >
                  Open UPI app to pay {price.currency === 'INR' ? `₹${price.amount}` : `₹${inrAmount}`}
                </a>
                <Button type="button" size="sm" variant="secondary" onClick={() => void copyUpi()}>
                  Copy UPI ID
                </Button>
                <Field
                  label="UPI reference / UTR"
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                  placeholder="e.g. 402913847291"
                  autoComplete="off"
                />
                <div className="flex flex-wrap gap-2">
                  <Button loading={busySub} disabled={Boolean(pendingSub)} onClick={() => void submitSubscription()}>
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
            <p>1. Pay the exact amount to the UPI ID above.</p>
            <p>2. Paste the UTR from your payment app and send the claim.</p>
            <p>3. An admin matches the UTR and amount with the bank statement.</p>
            <p>
              When approved, your plan turns on and this page updates. If it is not approved, you will see the reason
              here and can send a new claim.
            </p>
          </div>
        </Card>

        <div className="space-y-4">
          <Card className="space-y-3">
            <h3 className="font-bold">What Plus includes</h3>
            <ul className="space-y-2 text-sm text-muted">
              <li>• Concentration mode during study time, on your phone and computer.</li>
              <li>• Blocks games and entertainment apps like Instagram, Netflix and Valorant.</li>
              <li>• Allows study material, including study videos on YouTube. Games and entertainment videos on YouTube stay blocked.</li>
              <li>• A 2 minute warning before ELO starts dropping.</li>
              <li>• If DayGuide stays open in front, a blocked app in the background does not cost ELO.</li>
            </ul>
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
            <h3 className="font-bold">Buy coins</h3>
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
                  'focus-ring rounded-lg p-3 text-left transition',
                  selected ? 'bg-surface-2 ring-2 ring-[var(--accent)]' : 'bg-surface-2/60 hover:bg-surface-2',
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
              Pay <strong className="text-ink">₹{selectedPack.amount_inr}</strong> to UPI ID{' '}
              <strong className="text-ink">{upiId}</strong> for {selectedPack.coins.toLocaleString()} coins. Then paste
              the exact UTR from your payment receipt.
            </p>
            <a
              href={coinLink}
              className="focus-ring inline-flex w-full items-center justify-center rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-[var(--accent-ink)] transition hover:brightness-110"
            >
              Open UPI app to pay ₹{selectedPack.amount_inr}
            </a>
            <Button type="button" size="sm" variant="secondary" onClick={() => void copyUpi()}>
              Copy UPI ID
            </Button>
            <Field
              label="UPI reference / UTR"
              value={coinReference}
              onChange={(event) => setCoinReference(event.target.value)}
              placeholder="e.g. 402913847291"
              autoComplete="off"
            />
            <div className="flex flex-wrap gap-2">
              <Button variant="coin" loading={busyCoins} disabled={Boolean(pendingCoins)} onClick={() => void submitCoins()}>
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
