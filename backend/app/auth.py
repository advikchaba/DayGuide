"""Authentication: turn a bearer token into a `Profile`.

Two token sources are supported, both resulting in the same dependency:

* **Supabase** - production. Tokens are verified locally with the project JWT
  secret when it is configured, otherwise against the Supabase Auth server.
* **Dev tokens** - local development without Supabase. Issued by
  ``/api/auth/dev/*`` and signed with ``DEV_JWT_SECRET``.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass

import httpx
import jwt
from fastapi import Depends, Header, HTTPException, status
from sqlalchemy.orm import Session

from .catalog import DEFAULT_AVATAR, DEFAULT_THEME
from .config import settings
from .database import get_db
from .economy import AVATAR_CHANGE_COST, STARTING_COINS, rank_for
from .models import DeletedAccount, Profile
from .security import decode_dev_token, new_user_id
from .services.billing import is_subscribed, subscription_until
from .services.storage import public_url

logger = logging.getLogger("dayguide.auth")


class AuthError(HTTPException):
    def __init__(self, detail: str = "Not authenticated") -> None:
        super().__init__(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=detail,
            headers={"WWW-Authenticate": "Bearer"},
        )


@dataclass
class Identity:
    user_id: str
    email: str
    provider: str
    is_admin: bool = False


def _admin_claim(payload: dict) -> bool:
    """Read the server-controlled admin role from a Supabase token.

    ``app_metadata`` is writable only with the service-role key, unlike
    ``user_metadata`` which the signed-in user can edit themselves.
    """
    app_metadata = payload.get("app_metadata") or {}
    if not isinstance(app_metadata, dict):
        return False
    role = str(app_metadata.get("role") or "").strip().lower()
    return role in {"admin", "administrator"} or app_metadata.get("is_admin") is True


# --------------------------------------------------------------------------- #
# Token verification
# --------------------------------------------------------------------------- #
def _verify_with_secret(token: str) -> dict | None:
    if not settings.supabase_jwt_secret:
        return None
    try:
        return jwt.decode(
            token,
            settings.supabase_jwt_secret,
            algorithms=["HS256", "HS384", "HS512"],
            audience=settings.supabase_jwt_audience,
            options={"verify_aud": True},
        )
    except jwt.PyJWTError as exc:
        logger.debug("Local JWT verification failed: %s", exc)
        return None


def _verify_with_gotrue(token: str) -> dict | None:
    """Fallback for projects using asymmetric signing keys (ES256/RS256)."""
    if not settings.supabase_configured:
        return None
    try:
        response = httpx.get(
            f"{settings.supabase_url.rstrip('/')}/auth/v1/user",
            headers={
                "Authorization": f"Bearer {token}",
                "apikey": settings.supabase_public_key,
            },
            timeout=8.0,
        )
    except httpx.HTTPError as exc:
        logger.warning("Supabase auth request failed: %s", exc)
        return None

    if response.status_code != 200:
        return None
    payload = response.json()
    return {
        "sub": payload.get("id"),
        "email": payload.get("email"),
        "app_metadata": payload.get("app_metadata") or {},
    }


def resolve_identity(token: str) -> Identity:
    if settings.dev_auth_enabled:
        payload = decode_dev_token(token)
        if payload:
            return Identity(
                user_id=payload["sub"],
                email=payload.get("email", ""),
                provider="dev",
            )

    payload = _verify_with_secret(token) or _verify_with_gotrue(token)
    if not payload or not payload.get("sub"):
        raise AuthError("Invalid or expired session. Please sign in again.")

    return Identity(
        user_id=payload["sub"],
        email=payload.get("email") or "",
        provider="supabase",
        is_admin=_admin_claim(payload),
    )


# --------------------------------------------------------------------------- #
# Profile provisioning
# --------------------------------------------------------------------------- #
def provision_profile(db: Session, identity: Identity) -> Profile:
    """Return the profile for an identity, creating it on first login."""
    if db.get(DeletedAccount, identity.user_id):
        raise AuthError("This account has been deleted. Create a new account to continue.")

    profile = db.get(Profile, identity.user_id)
    if profile:
        if identity.email and profile.email != identity.email:
            profile.email = identity.email
            db.commit()
        return profile

    # A new auth user with no profile yet: bootstrap the account. They start
    # with no routine - building one is the first thing the app asks them to do.
    profile = Profile(
        id=identity.user_id,
        # Supabase identities normally carry an email; this fallback is only for
        # providers that do not expose one.
        email=identity.email or f"{identity.user_id}@dayguide.local",
        coins=STARTING_COINS,
        elo=100,
        avatar_slug=DEFAULT_AVATAR,
        theme_slug=DEFAULT_THEME,
    )
    db.add(profile)
    db.commit()
    db.refresh(profile)
    logger.info("Provisioned new profile %s", profile.id)
    return profile


def create_local_user(db: Session, email: str, password_hash: str) -> Profile:
    """Create a fully local (dev-auth) user row with no starter routine."""
    profile = Profile(
        id=new_user_id(),
        email=email.lower(),
        password_hash=password_hash,
        coins=STARTING_COINS,
        elo=100,
        avatar_slug=DEFAULT_AVATAR,
        theme_slug=DEFAULT_THEME,
    )
    db.add(profile)
    db.commit()
    db.refresh(profile)
    return profile


# --------------------------------------------------------------------------- #
# FastAPI dependencies
# --------------------------------------------------------------------------- #
def _extract_token(authorization: str | None) -> str:
    if not authorization:
        raise AuthError("Missing Authorization header")
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise AuthError("Authorization header must be `Bearer <token>`")
    return token.strip()


def get_current_profile(
    authorization: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> Profile:
    identity = resolve_identity(_extract_token(authorization))
    profile = provision_profile(db, identity)
    # Keep the verified token claim on the request's profile instance. This is
    # deliberately not a mutable profile column: revoking the Supabase role
    # takes effect on the next request/token refresh.
    setattr(profile, "_admin_claim", identity.is_admin)
    return profile


def get_current_user_id(profile: Profile = Depends(get_current_profile)) -> str:
    return profile.id


def is_admin_profile(profile: Profile) -> bool:
    if getattr(profile, "_admin_claim", False):
        return True
    admins = settings.admin_email_set
    return bool(admins and (profile.email or "").lower() in admins)


def require_admin(profile: Profile = Depends(get_current_profile)) -> Profile:
    if not is_admin_profile(profile):
        raise HTTPException(status_code=403, detail="Admin access required")
    return profile


def _rank_payload(elo: int) -> dict:
    rank = rank_for(elo)
    return {
        "name": rank.name,
        "min_elo": rank.min_elo,
        "max_elo": rank.max_elo,
        "color": rank.color,
        "progress": rank.progress,
        "elo_to_next": rank.elo_to_next,
    }


def profile_payload(profile: Profile) -> dict:
    """Canonical profile representation returned by the API."""
    routine_elo = profile.elo
    duel_elo = int(getattr(profile, "duel_elo", None) or 100)
    until = subscription_until(profile)
    return {
        "id": profile.id,
        "email": profile.email,
        "is_admin": is_admin_profile(profile),
        "username": profile.username,
        "username_changes": profile.username_changes,
        "username_change_cost": 400,
        "coins": profile.coins,
        # Daily routine ladder
        "elo": routine_elo,
        "routine_elo": routine_elo,
        "rank": _rank_payload(routine_elo),
        "routine_rank": _rank_payload(routine_elo),
        # Duel ladder
        "duel_elo": duel_elo,
        "duel_rank": _rank_payload(duel_elo),
        "avatar_slug": profile.avatar_slug,
        "avatar_url": public_url(profile.avatar_path) if profile.avatar_path else None,
        "avatar_change_cost": AVATAR_CHANGE_COST,
        "theme_slug": profile.theme_slug,
        "animation_slug": getattr(profile, "animation_slug", None) or "anim-none",
        "logo_slug": getattr(profile, "logo_slug", None) or "logo-classic",
        "notification_slug": getattr(profile, "notification_slug", None) or "notif-default",
        "is_subscribed": is_subscribed(profile),
        "subscription_until": until.isoformat() if until and is_subscribed(profile) else None,
        "subscription_plan": profile.subscription_plan if is_subscribed(profile) else None,
        "streak": profile.streak,
        "best_streak": profile.best_streak,
        "routines_completed": profile.routines_completed,
        "tasks_completed": profile.tasks_completed,
        "matches_won": profile.matches_won,
        "matches_played": profile.matches_played,
        "last_perfect_on": profile.last_perfect_on.isoformat() if profile.last_perfect_on else None,
        "created_at": profile.created_at.isoformat(),
    }
