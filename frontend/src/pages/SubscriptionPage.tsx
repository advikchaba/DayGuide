import { useCallback, useEffect, useMemo, useState } from 'react'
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

export function SubscriptionPage() {
  const { profile, refresh } = useAuth()
  const { push } = useToast()

  const [info, setInfo] = useState<SubscriptionInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [region, setRegion] = useState<'india' | 'international'>('india')
  const [plan, setPlan] = useState<'month' | 'year'>('month')
  const [reference, setReference] = useState('')
  const [busySub, setBusySub] = useState(false)

  const [packSlug, setPackSlug] = useState('coins-500')
  const [coinReference, setCoinReference] = useState('')
  const [busyCoins, setBusyCoins] = useState(false)

  const load = useCallback(async () => {
    try {
      setInfo(await api.get<SubscriptionInfo>('/subscription'))
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not load subscription plans.', 'error')
    } finally {
      setLoading(false)
    }
  }, [push])

  useEffect(() => {
    void load()
  }, [load])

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

  const submitSubscription = async () => {
    if (reference.trim().length < 4) {
      push('Add the UPI reference or UTR number after paying.', 'error')
      return
    }
    setBusySub(true)
    try {
      await api.post('/subscription/request', {
        plan,
        region,
        method: 'upi',
        reference: reference.trim(),
      })
      push('Payment claim sent. An admin will confirm it.', 'success')
      setReference('')
      await Promise.all([load(), refresh()])
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not send the payment claim.', 'error')
    } finally {
      setBusySub(false)
    }
  }

  const submitCoins = async () => {
    if (!selectedPack) return
    if (coinReference.trim().length < 4) {
      push('Add the UPI reference or UTR number after paying.', 'error')
      return
    }
    setBusyCoins(true)
    try {
      await api.post('/coins/request', {
        pack_slug: selectedPack.slug,
        method: 'upi',
        reference: coinReference.trim(),
      })
      push('Coin order sent. An admin will confirm it.', 'success')
      setCoinReference('')
      await load()
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not send the coin order.', 'error')
    } finally {
      setBusyCoins(false)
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
            <p className="text-sm text-muted">
              Send{' '}
              <strong className="text-ink">
                {price.currency === 'INR' ? `₹${price.amount}` : `$${price.amount} (about ₹${inrAmount})`}
              </strong>{' '}
              to UPI ID <strong className="text-ink">{upiId}</strong>. Then paste the UPI reference / UTR number
              below.
            </p>
            <a
              href={subLink}
              className="focus-ring inline-flex w-full items-center justify-center rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-[var(--accent-ink)] transition hover:brightness-110"
            >
              Open UPI app to pay {price.currency === 'INR' ? `₹${price.amount}` : `₹${inrAmount}`}
            </a>
            <Field
              label="UPI reference / UTR"
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              placeholder="e.g. 402913847291"
              autoComplete="off"
            />
            <div className="flex flex-wrap gap-2">
              <Button loading={busySub} onClick={() => void submitSubscription()}>
                I paid — send for confirmation
              </Button>
              <Button variant="secondary" disabled title="Card payment is coming soon">
                Pay by card — coming soon
              </Button>
            </div>
          </div>

          <p className="text-xs text-muted">
            An admin checks the payment and turns on your plan. Monthly adds 30 days. Yearly adds 365 days.
          </p>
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
            <h3 className="font-bold">Your payment claims</h3>
            {info.requests.length === 0 ? (
              <p className="text-sm text-muted">No claims yet.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {info.requests.map((row) => (
                  <li key={row.id} className="glass-2 flex items-center justify-between gap-2 p-2.5">
                    <span>
                      {row.plan} · {row.currency} {row.amount} · ref {row.reference}
                    </span>
                    <Badge
                      tone={row.status === 'approved' ? 'success' : row.status === 'rejected' ? 'danger' : 'gold'}
                    >
                      {row.status}
                    </Badge>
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
        {selectedPack ? (
          <div className="glass-2 space-y-3 p-4">
            <p className="text-sm text-muted">
              Pay <strong className="text-ink">₹{selectedPack.amount_inr}</strong> to UPI ID{' '}
              <strong className="text-ink">{upiId}</strong> for {selectedPack.coins.toLocaleString()} coins.
            </p>
            <a
              href={coinLink}
              className="focus-ring inline-flex w-full items-center justify-center rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-[var(--accent-ink)] transition hover:brightness-110"
            >
              Open UPI app to pay ₹{selectedPack.amount_inr}
            </a>
            <Field
              label="UPI reference / UTR"
              value={coinReference}
              onChange={(event) => setCoinReference(event.target.value)}
              placeholder="e.g. 402913847291"
              autoComplete="off"
            />
            <div className="flex flex-wrap gap-2">
              <Button variant="coin" loading={busyCoins} onClick={() => void submitCoins()}>
                I paid — send coin order
              </Button>
              <Button variant="secondary" disabled title="Card payment is coming soon">
                Pay by card — coming soon
              </Button>
            </div>
          </div>
        ) : null}
        {info.coin_orders.length > 0 ? (
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-muted">Coin orders</p>
            <ul className="space-y-2 text-sm">
              {info.coin_orders.map((row) => (
                <li key={row.id} className="glass-2 flex items-center justify-between gap-2 p-2.5">
                  <span>
                    {row.coins.toLocaleString()} coins · ₹{row.amount_inr} · ref {row.reference}
                  </span>
                  <Badge tone={row.status === 'approved' ? 'success' : row.status === 'rejected' ? 'danger' : 'gold'}>
                    {row.status}
                  </Badge>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Card>
    </div>
  )
}
