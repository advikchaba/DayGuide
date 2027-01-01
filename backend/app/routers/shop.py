"""Shop: browse cosmetics, buy them with coins, equip what you own."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..auth import get_current_profile, profile_payload
from ..catalog import DEFAULT_BY_KIND, KIND_COLUMNS, RETIRED_THEME_SLUGS
from ..database import get_db, select_for_update
from ..economy import apply_rewards
from ..models import Profile, Purchase, ShopItem
from ..schemas import ProfileOut, ShopOut

router = APIRouter(prefix="/shop", tags=["shop"])

SHOP_KINDS = ("theme", "animation", "logo", "notification")


def _visible_query(db: Session, kind: str | None = None):
    query = db.query(ShopItem).filter(ShopItem.kind.in_(SHOP_KINDS))
    if kind:
        query = query.filter(ShopItem.kind == kind)
    if kind in (None, "theme"):
        query = query.filter(ShopItem.slug.notin_(RETIRED_THEME_SLUGS))
    return query


def shop_payload(db: Session, profile: Profile) -> dict:
    """Build the shop listing for one user (ownership + equipped flags)."""
    items = (
        _visible_query(db)
        .order_by(ShopItem.kind.asc(), ShopItem.sort_order.asc(), ShopItem.price.asc())
        .all()
    )

    owned = {purchase.item_slug for purchase in profile.purchases}
    payload = []
    for item in items:
        column = KIND_COLUMNS.get(item.kind, "theme_slug")
        equipped = getattr(profile, column, None) == item.slug
        payload.append(
            {
                "slug": item.slug,
                "name": item.name,
                "kind": item.kind,
                "description": item.description,
                "price": item.price,
                "rarity": item.rarity,
                "is_free": item.is_free,
                "meta": item.meta or {},
                "owned": item.is_free or item.slug in owned,
                "equipped": equipped,
            }
        )

    return {"items": payload, "coins": profile.coins}


@router.get("", response_model=ShopOut)
def list_shop(
    kind: str | None = Query(default=None),
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    payload = shop_payload(db, profile)
    if kind:
        payload["items"] = [item for item in payload["items"] if item["kind"] == kind]
    return payload


def _get_item(db: Session, slug: str, kind: str | None = None) -> ShopItem:
    item = db.get(ShopItem, slug)
    if not item or item.kind not in SHOP_KINDS:
        raise HTTPException(status_code=404, detail="That item is not in the shop.")
    if kind and item.kind != kind:
        raise HTTPException(status_code=404, detail="That item is not in the shop.")
    if item.kind == "theme" and slug in RETIRED_THEME_SLUGS:
        raise HTTPException(status_code=404, detail="That item is not in the shop.")
    return item


@router.post("/{slug}/buy", response_model=ShopOut)
def buy_item(
    slug: str,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    item = _get_item(db, slug)
    if item.is_free or any(purchase.item_slug == slug for purchase in profile.purchases):
        raise HTTPException(status_code=400, detail="You already own this item.")

    # Lock the wallet row so two taps cannot overspend the same coins.
    locked = select_for_update(db.query(Profile).filter(Profile.id == profile.id), db).one()
    if locked.coins < item.price:
        raise HTTPException(
            status_code=400,
            detail=f"You need {item.price - locked.coins} more coins to unlock {item.name}.",
        )

    apply_rewards(db, locked, coins=-item.price, reason=f"Unlocked {item.name}")
    db.add(Purchase(user_id=locked.id, item_slug=slug, price_paid=item.price))

    # Bought cosmetics are equipped straight away.
    column = KIND_COLUMNS.get(item.kind, "theme_slug")
    setattr(locked, column, slug)

    db.commit()
    db.refresh(locked)
    return shop_payload(db, locked)


@router.post("/{slug}/equip", response_model=ProfileOut)
def equip_item(
    slug: str,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    """Equip an owned (or free) cosmetic and return the updated profile."""
    item = _get_item(db, slug)

    owned = item.is_free or any(purchase.item_slug == slug for purchase in profile.purchases)
    if not owned:
        raise HTTPException(status_code=403, detail="You do not own this item yet.")

    column = KIND_COLUMNS.get(item.kind, "theme_slug")
    setattr(profile, column, slug)
    if item.kind == "theme":
        pass
    elif item.kind == "animation":
        profile.animation_slug = slug
    elif item.kind == "logo":
        profile.logo_slug = slug
    elif item.kind == "notification":
        profile.notification_slug = slug

    db.commit()
    db.refresh(profile)
    return profile_payload(profile)


@router.post("/{slug}/unequip", response_model=ProfileOut)
def unequip_item(
    slug: str,
    profile: Profile = Depends(get_current_profile),
    db: Session = Depends(get_db),
) -> dict:
    """Return a cosmetic slot to its free default."""
    item = _get_item(db, slug)
    column = KIND_COLUMNS.get(item.kind, "theme_slug")
    default_slug = DEFAULT_BY_KIND.get(item.kind, "dark")
    if getattr(profile, column, None) == slug:
        setattr(profile, column, default_slug)
        db.commit()
        db.refresh(profile)
    return profile_payload(profile)
