"""Concentration mode: blocked-app rules and ELO accounting.

The desktop agent (``tools/concentration_agent.py``) and the web / Android
client report what is in the foreground. This module decides whether that is
study material or a distraction. Blocked time is free for the first grace
period (2 minutes by default). After that the user loses 1 ELO for every 30
seconds of blocked time, counted from the seconds the app stayed open.
"""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy.orm import Session

from ..config import settings
from ..economy import apply_rewards
from ..models import ConcentrationSession, Profile

BLACKLISTED_APPS = (
    "valorant",
    "league of legends",
    "minecraft",
    "fortnite",
    "grand theft auto",
    "gta",
    "free fire",
    "bgmi",
    "pubg",
    "among us",
    "roblox",
    "counter-strike",
    "csgo",
    "cs2",
    "dota",
    "overwatch",
    "call of duty",
    "fifa",
    "ea fc",
    "clash of clans",
    "clash royale",
    "candy crush",
    "subway surfers",
    "temple run",
    "8 ball pool",
    "ludo",
    "discord",
    "instagram",
    "snapchat",
    "tiktok",
    "netflix",
    "prime video",
    "hotstar",
    "disney",
    "spotify",
    "soundcloud",
    "steam",
    "epic games",
    "twitch",
    "reddit",
    "twitter",
    "facebook",
    "pinterest",
    "9gag",
    "youtube music",
    "vlc",
    "media player",
)

BROWSER_HINTS = (
    "chrome",
    "chromium",
    "msedge",
    "edge",
    "firefox",
    "brave",
    "opera",
    "safari",
    "vivaldi",
    "arc",
    "browser",
)

STUDY_KEYWORDS = (
    "lecture",
    "tutorial",
    "course",
    "lesson",
    "class",
    "learn",
    "study",
    "exam",
    "revision",
    "revise",
    "math",
    "maths",
    "physics",
    "chemistry",
    "biology",
    "science",
    "history",
    "geography",
    "economics",
    "english",
    "grammar",
    "coding",
    "programming",
    "python",
    "java",
    "javascript",
    "typescript",
    "sql",
    "algorithm",
    "data structure",
    "neet",
    "jee",
    "upsc",
    "cbse",
    "icse",
    "board exam",
    "homework",
    "assignment",
    "notes",
    "textbook",
    "chapter",
    "explained",
    "derivation",
    "theorem",
    "formula",
    "equation",
    "problem solving",
    "crash course",
    "full course",
    "syllabus",
    "doubt",
    "question paper",
    "physics wallah",
    "unacademy",
    "khan academy",
    "byju",
    "vedantu",
    "nptel",
    "mit opencourseware",
    "school",
    "college",
    "university",
    "degree",
    "diploma",
)

ENTERTAINMENT_KEYWORDS = (
    "gameplay",
    "walkthrough",
    "let's play",
    "lets play",
    "funny",
    "prank",
    "vlog",
    "reaction",
    "meme",
    "trailer",
    "movie",
    "full movie",
    "song",
    "music video",
    "remix",
    "highlights",
    "esports",
    "stream",
    "shorts",
    "comedy",
    "dance",
    "anime",
    "episode",
    "web series",
    "clip",
    "compilation",
    "challenge",
    "free fire",
    "bgmi",
    "minecraft",
    "roblox",
    "gta",
    "valorant",
    "pubg",
    "fortnite",
    "gaming",
    "gamer",
    "game",
    "cartoon",
    "movie review",
    "celebrity",
    "gossip",
)


def _contains(text: str, words: tuple[str, ...]) -> str | None:
    for word in words:
        if word in text:
            return word
    return None


def _is_browser(app: str) -> bool:
    return any(hint in app for hint in BROWSER_HINTS)


