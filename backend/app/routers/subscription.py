"""Subscription plans, UPI payment claims, coin packs and admin actions."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..auth import get_current_profile, is_admin_profile, profile_payload, require_admin
from ..config import settings
from ..database import get_db, select_for_update
from ..economy import apply_rewards
from ..models import CoinOrder, Profile, SubscriptionRequest
from ..schemas import (
    AdminSubscriptionGrant,
    CoinOrderIn,
    SubscriptionRequestIn,
)
from ..services.billing import (
    COIN_PACKS,
    PLAN_PRICES,
    find_coin_pack,
    grant_subscription,
    is_subscribed,
    plan_price,
    subscription_until,
)

router = APIRouter(tags=["subscription"])


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


def _request_payload(row: SubscriptionRequest, profile: Profile | None = None) -> dict:
    return {
        "id": row.id,
        "user_id": row.user_id,
        "username": profile.username if profile else None,
        "email": profile.email if profile else None,
        "plan": row.plan,
        "region": row.region,
        "method": row.method,
        "amount": row.amount,
        "currency": row.currency,
        "reference": row.reference,
        "status": row.status,
        "created_at": _iso(row.created_at),
        "reviewed_at": _iso(row.reviewed_at),
    }


def _coin_order_payload(row: CoinOrder, profile: Profile | None = None) -> dict:
    return {
        "id": row.id,
        "user_id": row.user_id,
        "username": profile.username if profile else None,
        "email": profile.email if profile else None,
        "pack_slug": row.pack_slug,
        "coins": row.coins,
        "method": row.method,
        "amount_inr": row.amount_inr,
        "reference": row.reference,
        "status": row.status,
        "created_at": _iso(row.created_at),
        "reviewed_at": _iso(row.reviewed_at),
    }


@router.get("/subscription")
def subscription_info(
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    requests = (
        db.query(SubscriptionRequest)
        .filter(SubscriptionRequest.user_id == profile.id)
        .order_by(SubscriptionRequest.created_at.desc())
        .limit(10)
        .all()
    )
    orders = (
        db.query(CoinOrder)
        .filter(CoinOrder.user_id == profile.id)
        .order_by(CoinOrder.created_at.desc())
        .limit(10)
        .all()
    )
    until = subscription_until(profile)
    return {
        "subscribed": is_subscribed(profile),
        "subscription_until": _iso(until) if is_subscribed(profile) else None,
        "subscription_plan": profile.subscription_plan if is_subscribed(profile) else None,
        "plans": {
            plan: {
                region: {"amount": amount, "currency": currency}
                for region, (amount, currency) in regions.items()
            }
            for plan, regions in PLAN_PRICES.items()
        },
        "upi_id": settings.upi_id,
        "card_available": False,
        "coin_packs": COIN_PACKS,
        "requests": [_request_payload(row, profile) for row in requests],
        "coin_orders": [_coin_order_payload(row, profile) for row in orders],
        "is_admin": is_admin_profile(profile),
    }


@router.post("/subscription/request")
def create_subscription_request(
    payload: SubscriptionRequestIn,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    if payload.method == "card":
        raise HTTPException(status_code=400, detail="Card payment is coming soon. Use UPI for now.")
    if len(payload.reference.strip()) < 4:
        raise HTTPException(status_code=400, detail="Add the UPI reference or UTR number after paying.")

    amount, currency = plan_price(payload.plan, payload.region)
    row = SubscriptionRequest(
        user_id=profile.id,
        plan=payload.plan,
        region=payload.region,
        method=payload.method,
        amount=amount,
        currency=currency,
        reference=payload.reference.strip(),
        status="pending",
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"request": _request_payload(row, profile), "message": "Payment claim sent. An admin will confirm it."}


@router.post("/coins/request")
def create_coin_order(
    payload: CoinOrderIn,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    if payload.method == "card":
        raise HTTPException(status_code=400, detail="Card payment is coming soon. Use UPI for now.")
    pack = find_coin_pack(payload.pack_slug)
    if not pack:
        raise HTTPException(status_code=404, detail="That coin pack does not exist.")
    if len(payload.reference.strip()) < 4:
        raise HTTPException(status_code=400, detail="Add the UPI reference or UTR number after paying.")

    row = CoinOrder(
        user_id=profile.id,
        pack_slug=pack["slug"],
        coins=pack["coins"],
        method=payload.method,
        amount_inr=pack["amount_inr"],
        reference=payload.reference.strip(),
        status="pending",
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"order": _coin_order_payload(row, profile), "message": "Coin order sent. An admin will confirm it."}


# --------------------------------------------------------------------------- #
# Admin
# --------------------------------------------------------------------------- #
@router.post("/admin/users/{user_id}/subscription/grant")
def admin_grant_subscription(
    user_id: str,
    payload: AdminSubscriptionGrant,
    admin: Profile = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict:
    profile = db.get(Profile, user_id)
    if not profile:
        raise HTTPException(status_code=404, detail="User not found.")
    until = grant_subscription(db, profile, payload.period)
    return {
        "granted": True,
        "user_id": user_id,
        "subscription_until": _iso(until),
        "subscription_plan": profile.subscription_plan,
        "user": profile_payload(profile),
        "granted_by": admin.email,
    }


@router.delete("/admin/users/{user_id}/subscription")
def admin_revoke_subscription(
    user_id: str,
    _admin: Profile = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict:
    profile = db.get(Profile, user_id)
    if not profile:
        raise HTTPException(status_code=404, detail="User not found.")
    profile.subscription_until = None
    profile.subscription_plan = None
    db.commit()
    return {"revoked": True, "user_id": user_id, "user": profile_payload(profile)}


@router.get("/admin/subscription-requests")
def admin_list_subscription_requests(
    status_filter: str = Query(default="pending", alias="status", pattern="^(pending|approved|rejected|all)$"),
    _admin: Profile = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict:
    query = db.query(SubscriptionRequest)
    if status_filter != "all":
        query = query.filter(SubscriptionRequest.status == status_filter)
    rows = query.order_by(SubscriptionRequest.created_at.desc()).limit(100).all()
    return {
        "count": len(rows),
        "items": [_request_payload(row, db.get(Profile, row.user_id)) for row in rows],
    }


@router.post("/admin/subscription-requests/{request_id}/approve")
def admin_approve_subscription_request(
    request_id: int,
    admin: Profile = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict:
    row = db.get(SubscriptionRequest, request_id)
    if not row:
        raise HTTPException(status_code=404, detail="Request not found.")
    if row.status != "pending":
        raise HTTPException(status_code=409, detail="This request was already handled.")
    profile = db.get(Profile, row.user_id)
    if not profile:
        raise HTTPException(status_code=404, detail="User not found.")
    until = grant_subscription(db, profile, row.plan)
    row.status = "approved"
    row.reviewed_at = datetime.now(timezone.utc)
    row.reviewed_by = admin.email
    db.commit()
    return {
        "approved": True,
        "request": _request_payload(row, profile),
        "subscription_until": _iso(until),
    }


@router.post("/admin/subscription-requests/{request_id}/reject")
def admin_reject_subscription_request(
    request_id: int,
    admin: Profile = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict:
    row = db.get(SubscriptionRequest, request_id)
    if not row:
        raise HTTPException(status_code=404, detail="Request not found.")
    if row.status != "pending":
        raise HTTPException(status_code=409, detail="This request was already handled.")
    row.status = "rejected"
    row.reviewed_at = datetime.now(timezone.utc)
    row.reviewed_by = admin.email
    db.commit()
    return {"rejected": True, "request": _request_payload(row, db.get(Profile, row.user_id))}


@router.get("/admin/coin-orders")
def admin_list_coin_orders(
    status_filter: str = Query(default="pending", alias="status", pattern="^(pending|approved|rejected|all)$"),
    _admin: Profile = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict:
    query = db.query(CoinOrder)
    if status_filter != "all":
        query = query.filter(CoinOrder.status == status_filter)
    rows = query.order_by(CoinOrder.created_at.desc()).limit(100).all()
    return {
        "count": len(rows),
        "items": [_coin_order_payload(row, db.get(Profile, row.user_id)) for row in rows],
    }


@router.post("/admin/coin-orders/{order_id}/approve")
def admin_approve_coin_order(
    order_id: int,
    admin: Profile = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict:
    row = db.get(CoinOrder, order_id)
    if not row:
        raise HTTPException(status_code=404, detail="Order not found.")
    if row.status != "pending":
        raise HTTPException(status_code=409, detail="This order was already handled.")
    profile = select_for_update(db.query(Profile).filter(Profile.id == row.user_id), db).one_or_none()
    if not profile:
        raise HTTPException(status_code=404, detail="User not found.")
    apply_rewards(
        db,
        profile,
        coins=row.coins,
        reason=f"Coin pack purchase ({row.pack_slug}) confirmed by {admin.email}"[:120],
    )
    row.status = "approved"
    row.reviewed_at = datetime.now(timezone.utc)
    row.reviewed_by = admin.email
    db.commit()
    db.refresh(profile)
    return {
        "approved": True,
        "order": _coin_order_payload(row, profile),
        "coins": profile.coins,
    }


@router.post("/admin/coin-orders/{order_id}/reject")
def admin_reject_coin_order(
    order_id: int,
    admin: Profile = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict:
    row = db.get(CoinOrder, order_id)
    if not row:
        raise HTTPException(status_code=404, detail="Order not found.")
    if row.status != "pending":
        raise HTTPException(status_code=409, detail="This order was already handled.")
    row.status = "rejected"
    row.reviewed_at = datetime.now(timezone.utc)
    row.reviewed_by = admin.email
    db.commit()
    return {"rejected": True, "order": _coin_order_payload(row, db.get(Profile, row.user_id))}
