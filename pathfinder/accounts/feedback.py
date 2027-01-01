"""Feedback about the site: anyone may send it; only admins given the inbox can read it."""

from __future__ import annotations

import uuid
from typing import Any, Callable

from fastapi import FastAPI, Request

from ..api.errors import ApiError

HOURLY_LIMIT = 60  # across all visitors


def register(app: FastAPI, respond: Callable[[Any], Any], store: Any,
             require_store: Callable[[], None], access: Any, db: Callable) -> None:
    def text(raw: dict, name: str, limit: int) -> str:
        value = raw.get(name) or ""
        if not isinstance(value, str) or len(value.strip()) > limit:
            raise ApiError(422, "VALIDATION_ERROR", f'"{name}" must be text of at most {limit} characters.')
        return value.strip().replace("\x00", "")

    @app.post("/v1/feedback", include_in_schema=False)
    def send(request: Request):
        require_store()
        raw = request.state.body
        if not isinstance(raw, dict):
            raise ApiError(422, "VALIDATION_ERROR", "Send a JSON object.")
        # "website" is a field people cannot see. Only form-filling bots complete it.
        if raw.get("website"):
            return respond({"sent": True})
        message, name = text(raw, "message", 1500), text(raw, "name", 100)
        if not message:
            raise ApiError(422, "VALIDATION_ERROR", "Write your feedback first.")
        if not db(store.add_feedback, name, message, HOURLY_LIMIT):
            raise ApiError(429, "TOO_MANY_REQUESTS", "We are receiving a lot of feedback. Please try again in an hour.")
        return respond({"sent": True})

    @app.get("/v1/admin/feedback", include_in_schema=False)
    def read(request: Request):
        access.require(request, "feedback")
        return respond({"feedback": db(store.list_feedback)})

    @app.delete("/v1/admin/feedback/{ident}", include_in_schema=False)
    def remove(ident: str, request: Request):
        who = access.require(request, "feedback", delete=True)
        try:
            key = str(uuid.UUID(ident))
        except ValueError:
            key = ""
        if not key or not db(store.delete_feedback, key, who):
            raise ApiError(404, "NOT_FOUND", "That message does not exist.")
        return respond({"deleted": True})