def classify(app: str, title: str, url: str = "", hidden: bool = False) -> tuple[bool, str, str]:
    """Return ``(blocked, reason, label)`` for one foreground observation."""
    if hidden:
        return True, "You left DayGuide while concentration mode is on. Come back to the app.", "hidden"

    app_text = (app or "").strip().lower()
    app_text = app_text.replace(".exe", "")
    title_text = (title or "").strip().lower()
    url_text = (url or "").strip().lower()

    if not app_text and not title_text and not url_text:
        return False, "Study work", "allowed"

    # YouTube: allow study videos only.
    is_youtube = "youtube" in app_text or "youtube.com" in url_text or "youtube" in title_text
    if is_youtube:
        if _contains(title_text, STUDY_KEYWORDS):
            return False, "Study video allowed", "study video"
        # The app label itself ("YouTube - Google Chrome") is not a video title.
        video_title = title_text
        for suffix in (" - youtube", "youtube", " - google chrome", " - msedge", " - firefox", " - brave"):
            video_title = video_title.replace(suffix, "")
        if video_title.strip() and _contains(video_title, STUDY_KEYWORDS):
            return False, "Study video allowed", "study video"
        return (
            True,
            "YouTube is open for study videos only. Open a lecture or tutorial, or close it.",
            "youtube",
        )

    if _is_browser(app_text) or "google chrome" in title_text or "microsoft edge" in title_text:
        bad = _contains(title_text, ENTERTAINMENT_KEYWORDS)
        if bad:
            return True, f"This browser tab looks like entertainment ({bad}). Close it to focus.", "tab"
        blocked_app = _contains(title_text, BLACKLISTED_APPS)
        if blocked_app:
            return True, f"{blocked_app.title()} is blocked during study time.", blocked_app
        return False, "Allowed browser tab", "browser"

    blocked_app = _contains(app_text, BLACKLISTED_APPS) or _contains(title_text, BLACKLISTED_APPS)
    if blocked_app:
        return True, f"{blocked_app.title()} is blocked during study time. Close it and come back.", blocked_app

    bad = _contains(title_text, ENTERTAINMENT_KEYWORDS)
    if bad:
        return True, f"This looks like entertainment ({bad}). Close it to focus.", "entertainment"

    return False, "Study work", "allowed"


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def active_session(db: Session, user_id: str) -> ConcentrationSession | None:
    session = (
        db.query(ConcentrationSession)
        .filter(ConcentrationSession.user_id == user_id, ConcentrationSession.active.is_(True))
        .order_by(ConcentrationSession.created_at.desc())
        .first()
    )
    if session and _aware(session.ends_at) <= now_utc():
        session.active = False
        db.commit()
        return None
    return session


def session_payload(session: ConcentrationSession | None, *, extra: dict | None = None) -> dict:
    now = now_utc()
    grace = int(settings.concentration_grace_seconds)
    every = int(settings.concentration_elo_every_seconds)
    if not session:
        return {
            "active": False,
            "session": None,
            "grace_seconds": grace,
            "elo_every_seconds": every,
            **(extra or {}),
        }

    ends_at = _aware(session.ends_at)
    blocked_seconds = int(session.blocked_seconds or 0)
    in_grace = 0 < blocked_seconds <= grace
    grace_left = max(0, grace - blocked_seconds) if blocked_seconds > 0 else grace
    warning = ""
    if in_grace:
        warning = f"Come back to DayGuide! You will lose ELO in {grace_left} seconds if the blocked app stays open."
    elif blocked_seconds > grace:
        warning = f"ELO is dropping: {session.elo_deducted} ELO lost so far. Close the blocked app and return to DayGuide."

    return {
        "active": True,
        "session": {
            "id": session.id,
            "mode": session.mode,
            "started_at": _aware(session.started_at).isoformat() if session.started_at else None,
            "ends_at": ends_at.isoformat() if ends_at else None,
            "seconds_left": max(0, int((ends_at - now).total_seconds())) if ends_at else 0,
            "blocked_seconds": blocked_seconds,
            "elo_deducted": int(session.elo_deducted or 0),
            "in_grace": in_grace,
            "grace_seconds_left": grace_left,
            "warning": warning,
        },
        "grace_seconds": grace,
        "elo_every_seconds": every,
        **(extra or {}),
    }


def apply_observations(
    db: Session,
    profile: Profile,
    session: ConcentrationSession,
    observations: list[dict],
    *,
    source: str,
) -> dict:
    """Classify observations, update blocked seconds and deduct ELO when due."""
    now = now_utc()
    results = []
    blocked_seconds = 0
    blocked_reason = ""
    last_blocked = False

    for obs in observations:
        seconds = max(0, int(obs.get("seconds") or 0))
        blocked, reason, label = classify(
            str(obs.get("app") or ""),
            str(obs.get("title") or ""),
            str(obs.get("url") or ""),
            bool(obs.get("hidden")),
        )
        results.append(
            {
                "app": obs.get("app") or "",
                "title": obs.get("title") or "",
                "blocked": blocked,
                "reason": reason,
                "label": label,
                "seconds": seconds,
            }
        )
        if blocked and seconds:
            blocked_seconds += seconds
            blocked_reason = reason
            last_blocked = True

    session.last_heartbeat = now
    if source == "agent":
        session.last_agent_heartbeat = now

    session.blocked_seconds = int(session.blocked_seconds or 0) + blocked_seconds

    grace = int(settings.concentration_grace_seconds)
    every = max(1, int(settings.concentration_elo_every_seconds))
    new_elo = 0
    if session.blocked_seconds > grace:
        eligible = session.blocked_seconds - grace
        target_total = eligible // every
        already = int(session.elo_deducted or 0)
        if target_total > already:
            new_elo = target_total - already
            session.elo_deducted = target_total
            apply_rewards(
                db,
                profile,
                elo=-new_elo,
                reason=f"Concentration mode: blocked app open ({blocked_reason or 'blocked'})"[:120],
            )
    db.commit()
    db.refresh(profile)
    db.refresh(session)
    payload = session_payload(
        session,
        extra={
            "blocked_now": last_blocked,
            "blocked_reason": blocked_reason,
            "elo_deducted_now": new_elo,
            "new_elo": profile.elo,
            "results": results,
        },
    )
    return payload
