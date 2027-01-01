"""Application configuration (environment variables + optional .env file)."""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

# Always read backend/.env, regardless of the directory uvicorn was started
# from. Vercel supplies real environment variables, so the file is optional.
ENV_FILE = Path(__file__).resolve().parents[1] / ".env"

# Keep every deployment host allowed even if a Vercel environment still has a
# stale FRONTEND_ORIGIN after the domain rename. The old hosts redirect to the
# canonical one, but allowing them here keeps preflight requests harmless.
PRODUCTION_ORIGINS = frozenset(
    {
        "https://dayguide-advik-chaba.vercel.app",
        "https://routinery-advik-chaba.vercel.app",
        "https://routinery-sigma.vercel.app",
    }
)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=ENV_FILE,
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "DayGuide API"
    environment: str = "development"
    api_prefix: str = "/api"
    frontend_origin: str = "http://localhost:5173"
    extra_origins: str = ""

    # --- Database ---------------------------------------------------------
    # Kept as routinery.db so existing local databases keep their data.
    database_url: str = "sqlite:///./routinery.db"

    # --- Supabase ---------------------------------------------------------
    supabase_url: str = ""
    supabase_anon_key: str = ""
    # New Supabase dashboard naming. The legacy names above still work.
    supabase_publishable_key: str = ""
    supabase_service_role_key: str = ""
    supabase_secret_key: str = ""
    supabase_jwt_secret: str = ""
    supabase_jwt_audience: str = "authenticated"
    supabase_storage_bucket: str = "proofs"

    # --- Local dev auth ---------------------------------------------------
    dev_auth: bool = True
    dev_jwt_secret: str = "routinery-dev-secret-change-me"

    # --- Photo verification (OpenRouter) ----------------------------------
    # openrouter with a key -> real AI check. Without a key, photo checks are
    # "work in progress" and the app keeps working without verification.
    # mock -> local heuristic used only by tests.
    vision_provider: str = "openrouter"  # openrouter | openai | mock | off
    openrouter_api_key: str = ""
    openrouter_base_url: str = "https://openrouter.ai/api/v1"
    openrouter_model: str = "openai/gpt-4o-mini"
    # Legacy aliases kept so old deployments do not crash; OpenRouter is used
    # whenever OPENROUTER_API_KEY is set.
    vision_api_key: str = ""
    vision_base_url: str = ""
    vision_model: str = ""
    auto_approve_proofs: bool = True
    upload_dir: str = "uploads"
    max_upload_bytes: int = 8 * 1024 * 1024
    # Optional absolute API origin used for fallback local uploads (Vercel).
    public_base_url: str = ""

    admin_emails: str = ""

    # --- Payments / subscription ------------------------------------------
    # Set UPI_ID in the server environment. It is never sent to the browser.
    upi_id: str = ""

    # --- Concentration mode ----------------------------------------------
    concentration_grace_seconds: int = 120
    concentration_elo_every_seconds: int = 30  # 1 ELO per 30 blocked seconds after grace

    # Seed a believable leaderboard on first run (never in production).
    seed_demo_players: bool = True

    # ------------------------------------------------------------------ #
    # Derived helpers
    # ------------------------------------------------------------------ #
    @property
    def cors_origins(self) -> list[str]:
        origins = {o.strip().rstrip("/") for o in self.extra_origins.split(",") if o.strip()}
        if self.frontend_origin.strip():
            origins.add(self.frontend_origin.strip().rstrip("/"))
        origins.update(PRODUCTION_ORIGINS)
        return sorted(origins)

    @property
    def admin_email_set(self) -> set[str]:
        return {e.strip().lower() for e in self.admin_emails.split(",") if e.strip()}

    @property
    def supabase_public_key(self) -> str:
        """The browser-safe Supabase key (legacy anon or new publishable)."""
        return (self.supabase_anon_key or self.supabase_publishable_key).strip()

    @property
    def supabase_service_key(self) -> str:
        """The server-only Supabase key for Storage and Auth admin actions."""
        return (self.supabase_service_role_key or self.supabase_secret_key).strip()

    @property
    def supabase_configured(self) -> bool:
        return bool(self.supabase_url.strip() and self.supabase_public_key)

    @property
    def supabase_storage_configured(self) -> bool:
        return bool(self.supabase_url.strip() and self.supabase_service_key and self.supabase_storage_bucket.strip())

    @property
    def dev_auth_enabled(self) -> bool:
        """The offline provider is only valid while Supabase is not configured.

        Once real Supabase credentials exist, dev tokens/accounts are refused so
        every profile is backed by a verified Supabase email or Google identity.
        """
        return self.dev_auth and not self.supabase_configured

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")

    @property
    def is_production(self) -> bool:
        return self.environment.lower() in {"production", "prod"}

    @property
    def is_serverless(self) -> bool:
        """True inside a Vercel/edge function where connections must not pool."""
        return bool(os.getenv("VERCEL"))


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
