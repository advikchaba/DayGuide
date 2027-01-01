/** Shared API types — mirrors the FastAPI response models. */

export interface RankInfo {
  name: string
  min_elo: number
  max_elo: number
  color: string
  progress: number
  elo_to_next: number
}

export interface Profile {
  id: string
  email: string
  is_admin: boolean
  username: string | null
  username_changes: number
  username_change_cost: number
  coins: number
  elo: number
  routine_elo: number
  rank: RankInfo
  routine_rank: RankInfo
  duel_elo: number
  duel_rank: RankInfo
  avatar_slug: string
  avatar_url: string | null
  avatar_change_cost: number
  theme_slug: string
  animation_slug: string
  logo_slug: string
  notification_slug: string
  is_subscribed: boolean
  subscription_until: string | null
  subscription_plan: string | null
  streak: number
  best_streak: number
  routines_completed: number
  tasks_completed: number
  matches_won: number
  matches_played: number
  last_perfect_on: string | null
  created_at: string
}

export interface Task {
  id: number
  title: string
  note: string | null
  requires_proof: boolean
  scheduled_time: string
  coin_value: number
  position: number
  completed_today: boolean
  proof_status: string | null
}

export interface Routine {
  id: number
  name: string
  emoji: string
  created_at: string
  tasks: Task[]
  total: number
  done: number
  percent: number
  perfect_today: boolean
  locked_today: boolean
  locked_by_routine_id: number | null
  locked_by_routine: string | null
  days_of_week: string
  special_on: string | null
  active_today: boolean
  schedule_label: string
}

export interface Reward {
  coins: number
  elo: number
  base_coins: number
  perfect_coins: number
  perfect_elo: number
  perfect: boolean
  streak: number
  rank_name: string
  rank_progress: number
  messages: string[]
  new_balance: number
  new_elo: number
  on_time: boolean
  time_delta_minutes: number
  scheduled_time: string | null
}

export interface TaskCompleteResponse {
  task_id: number
  completed: boolean
  routine: Routine
  reward: Reward
}

export interface ShopItem {
  slug: string
  name: string
  kind: 'theme' | 'avatar' | 'animation' | 'logo' | 'notification'
  description: string
  price: number
  rarity: 'common' | 'rare' | 'epic'
  is_free: boolean
  meta: {
    kind?: 'solid' | 'image'
    accent?: string
    accent2?: string
    emoji?: string
    image?: string
    mode?: 'dark' | 'light'
    css?: string
    color?: string
    bg?: string
    tone?: string
    vibrate?: number[]
  }
  owned: boolean
  equipped: boolean
}

export interface ShopPayload {
  items: ShopItem[]
  coins: number
}

export interface MatchPlayer {
  user_id: string
  username: string | null
  avatar_slug: string
  avatar_url?: string | null
  rank_name: string
  elo: number
  progress: number
  total: number
  finished: boolean
  is_you: boolean
  elo_delta: number
  coins_won: number
}

export interface MatchTask {
  id: number
  title: string
  position: number
  approved: boolean
  proof_status: string | null
}

export interface Match {
  id: number
  code: string
  status: 'waiting' | 'active' | 'finished' | 'cancelled'
  routine_name: string
  created_at: string
  started_at: string | null
  finished_at: string | null
  winner_id: string | null
  tasks: MatchTask[]
  players: MatchPlayer[]
  you_finished: boolean
  you_won: boolean
}

export interface Proof {
  id: number
  status: 'pending' | 'approved' | 'rejected'
  confidence: number
  reason: string
  reviewer: string
  claimed: string
  image_url: string
  coins_awarded: number
  created_at: string
  user_id?: string
  username?: string
}

export interface ProofVerification {
  proof: Proof
  approved: boolean
  coins_awarded: number
  elo_awarded: number
  task_id?: number
  match_id?: number
  reward: Reward | null
  routine: Routine | null
  match: Match | null
}

export interface LeaderboardEntry {
  position: number
  user_id: string
  username: string | null
  avatar_slug: string
  avatar_url: string | null
  elo: number
  routine_elo?: number
  duel_elo?: number
  rank_name: string
  duel_rank_name?: string
  rank_color: string
  coins: number
  matches_won: number
  streak: number
  is_you: boolean
}

