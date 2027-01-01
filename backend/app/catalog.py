"""The unlockable theme catalogue.

Prices follow the product spec:
  * colour themes ......... 2,000 coins
  * image / meme themes ... 5,000 coins
  * light + dark themes ... free defaults

Profile pictures are uploaded by the user instead of being shop items.

``meta`` carries everything the frontend needs to render the cosmetic
(accent colour, background image url, ...).
"""

from __future__ import annotations

BASE_PRICE_THEME = 2_000
BASE_PRICE_IMAGE_THEME = 5_000

# Retired themes stay in the database so old purchase rows remain valid, but
# they are hidden from the shop and cannot be bought or equipped again.
RETIRED_THEME_SLUGS = {"meme-clown"}

# --- themes ----------------------------------------------------------------- #
_THEMES: list[dict] = [
    {
        "slug": "dark",
        "name": "Midnight",
        "description": "The default dark interface with pure white text.",
        "rarity": "common",
        "free": True,
        "meta": {"kind": "solid", "accent": "#DCDCDC", "accent2": "#D3D3D3", "mode": "dark"},
    },
    {
        "slug": "light",
        "name": "Daylight",
        "description": "Clean light mode for daytime planning.",
        "rarity": "common",
        "free": True,
        "meta": {"kind": "solid", "accent": "#FFFFFF", "accent2": "#808080", "mode": "light"},
    },
    {
        "slug": "blue",
        "name": "Electric Blue",
        "description": "Deep navy surfaces with electric blue controls.",
        "rarity": "rare",
        "meta": {"kind": "solid", "accent": "#3B82F6", "accent2": "#93C5FD", "mode": "dark"},
    },
    {
        "slug": "red",
        "name": "Crimson",
        "description": "For people who attack their checklist.",
        "rarity": "rare",
        "meta": {"kind": "solid", "accent": "#EF4444", "accent2": "#FCA5A5", "mode": "dark"},
    },
    {
        "slug": "green",
        "name": "Emerald",
        "description": "Fresh, focused and a little bit smug.",
        "rarity": "rare",
        "meta": {"kind": "solid", "accent": "#22C55E", "accent2": "#86EFAC", "mode": "dark"},
    },
    {
        "slug": "pink",
        "name": "Bubblegum",
        "description": "Deep rose surfaces with a soft pink counterpoint.",
        "rarity": "rare",
        "meta": {"kind": "solid", "accent": "#EC4899", "accent2": "#F9A8D4", "mode": "dark"},
    },
    {
        "slug": "yellow",
        "name": "Solar Flare",
        "description": "Warm ochre surfaces with a pale gold counterpoint.",
        "rarity": "rare",
        "meta": {"kind": "solid", "accent": "#F59E0B", "accent2": "#FDE68A", "mode": "dark"},
    },
    {
        "slug": "purple",
        "name": "Ultraviolet",
        "description": "Deep violet surfaces with a pale lavender counterpoint.",
        "rarity": "rare",
        "meta": {"kind": "solid", "accent": "#8B5CF6", "accent2": "#C4B5FD", "mode": "dark"},
    },
    {
        "slug": "meme-doge",
        "name": "Good Boy",
        "description": "Sit. Stay. Finish the checklist.",
        "rarity": "epic",
        "price": BASE_PRICE_IMAGE_THEME,
        "meta": {
            "kind": "image",
            "accent": "#F59E0B",
            "accent2": "#FCD34D",
            "mode": "dark",
            "image": "/theme-art/doge.jpg",
        },
    },
    {
        "slug": "meme-thisisfine",
        "name": "This Is Fine",
        "description": "Everything is on fire, but the checklist is done.",
        "rarity": "epic",
        "price": BASE_PRICE_IMAGE_THEME,
        "meta": {
            "kind": "image",
            "accent": "#F97316",
            "accent2": "#FDBA74",
            "mode": "dark",
            "image": "/theme-art/thisisfine.jpg",
        },
    },
    {
        "slug": "meme-cat",
        "name": "Cat Vibes",
        "description": "Boss energy, nine lives, zero excuses.",
        "rarity": "epic",
        "price": BASE_PRICE_IMAGE_THEME,
        "meta": {
            "kind": "image",
            "accent": "#EC4899",
            "accent2": "#F9A8D4",
            "mode": "dark",
            "image": "/theme-art/cat.jpg",
        },
    },
    {
        "slug": "meme-frog",
        "name": "Frog Time",
        "description": "Hop to it. Ribbit.",
        "rarity": "epic",
        "price": BASE_PRICE_IMAGE_THEME,
        "meta": {
            "kind": "image",
            "accent": "#22C55E",
            "accent2": "#86EFAC",
            "mode": "dark",
            "image": "/theme-art/frog.jpg",
        },
    },
]


# --- profile animations (original, CSS only) -------------------------------- #
_ANIMATIONS: list[dict] = [
    {"slug": "anim-none", "name": "No Animation", "description": "A plain profile picture.", "rarity": "common", "free": True, "meta": {"css": ""}},
    {"slug": "anim-glow", "name": "Aurora Glow", "description": "A soft colour halo that breathes around your picture.", "rarity": "rare", "meta": {"css": "avatar-glow", "color": "#7c5cff"}},
    {"slug": "anim-pulse", "name": "Neon Pulse", "description": "A bright neon ring that pulses with energy.", "rarity": "rare", "meta": {"css": "avatar-pulse", "color": "#22d3ee"}},
    {"slug": "anim-shimmer", "name": "Gold Shimmer", "description": "A moving golden shine across the frame.", "rarity": "epic", "meta": {"css": "avatar-shimmer", "color": "#f5c542"}},
    {"slug": "anim-rainbow", "name": "Prism Sweep", "description": "A rotating rainbow border made from pure colour.", "rarity": "epic", "meta": {"css": "avatar-rainbow"}},
    {"slug": "anim-frost", "name": "Frost Ring", "description": "An icy blue ring with a calm sparkle.", "rarity": "rare", "meta": {"css": "avatar-frost", "color": "#7dd3fc"}},
    {"slug": "anim-sparkle", "name": "Star Sparkle", "description": "Tiny stars twinkle around the frame.", "rarity": "epic", "meta": {"css": "avatar-sparkle", "color": "#fde68a"}},
    {"slug": "anim-wave", "name": "Ocean Wave", "description": "A smooth blue wave that flows around the edge.", "rarity": "rare", "meta": {"css": "avatar-wave", "color": "#38bdf8"}},
]

