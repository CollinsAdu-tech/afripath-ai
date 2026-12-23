"""Postgres storage. Only the Neon user id is kept here, never a name or email."""

from __future__ import annotations

import threading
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
