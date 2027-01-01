"""Friends, shared routines and duels.

Clean rewrite. Every endpoint lives under ``/api/friends``.

Flow
----
* Search users (empty query = suggestions ordered by ELO).
* Send a friend request. If the other user already sent you one, it is
  accepted straight away.
* Accept or decline an incoming request. Either side can cancel a pending row.
* Friends can share a routine and start a duel on it.
* A duel task can be ticked directly or completed with a photo. A photo goes
  through the vision service; an approved photo ticks the task and pays a flat
  +50 ELO bonus. A rejected photo ticks nothing and the user can try again.
"""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from ..auth import get_current_profile
from ..database import get_db
from ..economy import apply_rewards, timing_reward
from ..models import (
    CommonRoutine,
    CommonRoutineTask,
    Duel,
    DuelPlayer,
    DuelTask,
    DuelTaskCompletion,
    Friend,
    LedgerEntry,
    Profile,
    Proof,
)
from ..schemas import (
    CommonRoutineIn,
    CommonRoutineOut,
    DuelCreate,
    DuelOut,
    DuelProofOut,
    DuelTaskComplete,
    FriendOut,
    FriendRequestOut,
    FriendRequestSend,
    FriendSearchOut,
    FriendRequestsOut,
)
from ..services.storage import public_url, save_proof_image
from ..services.vision import verify_photo

router = APIRouter(prefix="/friends", tags=["friends"])

DUEL_WIN_COINS = 200
DUEL_PROOF_ELO_BONUS = 50
MAX_PROOF_BYTES = 8 * 1024 * 1024


# --------------------------------------------------------------------------- #
# Small helpers
# --------------------------------------------------------------------------- #
def _now() -> datetime:
    return datetime.now(timezone.utc)


def _other_user(row: Friend, me_id: str) -> str:
    return row.friend_id if row.user_id == me_id else row.user_id


def _public_profile(db: Session, user_id: str) -> Profile | None:
    return db.get(Profile, user_id)


def _award_duel_elo(db: Session, profile: Profile, delta: int, reason: str) -> int:
    """Move the separate duel ladder ELO and write a ledger entry."""
    before = int(getattr(profile, "duel_elo", None) or 100)
    after = max(100, min(2400, before + delta))
    applied = after - before
    if applied:
        profile.duel_elo = after
        db.add(LedgerEntry(user_id=profile.id, delta=0, elo_delta=applied, reason=reason[:120]))
    return applied


def _friend_between(db: Session, a: str, b: str) -> Friend | None:
    """Accepted row between two users, in either direction."""
    return (
        db.query(Friend)
        .filter(
            or_(
                (Friend.user_id == a) & (Friend.friend_id == b),
                (Friend.user_id == b) & (Friend.friend_id == a),
            ),
            Friend.status == "accepted",
        )
        .first()
    )


def _require_friends(db: Session, a: str, b: str) -> None:
    if not _friend_between(db, a, b):
        raise HTTPException(status_code=403, detail="You must be friends first.")


def _find_by_username(db: Session, username: str) -> Profile:
    name = username.strip().lower()
    profile = (
        db.query(Profile).filter(func.lower(Profile.username) == name).one_or_none()
    )
    if not profile:
        raise HTTPException(status_code=404, detail="User not found.")
    return profile


def _user_brief(db: Session, user_id: str) -> dict:
    profile = _public_profile(db, user_id)
    return {
        "user_id": user_id,
        "username": profile.username if profile else None,
        "avatar_slug": profile.avatar_slug if profile else "spark",
        "avatar_url": public_url(profile.avatar_path)
        if profile and profile.avatar_path
        else None,
        "elo": profile.elo if profile else 100,
    }


