"""SQLAlchemy engine / session plumbing.

The same models run on SQLite (zero-config local development) and on the
Supabase Postgres instance in production - only ``DATABASE_URL`` changes.
"""

from __future__ import annotations

from collections.abc import Iterator
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, Query, sessionmaker
from sqlalchemy.pool import NullPool

from .config import settings
from .services import db_sync

# Vercel's deployment bundle is read-only. Without a Postgres URL, keep the
# SQLite file in the one writable directory and mirror it to Supabase Storage.
if settings.is_serverless and settings.is_sqlite:
    settings.database_url = f"sqlite:///{db_sync.RUNTIME_DB_PATH.as_posix()}"


class Base(DeclarativeBase):
    """Declarative base for every ORM model."""


def _sqlalchemy_url(url: str) -> str:
    """Accept the connection strings Supabase hands out verbatim.

    Supabase shows ``postgresql://...`` (and sometimes Prisma's
    ``?pgbouncer=true`` flags). SQLAlchemy needs the psycopg driver in the
    scheme, and psycopg rejects Prisma-only query parameters.
    """
    if url.startswith("postgres://"):
        url = "postgresql+psycopg://" + url[len("postgres://") :]
    elif url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://") :]

    if url.startswith("postgresql+psycopg://"):
        parts = urlsplit(url)
        query = [
            (key, value)
            for key, value in parse_qsl(parts.query, keep_blank_values=True)
            if key not in {"pgbouncer", "connection_limit"}
        ]
        url = urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))
    return url


DATABASE_URL = _sqlalchemy_url(settings.database_url)

_engine_kwargs: dict[str, object] = {
    "future": True,
    "connect_args": {"check_same_thread": False} if settings.is_sqlite else {"prepare_threshold": None},
}

if settings.is_serverless:
    # Vercel functions are short-lived; a module-level pool would leak
    # connections and exhaust Supabase's pooler under traffic.
    _engine_kwargs["poolclass"] = NullPool
else:
    _engine_kwargs["pool_pre_ping"] = True

engine = create_engine(DATABASE_URL, **_engine_kwargs)

SessionLocal = sessionmaker(
    bind=engine,
    autocommit=False,
    autoflush=False,
    expire_on_commit=False,
)


def get_db() -> Iterator[Session]:
    """FastAPI dependency that yields a request-scoped session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def create_all() -> None:
    """Create tables that do not exist yet (safe on both SQLite and Postgres)."""
    from . import models  # noqa: F401  (registers the mappers)

    # On Vercel + SQLite, restore the last snapshot before creating/altering
    # tables so migrations apply to the real data rather than a blank file.
    db_sync.restore()

    Base.metadata.create_all(bind=engine)
    _migrate_existing_tables()


def _migrate_existing_tables() -> None:
    """Additive migrations for databases created before a column existed.

    ``create_all`` never alters an existing table, so new columns have to be
    added by hand. The statements are intentionally tiny and dialect-aware so
    the same code keeps local SQLite and Supabase Postgres in sync.
    """
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    dialect = engine.dialect.name

    def columns(table: str) -> set[str]:
        return {column["name"] for column in inspector.get_columns(table)}

    statements: list[str] = []

    if "profiles" in tables:
        profile_columns = columns("profiles")
        if "avatar_path" not in profile_columns:
            statements.append("ALTER TABLE profiles ADD COLUMN avatar_path VARCHAR(300)")
        if "duel_elo" not in profile_columns:
            statements.append("ALTER TABLE profiles ADD COLUMN duel_elo INTEGER NOT NULL DEFAULT 100")
        if "subscription_until" not in profile_columns:
            statements.append("ALTER TABLE profiles ADD COLUMN subscription_until TIMESTAMP")
        if "subscription_plan" not in profile_columns:
            statements.append("ALTER TABLE profiles ADD COLUMN subscription_plan VARCHAR(16)")
        if "animation_slug" not in profile_columns:
            statements.append(
                "ALTER TABLE profiles ADD COLUMN animation_slug VARCHAR(48) NOT NULL DEFAULT 'anim-none'"
            )
        if "logo_slug" not in profile_columns:
            statements.append(
                "ALTER TABLE profiles ADD COLUMN logo_slug VARCHAR(48) NOT NULL DEFAULT 'logo-classic'"
            )
        if "notification_slug" not in profile_columns:
            statements.append(
                "ALTER TABLE profiles ADD COLUMN notification_slug VARCHAR(48) NOT NULL DEFAULT 'notif-default'"
            )

    if "subscription_requests" in tables and "review_note" not in columns("subscription_requests"):
        statements.append("ALTER TABLE subscription_requests ADD COLUMN review_note VARCHAR(300)")
    if "coin_orders" in tables and "review_note" not in columns("coin_orders"):
        statements.append("ALTER TABLE coin_orders ADD COLUMN review_note VARCHAR(300)")

    if "tasks" in tables and "scheduled_time" not in columns("tasks"):
        statements.append(
            "ALTER TABLE tasks ADD COLUMN scheduled_time VARCHAR(5) NOT NULL DEFAULT '09:00'"
        )

    if "routines" in tables:
        routine_columns = columns("routines")
        if "days_of_week" not in routine_columns:
            statements.append(
                "ALTER TABLE routines ADD COLUMN days_of_week VARCHAR(20) NOT NULL DEFAULT ''"
            )
        if "special_on" not in routine_columns:
            statements.append("ALTER TABLE routines ADD COLUMN special_on DATE")

    if "duel_task_completions" in tables:
        duel_columns = columns("duel_task_completions")
        if "verified" not in duel_columns:
            default = "0" if dialect == "sqlite" else "FALSE"
            statements.append(
                f"ALTER TABLE duel_task_completions ADD COLUMN verified BOOLEAN NOT NULL DEFAULT {default}"
            )
        if "proof_id" not in duel_columns:
            statements.append("ALTER TABLE duel_task_completions ADD COLUMN proof_id INTEGER")

    if "proofs" in tables:
        proof_columns = columns("proofs")
        if "duel_id" not in proof_columns:
            statements.append("ALTER TABLE proofs ADD COLUMN duel_id INTEGER")
        if "duel_task_id" not in proof_columns:
            statements.append("ALTER TABLE proofs ADD COLUMN duel_task_id INTEGER")

    if "task_completions" in tables:
        completion_columns = columns("task_completions")
        if "on_time" not in completion_columns:
            default = "1" if dialect == "sqlite" else "TRUE"
            statements.append(
                f"ALTER TABLE task_completions ADD COLUMN on_time BOOLEAN NOT NULL DEFAULT {default}"
            )
        if "time_delta_minutes" not in completion_columns:
            statements.append(
                "ALTER TABLE task_completions ADD COLUMN time_delta_minutes INTEGER NOT NULL DEFAULT 0"
            )

    if statements:
        with engine.begin() as connection:
            for statement in statements:
                connection.execute(text(statement))


def select_for_update(query: Query, db: Session) -> Query:
    """Add a row lock when the dialect supports it.

    SQLite has no ``SELECT ... FOR UPDATE``; it serialises writers at the file
    level instead, so skipping the lock there is safe for local development.
    """
    if settings.is_sqlite:
        return query
    return query.with_for_update()
