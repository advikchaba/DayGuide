"""Subscription plans, coin packs and helpers."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode

from sqlalchemy.orm import Session

from ..models import Profile

# Monthly price: 50 rupees in India, about 1 dollar elsewhere.
# Yearly price: 10 months for the price of 12 (2 months free).
PLAN_PRICES: dict[str, dict[str, tuple[int, str]]] = {
    "month": {"india": (50, "INR"), "international": (1, "USD")},
    "year": {"india": (500, "INR"), "international": (10, "USD")},
}
PLAN_DAYS = {"month": 30, "year": 365}

COIN_PACKS: list[dict] = [
    {"slug": "coins-500", "name": "Starter Pack", "coins": 500, "amount_inr": 49},
    {"slug": "coins-1500", "name": "Focus Pack", "coins": 1500, "amount_inr": 129},
    {"slug": "coins-5000", "name": "Pro Pack", "coins": 5000, "amount_inr": 399},
    {"slug": "coins-12000", "name": "Legend Pack", "coins": 12000, "amount_inr": 899},
]


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _as_aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


def subscription_until(profile: Profile) -> datetime | None:
    return _as_aware(profile.subscription_until)


def is_subscribed(profile: Profile) -> bool:
    until = subscription_until(profile)
    return bool(until and until > now_utc())


def grant_subscription(db: Session, profile: Profile, period: str) -> datetime:
    """Extend (or start) a subscription by one month or one year."""
    days = PLAN_DAYS.get(period)
    if not days:
        raise ValueError("Unknown subscription period.")
    current = subscription_until(profile)
    base = current if current and current > now_utc() else now_utc()
    until = base + timedelta(days=days)
    profile.subscription_until = until
    profile.subscription_plan = period
    db.commit()
    db.refresh(profile)
    return until


def plan_price(plan: str, region: str) -> tuple[int, str]:
    prices = PLAN_PRICES.get(plan)
    if not prices:
        raise ValueError("Unknown subscription plan.")
    return prices.get(region, prices["india"])


def find_coin_pack(slug: str) -> dict | None:
    return next((pack for pack in COIN_PACKS if pack["slug"] == slug), None)


def inr_amount(amount: int, currency: str) -> int:
    """UPI pays in rupees, so convert the small USD price to rupees."""
    if currency == "INR":
        return amount
    return max(1, round(amount * 85))


def upi_payment_link(upi_id: str, amount_inr: int, note: str) -> str | None:
    """Build a ready-to-open UPI link on the server so the app never shows the UPI ID."""
    payee = (upi_id or "").strip()
    if not payee:
        return None
    params = {
        "pa": payee,
        "pn": "DayGuide",
        "am": str(amount_inr),
        "cu": "INR",
        "tn": note[:50],
    }
    return "upi://pay?" + urlencode(params)
