"""Friends: search users, send/accept friend requests, common routines and duels."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..auth import get_current_profile
from ..database import get_db
from ..economy import apply_rewards, timing_reward, today
from ..services.storage import public_url, save_proof_image
from ..services.vision import verify_photo
from ..models import (
    CommonRoutine,
    CommonRoutineTask,
    Duel,
    DuelPlayer,
    DuelTask,
    DuelTaskCompletion,
    Friend as FriendModel,
    LateTaskPass,
    Profile,
    Proof,
    Routine,
    Task,
    TaskCompletion,
)
from ..schemas import (
    CommonRoutineIn,
    CommonRoutineOut,
    CommonRoutineTaskIn,
    CommonRoutineTaskOut,
    DuelCreate,
    DuelOut,
    DuelPlayerOut,
    DuelProofOut,
    DuelTaskComplete,
    DuelTaskOut,
    FriendOut,
    FriendRequestOut,
    FriendSearchOut,
    LatePassRequest,
    SendFriendRequest,
)

router = APIRouter(prefix="/friends", tags=["friends"])

LATE_PASS_COST = 1000
DUEL_WIN_COINS = 200
DUEL_PROOF_ELO_BONUS = 50
MAX_PROOF_BYTES = 8 * 1024 * 1024


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
def _get_profile_by_username(db: Session, username: str) -> Profile:
    # Usernames are unique case-insensitively in practice, so a friend request
    # typed as "alice" must find the account stored as "Alice".
    profile = (
        db.query(Profile)
        .filter(func.lower(Profile.username) == username.strip().lower())
        .one_or_none()
    )
    if not profile:
        raise HTTPException(status_code=404, detail="User not found.")
    return profile


def _are_friends(db: Session, user_id: str, friend_id: str) -> FriendModel | None:
    """Accepted friendship in either direction (older rows may only exist one way)."""
    return (
        db.query(FriendModel)
        .filter(
            ((FriendModel.user_id == user_id) & (FriendModel.friend_id == friend_id))
            | ((FriendModel.user_id == friend_id) & (FriendModel.friend_id == user_id)),
            FriendModel.status == "accepted",
        )
        .first()
    )


def _pending_request_between(db: Session, user_id: str, friend_id: str) -> FriendModel | None:
    return (
        db.query(FriendModel)
        .filter(
            ((FriendModel.user_id == user_id) & (FriendModel.friend_id == friend_id))
            | ((FriendModel.user_id == friend_id) & (FriendModel.friend_id == user_id)),
            FriendModel.status == "pending",
        )
        .first()
    )


def _serialize_friend(db: Session, row: FriendModel, viewer_id: str) -> dict:
    other_id = row.friend_id if row.user_id == viewer_id else row.user_id
    profile = db.get(Profile, other_id)
    return {
        "id": row.id,
        "user_id": row.user_id,
        "friend_id": row.friend_id,
        "status": row.status,
        "created_at": row.created_at,
        "username": profile.username if profile else None,
        "avatar_slug": profile.avatar_slug if profile else None,
        "avatar_url": public_url(profile.avatar_path) if profile and profile.avatar_path else None,
        "elo": profile.elo if profile else None,
    }


# --------------------------------------------------------------------------- #
# Search
# --------------------------------------------------------------------------- #
@router.get("/search", response_model=list[FriendSearchOut])
def search_users(
    q: str = Query(default="", max_length=20),
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> list[dict]:
    query = db.query(Profile).filter(Profile.id != profile.id)
    term = q.strip()
    if term:
        query = query.filter(Profile.username.ilike(f"%{term}%"))
    else:
        # Empty query: suggest active users so the search box is never blank.
        query = query.order_by(Profile.elo.desc())
    rows = query.limit(20).all()

    # Tell the UI who is already a friend or has a pending request, so the
    # "Add friend" button is never offered for a pair that already exists.
    accepted: set[str] = set()
    sent: dict[str, int] = {}
    received: dict[str, int] = {}
    for row in db.query(FriendModel).filter(
        (FriendModel.user_id == profile.id) | (FriendModel.friend_id == profile.id)
    ).all():
        other_id = row.friend_id if row.user_id == profile.id else row.user_id
        if row.status == "accepted":
            accepted.add(other_id)
        elif row.status == "pending":
            (sent if row.user_id == profile.id else received)[other_id] = row.id

    def relationship(user_id: str) -> str:
        if user_id in accepted:
            return "friends"
        if user_id in sent:
            return "request_sent"
        if user_id in received:
            return "request_received"
        return "none"

    def request_id(user_id: str) -> int | None:
        return received.get(user_id) or sent.get(user_id)

    return [
        {
            "id": row.id,
            "username": row.username,
            "avatar_slug": row.avatar_slug,
            "avatar_url": public_url(row.avatar_path) if row.avatar_path else None,
            "elo": row.elo,
            "relationship": relationship(row.id),
            "request_id": request_id(row.id),
        }
        for row in rows
        if row.username
    ]


# --------------------------------------------------------------------------- #
# Friend requests
# --------------------------------------------------------------------------- #
@router.post("/request", response_model=FriendRequestOut)
def send_friend_request(
    payload: SendFriendRequest,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    target = _get_profile_by_username(db, payload.username)
    if target.id == profile.id:
        raise HTTPException(status_code=400, detail="You cannot send a request to yourself.")

    existing = _pending_request_between(db, profile.id, target.id)
    if existing:
        raise HTTPException(status_code=409, detail="A friend request already exists between you.")

    if _are_friends(db, profile.id, target.id):
        raise HTTPException(status_code=409, detail="You are already friends.")

    request = FriendModel(user_id=profile.id, friend_id=target.id, status="pending")
    db.add(request)
    db.commit()
    db.refresh(request)
    return {
        "id": request.id,
        "user_id": request.user_id,
        "friend_id": request.friend_id,
        "status": request.status,
        "created_at": request.created_at,
    }


@router.post("/requests/{request_id}/accept")
def accept_friend_request(
    request_id: int,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    request = db.get(FriendModel, request_id)
    if not request:
        raise HTTPException(status_code=404, detail="Friend request not found.")
    if request.friend_id != profile.id:
        raise HTTPException(status_code=403, detail="You are not the recipient of this request.")
    if request.status != "pending":
        raise HTTPException(status_code=409, detail="This request has already been resolved.")

    # A single accepted row links both users: every friendship read is symmetric,
    # so adding a mirror row here would make the pair show up twice.
    request.status = "accepted"
    db.commit()
    return {"id": request.id, "status": request.status}


@router.post("/requests/{request_id}/decline")
def decline_friend_request(
    request_id: int,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    request = db.get(FriendModel, request_id)
    if not request:
        raise HTTPException(status_code=404, detail="Friend request not found.")
    if request.friend_id != profile.id:
        raise HTTPException(status_code=403, detail="You are not the recipient of this request.")
    if request.status != "pending":
        raise HTTPException(status_code=409, detail="This request has already been resolved.")

    request.status = "declined"
    db.commit()
    return {"id": request.id, "status": request.status}


@router.get("/requests/pending", response_model=list[FriendRequestOut])
def pending_requests(
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> list[dict]:
    rows = (
        db.query(FriendModel)
        .filter(FriendModel.friend_id == profile.id, FriendModel.status == "pending")
        .order_by(FriendModel.created_at.desc())
        .all()
    )
    return [_serialize_friend(db, row, profile.id) for row in rows]


@router.get("", response_model=list[FriendOut])
def list_friends(
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> list[dict]:
    rows = (
        db.query(FriendModel)
        .filter(
            ((FriendModel.user_id == profile.id) | (FriendModel.friend_id == profile.id)),
            FriendModel.status == "accepted",
        )
        .order_by(FriendModel.created_at.desc())
        .all()
    )
    # Rows written before the fix could exist twice per pair (one per direction).
    seen: set[str] = set()
    friends: list[dict] = []
    for row in rows:
        other_id = row.friend_id if row.user_id == profile.id else row.user_id
        if other_id in seen:
            continue
        seen.add(other_id)
        friends.append(_serialize_friend(db, row, profile.id))
    return friends


@router.delete("/{friend_id}")
def remove_friend(
    friend_id: str,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    rows = (
        db.query(FriendModel)
        .filter(
            ((FriendModel.user_id == profile.id) & (FriendModel.friend_id == friend_id))
            | ((FriendModel.user_id == friend_id) & (FriendModel.friend_id == profile.id)),
            FriendModel.status == "accepted",
        )
        .all()
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Friend not found.")
    for row in rows:
        db.delete(row)
    db.commit()
    return {"detail": "Friend removed."}


# --------------------------------------------------------------------------- #
# Common routines
# --------------------------------------------------------------------------- #
@router.post("/common-routines", response_model=CommonRoutineOut)
def create_common_routine(
    payload: CommonRoutineIn,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    friend = _get_profile_by_username(db, payload.friend_username)
    if friend.id == profile.id:
        raise HTTPException(status_code=400, detail="You cannot create a common routine with yourself.")

    if not _are_friends(db, profile.id, friend.id):
        raise HTTPException(status_code=403, detail="You must be friends to create a common routine.")

    routine = CommonRoutine(
        creator_id=profile.id,
        friend_id=friend.id,
        name=payload.name.strip(),
        emoji=payload.emoji or "",
    )
    db.add(routine)
    db.flush()

    for position, task in enumerate(payload.tasks):
        db.add(
            CommonRoutineTask(
                common_routine_id=routine.id,
                title=task.title.strip(),
                note=task.note,
                scheduled_time=task.scheduled_time,
                position=position,
            )
        )

    db.commit()
    db.refresh(routine)
    return _serialize_common_routine(db, routine, profile.id)


@router.get("/common-routines", response_model=list[CommonRoutineOut])
def list_common_routines(
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> list[dict]:
    rows = (
        db.query(CommonRoutine)
        .filter(
            (CommonRoutine.creator_id == profile.id) | (CommonRoutine.friend_id == profile.id)
        )
        .order_by(CommonRoutine.created_at.desc())
        .all()
    )
    return [_serialize_common_routine(db, row, profile.id) for row in rows]


@router.get("/common-routines/{routine_id}", response_model=CommonRoutineOut)
def read_common_routine(
    routine_id: int,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    routine = db.get(CommonRoutine, routine_id)
    if not routine:
        raise HTTPException(status_code=404, detail="Common routine not found.")
    if routine.creator_id != profile.id and routine.friend_id != profile.id:
        raise HTTPException(status_code=403, detail="You are not part of this common routine.")
    return _serialize_common_routine(db, routine, profile.id)

@router.post("/common-routines/{routine_id}/request-delete")
def request_delete_common_routine(
    routine_id: int,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    routine = db.get(CommonRoutine, routine_id)
    if not routine:
        raise HTTPException(status_code=404, detail="Common routine not found.")
    if routine.creator_id != profile.id and routine.friend_id != profile.id:
        raise HTTPException(status_code=403, detail="You are not part of this common routine.")
    if routine.pending_delete and routine.delete_requested_by == profile.id:
        raise HTTPException(status_code=409, detail="You already requested deletion.")
    if routine.pending_delete and routine.delete_requested_by != profile.id:
        # Other user already requested - this is an acceptance, delete now
        db.delete(routine)
        db.commit()
        return {"detail": "Common routine deleted."}
    routine.pending_delete = True
    routine.delete_requested_by = profile.id
    db.commit()
    return {"detail": "Delete request sent. Waiting for the other user to accept."}


@router.post("/common-routines/{routine_id}/cancel-delete")
def cancel_delete_common_routine(
    routine_id: int,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    routine = db.get(CommonRoutine, routine_id)
    if not routine:
        raise HTTPException(status_code=404, detail="Common routine not found.")
    if routine.creator_id != profile.id and routine.friend_id != profile.id:
        raise HTTPException(status_code=403, detail="You are not part of this common routine.")
    if routine.delete_requested_by != profile.id:
        raise HTTPException(status_code=403, detail="Only the requester can cancel.")
    routine.pending_delete = False
    routine.delete_requested_by = None
    db.commit()
    return {"detail": "Delete request cancelled."}


# --------------------------------------------------------------------------- #
# Duels
# --------------------------------------------------------------------------- #
@router.post("/duels", response_model=DuelOut)
def create_duel(
    payload: DuelCreate,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    routine = db.get(CommonRoutine, payload.common_routine_id)
    if not routine:
        raise HTTPException(status_code=404, detail="Common routine not found.")
    if routine.creator_id != profile.id and routine.friend_id != profile.id:
        raise HTTPException(status_code=403, detail="You are not part of this common routine.")

    opponent_id = payload.opponent_id or (
        routine.friend_id if routine.creator_id == profile.id else routine.creator_id
    )
    if opponent_id not in (routine.creator_id, routine.friend_id):
        raise HTTPException(status_code=403, detail="Opponent must be part of this common routine.")
    if opponent_id == profile.id:
        raise HTTPException(status_code=400, detail="You cannot duel yourself.")

    if not _are_friends(db, profile.id, opponent_id):
        raise HTTPException(status_code=403, detail="You must be friends to duel.")

    existing = (
        db.query(Duel)
        .filter(Duel.common_routine_id == routine.id, Duel.status.in_(("waiting", "active")))
        .one_or_none()
    )
    if existing:
        raise HTTPException(status_code=409, detail="A duel is already active for this routine.")

    challenger_id = profile.id
    opponent_id_actual = routine.friend_id if challenger_id == routine.creator_id else routine.creator_id
    if opponent_id != opponent_id_actual:
        raise HTTPException(status_code=400, detail="Invalid opponent for this common routine.")

    now = datetime.now(timezone.utc)
    duel = Duel(
        common_routine_id=routine.id,
        challenger_id=challenger_id,
        opponent_id=opponent_id_actual,
        # A duel starts itself: both players can tick tasks at once, so nobody
        # has to wait for the other side to press "Start".
        status="active",
        started_at=now,
    )
    db.add(duel)
    db.flush()

    for task in routine.tasks:
        db.add(DuelTask(duel_id=duel.id, title=task.title, scheduled_time=task.scheduled_time, position=task.position))

    for player_id in (challenger_id, opponent_id_actual):
        player_profile = db.get(Profile, player_id)
        db.add(
            DuelPlayer(
                duel_id=duel.id,
                user_id=player_id,
                elo_before=player_profile.elo if player_profile else 100,
                joined_at=now,
            )
        )

    db.commit()
    db.refresh(duel)
    return _serialize_duel(db, duel, profile.id)


@router.get("/duels", response_model=list[DuelOut])
def list_duels(
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> list[dict]:
    rows = (
        db.query(Duel)
        .filter((Duel.challenger_id == profile.id) | (Duel.opponent_id == profile.id))
        .order_by(Duel.created_at.desc())
        .all()
    )
    return [_serialize_duel(db, row, profile.id) for row in rows]


@router.get("/duels/{duel_id}", response_model=DuelOut)
def read_duel(
    duel_id: int,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    duel = db.get(Duel, duel_id)
    if not duel:
        raise HTTPException(status_code=404, detail="Duel not found.")
    if duel.challenger_id != profile.id and duel.opponent_id != profile.id:
        raise HTTPException(status_code=403, detail="You are not part of this duel.")
    return _serialize_duel(db, duel, profile.id)


def _get_duel_for(db: Session, duel_id: int, profile: Profile) -> Duel:
    duel = db.get(Duel, duel_id)
    if not duel:
        raise HTTPException(status_code=404, detail="Duel not found.")
    if duel.challenger_id != profile.id and duel.opponent_id != profile.id:
        raise HTTPException(status_code=403, detail="You are not part of this duel.")
    return duel


def _duel_completions(db: Session, duel: Duel, user_id: str) -> list[DuelTaskCompletion]:
    """Completions inside this duel only (never another duel's rows)."""
    return (
        db.query(DuelTaskCompletion)
        .join(DuelTask, DuelTask.id == DuelTaskCompletion.duel_task_id)
        .filter(DuelTask.duel_id == duel.id, DuelTaskCompletion.user_id == user_id)
        .all()
    )


def _record_duel_completion(
    db: Session,
    duel: Duel,
    task: DuelTask,
    profile: Profile,
    local_time: str | None,
    *,
    verified: bool = False,
    proof_id: int | None = None,
) -> DuelTaskCompletion:
    """Store one tick, then finish the duel as soon as the list is complete."""
    actual_time = local_time or datetime.now(timezone.utc).strftime("%H:%M")
    on_time, difference, elo_delta = timing_reward(task.scheduled_time or "09:00", actual_time)

    completion = DuelTaskCompletion(
        duel_task_id=task.id,
        user_id=profile.id,
        local_time=actual_time,
        on_time=on_time,
        time_delta_minutes=difference,
        elo_delta=elo_delta,
        verified=verified,
        proof_id=proof_id,
    )
    db.add(completion)
    db.flush()

    total = len(duel.tasks)
    done = len({c.duel_task_id for c in _duel_completions(db, duel, profile.id)})
    if total and done >= total:
        _finalize_duel(db, duel, profile.id)
    return completion


@router.post("/duels/{duel_id}/complete", response_model=DuelOut)
def complete_duel_task(
    duel_id: int,
    payload: DuelTaskComplete,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    duel = _get_duel_for(db, duel_id, profile)
    if duel.status == "finished":
        raise HTTPException(status_code=409, detail="This duel is already finished.")
    if duel.status == "waiting":
        # Older rows were created before duels started themselves.
        duel.status = "active"
        duel.started_at = duel.started_at or datetime.now(timezone.utc)

    task = db.get(DuelTask, payload.duel_task_id)
    if not task or task.duel_id != duel.id:
        raise HTTPException(status_code=404, detail="Duel task not found.")

    existing = (
        db.query(DuelTaskCompletion)
        .filter(DuelTaskCompletion.duel_task_id == task.id, DuelTaskCompletion.user_id == profile.id)
        .one_or_none()
    )
    if existing:
        raise HTTPException(status_code=400, detail="Already completed this task in this duel.")

    _record_duel_completion(db, duel, task, profile, payload.local_time)
    db.commit()
    db.refresh(duel)
    return _serialize_duel(db, duel, profile.id)


@router.post("/duels/{duel_id}/tasks/{duel_task_id}/proof", response_model=DuelProofOut)
async def verify_duel_task_proof(
    duel_id: int,
    duel_task_id: int,
    file: UploadFile = File(...),
    note: str | None = Form(default=None),
    local_time: str | None = Form(default=None),
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    """Check a photo for a duel task. An approved photo ticks the task and
    pays a flat +50 ELO proof bonus on top of the timing reward."""
    duel = _get_duel_for(db, duel_id, profile)
    if duel.status == "finished":
        raise HTTPException(status_code=409, detail="This duel is already finished.")

    task = db.get(DuelTask, duel_task_id)
    if not task or task.duel_id != duel.id:
        raise HTTPException(status_code=404, detail="Duel task not found.")

    existing = (
        db.query(DuelTaskCompletion)
        .filter(DuelTaskCompletion.duel_task_id == task.id, DuelTaskCompletion.user_id == profile.id)
        .one_or_none()
    )
    if existing:
        raise HTTPException(status_code=400, detail="You already completed this task in this duel.")

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="The uploaded file is empty.")
    if len(data) > MAX_PROOF_BYTES:
        raise HTTPException(status_code=400, detail="That image is larger than 8 MB. Try a smaller one.")

    try:
        image_path, mime = save_proof_image(data, profile.id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    routine_name = duel.common_routine.name if duel.common_routine else None
    result = verify_photo(
        data,
        claimed=task.title,
        routine_name=routine_name,
        content_type=mime,
        extra=note.strip() if note else None,
    )

    proof = Proof(
        user_id=profile.id,
        duel_id=duel.id,
        duel_task_id=task.id,
        claimed=task.title[:200],
        image_path=image_path,
        status=result.status,
        confidence=max(0.0, min(1.0, result.confidence)),
        reason=result.reason[:380],
        reviewer="auto",
        reviewed_at=datetime.now(timezone.utc),
    )
    db.add(proof)
    db.flush()

    elo_awarded = 0
    if result.status == "approved":
        if duel.status == "waiting":
            duel.status = "active"
            duel.started_at = duel.started_at or datetime.now(timezone.utc)

        _record_duel_completion(
            db,
            duel,
            task,
            profile,
            local_time,
            verified=True,
            proof_id=proof.id,
        )
        applied_coins, applied_elo = apply_rewards(
            db,
            profile,
            elo=DUEL_PROOF_ELO_BONUS,
            reason=f"Duel photo verified: {task.title}",
        )
        elo_awarded = applied_elo
        proof.coins_awarded = applied_coins

    db.commit()
    db.refresh(duel)
    db.refresh(proof)

    return {
        "approved": result.status == "approved",
        "status": result.status,
        "reason": result.reason,
        "confidence": round(proof.confidence, 3),
        "elo_awarded": elo_awarded,
        "image_url": public_url(proof.image_path),
        "duel": _serialize_duel(db, duel, profile.id),
    }


@router.post("/duels/{duel_id}/start")
def start_duel(
    duel_id: int,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    duel = db.get(Duel, duel_id)
    if not duel:
        raise HTTPException(status_code=404, detail="Duel not found.")
    if duel.challenger_id != profile.id and duel.opponent_id != profile.id:
        raise HTTPException(status_code=403, detail="You are not part of this duel.")
    if duel.status != "waiting":
        raise HTTPException(status_code=409, detail="The duel is not in waiting state.")

    duel.status = "active"
    duel.started_at = datetime.now(timezone.utc)

    for player in duel.players:
        player.elo_before = db.get(Profile, player.user_id).elo

    db.commit()
    db.refresh(duel)
    return _serialize_duel(db, duel, profile.id)


# --------------------------------------------------------------------------- #
# Internal helpers
# --------------------------------------------------------------------------- #
def _minutes(hhmm: str) -> int | None:
    try:
        h, m = hhmm.split(":")
        return int(h) * 60 + int(m)
    except Exception:
        return None


def _finalize_duel(db: Session, duel: Duel, winner_id: str) -> None:
    """End the duel: the first player to tick every task wins.

    The winner gets 200 coins and 50-100 ELO depending on how close to schedule
    they were. The other player keeps whatever ELO the timing of their own
    check-ins already paid out.
    """
    if duel.status == "finished":
        return

    now = datetime.now(timezone.utc)
    duel.status = "finished"
    duel.winner_id = winner_id
    duel.finished_at = now

    for player in duel.players:
        player.finished_at = player.finished_at or now

    winner_player = next((p for p in duel.players if p.user_id == winner_id), None)
    winner_profile = db.get(Profile, winner_id) if winner_player else None
    if winner_player is None or winner_profile is None:
        return

    completions = _duel_completions(db, duel, winner_id)
    average_delta = (
        sum(c.time_delta_minutes for c in completions) / len(completions)
        if completions
        else 0.0
    )
    base_elo = max(50, min(100, 100 - int(average_delta)))
    apply_rewards(
        db,
        winner_profile,
        coins=DUEL_WIN_COINS,
        elo=base_elo,
        reason=f"Duel win: {duel.id}",
    )
    winner_player.elo_delta = base_elo
    winner_player.elo_after = winner_profile.elo
    winner_player.coins_won = DUEL_WIN_COINS

    for player in duel.players:
        if player.elo_after is None:
            other = db.get(Profile, player.user_id)
            player.elo_after = other.elo if other else player.elo_before

    db.commit()


def _serialize_common_routine(db: Session, routine: CommonRoutine, viewer_id: str) -> dict:
    creator = db.get(Profile, routine.creator_id)
    friend = db.get(Profile, routine.friend_id)
    return {
        "id": routine.id,
        "creator_id": routine.creator_id,
        "friend_id": routine.friend_id,
        "name": routine.name,
        "emoji": routine.emoji,
        "created_at": routine.created_at,
        "tasks": [
            {
                "id": t.id,
                "title": t.title,
                "note": t.note,
                "scheduled_time": t.scheduled_time,
                "position": t.position,
            }
            for t in sorted(routine.tasks, key=lambda x: x.position)
        ],
        "creator_username": creator.username if creator else None,
        "friend_username": friend.username if friend else None,
        "pending_delete": routine.pending_delete,
        "delete_requested_by": routine.delete_requested_by,
    }


def _serialize_duel(db: Session, duel: Duel, viewer_id: str) -> dict:
    proofs = (
        db.query(Proof)
        .filter(Proof.duel_id == duel.id, Proof.user_id == viewer_id)
        .order_by(Proof.created_at.asc())
        .all()
    )
    proof_status = {p.duel_task_id: p.status for p in proofs}
    proof_reason = {p.duel_task_id: p.reason for p in proofs}

    tasks = []
    for task in sorted(duel.tasks, key=lambda x: x.position):
        me_done = any(c.user_id == viewer_id for c in task.completions)
        opp_done = any(c.user_id != viewer_id for c in task.completions)
        tasks.append(
            {
                "id": task.id,
                "title": task.title,
                "scheduled_time": task.scheduled_time,
                "position": task.position,
                "completed_by_me": me_done,
                "completed_by_opponent": opp_done,
                "verified_by_me": any(
                    c.user_id == viewer_id and c.verified for c in task.completions
                ),
                "verified_by_opponent": any(
                    c.user_id != viewer_id and c.verified for c in task.completions
                ),
                "proof_status": proof_status.get(task.id)
                if not me_done
                else ("approved" if any(c.user_id == viewer_id and c.verified for c in task.completions) else None),
                "proof_reason": proof_reason.get(task.id) if not me_done else None,
            }
        )

    players = []
    for player in duel.players:
        profile = db.get(Profile, player.user_id)
        players.append(
            {
                "user_id": player.user_id,
                "username": profile.username if profile else None,
                "avatar_slug": profile.avatar_slug if profile else None,
"avatar_url": public_url(profile.avatar_path) if profile and profile.avatar_path else None,
                "elo_before": player.elo_before,
                "elo_after": player.elo_after,
                "elo_delta": player.elo_delta,
                "coins_won": player.coins_won,
                "joined_at": player.joined_at,
                "finished_at": player.finished_at,
                "is_you": player.user_id == viewer_id,
            }
        )

    return {
        "id": duel.id,
        "common_routine_id": duel.common_routine_id,
        "common_routine_name": duel.common_routine.name if duel.common_routine else "",
        "challenger_id": duel.challenger_id,
        "opponent_id": duel.opponent_id,
        "status": duel.status,
        "winner_id": duel.winner_id,
        "created_at": duel.created_at,
        "started_at": duel.started_at,
        "finished_at": duel.finished_at,
        "tasks": tasks,
        "players": players,
        "you_won": duel.winner_id == viewer_id,
        "total_tasks": len(duel.tasks),
        "my_progress": sum(1 for t in tasks if t["completed_by_me"]),
        "opponent_progress": sum(1 for t in tasks if t["completed_by_opponent"]),
        "my_finished": any(p["is_you"] and p["finished_at"] for p in players),
    }