# --- app logo colours ------------------------------------------------------- #
_LOGOS: list[dict] = [
    {"slug": "logo-classic", "name": "Classic", "description": "The original DayGuide star.", "rarity": "common", "free": True, "meta": {"color": "#ffffff", "bg": "#242427"}},
    {"slug": "logo-ember", "name": "Ember Logo", "description": "Warm orange star for the app launcher.", "rarity": "rare", "meta": {"color": "#ff8a4c", "bg": "#2a1408"}},
    {"slug": "logo-ocean", "name": "Ocean Logo", "description": "Bright blue star for the app launcher.", "rarity": "rare", "meta": {"color": "#60a5fa", "bg": "#0b1b33"}},
    {"slug": "logo-mint", "name": "Mint Logo", "description": "Fresh green star for the app launcher.", "rarity": "rare", "meta": {"color": "#34d399", "bg": "#06231a"}},
    {"slug": "logo-violet", "name": "Violet Logo", "description": "Deep violet star for the app launcher.", "rarity": "rare", "meta": {"color": "#a78bfa", "bg": "#1b1033"}},
    {"slug": "logo-sunset", "name": "Sunset Logo", "description": "Pink and orange star for the app launcher.", "rarity": "epic", "price": 1200, "meta": {"color": "#fb7185", "bg": "#2a0d1a"}},
    {"slug": "logo-gold", "name": "Gold Logo", "description": "Royal gold star for the app launcher.", "rarity": "epic", "price": 1200, "meta": {"color": "#f5c542", "bg": "#2a2106"}},
]

# --- reminder notification styles ------------------------------------------- #
_NOTIFICATIONS: list[dict] = [
    {"slug": "notif-default", "name": "Default Reminder", "description": "The standard DayGuide reminder.", "rarity": "common", "free": True, "meta": {"emoji": "", "tone": "default", "vibrate": [120]}},
    {"slug": "notif-chime", "name": "Chime Reminder", "description": "A gentle two-note chime reminder.", "rarity": "rare", "meta": {"emoji": "🎐", "tone": "chime", "vibrate": [80, 60, 80]}},
    {"slug": "notif-bell", "name": "Bell Reminder", "description": "A clear school-bell reminder.", "rarity": "rare", "meta": {"emoji": "🔔", "tone": "bell", "vibrate": [150, 80, 150]}},
    {"slug": "notif-ping", "name": "Ping Reminder", "description": "A short, sharp ping reminder.", "rarity": "rare", "meta": {"emoji": "📍", "tone": "ping", "vibrate": [60]}},
    {"slug": "notif-pop", "name": "Pop Reminder", "description": "A bright pop reminder.", "rarity": "rare", "meta": {"emoji": "✨", "tone": "pop", "vibrate": [40, 40, 100]}},
    {"slug": "notif-soft", "name": "Soft Reminder", "description": "A calm, quiet reminder for deep focus.", "rarity": "epic", "price": 1000, "meta": {"emoji": "🌙", "tone": "soft", "vibrate": [200]}},
    {"slug": "notif-focus", "name": "Focus Reminder", "description": "A strong reminder that means business.", "rarity": "epic", "price": 1200, "meta": {"emoji": "🎯", "tone": "focus", "vibrate": [250, 120, 250]}},
]


def _collect(source: list[dict], kind: str, start_order: int, default_price: int) -> list[dict]:
    items: list[dict] = []
    for offset, entry in enumerate(source):
        items.append(
            {
                "slug": entry["slug"],
                "name": entry["name"],
                "kind": kind,
                "description": entry["description"],
                "price": 0 if entry.get("free") else entry.get("price", default_price),
                "rarity": entry["rarity"],
                "is_free": bool(entry.get("free")),
                "sort_order": start_order + offset,
                "meta": entry["meta"],
            }
        )
    return items


def build_catalog() -> list[dict]:
    """Return the flat, ordered list of shop items ready for upsert."""
    items = _collect(_THEMES, "theme", 0, BASE_PRICE_THEME)
    items += _collect(_ANIMATIONS, "animation", 100, 1500)
    items += _collect(_LOGOS, "logo", 200, 1000)
    items += _collect(_NOTIFICATIONS, "notification", 300, 800)
    return items


DEFAULT_THEME = "dark"
DEFAULT_AVATAR = "spark"
DEFAULT_ANIMATION = "anim-none"
DEFAULT_LOGO = "logo-classic"
DEFAULT_NOTIFICATION = "notif-default"

# Which profile column each shop kind equips.
KIND_COLUMNS = {
    "theme": "theme_slug",
    "avatar": "avatar_slug",
    "animation": "animation_slug",
    "logo": "logo_slug",
    "notification": "notification_slug",
}
DEFAULT_BY_KIND = {
    "theme": DEFAULT_THEME,
    "avatar": DEFAULT_AVATAR,
    "animation": DEFAULT_ANIMATION,
    "logo": DEFAULT_LOGO,
    "notification": DEFAULT_NOTIFICATION,
}
