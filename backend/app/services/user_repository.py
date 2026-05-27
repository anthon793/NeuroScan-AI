from __future__ import annotations

import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from threading import RLock
from typing import Any

from app.services.store import store


class UserRepository:
    def __init__(self) -> None:
        self._lock = RLock()
        self._db_path = Path(__file__).resolve().parents[2] / "data" / "neuroscan.db"
        self._db_path.parent.mkdir(parents=True, exist_ok=True)
        self._initialize()
        self._seed_if_needed()
        self.sync_store()

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self._db_path)
        connection.row_factory = sqlite3.Row
        return connection

    def _initialize(self) -> None:
        with self._lock, self._connect() as connection:
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    email TEXT NOT NULL UNIQUE,
                    password_hash TEXT NOT NULL,
                    role TEXT NOT NULL,
                    avatar TEXT NOT NULL,
                    department TEXT,
                    is_active INTEGER NOT NULL,
                    last_login TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            connection.commit()

    def _seed_if_needed(self) -> None:
        with self._lock, self._connect() as connection:
            count = connection.execute("SELECT COUNT(*) AS count FROM users").fetchone()["count"]
            if count:
                return

            now = datetime.now(timezone.utc).isoformat()
            for user in store.users:
                record = self._normalize_for_storage(user, user.get("created_at") or now, now)
                connection.execute(
                    """
                    INSERT INTO users (
                        id, name, email, password_hash, role, avatar, department,
                        is_active, last_login, created_at, updated_at
                    ) VALUES (
                        :id, :name, :email, :password_hash, :role, :avatar, :department,
                        :is_active, :last_login, :created_at, :updated_at
                    )
                    """,
                    record,
                )
            connection.commit()

    @staticmethod
    def _normalize_for_storage(
        user: dict[str, Any],
        created_at: str | None = None,
        updated_at: str | None = None,
    ) -> dict[str, Any]:
        now = datetime.now(timezone.utc).isoformat()
        return {
            "id": user["id"],
            "name": user["name"],
            "email": user["email"],
            "password_hash": user["password_hash"],
            "role": user["role"],
            "avatar": user.get("avatar") or "NU",
            "department": user.get("department"),
            "is_active": 1 if user.get("is_active", True) else 0,
            "last_login": user.get("last_login"),
            "created_at": created_at or user.get("created_at") or now,
            "updated_at": updated_at or user.get("updated_at") or now,
        }

    @staticmethod
    def _row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "name": row["name"],
            "email": row["email"],
            "password_hash": row["password_hash"],
            "role": row["role"],
            "avatar": row["avatar"],
            "department": row["department"],
            "is_active": bool(row["is_active"]),
            "last_login": row["last_login"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def sync_store(self) -> None:
        store.users[:] = self.list_all()

    def list_all(self) -> list[dict[str, Any]]:
        with self._lock, self._connect() as connection:
            rows = connection.execute(
                "SELECT * FROM users ORDER BY datetime(created_at) ASC, id ASC"
            ).fetchall()
            return [self._row_to_dict(row) for row in rows]

    def get_user(self, user_id: str) -> dict[str, Any] | None:
        with self._lock, self._connect() as connection:
            row = connection.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            return self._row_to_dict(row) if row else None

    def get_user_by_email(self, email: str) -> dict[str, Any] | None:
        with self._lock, self._connect() as connection:
            row = connection.execute(
                "SELECT * FROM users WHERE lower(email) = lower(?)",
                (email,),
            ).fetchone()
            return self._row_to_dict(row) if row else None

    def create_user(self, user: dict[str, Any]) -> dict[str, Any]:
        now = datetime.now(timezone.utc).isoformat()
        record = self._normalize_for_storage(user, user.get("created_at") or now, now)
        with self._lock, self._connect() as connection:
            connection.execute(
                """
                INSERT INTO users (
                    id, name, email, password_hash, role, avatar, department,
                    is_active, last_login, created_at, updated_at
                ) VALUES (
                    :id, :name, :email, :password_hash, :role, :avatar, :department,
                    :is_active, :last_login, :created_at, :updated_at
                )
                """,
                record,
            )
            connection.commit()
        self.sync_store()
        return self.get_user(record["id"]) or {}

    def update_user(self, user_id: str, updates: dict[str, Any]) -> dict[str, Any] | None:
        existing = self.get_user(user_id)
        if not existing:
            return None

        merged = {**existing, **updates, "id": user_id}
        record = self._normalize_for_storage(
            merged,
            existing.get("created_at"),
            datetime.now(timezone.utc).isoformat(),
        )
        with self._lock, self._connect() as connection:
            connection.execute(
                """
                UPDATE users SET
                    name = :name,
                    email = :email,
                    password_hash = :password_hash,
                    role = :role,
                    avatar = :avatar,
                    department = :department,
                    is_active = :is_active,
                    last_login = :last_login,
                    updated_at = :updated_at
                WHERE id = :id
                """,
                record,
            )
            connection.commit()
        self.sync_store()
        return self.get_user(user_id)

    def delete_user(self, user_id: str) -> bool:
        with self._lock, self._connect() as connection:
            cursor = connection.execute("DELETE FROM users WHERE id = ?", (user_id,))
            connection.commit()
            deleted = cursor.rowcount > 0
        if deleted:
            self.sync_store()
        return deleted


user_repository = UserRepository()
