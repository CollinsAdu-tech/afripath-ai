"""Opportunities, mentorship programmes and student reviews: public to read, editable only by an admin."""

from __future__ import annotations

import datetime
import re
import uuid
from typing import Any, Callable
from urllib.parse import urlsplit

from fastapi import FastAPI, Request

from ..api.errors import ApiError
from ..engine import Engine

KINDS = ("opportunity", "mentorship", "review")
# field -> longest value allowed
TEXT_FIELDS = {
    "opportunity": {"title": 200, "type": 60, "url": 500, "description": 2000, "eligibility": 1000, "deadline": 10, "careerId": 80},
    "mentorship": {"title": 200, "organisation": 200, "helpsWith": 300, "url": 500, "description": 2000},
    # "title" is the student's name, as for the other kinds.
    "review": {"title": 100, "detail": 150, "quote": 600},
}


def _invalid(message: str) -> ApiError:
    return ApiError(422, "VALIDATION_ERROR", message)


def clean_item(kind: str, raw: Any, engine: Engine | None) -> tuple[dict, bool]:
    """Returns (data, visible). Unknown fields are dropped."""
    if not isinstance(raw, dict):
        raise _invalid("Send the item's details.")
    data: dict[str, Any] = {}
    for name, limit in TEXT_FIELDS[kind].items():
        value = raw.get(name, "")
        if value is None:
            value = ""
        if not isinstance(value, str):
            raise _invalid(f'"{name}" must be text.')
        value = value.strip()
        if len(value) > limit:
            raise _invalid(f'"{name}" is too long (at most {limit} characters).')
        data[name] = value
    if not data["title"]:
        raise _invalid("Add the student's name." if kind == "review" else "Add a title.")
    if data.get("url"):
        parts = urlsplit(data["url"])
        # Only web links: a "javascript:" link would run code in a visitor's browser.
        if parts.scheme not in ("http", "https") or not parts.netloc:
            raise _invalid("The link must start with http:// or https://")
    if kind == "opportunity":
        if data["deadline"]:
            try:
                if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", data["deadline"]):
                    raise ValueError
                datetime.date.fromisoformat(data["deadline"])
            except ValueError:
                raise _invalid("The deadline must be a real date.") from None
        if data["careerId"] and engine is not None:
            engine.get_career(data["careerId"])
        data["verified"] = raw.get("verified") is True
    visible = raw.get("visible") is not False
    if kind == "review":
        if not data["quote"]:
            raise _invalid("Add what the student said.")
        data["consent"] = raw.get("consent") is True
        if visible and not data["consent"]:
            raise _invalid("Get the student's permission before showing their review.")
    return data, visible


def starting_opportunities(engine: Engine) -> list[dict]:
    """The leads already shown on the site, so nothing disappears when the admin page takes over."""
    items = []
    for o in engine.kb.opportunities.values():
        if not o.career_id or o.career_id not in engine.kb.careers or not o.title:
            continue
        url = o.url if o.url and o.url.startswith(("http://", "https://")) else ""
        items.append({"title": o.title, "type": (o.type or "").replace("_", " "), "url": url, "description": "",
                      "eligibility": o.eligibility or "", "deadline": "", "careerId": o.career_id, "verified": False})
    return items


def register(app: FastAPI, respond: Callable[[Any], Any], engine: Engine | None, store: Any,
             require_store: Callable[[], None], access: Any, db: Callable) -> None:
    def seeded() -> None:
        if engine is not None:
            db(store.seed_content, "opportunity", starting_opportunities(engine))

    def listing(include_hidden: bool) -> dict:
        seeded()
        items = db(store.list_content, include_hidden)
        def of(kind: str) -> list[dict]:
            return [{k: v for k, v in i.items() if k != "kind"} for i in items if i["kind"] == kind]

        return {"opportunities": of("opportunity"), "mentorship": of("mentorship"), "reviews": of("review")}

    def payload(request: Request) -> dict:
        value = request.state.body
        if not isinstance(value, dict):
            raise _invalid("Send a JSON object.")
        return value

    def item_id(value: str) -> str:
        try:
            return str(uuid.UUID(value))
        except ValueError:
            raise ApiError(404, "NOT_FOUND", "That item does not exist.") from None

    @app.get("/v1/content", include_in_schema=False)
    def public_content():
        require_store()
        return respond(listing(include_hidden=False))

    @app.get("/v1/admin/content", include_in_schema=False)
    def all_content(request: Request):
        areas = access.require(request)["areas"]
        everything = listing(include_hidden=True)
        # A co-admin only receives the lists they were given.
        keys = {"opportunity": "opportunities", "mentorship": "mentorship", "review": "reviews"}
        return respond({key: everything[key] if kind in areas else [] for kind, key in keys.items()})

    @app.post("/v1/admin/content/{kind}", include_in_schema=False)
    def add(kind: str, request: Request):
        if kind not in KINDS:
            raise ApiError(404, "NOT_FOUND", "Unknown kind of content.")
        who = access.require(request, kind)
        data, visible = clean_item(kind, payload(request), engine)
        new_id = str(uuid.uuid4())
        db(store.add_content, new_id, kind, data, visible, who)
        return respond({"id": new_id})

    @app.put("/v1/admin/content/{kind}/{ident}", include_in_schema=False)
    def change(kind: str, ident: str, request: Request):
        if kind not in KINDS:
            raise ApiError(404, "NOT_FOUND", "Unknown kind of content.")
        who = access.require(request, kind)
        data, visible = clean_item(kind, payload(request), engine)
        if not db(store.update_content, item_id(ident), kind, data, visible, who):
            raise ApiError(404, "NOT_FOUND", "That item does not exist.")
        return respond({"saved": True})

    @app.delete("/v1/admin/content/{kind}/{ident}", include_in_schema=False)
    def remove(kind: str, ident: str, request: Request):
        if kind not in KINDS:
            raise ApiError(404, "NOT_FOUND", "Unknown kind of content.")
        who = access.require(request, kind, delete=True)
        if not db(store.delete_content, item_id(ident), kind, who):
            raise ApiError(404, "NOT_FOUND", "That item does not exist.")
        return respond({"deleted": True})
