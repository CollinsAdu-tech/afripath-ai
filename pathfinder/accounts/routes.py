"""The /v1/me endpoints. Every one needs a signed-in student and only ever touches that student's rows."""

from __future__ import annotations

import re
import sys
from typing import Any, Callable

import psycopg
from fastapi import FastAPI, Request

from ..api.errors import ApiError
from ..engine import Engine
from . import content, feedback
from .auth import TokenVerifier
from .store import Store

# The survey's questions. Anything else in a request is dropped, so stray personal data is never saved.
PROFILE_KEYS = ("interests", "currentSkills", "skillsToDevelop", "workStyles", "educationLevel", "subjects",
                "mathConfidence", "programmingExperience", "scienceBackground", "goals", "budget", "internet",
                "device", "weeklyHours", "learningFormats")
ITEM_ID = re.compile(r"^[A-Za-z0-9_.-]{1,80}$")


def _invalid(message: str) -> ApiError:
    return ApiError(422, "VALIDATION_ERROR", message)


def _clean_profile(raw: Any) -> dict:
    if not isinstance(raw, dict):
        raise _invalid('"profile" must be an object.')
    out: dict[str, Any] = {}
    for key in PROFILE_KEYS:
        v = raw.get(key)
        if isinstance(v, str) and ITEM_ID.match(v):
            out[key] = v
        elif isinstance(v, int) and not isinstance(v, bool) and 0 <= v <= 168:
            out[key] = v
        elif isinstance(v, list):
            items = [x for x in v if isinstance(x, str) and ITEM_ID.match(x)][:50]
            if items:
                out[key] = items
    return out


def register(app: FastAPI, respond: Callable[[Any], Any], engine: Engine | None,
             verifier: TokenVerifier | None, store: Store | None, admin_emails: tuple[str, ...] = ()) -> None:
    def require_store() -> None:
        if store is None:
            raise ApiError(503, "ACCOUNTS_UNAVAILABLE", "Accounts are not available right now.")

    def student(request: Request) -> str:
        require_store()
        if verifier is None:
            raise ApiError(503, "ACCOUNTS_UNAVAILABLE", "Accounts are not available right now.")
        return verifier.user_id(request.headers.get("authorization"))

    def is_admin(user_id: str) -> bool:
        return bool(admin_emails) and db(store.verified_email, user_id) in admin_emails

    def require_admin(request: Request) -> None:
        if not is_admin(student(request)):
            raise ApiError(403, "NOT_ALLOWED", "This page is for the site admin.")

    def body(request: Request) -> dict:
        value = request.state.body
        if not isinstance(value, dict):
            raise _invalid("Send a JSON object.")
        return value

    def db(action: Callable, *args: Any) -> Any:
        try:
            return action(*args)
        except psycopg.Error as e:
            print(f"database error: {type(e).__name__}", file=sys.stderr, flush=True)
            raise ApiError(503, "ACCOUNTS_UNAVAILABLE", "Your saved data cannot be reached right now.") from None

    # Plain `def` routes run in a thread, so database and key lookups do not block other visitors.
    @app.get("/v1/me", include_in_schema=False)
    def get_me(request: Request):
        uid = student(request)
        data = db(store.load, uid)
        try:
            data["isAdmin"] = is_admin(uid)
        except ApiError:
            data["isAdmin"] = False  # saved data still loads if the admin lookup fails
        return respond(data)

    @app.put("/v1/me/survey", include_in_schema=False)
    def put_survey(request: Request):
        uid = student(request)
        profile = _clean_profile(body(request).get("profile"))
        if not profile:
            raise _invalid("Answer at least one question first.")
        if engine is None:
            raise ApiError(503, "KNOWLEDGE_BASE_UNAVAILABLE", "Matches cannot be worked out right now.")
        # Matches are worked out here rather than trusted from the browser.
        result = engine.recommend(profile, 3)
        db(store.save_survey, uid, profile, result["recommendations"])
        return respond({"saved": True})

    @app.put("/v1/me/progress", include_in_schema=False)
    def put_progress(request: Request):
        uid = student(request)
        data = body(request)
        career_id, done = data.get("careerId"), data.get("done")
        if not isinstance(career_id, str) or not ITEM_ID.match(career_id):
            raise _invalid('"careerId" is required.')
        if not isinstance(done, list) or len(done) > 500 or not all(isinstance(x, str) and ITEM_ID.match(x) for x in done):
            raise _invalid('"done" must be a list of resource ids.')
        if engine is not None:
            engine.get_career(career_id)  # 404 for an unknown career
        db(store.save_progress, uid, career_id, sorted(set(done)))
        return respond({"saved": True})

    @app.delete("/v1/me", include_in_schema=False)
    def delete_me(request: Request):
        uid = student(request)
        db(store.delete, uid)
        return respond({"deleted": True})

    content.register(app, respond, engine, store, require_store, require_admin, db)
    feedback.register(app, respond, store, require_store, require_admin, db)