export interface Leaderboard {
  entries: LeaderboardEntry[]
  you: LeaderboardEntry | null
  total_players: number
}

export interface LedgerEntry {
  id: number
  delta: number
  elo_delta: number
  reason: string
  created_at: string
}

// --------------------------------------------------------------------------- #
// Friends
// --------------------------------------------------------------------------- #
export interface FriendSearchResult {
  id: string
  username: string | null
  avatar_slug: string
  avatar_url: string | null
  elo: number
  relationship: 'none' | 'friends' | 'sent' | 'received'
  request_id?: number | null
}

export interface FriendRequest {
  id: number
  user_id: string
  username: string | null
  avatar_slug: string | null
  avatar_url: string | null
  elo: number | null
  status: string
  created_at: string
}

export interface FriendRequests {
  incoming: FriendRequest[]
  outgoing: FriendRequest[]
}

export interface Friend {
  id: number
  friend_id: string
  user_id: string
  username: string | null
  avatar_slug: string
  avatar_url: string | null
  elo: number
}

// --------------------------------------------------------------------------- #
// Common Routines
// --------------------------------------------------------------------------- #
export interface CommonRoutineTask {
  id: number
  title: string
  note: string | null
  scheduled_time: string
  position: number
}

export interface CommonRoutine {
  id: number
  creator_id: string
  friend_id: string
  name: string
  emoji: string
  created_at: string
  tasks: CommonRoutineTask[]
  creator_username: string | null
  friend_username: string | null
}

// --------------------------------------------------------------------------- #
// Duels
// --------------------------------------------------------------------------- #
export interface DuelTask {
  id: number
  title: string
  scheduled_time: string
  position: number
  completed_by_me: boolean
  completed_by_opponent: boolean
  verified_by_me: boolean
  verified_by_opponent: boolean
  proof_status: 'pending' | 'approved' | 'rejected' | null
  proof_reason: string | null
}

export interface DuelPlayer {
  user_id: string
  username: string | null
  avatar_slug: string | null
  avatar_url: string | null
  elo_before: number
  elo_after: number | null
  elo_delta: number
  coins_won: number
  joined_at: string
  finished_at: string | null
  is_you: boolean
}

export interface Duel {
  id: number
  common_routine_id: number
  common_routine_name: string
  challenger_id: string
  opponent_id: string
  opponent_username: string | null
  status: 'waiting' | 'active' | 'finished'
  winner_id: string | null
  winner_username: string | null
  created_at: string
  started_at: string | null
  finished_at: string | null
  tasks: DuelTask[]
  players: DuelPlayer[]
  you_won: boolean
  total_tasks: number
  my_progress: number
  opponent_progress: number
}

export interface DuelProofResult {
  approved: boolean
  status: 'pending' | 'approved' | 'rejected'
  reason: string
  confidence: number
  elo_awarded: number
  image_url: string | null
  work_in_progress?: boolean
  duel: Duel
}

export interface RoutineProofResult {
  approved: boolean
  status: 'pending' | 'approved' | 'rejected'
  reason: string
  confidence: number
  elo_awarded: number
  image_url: string | null
  work_in_progress: boolean
  routine: Routine
}

export interface SubscriptionRequestRow {
  id: number
  user_id: string
  username: string | null
  email: string | null
  plan: 'month' | 'year'
  region: 'india' | 'international'
  method: string
  amount: number
  currency: string
  reference: string
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'
  review_note: string | null
  created_at: string
  reviewed_at: string | null
}

export interface CoinOrderRow {
  id: number
  user_id: string
  username: string | null
  email: string | null
  pack_slug: string
  coins: number
  method: string
  amount_inr: number
  reference: string
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'
  review_note: string | null
  created_at: string
  reviewed_at: string | null
}

export interface CoinPack {
  slug: string
  name: string
  coins: number
  amount_inr: number
}

export interface SubscriptionInfo {
  subscribed: boolean
  subscription_until: string | null
  subscription_plan: string | null
  plans: Record<'month' | 'year', Record<'india' | 'international', { amount: number; currency: string }>>
  upi_configured: boolean
  payment_links: Record<'month' | 'year', Record<'india' | 'international', string | null>>
  coin_links: Record<string, string | null>
  card_available: boolean
  coin_packs: CoinPack[]
  requests: SubscriptionRequestRow[]
  coin_orders: CoinOrderRow[]
  is_admin: boolean
}

