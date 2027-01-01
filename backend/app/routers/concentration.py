"""Concentration mode endpoints (subscription feature)."""

from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..auth import get_current_profile
from ..config import settings
from ..database import get_db
from ..models import ConcentrationSession, Profile
from ..schemas import ConcentrationHeartbeatIn, ConcentrationStartIn
from ..services.billing import is_subscribed
from ..services.concentration import (
    BLACKLISTED_APPS,
    ENTERTAINMENT_KEYWORDS,
    STUDY_KEYWORDS,
    active_session,
    apply_observations,
    now_utc,
    session_payload,
)

router = APIRouter(prefix="/concentration", tags=["concentration"])


@router.get("/rules")
def concentration_rules() -> dict:
    return {
        "blacklisted_apps": list(BLACKLISTED_APPS),
        "study_keywords": list(STUDY_KEYWORDS),
        "entertainment_keywords": list(ENTERTAINMENT_KEYWORDS),
        "youtube_policy": "YouTube is allowed for study videos only. Game and entertainment videos are blocked.",
        "grace_seconds": settings.concentration_grace_seconds,
        "elo_every_seconds": settings.concentration_elo_every_seconds,
        "agent_command": "python tools/concentration_agent.py --email you@example.com --password your-password",
    }


@router.get("/state")
@router.get("")
def concentration_state(
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    session = active_session(db, profile.id)
    return session_payload(
        session,
        extra={"subscribed": is_subscribed(profile), "elo": profile.elo},
    )


@router.post("/start")
def start_concentration(
    payload: ConcentrationStartIn,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    if not is_subscribed(profile):
        raise HTTPException(status_code=403, detail="Concentration mode needs an active subscription.")

    existing = active_session(db, profile.id)
    if existing:
        existing.active = False

    now = now_utc()
    session = ConcentrationSession(
        user_id=profile.id,
        mode=payload.mode,
        started_at=now,
        ends_at=now + timedelta(minutes=payload.minutes),
        active=True,
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return session_payload(session, extra={"subscribed": True, "elo": profile.elo})


@router.post("/heartbeat")
def concentration_heartbeat(
    payload: ConcentrationHeartbeatIn,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    if not is_subscribed(profile):
        raise HTTPException(status_code=403, detail="Concentration mode needs an active subscription.")

    session = active_session(db, profile.id)
    if not session:
        return session_payload(None, extra={"subscribed": True, "elo": profile.elo})

    # When the desktop agent is reporting, ignore the browser tab heartbeat so
    # the same blocked second is never counted twice.
    if (
        payload.source == "web"
        and session.last_agent_heartbeat is not None
        and (now_utc() - (session.last_agent_heartbeat if session.last_agent_heartbeat.tzinfo else session.last_agent_heartbeat.replace(tzinfo=now_utc().tzinfo))).total_seconds()
        < 15
    ):
        return session_payload(session, extra={"subscribed": True, "elo": profile.elo, "ignored": True})

    observations = [obs.model_dump() for obs in payload.observations]
    result = apply_observations(db, profile, session, observations, source=payload.source)
    result["subscribed"] = True
    return result


@router.post("/stop")
def stop_concentration(
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    session = active_session(db, profile.id)
    if session:
        session.active = False
        db.commit()
    return session_payload(None, extra={"subscribed": is_subscribed(profile), "elo": profile.elo})
