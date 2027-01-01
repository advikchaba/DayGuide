"""Pydantic request/response models."""

from __future__ import annotations

from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

USERNAME_PATTERN = r"^[A-Za-z0-9_.]{3,20}$"


# --------------------------------------------------------------------------- #
# Auth (dev provider)
# --------------------------------------------------------------------------- #
class DevSignupRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    username: str | None = Field(default=None, min_length=3, max_length=20)


class DevLoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    profile: "ProfileOut"


# --------------------------------------------------------------------------- #
# Profile
# --------------------------------------------------------------------------- #
class ProfileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    email: str
    is_admin: bool
    username: str | None
    username_changes: int
    username_change_cost: int
    coins: int
    elo: int
    routine_elo: int = 100
    rank: dict
    routine_rank: dict | None = None
    duel_elo: int = 100
    duel_rank: dict | None = None
    avatar_slug: str
    avatar_url: str | None = None
    avatar_change_cost: int
    theme_slug: str
    animation_slug: str = "anim-none"
    logo_slug: str = "logo-classic"
    notification_slug: str = "notif-default"
    is_subscribed: bool = False
    subscription_until: str | None = None
    subscription_plan: str | None = None
    streak: int
    best_streak: int
    routines_completed: int
    tasks_completed: int
    matches_won: int
    matches_played: int
    last_perfect_on: str | None
    created_at: str


class UsernameRequest(BaseModel):
    username: str = Field(min_length=3, max_length=20)

    @field_validator("username")
    @classmethod
    def validate_username(cls, value: str) -> str:
        import re

        value = value.strip()
        if not re.match(USERNAME_PATTERN, value):
            raise ValueError("Usernames can only use letters, numbers, dot and underscore (3-20 chars).")
        return value


class CosmeticRequest(BaseModel):
    slug: str = Field(min_length=1, max_length=48)


class DevGrantRequest(BaseModel):
    """Test-only helper: top up coins/ELO without grinding the checklist."""

    coins: int = Field(default=0, ge=0, le=500_000)
    elo: int = Field(default=0, ge=0, le=2_400)


