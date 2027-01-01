"""Subscription plans, UPI payment claims, coin packs and admin actions."""

from __future__ import annotations

import re
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..auth import get_current_profile, is_admin_profile, profile_payload, require_admin
from ..config import settings
from ..database import get_db, select_for_update
from ..economy import apply_rewards
from ..models import CoinOrder, Profile, SubscriptionRequest
from ..schemas import (
    AdminReviewReject,
    AdminSubscriptionGrant,
    CoinOrderIn,
    SubscriptionRequestIn,
)
from ..services.billing import (
    COIN_PACKS,
    PLAN_PRICES,
    find_coin_pack,
    grant_subscription,
    inr_amount,
    is_subscribed,
    plan_price,
    subscription_until,
    upi_payment_link,
)

router = APIRouter(tags=["subscription"])

REFERENCE_PATTERN = re.compile(r"^[A-Z0-9-]{6,30}$")
REFERENCE_IN_USE_STATUSES = ("pending", "approved")
DEFAULT_REJECT_NOTE = "The payment could not be matched with the bank statement."


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


def _normalize_reference(value: str) -> str:
    reference = re.sub(r"\s+", "", value or "").upper()
    if not REFERENCE_PATTERN.match(reference):
        raise HTTPException(
            status_code=400,
            detail="Enter the UPI reference / UTR number from your payment app (6 to 30 letters or digits).",
        )
    return reference


def _reference_in_use(db: Session, reference: str) -> bool:
    """A single UPI payment cannot pay for two claims. Rejected or cancelled references can be reused."""
    sub = (
        db.query(SubscriptionRequest.id)
        .filter(
            func.upper(SubscriptionRequest.reference) == reference,
            SubscriptionRequest.status.in_(REFERENCE_IN_USE_STATUSES),
        )
        .first()
    )
    if sub:
        return True
    coin = (
        db.query(CoinOrder.id)
        .filter(
            func.upper(CoinOrder.reference) == reference,
            CoinOrder.status.in_(REFERENCE_IN_USE_STATUSES),
        )
        .first()
    )
    return coin is not None


