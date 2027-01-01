import { useState } from 'react'
import { Badge, Button, Card, SectionTitle } from '../components/ui'
import { api, ApiError } from '../lib/api'
import { useToast } from '../state/ToastContext'
import type { AdminUserSummary } from './types'

function formatDate(value: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

export function AdminSubscription({
  user,
  onChanged,
}: {
  user: AdminUserSummary
  onChanged: () => Promise<void>
}) {
  const { push } = useToast()
  const [busy, setBusy] = useState<string | null>(null)

  const grant = async (period: 'month' | 'year') => {
    setBusy(period)
    try {
      await api.post(`/admin/users/${user.id}/subscription/grant`, { period })
      push(`Plus granted for one ${period}.`, 'success')
      await onChanged()
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not grant the subscription.', 'error')
    } finally {
      setBusy(null)
    }
  }

  const revoke = async () => {
    setBusy('revoke')
    try {
      await api.del(`/admin/users/${user.id}/subscription`)
      push('Subscription removed.', 'success')
      await onChanged()
    } catch (error) {
      push(error instanceof ApiError ? error.detail : 'Could not remove the subscription.', 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card className="space-y-4">
      <SectionTitle
        title="Subscription"
        subtitle="Give this account DayGuide Plus for a month or a year, or remove it."
        action={
          <Badge tone={user.is_subscribed ? 'success' : 'neutral'}>
            {user.is_subscribed ? `Active until ${formatDate(user.subscription_until)}` : 'Free plan'}
          </Badge>
        }
      />
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" loading={busy === 'month'} onClick={() => void grant('month')}>
          Grant 1 month
        </Button>
        <Button type="button" size="sm" variant="secondary" loading={busy === 'year'} onClick={() => void grant('year')}>
          Grant 1 year
        </Button>
        {user.is_subscribed ? (
          <Button type="button" size="sm" variant="danger" loading={busy === 'revoke'} onClick={() => void revoke()}>
            Remove subscription
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-muted">
        Grants add to an active plan, so granting after a month gives 30 more days. Payments sent through UPI
        appear in the payment review list on the admin home page.
      </p>
    </Card>
  )
}
