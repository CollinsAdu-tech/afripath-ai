"""Postgres storage. Only the Neon user id is kept here, never a name or email."""

from __future__ import annotations

import threading
import uuid
from contextlib import contextmanager
from typing import Any, Iterator

import psycopg
from psycopg.types.json import Jsonb

SCHEMA = (
    """CREATE TABLE IF NOT EXISTS student_survey (
         user_id    text PRIMARY KEY,
         profile    jsonb NOT NULL,
         matches    jsonb NOT NULL,
         updated_at timestamptz NOT NULL DEFAULT now()
       )""",
    """CREATE TABLE IF NOT EXISTS roadmap_progress (
         user_id    text NOT NULL,
         career_id  text NOT NULL,
         done       jsonb NOT NULL,
         updated_at timestamptz NOT NULL DEFAULT now(),
         PRIMARY KEY (user_id, career_id)
       )""",
    """CREATE TABLE IF NOT EXISTS site_content (
         id         uuid PRIMARY KEY,
         kind       text NOT NULL,
         data       jsonb NOT NULL,
         visible    boolean NOT NULL DEFAULT true,
         created_at timestamptz NOT NULL DEFAULT now(),
         updated_at timestamptz NOT NULL DEFAULT now()
       )""",
    "CREATE TABLE IF NOT EXISTS site_seeded (kind text PRIMARY KEY)",
    """CREATE TABLE IF NOT EXISTS site_feedback (
         id         uuid PRIMARY KEY,
         name       text NOT NULL DEFAULT '',
         message    text NOT NULL,
         created_at timestamptz NOT NULL DEFAULT now()
       )""",
)


class Store:
    def __init__(self, database_url: str) -> None:
        self.url = database_url
        self._ready = False
        self._lock = threading.Lock()

    @contextmanager
    def _connect(self) -> Iterator[psycopg.Connection]:
        # prepare_threshold=None keeps this compatible with Neon's pooled connection string.
        with psycopg.connect(self.url, connect_timeout=15, prepare_threshold=None) as conn:
            if not self._ready:
                with self._lock:
                    if not self._ready:
                        for statement in SCHEMA:
                            conn.execute(statement)
                        conn.commit()
                        self._ready = True
            yield conn

    def load(self, user_id: str) -> dict[str, Any]:
        with self._connect() as c:
            survey = c.execute("SELECT profile, matches, updated_at FROM student_survey WHERE user_id = %s", (user_id,)).fetchone()
            progress = c.execute("SELECT career_id, done FROM roadmap_progress WHERE user_id = %s", (user_id,)).fetchall()
        return {
            "survey": None if survey is None else {"profile": survey[0], "matches": survey[1], "updatedAt": survey[2].isoformat()},
            "progress": {career: done for career, done in progress},
        }

    def save_survey(self, user_id: str, profile: dict, matches: list) -> None:
        with self._connect() as c:
            c.execute(
                """INSERT INTO student_survey (user_id, profile, matches) VALUES (%s, %s, %s)
                   ON CONFLICT (user_id) DO UPDATE SET profile = EXCLUDED.profile, matches = EXCLUDED.matches, updated_at = now()""",
                (user_id, Jsonb(profile), Jsonb(matches)),
            )

    def save_progress(self, user_id: str, career_id: str, done: list[str]) -> None:
        with self._connect() as c:
            c.execute(
                """INSERT INTO roadmap_progress (user_id, career_id, done) VALUES (%s, %s, %s)
                   ON CONFLICT (user_id, career_id) DO UPDATE SET done = EXCLUDED.done, updated_at = now()""",
                (user_id, career_id, Jsonb(done)),
            )

    def delete(self, user_id: str) -> None:
        with self._connect() as c:
            c.execute("DELETE FROM roadmap_progress WHERE user_id = %s", (user_id,))
            c.execute("DELETE FROM student_survey WHERE user_id = %s", (user_id,))

    def verified_email(self, user_id: str) -> str | None:
        """The email Neon Auth holds for this user, only if the provider confirmed it."""
        with self._connect() as c:
            row = c.execute('SELECT email, "emailVerified" FROM neon_auth."user" WHERE id::text = %s', (user_id,)).fetchone()
        return row[0].lower() if row and row[1] and row[0] else None

    def seed_content(self, kind: str, items: list[dict]) -> None:
        """Copies the starting items in once. Deleting them later does not bring them back."""
        with self._connect() as c:
            if c.execute("INSERT INTO site_seeded (kind) VALUES (%s) ON CONFLICT DO NOTHING", (kind,)).rowcount:
                for data in items:
                    c.execute("INSERT INTO site_content (id, kind, data) VALUES (%s, %s, %s)", (uuid.uuid4(), kind, Jsonb(data)))

    def list_content(self, include_hidden: bool) -> list[dict]:
        with self._connect() as c:
            rows = c.execute(
                "SELECT id, kind, data, visible FROM site_content WHERE visible OR %s ORDER BY created_at DESC, data->>'title'",
                (include_hidden,),
            ).fetchall()
        return [{**data, "id": str(ident), "kind": kind, "visible": visible} for ident, kind, data, visible in rows]

    def add_content(self, ident: str, kind: str, data: dict, visible: bool) -> None:
        with self._connect() as c:
            c.execute("INSERT INTO site_content (id, kind, data, visible) VALUES (%s, %s, %s, %s)", (ident, kind, Jsonb(data), visible))

    def update_content(self, ident: str, kind: str, data: dict, visible: bool) -> bool:
        with self._connect() as c:
            return c.execute("UPDATE site_content SET data = %s, visible = %s, updated_at = now() WHERE id = %s AND kind = %s",
                             (Jsonb(data), visible, ident, kind)).rowcount > 0

    def delete_content(self, ident: str, kind: str) -> bool:
        with self._connect() as c:
            return c.execute("DELETE FROM site_content WHERE id = %s AND kind = %s", (ident, kind)).rowcount > 0

    def add_feedback(self, name: str, message: str, hourly_limit: int) -> bool:
        """False when too many messages arrived in the last hour (a guard against flooding)."""
        with self._connect() as c:
            recent = c.execute("SELECT count(*) FROM site_feedback WHERE created_at > now() - interval '1 hour'").fetchone()[0]
            if recent >= hourly_limit:
                return False
            c.execute("INSERT INTO site_feedback (id, name, message) VALUES (%s, %s, %s)", (uuid.uuid4(), name, message))
        return True

    def list_feedback(self) -> list[dict]:
        with self._connect() as c:
            rows = c.execute("SELECT id, name, message, created_at FROM site_feedback ORDER BY created_at DESC LIMIT 500").fetchall()
        return [{"id": str(i), "name": n, "message": m, "createdAt": at.isoformat()} for i, n, m, at in rows]

    def delete_feedback(self, ident: str) -> bool:
        with self._connect() as c:
            return c.execute("DELETE FROM site_feedback WHERE id = %s", (ident,)).rowcount > 0
