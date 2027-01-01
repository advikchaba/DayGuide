import { Component, lazy, Suspense, useEffect, type ErrorInfo, type ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AppLayout } from './components/AppLayout'
import { GuestRoute } from './components/GuestRoute'
import { NotificationCenter } from './components/NotificationCenter'
import { ProtectedRoute } from './components/ProtectedRoute'
import { SessionLoading } from './components/SessionLoading'
import { useImmersiveFullscreen } from './lib/fullscreen'
import { useAuth } from './state/AuthContext'
import { useTheme } from './state/ThemeContext'

// Pages load on demand so the first screen stays small on low-end phones.
const AdminDashboardPage = lazy(() =>
  import('./admin/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage })),
)
const AdminRoute = lazy(() => import('./admin/AdminRoute').then((m) => ({ default: m.AdminRoute })))
const AuthCallbackPage = lazy(() =>
  import('./pages/AuthCallbackPage').then((m) => ({ default: m.AuthCallbackPage })),
)
const CalendarPage = lazy(() => import('./pages/CalendarPage').then((m) => ({ default: m.CalendarPage })))
const ConcentrationPage = lazy(() =>
  import('./pages/ConcentrationPage').then((m) => ({ default: m.ConcentrationPage })),
)
const FriendsPage = lazy(() => import('./pages/FriendsPage').then((m) => ({ default: m.FriendsPage })))
const LandingPage = lazy(() => import('./pages/LandingPage').then((m) => ({ default: m.LandingPage })))
const LeaderboardPage = lazy(() =>
  import('./pages/LeaderboardPage').then((m) => ({ default: m.LeaderboardPage })),
)
const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })))
const OnboardingPage = lazy(() =>
  import('./pages/OnboardingPage').then((m) => ({ default: m.OnboardingPage })),
)
const ProfilePage = lazy(() => import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage })))
const ReportsPage = lazy(() => import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })))
const RoutineBuilderPage = lazy(() =>
  import('./pages/RoutineBuilderPage').then((m) => ({ default: m.RoutineBuilderPage })),
)
const RoutinePage = lazy(() => import('./pages/RoutinePage').then((m) => ({ default: m.RoutinePage })))
const ShopPage = lazy(() => import('./pages/ShopPage').then((m) => ({ default: m.ShopPage })))
const SignupPage = lazy(() => import('./pages/SignupPage').then((m) => ({ default: m.SignupPage })))
const SubscriptionPage = lazy(() =>
  import('./pages/SubscriptionPage').then((m) => ({ default: m.SubscriptionPage })),
)

/** Catches render errors and stale-chunk errors so the app never shows a blank screen. */
class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (error.message.includes('Failed to fetch dynamically imported module')) {
      const key = 'dayguide.chunkReload'
      try {
        if (!sessionStorage.getItem(key)) {
          sessionStorage.setItem(key, '1')
          window.location.reload()
          return
        }
      } catch {
        // ignore storage failures
      }
    }
    console.error('App error', error, info)
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 24, color: '#fff', background: '#101011', minHeight: '100vh' }}>
          <h2 style={{ fontSize: 20, fontWeight: 700, marginBottom: 8 }}>Something went wrong</h2>
          <p style={{ color: '#a3a3a3', marginBottom: 16 }}>Your data is safe. Reload to continue.</p>
          <button
            type="button"
            onClick={() => {
              try {
                sessionStorage.removeItem('dayguide.chunkReload')
              } catch {
                // ignore
              }
              window.location.reload()
            }}
            style={{ padding: '10px 16px', borderRadius: 8, background: '#dcdcdc', color: '#111', fontWeight: 700 }}
          >
            Reload app
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

/**
 * Email confirmation links can land on the site root with `?code=...` when the
 * configured Supabase redirect falls back to the Site URL. Send those to the
 * callback route, and keep signed-in users out of the public landing page.
 */
function RootPage() {
  const { profile, loading } = useAuth()
  const location = useLocation()
  const params = new URLSearchParams(location.search)
  const hash = location.hash
  const hasAuthParams =
    params.has('code') ||
    params.has('error') ||
    params.has('error_description') ||
    params.has('token_hash') ||
    hash.includes('access_token=') ||
    hash.includes('error=')

  if (hasAuthParams) {
    return <Navigate to={`/auth/callback${location.search}${hash}`} replace />
  }
  if (loading) return <SessionLoading />
  if (profile) {
    return <Navigate to={profile.username ? '/app' : '/onboarding'} replace />
  }
  return <LandingPage />
}

/** Keeps the visual theme in sync with the theme the account has equipped. */
function ThemeSync() {
  const { profile } = useAuth()
  const { setTheme, themeSlug } = useTheme()

  useEffect(() => {
    if (profile?.theme_slug && profile.theme_slug !== themeSlug) {
      setTheme(profile.theme_slug)
    }
    // Only react to the account theme, not to local previews.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.theme_slug])

  return null
}

export default function App() {
  useImmersiveFullscreen()

  return (
    <ErrorBoundary>
      <ThemeSync />
      <NotificationCenter />
      <Suspense fallback={<SessionLoading />}>
        <Routes>
          <Route path="/" element={<RootPage />} />
          <Route
            path="/login"
            element={
              <GuestRoute>
                <LoginPage />
              </GuestRoute>
            }
          />
          <Route
            path="/signup"
            element={
              <GuestRoute>
                <SignupPage />
              </GuestRoute>
            }
          />
          <Route path="/auth/callback" element={<AuthCallbackPage />} />
          <Route
            path="/onboarding"
            element={
              <ProtectedRoute>
                <OnboardingPage />
              </ProtectedRoute>
            }
          />

          {/* Authenticated app */}
          <Route
            element={
              <ProtectedRoute>
                <AppLayout />
              </ProtectedRoute>
            }
          >
            <Route path="/app" element={<RoutinePage />} />
            <Route path="/dashboard" element={<Navigate to="/app" replace />} />
            <Route path="/routines/new" element={<RoutineBuilderPage />} />
            <Route path="/reports" element={<ReportsPage />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/shop" element={<ShopPage />} />
            <Route path="/subscription" element={<SubscriptionPage />} />
            <Route path="/concentration" element={<ConcentrationPage />} />
            <Route path="/leaderboard" element={<LeaderboardPage />} />
            <Route path="/friends" element={<FriendsPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route
              path="/admin"
              element={
                <AdminRoute>
                  <AdminDashboardPage />
                </AdminRoute>
              }
            />
            <Route
              path="/admin/users/:userId"
              element={
                <AdminRoute>
                  <AdminDashboardPage />
                </AdminRoute>
              }
            />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  )
}
