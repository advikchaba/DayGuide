import { useState } from 'react'
import { Badge, Button, Card, Field, SectionTitle } from '../components/ui'
import { api, ApiError } from '../lib/api'
import type { CoinOrderRow, SubscriptionRequestRow } from '../lib/types'
import { useToast } from '../state/ToastContext'

function formatDate(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function waitingText(value: string): string {
  const time = new Date(value).getTime()
  if (Number.isNaN(time)) return ''
  const minutes = Math.floor((Date.now() - time) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `waiting ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `waiting ${hours} h`
  return `waiting ${Math.floor(hours / 24)} d`
}

type RejectTarget = { key: string }

export function AdminPayments({
  requests,
  orders,
  onChanged,
}: {
  requests: SubscriptionRequestRow[]
  orders: CoinOrderRow[]
  onChanged: () => Promise<void>
}) {
  const { push } = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState<RejectTarget | null>(null)
  const [rejectNote, setRejectNote] = useState('')

  const act = async (key: string, fn: () => Promise<void>, success: string) => {
    setBusy(key)
    try {
      await fn()
      setConfirming(null)
      setRejecting(null)
      setRejectNote('')
      push(success, 'success')
      await onChanged()
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not complete that action.', 'error')
    } finally {
      setBusy(null)
    }
  }

  const approveSubscription = (row: SubscriptionRequestRow) =>
    act(
      `sub-approve-${row.id}`,
      () => api.post(`/admin/subscription-requests/${row.id}/approve`).then(() => undefined),
      'Subscription approved. The user can use Plus now.',
    )

  const approveCoinOrder = (row: CoinOrderRow) =>
    act(
      `coin-approve-${row.id}`,
      () => api.post(`/admin/coin-orders/${row.id}/approve`).then(() => undefined),
      'Coin order approved. Coins are added to the user.',
    )

  const rejectSubscription = (row: SubscriptionRequestRow) =>
    act(
      `sub-reject-${row.id}`,
      () =>
        api
          .post(`/admin/subscription-requests/${row.id}/reject`, { note: rejectNote.trim() })
          .then(() => undefined),
      'Claim rejected. The user will see your reason.',
    )

  const rejectCoinOrder = (row: CoinOrderRow) =>
    act(
      `coin-reject-${row.id}`,
      () =>
        api.post(`/admin/coin-orders/${row.id}/reject`, { note: rejectNote.trim() }).then(() => undefined),
      'Order rejected. The user will see your reason.',
    )

  const copyReference = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      push('UTR copied.', 'success')
    } catch {
      push('Could not copy automatically. Select the UTR and copy it.', 'error')
    }
  }

  const startReject = (target: RejectTarget) => {
    setConfirming(null)
    setRejecting(target)
    setRejectNote('')
  }

  const rejectControls = (onConfirm: () => void, busyKey: string) => (
    <div className="w-full space-y-2 rounded-lg border border-rose-400/40 bg-rose-400/10 p-3">
      <Field
        label="Reason for rejection (shown to the user)"
        value={rejectNote}
        onChange={(event) => setRejectNote(event.target.value)}
        placeholder="e.g. UTR not found in the bank statement"
        autoComplete="off"
      />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="danger" loading={busy === busyKey} onClick={onConfirm}>
          Confirm reject
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setRejecting(null)}>
          Back
        </Button>
      </div>
    </div>
  )

  if (requests.length === 0 && orders.length === 0) return null

  return (
    <Card className="space-y-5">
      <SectionTitle
        title={`Payment review (${requests.length + orders.length} pending)`}
        subtitle="Check each UTR and amount in your UPI or bank statement before you approve. Pending claims are listed oldest first."
      />

      <p className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-3 text-xs text-muted">
        <strong className="text-amber-200">Approval rule:</strong> approve only when the exact amount and the full UTR
        appear in your bank or UPI statement. Approving a subscription starts or extends the plan. Approving a coin
        order adds the coins. Rejected claims show your reason on the user&apos;s Plans page.
      </p>

      {requests.length > 0 ? (
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-wider text-muted">
            Subscription claims ({requests.length})
          </p>
          {requests.map((row) => {
            const key = `sub-${row.id}`
            const approveKey = `sub-approve-${row.id}`
            const rejectKey = `sub-reject-${row.id}`
            return (
              <div key={row.id} className="glass-2 space-y-3 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold">
                      {row.username ? `@${row.username}` : 'No username'} · {row.email ?? 'No email'}
                    </p>
                    <p className="text-sm">
                      {row.plan === 'year' ? 'Yearly plan' : 'Monthly plan'} ·{' '}
                      {row.currency === 'INR' ? `₹${row.amount}` : `$${row.amount}`} ({row.currency}) ·{' '}
                      {row.region === 'india' ? 'India' : 'USA / Global'}
                    </p>
                  </div>
                  <Badge tone="gold">pending</Badge>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-xs text-muted">UTR</span>
                  <code className="rounded bg-surface-2 px-2 py-1 font-mono text-sm font-bold text-ink">
                    {row.reference}
                  </code>
                  <Button size="sm" variant="secondary" onClick={() => void copyReference(row.reference)}>
                    Copy UTR
                  </Button>
                </div>
                <p className="text-xs text-muted">
                  Sent {formatDate(row.created_at)} · {waitingText(row.created_at)} · ID #{row.id}
                </p>

                {rejecting?.key === key ? (
                  rejectControls(() => void rejectSubscription(row), rejectKey)
                ) : confirming === key ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-400/40 bg-amber-400/10 p-3">
                    <span className="text-xs text-muted">
                      Confirm that the amount and UTR match your statement.
                    </span>
                    <Button size="sm" loading={busy === approveKey} onClick={() => void approveSubscription(row)}>
                      Confirm approve
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setConfirming(null)}>
                      Back
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => setConfirming(key)}>
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => startReject({ key })}
                    >
                      Reject
                    </Button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      ) : null}

      {orders.length > 0 ? (
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-wider text-muted">Coin orders ({orders.length})</p>
          {orders.map((row) => {
            const key = `coin-${row.id}`
            const approveKey = `coin-approve-${row.id}`
            const rejectKey = `coin-reject-${row.id}`
            return (
              <div key={row.id} className="glass-2 space-y-3 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold">
                      {row.username ? `@${row.username}` : 'No username'} · {row.email ?? 'No email'}
                    </p>
                    <p className="text-sm">
                      {row.coins.toLocaleString()} coins · ₹{row.amount_inr} · pack {row.pack_slug}
                    </p>
                  </div>
                  <Badge tone="gold">pending</Badge>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-xs text-muted">UTR</span>
                  <code className="rounded bg-surface-2 px-2 py-1 font-mono text-sm font-bold text-ink">
                    {row.reference}
                  </code>
                  <Button size="sm" variant="secondary" onClick={() => void copyReference(row.reference)}>
                    Copy UTR
                  </Button>
                </div>
                <p className="text-xs text-muted">
                  Sent {formatDate(row.created_at)} · {waitingText(row.created_at)} · ID #{row.id}
                </p>

                {rejecting?.key === key ? (
                  rejectControls(() => void rejectCoinOrder(row), rejectKey)
                ) : confirming === key ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-400/40 bg-amber-400/10 p-3">
                    <span className="text-xs text-muted">
                      Confirm that ₹{row.amount_inr} and the UTR match your statement.
                    </span>
                    <Button size="sm" loading={busy === approveKey} onClick={() => void approveCoinOrder(row)}>
                      Confirm approve
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setConfirming(null)}>
                      Back
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => setConfirming(key)}>
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => startReject({ key })}
                    >
                      Reject
                    </Button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      ) : null}
    </Card>
  )
}
