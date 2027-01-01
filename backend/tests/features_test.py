"""Checks for the new features: normal-mode photo proof (WIP without a key),
two ladders, subscription + admin grants, coin orders, concentration mode and
the expanded shop.

Usage:
    python tests/features_test.py
"""

from __future__ import annotations

import os
import sys
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

DB_PATH = ROOT / "test_features_routinery.db"
if DB_PATH.exists():
    DB_PATH.unlink()

ADMIN_EMAIL = f"admin-{uuid.uuid4().hex[:8]}@dayguide.dev"

os.environ.update(
    DATABASE_URL=f"sqlite:///{DB_PATH.as_posix()}",
    ENVIRONMENT="test",
    DEV_AUTH="true",
    SEED_DEMO_PLAYERS="false",
    ADMIN_EMAILS=ADMIN_EMAIL,
    SUPABASE_URL="",
    SUPABASE_ANON_KEY="",
    SUPABASE_PUBLISHABLE_KEY="",
    SUPABASE_SERVICE_ROLE_KEY="",
    SUPABASE_SECRET_KEY="",
    SUPABASE_STORAGE_BUCKET="",
    UPLOAD_DIR=str(Path(tempfile.gettempdir()) / f"routinery-features-{uuid.uuid4().hex[:8]}"),
    VISION_PROVIDER="openrouter",
    OPENROUTER_API_KEY="",
    AUTO_APPROVE_PROOFS="true",
    UPI_ID="test@upi",
)

from fastapi.testclient import TestClient  # noqa: E402

from app.config import settings  # noqa: E402

settings.supabase_url = ""
settings.supabase_anon_key = ""
settings.supabase_publishable_key = ""
settings.admin_emails = ADMIN_EMAIL
settings.upload_dir = os.environ["UPLOAD_DIR"]
settings.vision_provider = "openrouter"
settings.openrouter_api_key = ""
settings.vision_api_key = ""
settings.auto_approve_proofs = True
settings.upi_id = "test@upi"

from app.main import app  # noqa: E402

PASSED: list[str] = []
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 4000


def check(label: str, condition: bool, detail: object = "") -> None:
    if not condition:
        raise AssertionError(f"FAILED: {label} -> {detail}")
    PASSED.append(label)
    print(f"  ok  {label}")


def signup(client: TestClient, email: str, username: str | None = None) -> dict:
    response = client.post(
        "/api/auth/dev/signup",
        json={"email": email, "password": "sup3rsecret!", "username": username},
    )
    assert response.status_code == 201, response.text
    return response.json()


def auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def main() -> None:
    tag = uuid.uuid4().hex[:6]
    with TestClient(app) as client:
        user = signup(client, f"feat-{tag}@test.dev", f"feat{tag}")
        h = auth(user["access_token"])
        admin = signup(client, ADMIN_EMAIL, f"admin{tag}")
        ah = auth(admin["access_token"])
        user_id = user["profile"]["id"]

        print("\n== two game mode ranks ==")
        me = client.get("/api/me", headers=h).json()
        check("profile has both ladders", me["routine_elo"] == 100 and me["duel_elo"] == 100, me)
        check("profile has both rank objects", me["routine_rank"]["name"] == "Copper" and me["duel_rank"]["name"] == "Copper", me)
        check("profile has new cosmetic slots", me["animation_slug"] == "anim-none" and me["logo_slug"] == "logo-classic" and me["notification_slug"] == "notif-default", me)
        check("profile starts without subscription", me["is_subscribed"] is False, me)
        board = client.get("/api/leaderboard?metric=duel_elo", headers=h)
        check("duel ladder metric works", board.status_code == 200 and "duel_elo" in board.json()["entries"][0], board.text)

        print("\n== shop expansion ==")
        shop = client.get("/api/shop", headers=h).json()
        kinds = {item["kind"] for item in shop["items"]}
        check("shop has all four kinds", kinds == {"theme", "animation", "logo", "notification"}, kinds)
        anim = next(item for item in shop["items"] if item["slug"] == "anim-glow")
        check("animation item exists with price", anim["price"] > 0 and not anim["owned"], anim)
        poor = client.post("/api/shop/anim-glow/buy", headers=h)
        check("cannot buy cosmetics without coins", poor.status_code == 400, poor.text)
        client.post("/api/auth/dev/grant", json={"coins": 20_000}, headers=h)
        bought = client.post("/api/shop/anim-glow/buy", headers=h)
        check("buy animation works", bought.status_code == 200, bought.text)
        me = client.get("/api/me", headers=h).json()
        check("bought animation auto-equips", me["animation_slug"] == "anim-glow", me["animation_slug"])
        logo = client.post("/api/shop/logo-ocean/buy", headers=h)
        check("buy logo works", logo.status_code == 200, logo.text)
        notif = client.post("/api/shop/notif-chime/buy", headers=h)
        check("buy reminder style works", notif.status_code == 200, notif.text)
        me = client.get("/api/me", headers=h).json()
        check("logo and reminder style equip", me["logo_slug"] == "logo-ocean" and me["notification_slug"] == "notif-chime", me)
        unequip = client.post("/api/shop/logo-ocean/unequip", headers=h)
        check("unequip returns to default", unequip.status_code == 200 and unequip.json()["logo_slug"] == "logo-classic", unequip.text)

        print("\n== normal mode photo proof ==")
        routine = client.post(
            "/api/routines",
            headers=h,
            json={"name": "Study", "tasks": [{"title": "Read one chapter", "scheduled_time": "09:00"}]},
        ).json()
        task_id = routine["tasks"][0]["id"]
        wip = client.post(
            f"/api/tasks/{task_id}/proof",
            headers=h,
            files={"file": ("notes.png", PNG, "image/png")},
            data={"local_time": "09:00"},
        )
        check("photo proof endpoint works in normal mode", wip.status_code == 200, wip.text)
        wip_payload = wip.json()
        check("without an OpenRouter key the check is work in progress", wip_payload["status"] == "pending" and wip_payload["work_in_progress"] is True, wip_payload)
        check("WIP reason is clear", "work in progress" in wip_payload["reason"].lower(), wip_payload)
        check("WIP photo does not tick the task", wip_payload["routine"]["tasks"][0]["completed_today"] is False, wip_payload["routine"])
        check("WIP photo pays no ELO", wip_payload["elo_awarded"] == 0, wip_payload)
        manual = client.post(
            f"/api/tasks/{task_id}/complete",
            headers=h,
            json={"local_time": "09:00", "local_date": datetime.now(timezone.utc).date().isoformat()},
        )
        check("manual tick still works without the AI checker", manual.status_code == 200, manual.text)

        # Clear today's only-routine lock so a second routine can be tested.
        today = datetime.now(timezone.utc).date().isoformat()
        client.delete(f"/api/tasks/{task_id}/complete?local_date={today}", headers=h)

        # With a working verifier (mock), normal mode proof ticks + pays +50 ELO.
        settings.vision_provider = "mock"
        routine2 = client.post(
            "/api/routines",
            headers=h,
            json={"name": "Chores", "tasks": [{"title": "Make the bed", "scheduled_time": "10:00"}]},
        ).json()
        task2 = routine2["tasks"][0]["id"]
        elo_before = client.get("/api/me", headers=h).json()["routine_elo"]
        approved = client.post(
            f"/api/tasks/{task2}/proof",
            headers=h,
            files={"file": ("bed.png", PNG, "image/png")},
            data={"local_time": "10:00"},
        )
        check("normal proof accepted when verifier works", approved.status_code == 200 and approved.json()["approved"], approved.text)
        approved_payload = approved.json()
        check("normal proof pays +50 ELO bonus", approved_payload["elo_awarded"] == 50, approved_payload)
        check("normal proof ticks the task", approved_payload["routine"]["tasks"][0]["completed_today"] is True, approved_payload["routine"])
        elo_after = client.get("/api/me", headers=h).json()["routine_elo"]
        check("routine ELO increased", elo_after == elo_before + 50 + 50, (elo_before, elo_after))
        settings.vision_provider = "openrouter"
        settings.openrouter_api_key = ""

        print("\n== subscription ==")
        sub = client.get("/api/subscription", headers=h).json()
        check("subscription API hides the raw UPI id", "upi_id" not in sub and "test@upi" not in str(sub), sub)
        check("UPI payment links are built on the server", sub["upi_configured"] is True and sub["payment_links"]["month"]["india"].startswith("upi://pay?") and "am=50" in sub["payment_links"]["month"]["india"], sub.get("payment_links"))
        check("coin UPI links are built on the server", sub["coin_links"]["coins-500"].startswith("upi://pay?") and "am=49" in sub["coin_links"]["coins-500"], sub.get("coin_links"))
        heatmap = client.get("/api/reports/heatmap", headers=h)
        check("heatmap returns a 12 month grid of days", heatmap.status_code == 200 and len(heatmap.json()["days"]) >= 330, heatmap.text[:200])
        check("heatmap has activity data and a total", "summary" in heatmap.json() and "tasks" in heatmap.json()["summary"], heatmap.text[:200])
        check("India monthly plan is 50 INR", sub["plans"]["month"]["india"] == {"amount": 50, "currency": "INR"}, sub["plans"])
        check("USA monthly plan is 1 USD", sub["plans"]["month"]["international"] == {"amount": 1, "currency": "USD"}, sub["plans"])
        check("card payment is marked coming soon", sub["card_available"] is False, sub)
        card = client.post(
            "/api/subscription/request",
            headers=h,
            json={"plan": "month", "region": "india", "method": "card", "reference": "ABCD1234"},
        )
        check("card payment request is refused as coming soon", card.status_code == 400 and "coming soon" in card.text.lower(), card.text)
        no_ref = client.post(
            "/api/subscription/request",
            headers=h,
            json={"plan": "month", "region": "india", "method": "upi", "reference": ""},
        )
        check("UPI claim needs a reference", no_ref.status_code == 400, no_ref.text)
        short_ref = client.post(
            "/api/subscription/request",
            headers=h,
            json={"plan": "month", "region": "india", "method": "upi", "reference": "12ab"},
        )
        check("short or invalid reference is refused", short_ref.status_code == 400, short_ref.text)
        claim = client.post(
            "/api/subscription/request",
            headers=h,
            json={"plan": "month", "region": "india", "method": "upi", "reference": "utr-123456"},
        )
        check("UPI claim is created", claim.status_code == 200 and claim.json()["request"]["status"] == "pending", claim.text)
        check("reference is saved in clean upper case", claim.json()["request"]["reference"] == "UTR-123456", claim.json())
        request_id = claim.json()["request"]["id"]
        second_pending = client.post(
            "/api/subscription/request",
            headers=h,
            json={"plan": "month", "region": "india", "method": "upi", "reference": "UTR-999999"},
        )
        check("second pending subscription claim is blocked", second_pending.status_code == 409, second_pending.text)
        same_ref_coin = client.post(
            "/api/coins/request",
            headers=h,
            json={"pack_slug": "coins-500", "method": "upi", "reference": "UTR-123456"},
        )
        check("one UTR cannot pay for a different claim", same_ref_coin.status_code == 409, same_ref_coin.text)
        pending = client.get("/api/admin/subscription-requests", headers=ah).json()
        check("admin sees pending claim oldest first", pending["items"] and pending["items"][0]["id"] == request_id, pending)
        reject = client.post(
            f"/api/admin/subscription-requests/{request_id}/reject",
            headers=ah,
            json={"note": "UTR not found in the bank statement."},
        )
        check("admin rejects with a reason", reject.status_code == 200 and reject.json()["request"]["status"] == "rejected", reject.text)
        history = client.get("/api/subscription", headers=h).json()
        rejected_row = next(row for row in history["requests"] if row["id"] == request_id)
        check("user sees the rejection reason", rejected_row["review_note"] == "UTR not found in the bank statement.", rejected_row)
        claim2 = client.post(
            "/api/subscription/request",
            headers=h,
            json={"plan": "month", "region": "india", "method": "upi", "reference": "UTR-123456"},
        )
        check("a rejected UTR can be submitted again", claim2.status_code == 200, claim2.text)
        request_id = claim2.json()["request"]["id"]
        cancel = client.delete(f"/api/subscription/requests/{request_id}", headers=h)
        check("user can cancel a pending claim", cancel.status_code == 200 and cancel.json()["request"]["status"] == "cancelled", cancel.text)
        claim3 = client.post(
            "/api/subscription/request",
            headers=h,
            json={"plan": "month", "region": "india", "method": "upi", "reference": "UTR-654321"},
        )
        check("user can send a new claim after cancelling", claim3.status_code == 200, claim3.text)
        request_id = claim3.json()["request"]["id"]
        approve = client.post(f"/api/admin/subscription-requests/{request_id}/approve", headers=ah)
        check("admin approves claim and starts subscription", approve.status_code == 200, approve.text)
        handled = client.post(f"/api/admin/subscription-requests/{request_id}/approve", headers=ah)
        check("an approved claim cannot be approved twice", handled.status_code == 409, handled.text)
        me = client.get("/api/me", headers=h).json()
        check("user is subscribed for a month by default", me["is_subscribed"] is True and me["subscription_plan"] == "month", me)
        until_month = datetime.fromisoformat(me["subscription_until"])
        days = (until_month - datetime.now(timezone.utc)).days
        check("month subscription lasts about 30 days", 28 <= days <= 31, days)
        grant = client.post(f"/api/admin/users/{user_id}/subscription/grant", json={"period": "year"}, headers=ah)
        check("admin can grant a year", grant.status_code == 200, grant.text)
        me = client.get("/api/me", headers=h).json()
        days_after = (datetime.fromisoformat(me["subscription_until"]) - until_month).days
        check("year grant adds about 365 days", 364 <= days_after <= 366, days_after)
        revoke = client.delete(f"/api/admin/users/{user_id}/subscription", headers=ah)
        check("admin can revoke a subscription", revoke.status_code == 200, revoke.text)
        check("revoked user is not subscribed", client.get("/api/me", headers=h).json()["is_subscribed"] is False)
        client.post(f"/api/admin/users/{user_id}/subscription/grant", json={"period": "month"}, headers=ah)

        print("\n== buy coins ==")
        packs = client.get("/api/subscription", headers=h).json()["coin_packs"]
        check("coin packs are listed", len(packs) >= 3 and all(pack["coins"] > 0 for pack in packs), packs)
        reused_sub_ref = client.post(
            "/api/coins/request",
            headers=h,
            json={"pack_slug": "coins-500", "method": "upi", "reference": "UTR-654321"},
        )
        check("an approved UTR cannot be reused for coins", reused_sub_ref.status_code == 409, reused_sub_ref.text)
        order = client.post(
            "/api/coins/request",
            headers=h,
            json={"pack_slug": "coins-500", "method": "upi", "reference": "UTR-COINS-1"},
        )
        check("coin order is created", order.status_code == 200 and order.json()["order"]["status"] == "pending", order.text)
        order_id = order.json()["order"]["id"]
        second_order = client.post(
            "/api/coins/request",
            headers=h,
            json={"pack_slug": "coins-500", "method": "upi", "reference": "UTR-COINS-2"},
        )
        check("second pending coin order is blocked", second_order.status_code == 409, second_order.text)
        cancel_order = client.delete(f"/api/coins/orders/{order_id}", headers=h)
        check("user can cancel a pending coin order", cancel_order.status_code == 200 and cancel_order.json()["order"]["status"] == "cancelled", cancel_order.text)
        order = client.post(
            "/api/coins/request",
            headers=h,
            json={"pack_slug": "coins-500", "method": "upi", "reference": "UTR-COINS-1"},
        )
        check("cancelled coin order can be sent again", order.status_code == 200, order.text)
        order_id = order.json()["order"]["id"]
        coins_before = client.get("/api/me", headers=h).json()["coins"]
        approved_order = client.post(f"/api/admin/coin-orders/{order_id}/approve", headers=ah)
        check("admin approves coin order", approved_order.status_code == 200, approved_order.text)
        double_order = client.post(f"/api/admin/coin-orders/{order_id}/approve", headers=ah)
        check("an approved coin order cannot be approved twice", double_order.status_code == 409, double_order.text)
        coins_after = client.get("/api/me", headers=h).json()["coins"]
        check("coins are credited", coins_after == coins_before + 500, (coins_before, coins_after))

        print("\n== concentration mode ==")
        routine_elo_before = client.get("/api/me", headers=h).json()["routine_elo"]
        start = client.post("/api/concentration/start", headers=h, json={"minutes": 30, "mode": "agent"})
        check("subscribed user can start concentration", start.status_code == 200 and start.json()["active"], start.text)
        rules = client.get("/api/concentration/rules").json()
        check("rules list blacklisted apps", "valorant" in rules["blacklisted_apps"], rules)

        study = client.post(
            "/api/concentration/heartbeat",
            headers=h,
            json={
                "source": "agent",
                "observations": [
                    {"app": "Google Chrome", "title": "Physics lecture 1 - YouTube", "url": "https://youtube.com/watch?v=1", "seconds": 10}
                ],
            },
        ).json()
        check("study video on YouTube is allowed", study["blocked_now"] is False and study["session"]["blocked_seconds"] == 0, study)

        yt_game = client.post(
            "/api/concentration/heartbeat",
            headers=h,
            json={
                "source": "agent",
                "observations": [
                    {"app": "Google Chrome", "title": "Valorant funny gameplay highlights - YouTube", "url": "https://youtube.com/watch?v=2", "seconds": 10}
                ],
            },
        ).json()
        check("game video on YouTube is blocked", yt_game["blocked_now"] is True, yt_game)

        game = client.post(
            "/api/concentration/heartbeat",
            headers=h,
            json={
                "source": "agent",
                "observations": [{"app": "VALORANT", "title": "VALORANT", "seconds": 20}],
            },
        ).json()
        check("blacklisted game is blocked", game["blocked_now"] is True, game)
        check("blocked time is inside the grace period", game["session"]["blocked_seconds"] == 30 and game["session"]["elo_deducted"] == 0, game)
        check("warning shown during grace", "lose ELO" in game["session"]["warning"], game["session"])

        # Browser heartbeats are ignored while the desktop agent is reporting.
        web_ignored = client.post(
            "/api/concentration/heartbeat",
            headers=h,
            json={"source": "web", "observations": [{"app": "browser", "hidden": True, "seconds": 5}]},
        ).json()
        check("web heartbeat is ignored when the agent is active", web_ignored.get("ignored") is True, web_ignored)

        # Add 120 more blocked seconds (total 150 = 30 after the 120 grace) -> 1 ELO deducted.
        deduct = client.post(
            "/api/concentration/heartbeat",
            headers=h,
            json={
                "source": "agent",
                "observations": [{"app": "VALORANT", "title": "VALORANT", "seconds": 120}],
            },
        ).json()
        check("ELO starts dropping after 2 minutes", deduct["elo_deducted_now"] == 1 and deduct["session"]["elo_deducted"] == 1, deduct)
        check("routine ELO was deducted by 1", client.get("/api/me", headers=h).json()["routine_elo"] == routine_elo_before - 1)
        stop = client.post("/api/concentration/stop", headers=h)
        check("stop ends the session", stop.status_code == 200 and stop.json()["active"] is False, stop.text)

        # Non-subscriber is refused.
        other = signup(client, f"nosub-{tag}@test.dev", f"nosub{tag}")
        refused = client.post("/api/concentration/start", headers=auth(other["access_token"]), json={"minutes": 30})
        check("concentration needs a subscription", refused.status_code == 403, refused.text)

    print(f"\nAll {len(PASSED)} feature checks passed.")


if __name__ == "__main__":
    try:
        main()
    finally:
        if DB_PATH.exists():
            try:
                DB_PATH.unlink()
            except PermissionError:
                pass
