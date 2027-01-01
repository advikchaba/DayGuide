"""DayGuide concentration-mode helper for Windows computers.

Run it while you study:

    python tools/concentration_agent.py --email you@example.com --password your-password

The helper signs in, starts a Concentration session (Plus plan required), then
checks the program in front every few seconds. It sends the active program name
and window title (for browsers this includes the YouTube video title) to
DayGuide. Games, entertainment apps and non-study YouTube videos are reported
as blocked. After the 2 minute grace period the blocked window is minimised and
DayGuide deducts ELO for the seconds it stayed open.

Only the Python standard library is used. Nothing else is sent to the server.
"""

from __future__ import annotations

import argparse
import ctypes
import json
import os
import sys
import time
import urllib.error
import urllib.request

DEFAULT_API = "https://dayguide-advik-chaba.vercel.app"


def api_request(base: str, path: str, token: str | None = None, body: dict | None = None, method: str | None = None):
    url = base.rstrip("/") + path
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(url, data=data, headers=headers, method=method or ("POST" if data else "GET"))
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            text = response.read().decode("utf-8")
            return response.status, json.loads(text) if text else {}
    except urllib.error.HTTPError as error:
        raw = error.read().decode("utf-8", errors="replace")
        try:
            payload = json.loads(raw)
        except ValueError:
            payload = {"detail": raw}
        return error.code, payload


def login(base: str, email: str, password: str) -> str:
    status, payload = api_request(base, "/api/auth/dev/login", body={"email": email, "password": password})
    if status != 200:
        raise SystemExit(f"Login failed: {payload.get('detail', status)}")
    return payload["access_token"]


# --------------------------------------------------------------------------- #
# Windows foreground window
# --------------------------------------------------------------------------- #
if os.name == "nt":
    from ctypes import wintypes

    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000

    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel32.QueryFullProcessImageNameW.argtypes = [
        wintypes.HANDLE,
        wintypes.DWORD,
        wintypes.LPWSTR,
        ctypes.POINTER(wintypes.DWORD),
    ]
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    user32.GetForegroundWindow.restype = wintypes.HWND
    user32.GetWindowTextLengthW.argtypes = [wintypes.HWND]
    user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]


def foreground_window() -> tuple[int, str, str]:
    """Return ``(hwnd, program_name, window_title)`` on Windows."""
    if os.name != "nt":
        return 0, "", ""
    hwnd = user32.GetForegroundWindow()
    length = user32.GetWindowTextLengthW(hwnd)
    buffer = ctypes.create_unicode_buffer(length + 1)
    user32.GetWindowTextW(hwnd, buffer, length + 1)
    title = buffer.value

    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    process = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid.value)
    name = ""
    if process:
        try:
            size = wintypes.DWORD(260)
            path = ctypes.create_unicode_buffer(260)
            if kernel32.QueryFullProcessImageNameW(process, 0, path, ctypes.byref(size)):
                name = os.path.basename(path.value)
        finally:
            kernel32.CloseHandle(process)
    return hwnd, name, title


def beep() -> None:
    if os.name == "nt":
        try:
            import winsound

            winsound.MessageBeep(winsound.MB_ICONEXCLAMATION)
        except Exception:
            pass
    else:
        sys.stdout.write("\a")
        sys.stdout.flush()


def main() -> None:
    parser = argparse.ArgumentParser(description="DayGuide concentration helper")
    parser.add_argument("--api", default=os.environ.get("DAYGUIDE_API", DEFAULT_API))
    parser.add_argument("--email", default=os.environ.get("DAYGUIDE_EMAIL", ""))
    parser.add_argument("--password", default=os.environ.get("DAYGUIDE_PASSWORD", ""))
    parser.add_argument("--token", default=os.environ.get("DAYGUIDE_TOKEN", ""))
    parser.add_argument("--minutes", type=int, default=60)
    parser.add_argument("--no-minimize", action="store_true", help="Warn only; do not minimise blocked apps")
    parser.add_argument("--interval", type=float, default=5.0)
    args = parser.parse_args()

    if os.name != "nt":
        print("This helper reads the foreground window on Windows. On other systems use the web app.")
        return

    token = args.token.strip()
    if not token:
        if not args.email or not args.password:
            raise SystemExit("Give --email and --password (or set DAYGUIDE_TOKEN).")
        token = login(args.api, args.email, args.password)

    status, state = api_request(args.api, "/api/concentration/state", token)
    if status != 200:
        raise SystemExit(f"Could not read session: {state.get('detail', status)}")
    if not state.get("active"):
        status, payload = api_request(
            args.api,
            "/api/concentration/start",
            token,
            body={"minutes": max(5, min(240, args.minutes)), "mode": "agent"},
        )
        if status != 200:
            raise SystemExit(f"Could not start concentration mode: {payload.get('detail', status)}")
        state = payload
        print(f"Concentration mode started for {args.minutes} minutes.")
    else:
        print("Attached to the running concentration session.")

    print("Watching the program in front. Press Ctrl+C to stop.")
    last = time.time()
    warned = False
    session_id = (state.get("session") or {}).get("id")

    try:
        while True:
            time.sleep(args.interval)
            now = time.time()
            seconds = max(1, min(60, int(round(now - last))))
            last = now

            hwnd, program, title = foreground_window()
            status, result = api_request(
                args.api,
                "/api/concentration/heartbeat",
                token,
                body={
                    "source": "agent",
                    "observations": [
                        {"app": program or "desktop", "title": title[:300], "url": "", "seconds": seconds}
                    ],
                },
            )
            if status in (401, 403):
                print(f"Session stopped: {result.get('detail', status)}")
                break
            if status != 200:
                continue

            session = result.get("session")
            if not session:
                print("Session finished.")
                break
            if session_id is not None and session.get("id") != session_id:
                print("Another session took over. Stopping the helper.")
                break

            if result.get("blocked_now"):
                reason = result.get("blocked_reason") or "Blocked app open"
                print(f"WARNING: {reason}")
                if not warned:
                    beep()
                    warned = True
                grace_left = session.get("grace_seconds_left", 0)
                if session.get("blocked_seconds", 0) > result.get("grace_seconds", 120):
                    print(f"ELO lost so far: {session.get('elo_deducted', 0)}. Close the blocked app now.")
                    if not args.no_minimize and hwnd:
                        user32.ShowWindow(hwnd, 6)  # SW_MINIMIZE
                        print("Minimised the blocked window. Come back to DayGuide.")
                elif warned:
                    print(f"Come back to DayGuide within {grace_left} seconds or ELO will drop.")
            else:
                if warned:
                    print("Good. Back to study work.")
                warned = False
    except KeyboardInterrupt:
        print("\nStopping helper…")
    finally:
        status, payload = api_request(args.api, "/api/concentration/stop", token, body={})
        if status == 200:
            session = payload.get("session") or {}
            print("Session ended. ELO lost:", session.get("elo_deducted", 0))


if __name__ == "__main__":
    main()
