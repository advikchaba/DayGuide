import { useState } from 'react'
import { Badge, Button, Card, SectionTitle } from '../components/ui'
import { api, ApiError } from '../lib/api'
import type { CoinOrderRow, SubscriptionRequestRow } from '../lib/types'
import { useToast } from '../state/ToastContext'

function formatDate(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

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

  const act = async (key: string, fn: () => Promise<void>, success: string) => {
    setBusy(key)
    try {
      await fn()
      push(success, 'success')
      await onChanged()
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not complete that action.', 'error')
    } finally {
      setBusy(null)
    }
  }

  if (requests.length === 0 && orders.length === 0) return null

  return (
    <Card className="space-y-4">
      <SectionTitle
        title="Payment review"
        subtitle="UPI claims waiting for confirmation. Approving starts or extends the plan and credits coins."
      />

      {requests.length > 0 ? (
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-wider text-muted">Subscription claims</p>
          {requests.map((row) => (
            <div key={row.id} className="glass-2 flex flex-wrap items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">
                  {row.username ? `@${row.username}` : row.email} · {row.plan} · {row.currency} {row.amount}
                </p>
                <p className="text-xs text-muted">
                  ref {row.reference} · {formatDate(row.created_at)}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  loading={busy === `sub-approve-${row.id}`}
                  onClick={() =>
                    void act(
                      `sub-approve-${row.id}`,
                      () => api.post(`/admin/subscription-requests/${row.id}/approve`).then(() => undefined),
                      'Subscription approved.',
                    )
                  }
                >
                  Approve
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  loading={busy === `sub-reject-${row.id}`}
                  onClick={() =>
                    void act(
                      `sub-reject-${row.id}`,
                      () => api.post(`/admin/subscription-requests/${row.id}/reject`).then(() => undefined),
                      'Claim rejected.',
                    )
                  }
                >
                  Reject
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {orders.length > 0 ? (
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-wider text-muted">Coin orders</p>
          {orders.map((row) => (
            <div key={row.id} className="glass-2 flex flex-wrap items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">
                  {row.username ? `@${row.username}` : row.email} · {row.coins.toLocaleString()} coins · ₹
                  {row.amount_inr}
                </p>
                <p className="text-xs text-muted">
                  ref {row.reference} · {formatDate(row.created_at)}
                </p>
              </div>
              <Badge tone="gold">pending</Badge>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  loading={busy === `coin-approve-${row.id}`}
                  onClick={() =>
                    void act(
                      `coin-approve-${row.id}`,
                      () => api.post(`/admin/coin-orders/${row.id}/approve`).then(() => undefined),
                      'Coin order approved.',
                    )
                  }
                >
                  Approve
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  loading={busy === `coin-reject-${row.id}`}
                  onClick={() =>
                    void act(
                      `coin-reject-${row.id}`,
                      () => api.post(`/admin/coin-orders/${row.id}/reject`).then(() => undefined),
                      'Order rejected.',
                    )
                  }
                >
                  Reject
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </Card>
  )
}