def _has_pending(db: Session, model: type[SubscriptionRequest] | type[CoinOrder], user_id: str) -> bool:
    return (
        db.query(model.id)
        .filter(model.user_id == user_id, model.status == "pending")
        .first()
        is not None
    )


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
        "review_note": row.review_note,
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
        "review_note": row.review_note,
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
    upi_id = settings.upi_id.strip()
    payment_links = {
        plan: {
            region: upi_payment_link(
                upi_id,
                inr_amount(amount, currency),
                f"DayGuide Plus {plan} plan",
            )
            for region, (amount, currency) in regions.items()
        }
        for plan, regions in PLAN_PRICES.items()
    }
    coin_links = {
        pack["slug"]: upi_payment_link(
            upi_id,
            pack["amount_inr"],
            f"DayGuide {pack['coins']} coins",
        )
        for pack in COIN_PACKS
    }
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
        "upi_configured": bool(upi_id),
        "payment_links": payment_links,
        "coin_links": coin_links,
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
    if _has_pending(db, SubscriptionRequest, profile.id):
        raise HTTPException(
            status_code=409,
            detail="You already have a subscription claim waiting for review. Check its status or cancel it first.",
        )
    reference = _normalize_reference(payload.reference)
    if _reference_in_use(db, reference):
        raise HTTPException(
            status_code=409,
            detail="This UPI reference is already used for another claim. Use the UTR of this payment.",
        )

    amount, currency = plan_price(payload.plan, payload.region)
    row = SubscriptionRequest(
        user_id=profile.id,
        plan=payload.plan,
        region=payload.region,
        method=payload.method,
        amount=amount,
        currency=currency,
        reference=reference,
        status="pending",
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return {
        "request": _request_payload(row, profile),
        "message": "Payment claim sent. An admin will check the UTR against the bank statement. The result will show on this page.",
    }


@router.delete("/subscription/requests/{request_id}")
def cancel_subscription_request(
    request_id: int,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    row = select_for_update(
        db.query(SubscriptionRequest).filter(
            SubscriptionRequest.id == request_id,
            SubscriptionRequest.user_id == profile.id,
        ),
        db,
    ).one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Claim not found.")
    if row.status != "pending":
        raise HTTPException(status_code=409, detail="Only a pending claim can be cancelled.")
    row.status = "cancelled"
    row.reviewed_at = datetime.now(timezone.utc)
    row.reviewed_by = "user"
    row.review_note = "Cancelled by user."
    db.commit()
    db.refresh(row)
    return {"cancelled": True, "request": _request_payload(row, profile)}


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
    if _has_pending(db, CoinOrder, profile.id):
        raise HTTPException(
            status_code=409,
            detail="You already have a coin order waiting for review. Check its status or cancel it first.",
        )
    reference = _normalize_reference(payload.reference)
    if _reference_in_use(db, reference):
        raise HTTPException(
            status_code=409,
            detail="This UPI reference is already used for another claim. Use the UTR of this payment.",
        )

    row = CoinOrder(
        user_id=profile.id,
        pack_slug=pack["slug"],
        coins=pack["coins"],
        method=payload.method,
        amount_inr=pack["amount_inr"],
        reference=reference,
        status="pending",
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return {
        "order": _coin_order_payload(row, profile),
        "message": "Coin order sent. An admin will check the UTR against the bank statement. The result will show on this page.",
    }


@router.delete("/coins/orders/{order_id}")
def cancel_coin_order(
    order_id: int,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    row = select_for_update(
        db.query(CoinOrder).filter(
            CoinOrder.id == order_id,
            CoinOrder.user_id == profile.id,
        ),
        db,
    ).one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Order not found.")
    if row.status != "pending":
        raise HTTPException(status_code=409, detail="Only a pending order can be cancelled.")
    row.status = "cancelled"
    row.reviewed_at = datetime.now(timezone.utc)
    row.reviewed_by = "user"
    row.review_note = "Cancelled by user."
    db.commit()
    db.refresh(row)
    return {"cancelled": True, "order": _coin_order_payload(row, profile)}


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
    status_filter: str = Query(
        default="pending",
        alias="status",
        pattern="^(pending|approved|rejected|cancelled|all)$",
    ),
    _admin: Profile = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict:
    query = db.query(SubscriptionRequest)
    if status_filter != "all":
        query = query.filter(SubscriptionRequest.status == status_filter)
    order = (
        SubscriptionRequest.created_at.asc()
        if status_filter == "pending"
        else SubscriptionRequest.created_at.desc()
    )
    rows = query.order_by(order).limit(100).all()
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
    row = select_for_update(
        db.query(SubscriptionRequest).filter(SubscriptionRequest.id == request_id),
        db,
    ).one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Request not found.")
    if row.status != "pending":
        raise HTTPException(status_code=409, detail="This request was already handled.")
    profile = select_for_update(
        db.query(Profile).filter(Profile.id == row.user_id),
        db,
    ).one_or_none()
    if not profile:
        raise HTTPException(status_code=404, detail="User not found.")
    row.status = "approved"
    row.reviewed_at = datetime.now(timezone.utc)
    row.reviewed_by = admin.email
    row.review_note = None
    # grant_subscription commits the plan change together with the reviewed claim.
    until = grant_subscription(db, profile, row.plan)
    db.refresh(row)
    return {
        "approved": True,
        "request": _request_payload(row, profile),
        "subscription_until": _iso(until),
    }


@router.post("/admin/subscription-requests/{request_id}/reject")
def admin_reject_subscription_request(
    request_id: int,
    payload: AdminReviewReject | None = None,
    admin: Profile = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict:
    row = select_for_update(
        db.query(SubscriptionRequest).filter(SubscriptionRequest.id == request_id),
        db,
    ).one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Request not found.")
    if row.status != "pending":
        raise HTTPException(status_code=409, detail="This request was already handled.")
    note = ((payload.note if payload else "") or "").strip()
    row.status = "rejected"
    row.reviewed_at = datetime.now(timezone.utc)
    row.reviewed_by = admin.email
    row.review_note = note[:300] or DEFAULT_REJECT_NOTE
    db.commit()
    db.refresh(row)
    return {"rejected": True, "request": _request_payload(row, db.get(Profile, row.user_id))}


@router.get("/admin/coin-orders")
def admin_list_coin_orders(
    status_filter: str = Query(
        default="pending",
        alias="status",
        pattern="^(pending|approved|rejected|cancelled|all)$",
    ),
    _admin: Profile = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict:
    query = db.query(CoinOrder)
    if status_filter != "all":
        query = query.filter(CoinOrder.status == status_filter)
    order = CoinOrder.created_at.asc() if status_filter == "pending" else CoinOrder.created_at.desc()
    rows = query.order_by(order).limit(100).all()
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
    row = select_for_update(
        db.query(CoinOrder).filter(CoinOrder.id == order_id),
        db,
    ).one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Order not found.")
    if row.status != "pending":
        raise HTTPException(status_code=409, detail="This order was already handled.")
    profile = select_for_update(
        db.query(Profile).filter(Profile.id == row.user_id),
        db,
    ).one_or_none()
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
    row.review_note = None
    db.commit()
    db.refresh(row)
    db.refresh(profile)
    return {
        "approved": True,
        "order": _coin_order_payload(row, profile),
        "coins": profile.coins,
    }


@router.post("/admin/coin-orders/{order_id}/reject")
def admin_reject_coin_order(
    order_id: int,
    payload: AdminReviewReject | None = None,
    admin: Profile = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict:
    row = select_for_update(
        db.query(CoinOrder).filter(CoinOrder.id == order_id),
        db,
    ).one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Order not found.")
    if row.status != "pending":
        raise HTTPException(status_code=409, detail="This order was already handled.")
    note = ((payload.note if payload else "") or "").strip()
    row.status = "rejected"
    row.reviewed_at = datetime.now(timezone.utc)
    row.reviewed_by = admin.email
    row.review_note = note[:300] or DEFAULT_REJECT_NOTE
    db.commit()
    db.refresh(row)
    return {"rejected": True, "order": _coin_order_payload(row, db.get(Profile, row.user_id))}
