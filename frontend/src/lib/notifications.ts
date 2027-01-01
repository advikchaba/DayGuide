import { formatTime } from './time'
import { getNotificationStyle } from './themes'

export type NotificationPermissionState = NotificationPermission | 'unsupported'

export const TASKS_CHANGED_EVENT = 'routinery:tasks-changed'

const PROMPT_KEY_PREFIX = 'routinery.notifications.promptDismissed'
const WORKER_URL = '/sw.js'
const STALE_AFTER_MS = 15 * 60 * 1000

let workerRegistration: Promise<ServiceWorkerRegistration | null> | null = null

export interface ReminderNotificationTask {
  id?: number
  title: string
  scheduled_time: string
}

export function getNotificationPermission(): NotificationPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported'
  return Notification.permission
}

export function notificationsSupported(): boolean {
  return getNotificationPermission() !== 'unsupported'
}

export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  const current = getNotificationPermission()
  if (current !== 'default') return current

  try {
    return await Notification.requestPermission()
  } catch {
    return 'unsupported'
  }
}

export function registerNotificationWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return Promise.resolve(null)
  }

  if (!workerRegistration) {
    workerRegistration = (async () => {
      try {
        const registration = await navigator.serviceWorker.register(WORKER_URL, { scope: '/' })
        await navigator.serviceWorker.ready
        return registration
      } catch {
        workerRegistration = null
        return null
      }
    })()
  }
  return workerRegistration
}

/** Short beep pattern for the equipped reminder style (only while the page is open). */
function playNotificationTone(slug: string | null | undefined): void {
  const style = getNotificationStyle(slug)
  if (style.tone === 'default') return
  if (typeof window === 'undefined' || typeof AudioContext === 'undefined') return
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return
    const ctx = new Ctor()
    const now = ctx.currentTime
    const notes: number[][] =
      style.tone === 'chime'
        ? [[880, 0, 0.14], [1100, 0.16, 0.18]]
        : style.tone === 'bell'
          ? [[1320, 0, 0.22], [990, 0.24, 0.26]]
          : style.tone === 'ping'
            ? [[1560, 0, 0.08]]
            : style.tone === 'pop'
              ? [[520, 0, 0.07], [760, 0.08, 0.1]]
              : style.tone === 'soft'
                ? [[440, 0, 0.3]]
                : [[700, 0, 0.1], [700, 0.14, 0.1], [940, 0.28, 0.16]]
    for (const [freq, start, length] of notes) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = style.tone === 'soft' ? 'sine' : 'triangle'
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.0001, now + start)
      gain.gain.exponentialRampToValueAtTime(style.tone === 'focus' ? 0.16 : 0.1, now + start + 0.01)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + start + length)
      osc.connect(gain).connect(ctx.destination)
      osc.start(now + start)
      osc.stop(now + start + length + 0.02)
    }
    window.setTimeout(() => void ctx.close().catch(() => undefined), 1200)
  } catch {
    // Sound is a nice-to-have; never block a reminder on audio errors.
  }
}

export async function showReminderNotification(
  task: ReminderNotificationTask,
  routineName: string,
  styleSlug?: string | null,
): Promise<boolean> {
  if (getNotificationPermission() !== 'granted') return false

  const style = getNotificationStyle(styleSlug)
  const body = `${routineName} · scheduled for ${formatTime(task.scheduled_time)}. Tap to check in.`
  const options: NotificationOptions = {
    body,
    icon: '/icons/icon-192.png',
    badge: '/icons/favicon-32.png',
    tag: `dayguide-task-${task.id ?? 'test'}`,
    data: { url: '/app', style: style.slug },
  }
  if (style.vibrate?.length) {
    ;(options as NotificationOptions & { vibrate?: number[] }).vibrate = style.vibrate
  }
  playNotificationTone(styleSlug)

  const title = style.emoji ? `${style.emoji} ${task.title}` : task.title
  const registration = await registerNotificationWorker()
  if (registration) {
    try {
      await registration.showNotification(title, options)
      return true
    } catch {
      // Fall through to the window Notification constructor on browsers that
      // expose the API but reject service-worker notifications.
    }
  }

  try {
    new Notification(title, options)
    return true
  } catch {
    return false
  }
}

/** A stale timer can fire after a laptop sleep; don't surface old reminders. */
export function notificationIsStale(scheduledAt: number): boolean {
  return Date.now() - scheduledAt > STALE_AFTER_MS
}

export function emitTasksChanged(): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(TASKS_CHANGED_EVENT))
}

function promptDismissedKey(userId: string, androidApp: boolean): string {
  return `${PROMPT_KEY_PREFIX}.${androidApp ? 'android.' : 'web.'}${userId}`
}

export function wasNotificationPromptDismissed(userId: string, androidApp: boolean): boolean {
  try {
    return localStorage.getItem(promptDismissedKey(userId, androidApp)) !== null
  } catch {
    return false
  }
}

export function dismissNotificationPrompt(userId: string, androidApp: boolean): void {
  try {
    localStorage.setItem(promptDismissedKey(userId, androidApp), new Date().toISOString())
  } catch {
    // Ignore storage failures; at worst the prompt is shown again later.
  }
}