export interface ConcentrationSession {
  id: number
  mode: string
  started_at: string
  ends_at: string
  seconds_left: number
  blocked_seconds: number
  elo_deducted: number
  in_grace: boolean
  grace_seconds_left: number
  warning: string
}

export interface ConcentrationState {
  active: boolean
  session: ConcentrationSession | null
  grace_seconds: number
  elo_every_seconds: number
  subscribed?: boolean
  elo?: number
  blocked_now?: boolean
  blocked_reason?: string
  elo_deducted_now?: number
  new_elo?: number
  ignored?: boolean
}

export interface ConcentrationRules {
  blacklisted_apps: string[]
  study_keywords: string[]
  entertainment_keywords: string[]
  youtube_policy: string
  grace_seconds: number
  elo_every_seconds: number
  agent_command: string
}

export interface LatePassOption {
  task_id: number
  title: string
  scheduled_time: string
  minutes_late: number
  action: 'pay_option'
  cost: number
  detail: string
}

export interface AutoCheckedTask {
  task_id: number
  title: string
  scheduled_time: string
  minutes_late: number
  action: 'auto_checked'
  elo_delta: number
  detail: string
}

export type ReportRange = '3d' | 'week' | 'month'

export interface ReportSummary {
  tasks_completed: number
  tasks_on_time: number
  tasks_late: number
  on_time_rate: number
  perfect_routines: number
  active_days: number
  coins_earned: number
  elo_earned: number
  average_delta_minutes: number
}

export interface ReportDay {
  date: string
  label: string
  weekday: string
  tasks: number
  on_time: number
  late: number
  perfect: number
  coins: number
  elo: number
  on_time_rate: number
}

export interface ReportRoutine {
  id: number
  name: string
  tasks_completed: number
  tasks_on_time: number
  perfect_routines: number
  coins_earned: number
  elo_earned: number
  on_time_rate: number
}

export interface ReportBestDay {
  date: string
  label: string
  weekday: string
  tasks: number
  on_time: number
  perfect: number
  coins: number
  elo: number
}

export interface ReportPayload {
  range: ReportRange
  label: string
  start: string
  end: string
  days: number
  summary: ReportSummary
  previous: ReportSummary
  daily: ReportDay[]
  routines: ReportRoutine[]
  best_day: ReportBestDay | null
  streak: number
  best_streak: number
}

// --------------------------------------------------------------------------- #
// Calendar
// --------------------------------------------------------------------------- #
export interface CalendarDay {
  date: string
  day: number
  weekday: string
  iso_weekday: number
  tasks: number
  on_time: number
  late: number
  perfect: number
  coins: number
  elo: number
  proofs: number
  duel_tasks: number
  active: boolean
  perfect_routines: string[]
  routine_tasks: Record<string, number>
}

export interface HeatmapPayload {
  start: string
  end: string
  today: string
  days: CalendarDay[]
  summary: {
    active_days: number
    tasks: number
    perfect_routines: number
    coins: number
  }
  note: string
}

export interface CalendarMonth {
  month: string
  label: string
  start: string
  end: string
  first_weekday: number
  days: CalendarDay[]
  summary: {
    active_days: number
    tasks: number
    perfect_routines: number
    coins: number
    elo: number
    proofs: number
    duel_tasks: number
  }
}

export const RANK_TIERS: RankInfo[] = [
  { name: 'Copper', min_elo: 100, max_elo: 500, color: '#B87333', progress: 0, elo_to_next: 0 },
  { name: 'Bronze', min_elo: 500, max_elo: 800, color: '#8C5A2B', progress: 0, elo_to_next: 0 },
  { name: 'Silver', min_elo: 800, max_elo: 1200, color: '#BFC5CC', progress: 0, elo_to_next: 0 },
  { name: 'Gold', min_elo: 1200, max_elo: 1600, color: '#E0B020', progress: 0, elo_to_next: 0 },
  { name: 'Platinum', min_elo: 1600, max_elo: 2000, color: '#2C7A7B', progress: 0, elo_to_next: 0 },
  { name: 'Ruby', min_elo: 2000, max_elo: 2400, color: '#C41E3A', progress: 0, elo_to_next: 0 },
]