# --------------------------------------------------------------------------- #
# Routines
# --------------------------------------------------------------------------- #
class TaskIn(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    note: str | None = Field(default=None, max_length=400)
    requires_proof: bool = False
    scheduled_time: str = Field(default="09:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    coin_value: int = Field(default=10, ge=0, le=200)


class TaskOut(BaseModel):
    id: int
    title: str
    note: str | None
    requires_proof: bool
    scheduled_time: str
    coin_value: int
    position: int
    completed_today: bool = False
    proof_status: str | None = None


WEEKDAY_PATTERN = r"^([1-7](,[1-7])*)?$"


class RoutineIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    emoji: str = Field(default="", max_length=8)
    tasks: list[TaskIn] = Field(default_factory=list, max_length=40)
    # ISO weekdays (1 = Monday). Empty means every day.
    days_of_week: str = Field(default="", pattern=WEEKDAY_PATTERN)
    special_on: date | None = None


class RoutineUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    emoji: str | None = Field(default=None, max_length=8)
    days_of_week: str | None = Field(default=None, pattern=WEEKDAY_PATTERN)
    special_on: date | None = None
    clear_special_on: bool = False


class RoutineOut(BaseModel):
    id: int
    name: str
    emoji: str
    created_at: str
    tasks: list[TaskOut]
    total: int
    done: int
    percent: float
    perfect_today: bool
    days_of_week: str = ""
    special_on: str | None = None
    active_today: bool = True
    schedule_label: str = "Every day"


class RewardOut(BaseModel):
    coins: int
    elo: int
    base_coins: int
    perfect_coins: int
    perfect_elo: int
    perfect: bool
    streak: int
    rank_name: str
    rank_progress: float
    messages: list[str]
    new_balance: int = 0
    new_elo: int = 0
    on_time: bool = True
    time_delta_minutes: int = 0
    scheduled_time: str | None = None


class CompletionIn(BaseModel):
    """The user's local clock, supplied by the browser.

    Scheduled times are wall-clock times in the user's timezone, so the server
    cannot compare them against UTC without this hint.
    """

    local_time: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    local_date: date | None = None


class TaskCompleteOut(BaseModel):
    task_id: int
    completed: bool
    routine: RoutineOut
    reward: RewardOut


# --------------------------------------------------------------------------- #
# Shop
# --------------------------------------------------------------------------- #
class ShopItemOut(BaseModel):
    slug: str
    name: str
    kind: str
    description: str
    price: int
    rarity: str
    is_free: bool
    meta: dict
    owned: bool = False
    equipped: bool = False


class ShopOut(BaseModel):
    items: list[ShopItemOut]
    coins: int


# --------------------------------------------------------------------------- #
# Proofs / verification
# --------------------------------------------------------------------------- #
class ProofOut(BaseModel):
    id: int
    status: str
    confidence: float
    reason: str
    reviewer: str
    claimed: str
    image_url: str
    coins_awarded: int
    created_at: str
    user_id: str | None = None
    username: str | None = None


class ProofVerificationOut(BaseModel):
    proof: ProofOut
    approved: bool
    coins_awarded: int = 0
    elo_awarded: int = 0
    task_id: int | None = None
    match_id: int | None = None
    reward: RewardOut | None = None
    routine: RoutineOut | None = None
    match: "MatchOut | None" = None


class ReviewRequest(BaseModel):
    approve: bool
    reason: str | None = Field(default=None, max_length=300)


# --------------------------------------------------------------------------- #
# Ranked
# --------------------------------------------------------------------------- #
class QueueRequest(BaseModel):
    routine_id: int | None = None


class MatchPlayerOut(BaseModel):
    user_id: str
    username: str | None
    avatar_slug: str
    avatar_url: str | None = None
    rank_name: str
    elo: int
    progress: int
    total: int
    finished: bool
    is_you: bool
    elo_delta: int = 0
    coins_won: int = 0


class MatchTaskOut(BaseModel):
    id: int
    title: str
    position: int
    approved: bool = False
    proof_status: str | None = None


class MatchOut(BaseModel):
    id: int
    code: str
    status: str
    routine_name: str
    created_at: str
    started_at: str | None
    finished_at: str | None
    winner_id: str | None
    tasks: list[MatchTaskOut]
    players: list[MatchPlayerOut]
    you_finished: bool = False
    you_won: bool = False


class MatchJoinRequest(BaseModel):
    code: str = Field(min_length=4, max_length=8)


# --------------------------------------------------------------------------- #
# Leaderboard
# --------------------------------------------------------------------------- #
class LeaderboardEntry(BaseModel):
    position: int
    user_id: str
    username: str | None
    avatar_slug: str
    avatar_url: str | None = None
    elo: int
    routine_elo: int = 100
    duel_elo: int = 100
    rank_name: str
    duel_rank_name: str = "Copper"
    rank_color: str
    coins: int
    matches_won: int
    streak: int
    is_you: bool = False


class LeaderboardOut(BaseModel):
    entries: list[LeaderboardEntry]
    you: LeaderboardEntry | None = None
    total_players: int


class LedgerOut(BaseModel):
    id: int
    delta: int
    elo_delta: int
    reason: str
    created_at: datetime


# --------------------------------------------------------------------------- #
# Friends
# --------------------------------------------------------------------------- #
class FriendSearchOut(BaseModel):
    id: str
    username: str | None
    avatar_slug: str
    avatar_url: str | None = None
    elo: int
    # none | friends | request_sent | request_received
    relationship: str = "none"
    # Set when a pending request exists, so the UI can accept or decline it.
    request_id: int | None = None


class FriendRequestOut(BaseModel):
    id: int
    user_id: str
    friend_id: str | None = None
    status: str
    created_at: datetime
    username: str | None = None
    avatar_slug: str | None = None
    avatar_url: str | None = None
    elo: int | None = None


class FriendOut(BaseModel):
    id: int
    user_id: str
    friend_id: str
    username: str | None = None
    avatar_slug: str = "spark"
    avatar_url: str | None = None
    elo: int = 100


class FriendRequestSend(BaseModel):
    username: str = Field(min_length=3, max_length=20)


class FriendRequestsOut(BaseModel):
    incoming: list[FriendRequestOut]
    outgoing: list[FriendRequestOut]


# --------------------------------------------------------------------------- #
# Common Routines
# --------------------------------------------------------------------------- #
class CommonRoutineTaskIn(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    note: str | None = Field(default=None, max_length=400)
    scheduled_time: str = Field(default="09:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")


class CommonRoutineTaskOut(BaseModel):
    id: int
    title: str
    note: str | None
    scheduled_time: str
    position: int


class CommonRoutineIn(BaseModel):
    friend_username: str = Field(min_length=3, max_length=20)
    name: str = Field(min_length=1, max_length=80)
    emoji: str = Field(default="", max_length=8)
    tasks: list[CommonRoutineTaskIn] = Field(default_factory=list, max_length=40)


class CommonRoutineOut(BaseModel):
    id: int
    creator_id: str
    friend_id: str
    name: str
    emoji: str
    created_at: datetime
    tasks: list[CommonRoutineTaskOut]
    creator_username: str | None = None
    friend_username: str | None = None


class DuelCreate(BaseModel):
    common_routine_id: int


class DuelTaskOut(BaseModel):
    id: int
    title: str
    scheduled_time: str
    position: int
    completed_by_me: bool = False
    completed_by_opponent: bool = False
    verified_by_me: bool = False
    verified_by_opponent: bool = False
    proof_status: str | None = None
    proof_reason: str | None = None


class DuelPlayerOut(BaseModel):
    user_id: str
    username: str | None
    avatar_slug: str
    avatar_url: str | None = None
    elo_before: int
    elo_after: int | None = None
    elo_delta: int
    coins_won: int
    joined_at: datetime
    finished_at: datetime | None = None
    is_you: bool = False


class DuelOut(BaseModel):
    id: int
    common_routine_id: int
    common_routine_name: str
    challenger_id: str
    opponent_id: str
    opponent_username: str | None = None
    status: str
    winner_id: str | None = None
    winner_username: str | None = None
    created_at: datetime
    started_at: datetime | None = None
    finished_at: datetime | None = None
    tasks: list[DuelTaskOut]
    players: list[DuelPlayerOut]
    you_won: bool = False
    total_tasks: int = 0
    my_progress: int = 0
    opponent_progress: int = 0


class DuelTaskComplete(BaseModel):
    local_time: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")


class DuelProofOut(BaseModel):
    approved: bool
    status: str
    reason: str
    confidence: float = 0.0
    elo_awarded: int = 0
    image_url: str | None = None
    duel: "DuelOut"


class RoutineProofOut(BaseModel):
    approved: bool
    status: str
    reason: str
    confidence: float = 0.0
    elo_awarded: int = 0
    image_url: str | None = None
    work_in_progress: bool = False
    routine: "RoutineOut | None" = None


# --------------------------------------------------------------------------- #
# Subscription / coins / concentration
# --------------------------------------------------------------------------- #
class SubscriptionRequestIn(BaseModel):
    plan: str = Field(pattern="^(month|year)$")
    region: str = Field(default="india", pattern="^(india|international)$")
    method: str = Field(default="upi", pattern="^(upi|card)$")
    reference: str = Field(default="", max_length=40)


class CoinOrderIn(BaseModel):
    pack_slug: str = Field(min_length=1, max_length=32)
    method: str = Field(default="upi", pattern="^(upi|card)$")
    reference: str = Field(default="", max_length=40)


class AdminSubscriptionGrant(BaseModel):
    period: str = Field(pattern="^(month|year)$")


class AdminReviewReject(BaseModel):
    note: str = Field(default="", max_length=300)


class ConcentrationStartIn(BaseModel):
    minutes: int = Field(default=30, ge=5, le=240)
    mode: str = Field(default="browser", pattern="^(browser|agent)$")


class ConcentrationObservation(BaseModel):
    app: str = Field(default="", max_length=120)
    title: str = Field(default="", max_length=300)
    url: str = Field(default="", max_length=500)
    seconds: int = Field(default=0, ge=0, le=3600)
    hidden: bool = False


class ConcentrationHeartbeatIn(BaseModel):
    source: str = Field(default="web", pattern="^(web|agent)$")
    observations: list[ConcentrationObservation] = Field(default_factory=list, max_length=20)

# --------------------------------------------------------------------------- #
# Late task pass
# --------------------------------------------------------------------------- #
class LatePassRequest(BaseModel):
    task_id: int


# --------------------------------------------------------------------------- #
# Administration
# --------------------------------------------------------------------------- #
MAX_ADMIN_AMOUNT = 1_000_000_000


class AdminGrantRequest(BaseModel):
    amount: int = Field(ge=1, le=MAX_ADMIN_AMOUNT)


class AdminCoinSetRequest(BaseModel):
    amount: int = Field(ge=0, le=MAX_ADMIN_AMOUNT)


class AdminEloSetRequest(BaseModel):
    amount: int = Field(ge=100, le=MAX_ADMIN_AMOUNT)


class AdminDeleteUserRequest(BaseModel):
    confirm_email: str = Field(min_length=3, max_length=255)


TokenResponse.model_rebuild()
ProofVerificationOut.model_rebuild()
DuelProofOut.model_rebuild()
RoutineProofOut.model_rebuild()
