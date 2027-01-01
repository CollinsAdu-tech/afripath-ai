"""Who may do what. The owner (ADMIN_EMAILS) can do everything; co-admins only what the owner ticked."""

from __future__ import annotations

import re
import uuid
from typing import Any, Callable

from fastapi import FastAPI, Request

from ..api.errors import ApiError

AREAS = ("opportunity", "mentorship", "review", "feedback")
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class Access:
    def __init__(self, store: Any, owners: tuple[str, ...], student: Callable[[Request], str], db: Callable) -> None:
        self.store, self.owners, self.student, self.db = store, owners, student, db

    def of(self, user_id: str) -> dict | None:
        """This person's admin rights, looked up on every request so removing someone works at once."""
        if not self.owners:
            return None  # with no owner set, nobody is an admin
        email = self.db(self.store.verified_email, user_id)
        if not email:
            return None
        if email in self.owners:
            return {"email": email, "name": "Owner", "isOwner": True, "areas": list(AREAS), "canDelete": True}
        found = self.db(self.store.find_admin, email)
        return None if found is None else {"email": email, "isOwner": False, **found}

    def require(self, request: Request, area: str | None = None, delete: bool = False) -> dict:
        who = self.of(self.student(request))
        if who is None or (area is not None and area not in who["areas"]) or (delete and not who["canDelete"]):
            raise ApiError(403, "NOT_ALLOWED", "Your account does not have permission to do this.")
        return who

    def require_owner(self, request: Request) -> dict:
        who = self.require(request)
        if not who["isOwner"]:
            raise ApiError(403, "NOT_ALLOWED", "Only the owner can do this.")
        return who


def register(app: FastAPI, respond: Callable[[Any], Any], access: Access) -> None:
    def invalid(message: str) -> ApiError:
        return ApiError(422, "VALIDATION_ERROR", message)

    @app.get("/v1/admin/team", include_in_schema=False)
    def team(request: Request):
        access.require_owner(request)
        return respond({"members": access.db(access.store.list_admins)})

    @app.post("/v1/admin/team", include_in_schema=False)
    def save(request: Request):
        who = access.require_owner(request)
        raw = request.state.body
        if not isinstance(raw, dict):
            raise invalid("Send a JSON object.")
        email, name, areas = raw.get("email"), raw.get("name"), raw.get("areas")
        email = email.strip().lower() if isinstance(email, str) else ""
        name = name.strip() if isinstance(name, str) else ""
        if len(email) > 200 or not EMAIL.match(email):
            raise invalid("Enter a valid email address.")
        if email in access.owners:
            raise invalid("That email is already the owner.")
        if not name or len(name) > 100:
            raise invalid("Enter the person's name.")
        if not isinstance(areas, list) or not areas or any(a not in AREAS for a in areas):
            raise invalid("Tick at least one thing they can manage.")
        access.db(access.store.save_admin, email, name, [a for a in AREAS if a in areas], raw.get("canDelete") is True, who)
        return respond({"saved": True})

    @app.delete("/v1/admin/team/{ident}", include_in_schema=False)
    def remove(ident: str, request: Request):
        who = access.require_owner(request)
        try:
            key = str(uuid.UUID(ident))
        except ValueError:
            key = ""
        if not key or not access.db(access.store.remove_admin, key, who):
            raise ApiError(404, "NOT_FOUND", "That person is not on the team.")
        return respond({"removed": True})

    @app.get("/v1/admin/activity", include_in_schema=False)
    def activity(request: Request):
        access.require_owner(request)
        return respond({"activity": access.db(access.store.list_activity)})
