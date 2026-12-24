"""Accounts: login checks, saving, and that students only ever see their own data.

The storage tests need a throwaway Postgres: set TEST_DATABASE_URL, otherwise they are skipped.
"""

import os
import time
from types import SimpleNamespace

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi.testclient import TestClient

from pathfinder.accounts.auth import TokenVerifier
from pathfinder.accounts.store import Store
from pathfinder.api.app import create_app
from pathfinder.api.settings import Settings

AUTH_URL = "https://auth.example.test/neondb/auth"
ORIGIN = "https://auth.example.test"
KEY = Ed25519PrivateKey.generate()
DB = os.environ.get("TEST_DATABASE_URL")
needs_db = pytest.mark.skipif(not DB, reason="TEST_DATABASE_URL not set")


def verifier():
    keys = SimpleNamespace(get_signing_key_from_jwt=lambda _t: SimpleNamespace(key=KEY.public_key()))
    return TokenVerifier(AUTH_URL, keys)


def token(sub="student-1", key=KEY, **over):
    claims = {"sub": sub, "iss": ORIGIN, "aud": ORIGIN, "exp": time.time() + 600, **over}
    return {"authorization": f"Bearer {jwt.encode(claims, key, algorithm='EdDSA')}"}


def client(store=None):
    settings = Settings(log_requests=False, cors_allowed_origins=("https://site.example",))
    return TestClient(create_app(settings, verifier=verifier(), store=store or Store("postgresql://nobody@127.0.0.1:1/none")))


def test_accounts_off_without_configuration():
    c = TestClient(create_app(Settings(log_requests=False)))
    assert c.get("/v1/me").status_code == 503
    assert c.get("/health").status_code == 200


@pytest.mark.parametrize("headers", [
    {}, {"authorization": "Bearer nonsense"}, token(exp=time.time() - 3600), token(aud="https://other.test"),
    token(iss="https://other.test"), token(key=Ed25519PrivateKey.generate()),
])
def test_bad_logins_are_rejected(headers):
    assert client().get("/v1/me", headers=headers).status_code == 401


def test_database_down_is_a_clear_503():
    r = client().get("/v1/me", headers=token())
    assert r.status_code == 503 and r.json()["error"]["code"] == "ACCOUNTS_UNAVAILABLE"


def test_browser_preflight_allows_the_login_header():
    r = client().options("/v1/me/survey", headers={"origin": "https://site.example", "access-control-request-method": "PUT"})
    assert "PUT" in r.headers["access-control-allow-methods"] and "Authorization" in r.headers["access-control-allow-headers"]


@needs_db
def test_save_retake_isolation_and_delete():
    store = Store(DB)
    c = client(store)
    a, b = token("test-a"), token("test-b")
    for who in (a, b):
        c.delete("/v1/me", headers=who)

    r = c.put("/v1/me/survey", headers=a, json={"profile": {"interests": ["security_investigation"], "email": "x@y.z"}})
    assert r.status_code == 200
    saved = c.get("/v1/me", headers=a).json()["survey"]
    assert saved["profile"] == {"interests": ["security_investigation"]} and saved["matches"]

    c.put("/v1/me/survey", headers=a, json={"profile": {"budget": "none", "workStyles": ["investigating"]}})
    assert "interests" not in c.get("/v1/me", headers=a).json()["survey"]["profile"]  # retake replaces

    career = c.get("/v1/careers").json()["careers"][0]["careerId"]
    assert c.put("/v1/me/progress", headers=a, json={"careerId": career, "done": ["r2", "r1", "r1"]}).status_code == 200
    assert c.get("/v1/me", headers=a).json()["progress"] == {career: ["r1", "r2"]}
    assert c.put("/v1/me/progress", headers=a, json={"careerId": "career_nope", "done": []}).status_code == 404

    assert c.get("/v1/me", headers=b).json() == {"survey": None, "progress": {}, "isAdmin": False}  # only your own data
    assert c.delete("/v1/me", headers=a).status_code == 200
    assert c.get("/v1/me", headers=a).json() == {"survey": None, "progress": {}, "isAdmin": False}
