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
    """CREATE TABLE IF NOT EXISTS site_admins (
         id         uuid PRIMARY KEY,
         email      text NOT NULL UNIQUE,
         name       text NOT NULL,
         areas      jsonb NOT NULL,
         can_delete boolean NOT NULL DEFAULT false,
         created_at timestamptz NOT NULL DEFAULT now()
       )""",
    """CREATE TABLE IF NOT EXISTS site_activity (
         id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
         at      timestamptz NOT NULL DEFAULT now(),
         email   text NOT NULL,
         name    text NOT NULL,
         action  text NOT NULL,
         area    text NOT NULL,
         title   text NOT NULL,
         changes jsonb NOT NULL
       )""",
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

    # Every admin change is written together with its activity entry: either both are saved or neither.
    @staticmethod
    def _log(c: psycopg.Connection, who: dict, action: str, area: str, title: str, before: dict, after: dict) -> None:
        def short(v: Any) -> str:
            return ("yes" if v else "no") if isinstance(v, bool) else ", ".join(v) if isinstance(v, list) else str(v or "")[:2000]

        changes = [{"field": k, "from": short(before.get(k)), "to": short(after.get(k))}
                   for k in dict.fromkeys([*before, *after]) if short(before.get(k)) != short(after.get(k))]
        c.execute("INSERT INTO site_activity (email, name, action, area, title, changes) VALUES (%s, %s, %s, %s, %s, %s)",
                  (who["email"], who["name"], action, area, title, Jsonb(changes)))

    def add_content(self, ident: str, kind: str, data: dict, visible: bool, who: dict) -> None:
        with self._connect() as c:
            c.execute("INSERT INTO site_content (id, kind, data, visible) VALUES (%s, %s, %s, %s)", (ident, kind, Jsonb(data), visible))
            self._log(c, who, "added", kind, data["title"], {}, {**data, "visible": visible})

    def update_content(self, ident: str, kind: str, data: dict, visible: bool, who: dict) -> bool:
        with self._connect() as c:
            old = c.execute("SELECT data, visible FROM site_content WHERE id = %s AND kind = %s FOR UPDATE", (ident, kind)).fetchone()
            if old is None:
                return False
            c.execute("UPDATE site_content SET data = %s, visible = %s, updated_at = now() WHERE id = %s", (Jsonb(data), visible, ident))
            if old[0] != data or old[1] != visible:
                action = "edited" if old[0] != data else "showed" if visible else "hid"
                self._log(c, who, action, kind, data["title"], {**old[0], "visible": old[1]}, {**data, "visible": visible})
        return True

    def delete_content(self, ident: str, kind: str, who: dict) -> bool:
        with self._connect() as c:
            old = c.execute("DELETE FROM site_content WHERE id = %s AND kind = %s RETURNING data, visible", (ident, kind)).fetchone()
            if old is None:
                return False
            self._log(c, who, "deleted", kind, old[0].get("title", ""), {**old[0], "visible": old[1]}, {})
        return True

    # ---------------------------------------------------------------- co-admins
    def find_admin(self, email: str) -> dict | None:
        with self._connect() as c:
            row = c.execute("SELECT name, areas, can_delete FROM site_admins WHERE email = %s", (email,)).fetchone()
        return None if row is None else {"name": row[0], "areas": row[1], "canDelete": row[2]}

    def list_admins(self) -> list[dict]:
        with self._connect() as c:
            rows = c.execute("SELECT id, email, name, areas, can_delete FROM site_admins ORDER BY created_at").fetchall()
        return [{"id": str(i), "email": e, "name": n, "areas": a, "canDelete": d} for i, e, n, a, d in rows]

    def save_admin(self, email: str, name: str, areas: list[str], can_delete: bool, who: dict) -> None:
        with self._connect() as c:
            old = c.execute("SELECT name, areas, can_delete FROM site_admins WHERE email = %s FOR UPDATE", (email,)).fetchone()
            c.execute("""INSERT INTO site_admins (id, email, name, areas, can_delete) VALUES (%s, %s, %s, %s, %s)
                         ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, areas = EXCLUDED.areas, can_delete = EXCLUDED.can_delete""",
                      (uuid.uuid4(), email, name, Jsonb(areas), can_delete))
            before = {} if old is None else {"name": old[0], "areas": old[1], "canDelete": old[2]}
            self._log(c, who, "added" if old is None else "changed", "team", email, before,
                      {"name": name, "areas": areas, "canDelete": can_delete})

    def remove_admin(self, ident: str, who: dict) -> bool:
        with self._connect() as c:
            old = c.execute("DELETE FROM site_admins WHERE id = %s RETURNING email, name, areas", (ident,)).fetchone()
            if old is None:
                return False
            self._log(c, who, "removed", "team", old[0], {"name": old[1], "areas": old[2]}, {})
        return True

    def list_activity(self) -> list[dict]:
        with self._connect() as c:
            rows = c.execute("SELECT id, at, email, name, action, area, title, changes FROM site_activity ORDER BY id DESC LIMIT 300").fetchall()
        return [{"id": i, "at": at.isoformat(), "email": e, "name": n, "action": ac, "area": ar, "title": t, "changes": ch}
                for i, at, e, n, ac, ar, t, ch in rows]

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

    def delete_feedback(self, ident: str, who: dict) -> bool:
        with self._connect() as c:
            old = c.execute("DELETE FROM site_feedback WHERE id = %s RETURNING name, message", (ident,)).fetchone()
            if old is None:
                return False
            self._log(c, who, "deleted", "feedback", old[0] or "No name given", {"message": old[1]}, {})
        return True
