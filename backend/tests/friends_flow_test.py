"""End-to-end check for the rebuilt friends API.

Runs the real FastAPI app on a throwaway SQLite database and walks through:
search -> request -> accept/decline -> friends -> shared routine -> duel ->
photo proof (approved, rejected, bad file) -> winner rewards.

Usage:
    python tests/friends_flow_test.py
"""

from __future__ import annotations

import os
import sys
import tempfile
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

DB_PATH = ROOT / "test_friends_routinery.db"
if DB_PATH.exists():
    DB_PATH.unlink()

os.environ.update(
    DATABASE_URL=f"sqlite:///{DB_PATH.as_posix()}",
    ENVIRONMENT="test",
    DEV_AUTH="true",
    SEED_DEMO_PLAYERS="false",
    ADMIN_EMAILS="",
    SUPABASE_URL="",
    SUPABASE_ANON_KEY="",
    SUPABASE_PUBLISHABLE_KEY="",
    SUPABASE_SERVICE_ROLE_KEY="",
    SUPABASE_SECRET_KEY="",
    SUPABASE_STORAGE_BUCKET="",
    UPLOAD_DIR=str(Path(tempfile.gettempdir()) / f"routinery-friends-{uuid.uuid4().hex[:8]}"),
    VISION_PROVIDER="mock",
    AUTO_APPROVE_PROOFS="true",
)

from fastapi.testclient import TestClient  # noqa: E402

from app.config import settings  # noqa: E402

settings.supabase_url = ""
settings.supabase_anon_key = ""
settings.supabase_publishable_key = ""
settings.admin_emails = ""
settings.upload_dir = os.environ["UPLOAD_DIR"]
settings.vision_provider = "mock"
settings.auto_approve_proofs = True

from app.main import app  # noqa: E402

PASSED: list[str] = []

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 4000


def check(label: str, condition: bool, detail: object = "") -> None:
    if not condition:
        raise AssertionError(f"FAILED: {label} -> {detail}")
    PASSED.append(label)
    print(f"  ok  {label}")


