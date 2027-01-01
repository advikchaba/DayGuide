import { useAuth } from '../state/AuthContext'
import { ConcentrationPage } from './ConcentrationPage'
import { SubscriptionPage } from './SubscriptionPage'

/**
 * One page for plans and focus mode.
 * Free users see the Plus page. Subscribed users see the focus timer.
 */
export function FocusPage() {
  const { profile } = useAuth()
  return profile?.is_subscribed ? <ConcentrationPage /> : <SubscriptionPage />
}