# --------------------------------------------------------------------------- #
# Search
# --------------------------------------------------------------------------- #
@router.get("/search", response_model=list[FriendSearchOut])
def search_users(
    q: str = Query(default="", max_length=24),
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> list[dict]:
    """Find users. An empty query returns the top players as suggestions."""
    query = db.query(Profile).filter(Profile.id != profile.id, Profile.username.isnot(None))
    term = q.strip()
    if term:
        query = query.filter(Profile.username.ilike(f"%{term}%"))
    rows = query.order_by(Profile.elo.desc()).limit(20).all()

    accepted: set[str] = set()
    sent: dict[str, int] = {}
    received: dict[str, int] = {}
    for row in db.query(Friend).filter(
        or_(Friend.user_id == profile.id, Friend.friend_id == profile.id)
    ):
        if row.status not in ("accepted", "pending"):
            continue
        other_id = _other_user(row, profile.id)
        if row.status == "accepted":
            accepted.add(other_id)
        elif row.user_id == profile.id:
            sent[other_id] = row.id
        else:
            received[other_id] = row.id

    result = []
    for row in rows:
        if row.id in accepted:
            relation = "friends"
        elif row.id in received:
            relation = "received"
        elif row.id in sent:
            relation = "sent"
        else:
            relation = "none"
        result.append(
            {
                "id": row.id,
                "username": row.username,
                "avatar_slug": row.avatar_slug,
                "avatar_url": public_url(row.avatar_path) if row.avatar_path else None,
                "elo": row.elo,
                "relationship": relation,
                "request_id": received.get(row.id) or sent.get(row.id),
            }
        )
    return result


# --------------------------------------------------------------------------- #
# Friend requests
# --------------------------------------------------------------------------- #
@router.post("/request", response_model=FriendRequestOut)
def send_friend_request(
    payload: FriendRequestSend,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    target = _find_by_username(db, payload.username)
    if target.id == profile.id:
        raise HTTPException(status_code=400, detail="You cannot add yourself.")
    if _friend_between(db, profile.id, target.id):
        raise HTTPException(status_code=409, detail="You are already friends.")

    # If they already asked you, accept it instead of creating a second row.
    incoming = (
        db.query(Friend)
        .filter(
            Friend.user_id == target.id,
            Friend.friend_id == profile.id,
            Friend.status == "pending",
        )
        .first()
    )
    if incoming:
        incoming.status = "accepted"
        db.commit()
        db.refresh(incoming)
        return incoming

    outgoing = (
        db.query(Friend)
        .filter(
            Friend.user_id == profile.id,
            Friend.friend_id == target.id,
            Friend.status == "pending",
        )
        .first()
    )
    if outgoing:
        raise HTTPException(status_code=409, detail="Request already sent.")

    row = Friend(user_id=profile.id, friend_id=target.id, status="pending")
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@router.get("/requests", response_model=FriendRequestsOut)
def list_requests(
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    incoming = (
        db.query(Friend)
        .filter(Friend.friend_id == profile.id, Friend.status == "pending")
        .order_by(Friend.created_at.desc())
        .all()
    )
    outgoing = (
        db.query(Friend)
        .filter(Friend.user_id == profile.id, Friend.status == "pending")
        .order_by(Friend.created_at.desc())
        .all()
    )
    return {
        "incoming": [_serialize_request(db, row, profile.id) for row in incoming],
        "outgoing": [_serialize_request(db, row, profile.id) for row in outgoing],
    }


@router.post("/requests/{request_id}/accept")
def accept_friend_request(
    request_id: int,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    row = db.get(Friend, request_id)
    if not row or row.status != "pending":
        raise HTTPException(status_code=404, detail="Friend request not found.")
    if row.friend_id != profile.id:
        raise HTTPException(status_code=403, detail="This request is not for you.")
    row.status = "accepted"
    db.commit()
    return {"id": row.id, "status": row.status}


@router.post("/requests/{request_id}/decline")
def decline_friend_request(
    request_id: int,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    row = db.get(Friend, request_id)
    if not row or row.status != "pending":
        raise HTTPException(status_code=404, detail="Friend request not found.")
    if profile.id not in (row.user_id, row.friend_id):
        raise HTTPException(status_code=403, detail="This request is not yours.")
    # Delete it so either side can ask again later.
    db.delete(row)
    db.commit()
    return {"id": request_id, "status": "declined"}


# --------------------------------------------------------------------------- #
# Friends list
# --------------------------------------------------------------------------- #
@router.get("", response_model=list[FriendOut])
def list_friends(
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> list[dict]:
    rows = (
        db.query(Friend)
        .filter(
            or_(Friend.user_id == profile.id, Friend.friend_id == profile.id),
            Friend.status == "accepted",
        )
        .order_by(Friend.created_at.desc())
        .all()
    )
    seen: set[str] = set()
    friends: list[dict] = []
    for row in rows:
        other_id = _other_user(row, profile.id)
        if other_id in seen or other_id == profile.id:
            continue
        seen.add(other_id)
        friend = _user_brief(db, other_id)
        friends.append({"id": row.id, "friend_id": other_id, **friend})
    return friends


@router.delete("/{friend_id}")
def remove_friend(
    friend_id: str,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    rows = (
        db.query(Friend)
        .filter(
            or_(
                (Friend.user_id == profile.id) & (Friend.friend_id == friend_id),
                (Friend.user_id == friend_id) & (Friend.friend_id == profile.id),
            ),
            Friend.status == "accepted",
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
# Shared routines
# --------------------------------------------------------------------------- #
@router.post("/routines", response_model=CommonRoutineOut)
def create_routine(
    payload: CommonRoutineIn,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    friend = _find_by_username(db, payload.friend_username)
    if friend.id == profile.id:
        raise HTTPException(status_code=400, detail="Pick a friend, not yourself.")
    _require_friends(db, profile.id, friend.id)

    tasks = [t for t in payload.tasks if t.title.strip()]
    if not tasks:
        raise HTTPException(status_code=400, detail="Add at least one task.")

    routine = CommonRoutine(
        creator_id=profile.id,
        friend_id=friend.id,
        name=payload.name.strip(),
        emoji=payload.emoji or "",
    )
    db.add(routine)
    db.flush()
    for index, task in enumerate(tasks):
        db.add(
            CommonRoutineTask(
                common_routine_id=routine.id,
                title=task.title.strip(),
                note=task.note,
                scheduled_time=task.scheduled_time,
                position=index,
            )
        )
    db.commit()
    db.refresh(routine)
    return _serialize_routine(db, routine, profile.id)


@router.get("/routines", response_model=list[CommonRoutineOut])
def list_routines(
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> list[dict]:
    rows = (
        db.query(CommonRoutine)
        .filter(
            or_(CommonRoutine.creator_id == profile.id, CommonRoutine.friend_id == profile.id)
        )
        .order_by(CommonRoutine.created_at.desc())
        .all()
    )
    return [_serialize_routine(db, row, profile.id) for row in rows]


@router.delete("/routines/{routine_id}")
def delete_routine(
    routine_id: int,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    routine = db.get(CommonRoutine, routine_id)
    if not routine:
        raise HTTPException(status_code=404, detail="Routine not found.")
    if profile.id not in (routine.creator_id, routine.friend_id):
        raise HTTPException(status_code=403, detail="This routine is not yours.")
    db.delete(routine)
    db.commit()
    return {"detail": "Routine deleted."}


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
        raise HTTPException(status_code=404, detail="Routine not found.")
    if profile.id not in (routine.creator_id, routine.friend_id):
        raise HTTPException(status_code=403, detail="This routine is not yours.")

    opponent_id = routine.friend_id if profile.id == routine.creator_id else routine.creator_id
    _require_friends(db, profile.id, opponent_id)

    if not routine.tasks:
        raise HTTPException(status_code=400, detail="This routine has no tasks.")

    active = (
        db.query(Duel)
        .filter(Duel.common_routine_id == routine.id, Duel.status.in_(("waiting", "active")))
        .first()
    )
    if active:
        raise HTTPException(status_code=409, detail="A duel is already running on this routine.")

    now = _now()
    duel = Duel(
        common_routine_id=routine.id,
        challenger_id=profile.id,
        opponent_id=opponent_id,
        status="active",
        started_at=now,
    )
    db.add(duel)
    db.flush()
    for task in sorted(routine.tasks, key=lambda t: t.position):
        db.add(
            DuelTask(
                duel_id=duel.id,
                common_routine_task_id=task.id,
                title=task.title,
                scheduled_time=task.scheduled_time,
                position=task.position,
            )
        )
    for player_id in (profile.id, opponent_id):
        player = db.get(Profile, player_id)
        db.add(
            DuelPlayer(
                duel_id=duel.id,
                user_id=player_id,
                elo_before=int(getattr(player, "duel_elo", None) or 100) if player else 100,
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
        .filter(or_(Duel.challenger_id == profile.id, Duel.opponent_id == profile.id))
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
    return _serialize_duel(db, _get_duel(db, duel_id, profile), profile.id)


@router.post("/duels/{duel_id}/tasks/{task_id}/complete", response_model=DuelOut)
def complete_duel_task(
    duel_id: int,
    task_id: int,
    payload: DuelTaskComplete,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    duel = _get_duel(db, duel_id, profile)
    _ensure_open(duel)
    task = _get_task(db, duel, task_id)
    _ensure_not_done(db, task, profile.id)

    _record_completion(db, duel, task, profile, payload.local_time)
    db.commit()
    db.refresh(duel)
    return _serialize_duel(db, duel, profile.id)


@router.post("/duels/{duel_id}/tasks/{task_id}/proof", response_model=DuelProofOut)
async def verify_duel_task_proof(
    duel_id: int,
    task_id: int,
    file: UploadFile = File(...),
    note: str | None = Form(default=None),
    local_time: str | None = Form(default=None),
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    """Check a photo with the vision service.

    Approved: tick the task and pay +50 ELO.
    Rejected: tick nothing, save the reason so the UI can show it, allow retry.
    Pending (service unavailable): tick nothing, wait for review.
    """
    duel = _get_duel(db, duel_id, profile)
    _ensure_open(duel)
    task = _get_task(db, duel, task_id)
    _ensure_not_done(db, task, profile.id)

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="The uploaded file is empty.")
    if len(data) > MAX_PROOF_BYTES:
        raise HTTPException(status_code=400, detail="That image is larger than 8 MB.")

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
        confidence=max(0.0, min(1.0, float(result.confidence or 0.0))),
        reason=(result.reason or "")[:380],
        reviewer="auto",
        reviewed_at=_now(),
    )
    db.add(proof)
    db.flush()

    elo_awarded = 0
    if result.status == "approved":
        _record_completion(
            db,
            duel,
            task,
            profile,
            local_time,
            verified=True,
            proof_id=proof.id,
        )
        elo_awarded = _award_duel_elo(
            db,
            profile,
            DUEL_PROOF_ELO_BONUS,
            f"Duel photo verified: {task.title}",
        )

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


# --------------------------------------------------------------------------- #
# Duel internals
# --------------------------------------------------------------------------- #
def _get_duel(db: Session, duel_id: int, profile: Profile) -> Duel:
    duel = db.get(Duel, duel_id)
    if not duel:
        raise HTTPException(status_code=404, detail="Duel not found.")
    if profile.id not in (duel.challenger_id, duel.opponent_id):
        raise HTTPException(status_code=403, detail="This duel is not yours.")
    return duel


def _ensure_open(duel: Duel) -> None:
    if duel.status == "finished":
        raise HTTPException(status_code=409, detail="This duel is already finished.")


def _get_task(db: Session, duel: Duel, task_id: int) -> DuelTask:
    task = db.get(DuelTask, task_id)
    if not task or task.duel_id != duel.id:
        raise HTTPException(status_code=404, detail="Duel task not found.")
    return task


def _ensure_not_done(db: Session, task: DuelTask, user_id: str) -> None:
    existing = (
        db.query(DuelTaskCompletion)
        .filter(
            DuelTaskCompletion.duel_task_id == task.id,
            DuelTaskCompletion.user_id == user_id,
        )
        .first()
    )
    if existing:
        raise HTTPException(status_code=400, detail="You already did this task.")


def _completions(db: Session, duel: Duel, user_id: str) -> list[DuelTaskCompletion]:
    return (
        db.query(DuelTaskCompletion)
        .join(DuelTask, DuelTask.id == DuelTaskCompletion.duel_task_id)
        .filter(DuelTask.duel_id == duel.id, DuelTaskCompletion.user_id == user_id)
        .all()
    )


def _record_completion(
    db: Session,
    duel: Duel,
    task: DuelTask,
    profile: Profile,
    local_time: str | None,
    *,
    verified: bool = False,
    proof_id: int | None = None,
) -> None:
    actual = local_time or _now().strftime("%H:%M")
    on_time, delta, elo_delta = timing_reward(task.scheduled_time or "09:00", actual)
    db.add(
        DuelTaskCompletion(
            duel_task_id=task.id,
            user_id=profile.id,
            local_time=actual,
            on_time=on_time,
            time_delta_minutes=delta,
            elo_delta=elo_delta,
            verified=verified,
            proof_id=proof_id,
        )
    )
    db.flush()
    done = len({c.duel_task_id for c in _completions(db, duel, profile.id)})
    if len(duel.tasks) and done >= len(duel.tasks):
        _finish_duel(db, duel, profile.id)


def _finish_duel(db: Session, duel: Duel, winner_id: str) -> None:
    if duel.status == "finished":
        return
    now = _now()
    duel.status = "finished"
    duel.winner_id = winner_id
    duel.finished_at = now

    for player in duel.players:
        player.finished_at = player.finished_at or now
        target = db.get(Profile, player.user_id)
        if player.user_id == winner_id and target:
            completions = _completions(db, duel, winner_id)
            average = (
                sum(c.time_delta_minutes for c in completions) / len(completions)
                if completions
                else 0.0
            )
            elo = max(50, min(100, 100 - int(average)))
            apply_rewards(db, target, coins=DUEL_WIN_COINS, reason=f"Duel win: {duel.id}")
            applied = _award_duel_elo(db, target, elo, f"Duel win: {duel.id}")
            player.elo_delta = applied
            player.elo_after = int(getattr(target, "duel_elo", None) or 100)
            player.coins_won = DUEL_WIN_COINS
        elif target:
            applied = _award_duel_elo(db, target, -10, f"Duel loss: {duel.id}")
            player.elo_delta = applied
            player.elo_after = int(getattr(target, "duel_elo", None) or 100)

    for player in duel.players:
        if player.elo_after is None:
            other = db.get(Profile, player.user_id)
            player.elo_after = int(getattr(other, "duel_elo", None) or player.elo_before) if other else player.elo_before


# --------------------------------------------------------------------------- #
# Serializers
# --------------------------------------------------------------------------- #
def _serialize_request(db: Session, row: Friend, me_id: str) -> dict:
    other_id = _other_user(row, me_id)
    profile = _public_profile(db, other_id)
    return {
        "id": row.id,
        "user_id": other_id,
        "username": profile.username if profile else None,
        "avatar_slug": profile.avatar_slug if profile else None,
        "avatar_url": public_url(profile.avatar_path)
        if profile and profile.avatar_path
        else None,
        "elo": profile.elo if profile else None,
        "status": row.status,
        "created_at": row.created_at,
    }


def _serialize_routine(db: Session, routine: CommonRoutine, me_id: str) -> dict:
    creator = db.get(Profile, routine.creator_id)
    friend = db.get(Profile, routine.friend_id)
    return {
        "id": routine.id,
        "creator_id": routine.creator_id,
        "friend_id": routine.friend_id,
        "name": routine.name,
        "emoji": routine.emoji,
        "created_at": routine.created_at,
        "creator_username": creator.username if creator else None,
        "friend_username": friend.username if friend else None,
        "tasks": [
            {
                "id": t.id,
                "title": t.title,
                "note": t.note,
                "scheduled_time": t.scheduled_time,
                "position": t.position,
            }
            for t in sorted(routine.tasks, key=lambda t: t.position)
        ],
    }


def _serialize_duel(db: Session, duel: Duel, me_id: str) -> dict:
    proofs = (
        db.query(Proof)
        .filter(Proof.duel_id == duel.id, Proof.user_id == me_id)
        .order_by(Proof.created_at.asc())
        .all()
    )
    latest_proof = {p.duel_task_id: p for p in proofs}

    tasks = []
    for task in sorted(duel.tasks, key=lambda t: t.position):
        mine = next((c for c in task.completions if c.user_id == me_id), None)
        theirs = next((c for c in task.completions if c.user_id != me_id), None)
        proof = latest_proof.get(task.id)
        tasks.append(
            {
                "id": task.id,
                "title": task.title,
                "scheduled_time": task.scheduled_time,
                "position": task.position,
                "completed_by_me": mine is not None,
                "completed_by_opponent": theirs is not None,
                "verified_by_me": bool(mine and mine.verified),
                "verified_by_opponent": bool(theirs and theirs.verified),
                "proof_status": None if mine else (proof.status if proof else None),
                "proof_reason": None if mine else (proof.reason if proof else None),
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
                "avatar_url": public_url(profile.avatar_path)
                if profile and profile.avatar_path
                else None,
                "elo_before": player.elo_before,
                "elo_after": player.elo_after,
                "elo_delta": player.elo_delta,
                "coins_won": player.coins_won,
                "joined_at": player.joined_at,
                "finished_at": player.finished_at,
                "is_you": player.user_id == me_id,
            }
        )

    opponent = next((p for p in players if not p["is_you"]), None)
    winner = db.get(Profile, duel.winner_id) if duel.winner_id else None
    return {
        "id": duel.id,
        "common_routine_id": duel.common_routine_id,
        "common_routine_name": duel.common_routine.name if duel.common_routine else "",
        "challenger_id": duel.challenger_id,
        "opponent_id": duel.opponent_id,
        "opponent_username": opponent["username"] if opponent else None,
        "status": duel.status,
        "winner_id": duel.winner_id,
        "winner_username": winner.username if winner else None,
        "created_at": duel.created_at,
        "started_at": duel.started_at,
        "finished_at": duel.finished_at,
        "tasks": tasks,
        "players": players,
        "you_won": duel.winner_id == me_id,
        "total_tasks": len(duel.tasks),
        "my_progress": sum(1 for t in tasks if t["completed_by_me"]),
        "opponent_progress": sum(1 for t in tasks if t["completed_by_opponent"]),
    }
