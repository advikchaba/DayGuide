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
  rank: RankInfo
  avatar_slug: string
  avatar_url: string | null
  avatar_change_cost: number
  theme_slug: string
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
  kind: 'theme' | 'avatar'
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
  rank_name: string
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
  relationship: 'none' | 'friends' | 'request_sent' | 'request_received'
  request_id?: number | null
}

export interface FriendRequest {
  id: number
  user_id: string
  friend_id: string
  status: string
  created_at: string
  username?: string | null
  avatar_slug?: string | null
  avatar_url?: string | null
  elo?: number | null
}

export interface Friend {
  id: number
  user_id: string
  friend_id: string
  status: string
  created_at: string
  username: string | null
  avatar_slug: string | null
  avatar_url: string | null
  elo: number | null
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
  pending_delete?: boolean
  delete_requested_by?: string | null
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
  status: 'waiting' | 'active' | 'finished'
  winner_id: string | null
  created_at: string
  started_at: string | null
  finished_at: string | null
  tasks: DuelTask[]
  players: DuelPlayer[]
  you_won: boolean
  total_tasks: number
  my_progress: number
  opponent_progress: number
  my_finished: boolean
}

export interface DuelProofResult {
  approved: boolean
  status: 'pending' | 'approved' | 'rejected'
  reason: string
  confidence: number
  elo_awarded: number
  image_url: string | null
  duel: Duel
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