def signup(client: TestClient, email: str, username: str) -> dict:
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
    alice_name = f"alice{tag}"
    bob_name = f"bob{tag}"
    carol_name = f"carol{tag}"

    with TestClient(app) as client:
        alice = signup(client, f"alice-{tag}@test.dev", alice_name)
        bob = signup(client, f"bob-{tag}@test.dev", bob_name)
        carol = signup(client, f"carol-{tag}@test.dev", carol_name)
        a = auth(alice["access_token"])
        b = auth(bob["access_token"])
        c = auth(carol["access_token"])
        bob_id = bob["profile"]["id"]

        # Search suggestions and text search
        res = client.get("/api/friends/search?q=", headers=a)
        check("empty query returns suggestions", res.status_code == 200 and len(res.json()) >= 2, res.text)
        names = {u["username"] for u in res.json()}
        check("suggestions include bob", bob_name in names, names)
        res = client.get(f"/api/friends/search?q={bob_name[:6]}", headers=a)
        found = next((u for u in res.json() if u["username"] == bob_name), None)
        check("search finds bob", found is not None, res.text)
        check("bob starts as none", found["relationship"] == "none", found)

        # Send request
        res = client.post("/api/friends/request", json={"username": bob_name}, headers=a)
        check("alice sends request", res.status_code == 200 and res.json()["status"] == "pending", res.text)
        res = client.post("/api/friends/request", json={"username": bob_name}, headers=a)
        check("duplicate request refused", res.status_code == 409, res.text)

        res = client.get(f"/api/friends/search?q={bob_name}", headers=a)
        found = next(u for u in res.json() if u["username"] == bob_name)
        check("alice sees request_sent", found["relationship"] == "sent" and found["request_id"], found)

        res = client.get(f"/api/friends/search?q={alice_name}", headers=b)
        found = next(u for u in res.json() if u["username"] == alice_name)
        check("bob sees request_received", found["relationship"] == "received" and found["request_id"], found)
        accept_id = found["request_id"]

        res = client.get("/api/friends/requests", headers=b)
        check("bob pending list has alice", len(res.json()["incoming"]) == 1, res.text)
        res = client.get("/api/friends/requests", headers=a)
        check("alice outgoing list has bob", len(res.json()["outgoing"]) == 1, res.text)

        # Bob accepts via request id from search
        res = client.post(f"/api/friends/requests/{accept_id}/accept", headers=b)
        check("bob accepts", res.status_code == 200 and res.json()["status"] == "accepted", res.text)
        res = client.post(f"/api/friends/requests/{accept_id}/accept", headers=b)
        check("cannot accept twice", res.status_code == 404, res.text)
        res = client.get(f"/api/friends/search?q={bob_name}", headers=a)
        found = next(u for u in res.json() if u["username"] == bob_name)
        check("alice sees friends", found["relationship"] == "friends", found)

        res = client.get("/api/friends", headers=a)
        check("alice friend list has bob", len(res.json()) == 1 and res.json()[0]["friend_id"] == bob_id, res.text)
        res = client.get("/api/friends", headers=b)
        check("bob friend list has alice", len(res.json()) == 1, res.text)

        # Decline flow with carol
        res = client.post("/api/friends/request", json={"username": carol_name}, headers=a)
        check("alice sends carol request", res.status_code == 200, res.text)
        res = client.get("/api/friends/requests", headers=c)
        req_id = res.json()["incoming"][0]["id"]
        res = client.post(f"/api/friends/requests/{req_id}/decline", headers=c)
        check("carol declines", res.status_code == 200 and res.json()["status"] == "declined", res.text)
        res = client.get("/api/friends", headers=a)
        check("carol not a friend", len(res.json()) == 1, res.text)
        # Decline deletes the row, so alice can ask again.
        res = client.post("/api/friends/request", json={"username": carol_name}, headers=a)
        check("can ask again after decline", res.status_code == 200, res.text)
        res = client.get("/api/friends/requests", headers=a)
        out_id = res.json()["outgoing"][0]["id"]
        res = client.post(f"/api/friends/requests/{out_id}/decline", headers=a)
        check("sender can cancel request", res.status_code == 200, res.text)

        # Incoming request auto-accepts when the other user adds back
        res = client.post("/api/friends/request", json={"username": alice_name}, headers=c)
        check("carol sends request", res.status_code == 200, res.text)
        res = client.post("/api/friends/request", json={"username": carol_name}, headers=a)
        check("adding back auto-accepts", res.status_code == 200 and res.json()["status"] == "accepted", res.text)
        res = client.get("/api/friends", headers=a)
        check("alice has two friends", len(res.json()) == 2, res.text)
        carol_id = carol["profile"]["id"]
        res = client.delete(f"/api/friends/{carol_id}", headers=a)
        check("remove friend", res.status_code == 200, res.text)
        res = client.get("/api/friends", headers=a)
        check("carol removed", len(res.json()) == 1, res.text)

        # Shared routine
        res = client.post(
            "/api/friends/routines",
            json={
                "friend_username": bob_name,
                "name": "Morning",
                "emoji": "",
                "tasks": [
                    {"title": "Drink water", "scheduled_time": "09:00"},
                    {"title": "Stretch", "scheduled_time": "09:30"},
                ],
            },
            headers=a,
        )
        check("create shared routine", res.status_code == 200 and len(res.json()["tasks"]) == 2, res.text)
        routine_id = res.json()["id"]
        res = client.get("/api/friends/routines", headers=b)
        check("bob sees shared routine", len(res.json()) == 1, res.text)
        res = client.post(
            "/api/friends/routines",
            json={"friend_username": carol_name, "name": "No", "tasks": [{"title": "x"}]},
            headers=a,
        )
        check("non-friend routine refused", res.status_code == 403, res.text)

        # Duel
        res = client.post("/api/friends/duels", json={"common_routine_id": routine_id}, headers=a)
        check("start duel", res.status_code == 200 and res.json()["status"] == "active", res.text)
        duel = res.json()
        duel_id = duel["id"]
        check("duel has tasks", duel["total_tasks"] == 2, duel)
        res = client.post("/api/friends/duels", json={"common_routine_id": routine_id}, headers=b)
        check("second duel refused", res.status_code == 409, res.text)

        res = client.post(
            f"/api/friends/duels/{duel_id}/tasks/{duel['tasks'][0]['id']}/complete",
            json={"local_time": "09:00"},
            headers=a,
        )
        check("alice completes task 1", res.status_code == 200 and res.json()["my_progress"] == 1, res.text)
        res = client.post(
            f"/api/friends/duels/{duel_id}/tasks/{duel['tasks'][0]['id']}/complete",
            json={"local_time": "09:00"},
            headers=a,
        )
        check("cannot complete twice", res.status_code == 400, res.text)
        res = client.post(
            f"/api/friends/duels/{duel_id}/tasks/{duel['tasks'][1]['id']}/complete",
            json={"local_time": "09:30"},
            headers=a,
        )
        check("alice finishes duel", res.status_code == 200 and res.json()["status"] == "finished", res.text)
        duel = res.json()
        check("alice won", duel["you_won"] and duel["winner_id"] == alice["profile"]["id"], duel)
        res = client.get("/api/me", headers=a)
        check("winner got coins", res.json()["coins"] >= 300, res.json()["coins"])

        # Second duel for photo verification (mock verifier approves)
        res = client.post(
            "/api/friends/routines",
            json={
                "friend_username": bob_name,
                "name": "Bed",
                "emoji": "",
                "tasks": [{"title": "Make the bed", "scheduled_time": "09:00"}],
            },
            headers=a,
        )
        bed_routine = res.json()["id"]
        res = client.post("/api/friends/duels", json={"common_routine_id": bed_routine}, headers=b)
        check("bob starts proof duel", res.status_code == 200, res.text)
        proof_duel = res.json()
        proof_duel_id = proof_duel["id"]
        task_id = proof_duel["tasks"][0]["id"]

        res = client.post(
            f"/api/friends/duels/{proof_duel_id}/tasks/{task_id}/proof",
            files={"file": ("not.txt", b"hello world", "text/plain")},
            headers=b,
        )
        check("non-image file rejected", res.status_code == 400, res.text)

        elo_before = client.get("/api/me", headers=b).json()["duel_elo"]
        res = client.post(
            f"/api/friends/duels/{proof_duel_id}/tasks/{task_id}/proof",
            files={"file": ("bed.png", PNG, "image/png")},
            headers=b,
        )
        check("valid photo accepted", res.status_code == 200 and res.json()["approved"], res.text)
        proof = res.json()
        check("approved photo pays +50 duel ELO", proof["elo_awarded"] == 50, proof)
        check("photo ticks the task", proof["duel"]["tasks"][0]["completed_by_me"], proof["duel"]["tasks"])
        check("task marked verified", proof["duel"]["tasks"][0]["verified_by_me"], proof["duel"]["tasks"])
        elo_after = client.get("/api/me", headers=b).json()["duel_elo"]
        check("duel ELO increased (proof bonus + duel win)", elo_after >= elo_before + 50, (elo_before, elo_after))
        check("routine ELO stayed separate", client.get("/api/me", headers=b).json()["elo"] == 100, "routine elo")
        check("proof has image url", bool(proof["image_url"]), proof)

        # Wrong photo: mock verifier rejects a too-small photo
        res = client.post(
            "/api/friends/routines",
            json={
                "friend_username": bob_name,
                "name": "Dishes",
                "emoji": "",
                "tasks": [{"title": "Wash the dishes", "scheduled_time": "09:00"}],
            },
            headers=a,
        )
        dish_duel = client.post(
            "/api/friends/duels", json={"common_routine_id": res.json()["id"]}, headers=a
        ).json()
        res = client.post(
            f"/api/friends/duels/{dish_duel['id']}/tasks/{dish_duel['tasks'][0]['id']}/proof",
            files={"file": ("tiny.png", b"\x89PNG\r\n\x1a\n" + b"\x00" * 100, "image/png")},
            headers=a,
        )
        tiny = res.json()
        check("too-small photo rejected", res.status_code == 200 and tiny["status"] == "rejected", res.text)
        check("rejected photo pays no ELO", tiny["elo_awarded"] == 0, tiny)
        check("rejected photo ticks nothing", not tiny["duel"]["tasks"][0]["completed_by_me"], tiny)
        check("rejection reason is shown", bool(tiny["reason"]), tiny)
        # Same task can be retried with a proper photo after a rejection.
        res = client.post(
            f"/api/friends/duels/{dish_duel['id']}/tasks/{dish_duel['tasks'][0]['id']}/proof",
            files={"file": ("dish.png", PNG, "image/png")},
            headers=a,
        )
        check("retry after rejection works", res.status_code == 200 and res.json()["approved"], res.text)

        # Cleanup routine delete
        res = client.delete(f"/api/friends/routines/{routine_id}", headers=a)
        check("delete shared routine", res.status_code == 200, res.text)

    print(f"\nAll {len(PASSED)} friend checks passed.")


if __name__ == "__main__":
    main()
