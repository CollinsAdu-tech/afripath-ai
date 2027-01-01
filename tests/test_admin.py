"""Admin content: only the admin can change it, visitors only see what is visible."""

import pytest

from pathfinder.accounts.store import Store
from pathfinder.api.app import create_app
from pathfinder.api.settings import Settings
from fastapi.testclient import TestClient

from test_accounts import DB, needs_db, token, verifier

pytestmark = needs_db


@pytest.fixture
def client():
    store = Store(DB)
    with store._connect() as c:
        c.execute("CREATE SCHEMA IF NOT EXISTS neon_auth")
        c.execute('CREATE TABLE IF NOT EXISTS neon_auth."user" (id text PRIMARY KEY, email text, "emailVerified" boolean)')
        c.execute('DELETE FROM neon_auth."user"')
        for row in (("boss", "Boss@Example.com", True), ("faker", "boss@example.com", False), ("student", "s@example.com", True)):
            c.execute('INSERT INTO neon_auth."user" VALUES (%s, %s, %s)', row)
        c.execute("DELETE FROM site_content")
        c.execute("DELETE FROM site_seeded")
        c.execute("DELETE FROM site_admins")
        c.execute("DELETE FROM site_activity")
    settings = Settings(log_requests=False, admin_emails=("boss@example.com",))
    return TestClient(create_app(settings, verifier=verifier(), store=store))


@pytest.mark.parametrize("who", ["student", "faker", "nobody"])
def test_only_the_verified_admin_may_change_things(client, who):
    for method, path in (("get", "/v1/admin/content"), ("post", "/v1/admin/content/mentorship")):
        r = client.request(method, path, headers=token(who), **({"json": {"title": "x"}} if method == "post" else {}))
        assert r.status_code == 403
    assert client.get("/v1/admin/content").status_code == 401
    assert client.get("/v1/me", headers=token(who)).json()["isAdmin"] is False


def test_add_hide_edit_delete(client):
    boss = token("boss")
    assert client.get("/v1/me", headers=boss).json()["isAdmin"] is True
    start = client.get("/v1/content").json()["opportunities"]
    assert start and not any(o["verified"] for o in start)  # current leads carried over

    r = client.post("/v1/admin/content/mentorship", headers=boss, json={"title": "Mentor A", "url": "https://a.example"})
    ident = r.json()["id"]
    assert [m["title"] for m in client.get("/v1/content").json()["mentorship"]] == ["Mentor A"]
    client.put(f"/v1/admin/content/mentorship/{ident}", headers=boss, json={"title": "Mentor B", "visible": False})
    assert client.get("/v1/content").json()["mentorship"] == []
    assert client.get("/v1/admin/content", headers=boss).json()["mentorship"][0]["title"] == "Mentor B"
    assert client.delete(f"/v1/admin/content/mentorship/{ident}", headers=boss).status_code == 200
    assert client.delete(f"/v1/admin/content/mentorship/{ident}", headers=boss).status_code == 404

    for o in start:  # deleted starting leads stay deleted
        client.delete(f"/v1/admin/content/opportunity/{o['id']}", headers=boss)
    assert client.get("/v1/content").json()["opportunities"] == []


@pytest.mark.parametrize("bad", [
    {}, {"title": "x", "url": "javascript:alert(1)"}, {"title": "x", "deadline": "2027-02-30"},
    {"title": "x" * 201}, {"title": 5},
])
def test_bad_input_is_refused(client, bad):
    assert client.post("/v1/admin/content/opportunity", headers=token("boss"), json=bad).status_code == 422


def test_a_review_needs_permission_before_it_is_shown(client):
    boss, path = token("boss"), "/v1/admin/content/review"
    review = {"title": "Test Student", "quote": "Sample words"}
    assert client.post(path, headers=token("student"), json=review).status_code == 403
    assert client.post(path, headers=boss, json=review).status_code == 422  # no consent
    assert client.post(path, headers=boss, json={"title": "x", "consent": True}).status_code == 422  # no words
    assert client.post(path, headers=boss, json={**review, "visible": False}).status_code == 200
    assert client.get("/v1/content").json()["reviews"] == []
    assert client.post(path, headers=boss, json={**review, "consent": True}).status_code == 200
    assert [r["quote"] for r in client.get("/v1/content").json()["reviews"]] == ["Sample words"]


def test_anyone_can_send_feedback_but_only_the_admin_reads_it(client, monkeypatch):
    from pathfinder.accounts import feedback

    with Store(DB)._connect() as c:
        c.execute("DELETE FROM site_feedback")
    assert client.post("/v1/feedback", json={"message": "Sample words"}).status_code == 200
    assert client.post("/v1/feedback", json={"message": "  "}).status_code == 422
    assert client.post("/v1/feedback", json={"message": "x" * 1501}).status_code == 422
    assert client.post("/v1/feedback", json={"message": "bot", "website": "x"}).status_code == 200
    assert client.get("/v1/admin/feedback").status_code == 401
    assert client.get("/v1/admin/feedback", headers=token("student")).status_code == 403
    items = client.get("/v1/admin/feedback", headers=token("boss")).json()["feedback"]
    assert [i["message"] for i in items] == ["Sample words"]
    monkeypatch.setattr(feedback, "HOURLY_LIMIT", 1)
    assert client.post("/v1/feedback", json={"message": "again"}).status_code == 429
    assert client.delete(f"/v1/admin/feedback/{items[0]['id']}", headers=token("boss")).status_code == 200


def test_co_admin_is_limited_to_what_the_owner_gave(client):
    boss, helper = token("boss"), token("student")
    who = {"email": "S@example.com", "name": "Test Helper", "areas": ["mentorship"]}
    assert client.post("/v1/admin/team", headers=helper, json=who).status_code == 403
    assert client.post("/v1/admin/team", headers=boss, json={**who, "areas": []}).status_code == 422
    assert client.post("/v1/admin/team", headers=boss, json={**who, "email": "boss@example.com"}).status_code == 422
    assert client.post("/v1/admin/team", headers=boss, json=who).status_code == 200

    me = client.get("/v1/me", headers=helper).json()
    assert (me["isAdmin"], me["isOwner"], me["areas"], me["canDelete"]) == (True, False, ["mentorship"], False)
    ident = client.post("/v1/admin/content/mentorship", headers=helper, json={"title": "Mentor A"}).json()["id"]
    assert client.put(f"/v1/admin/content/mentorship/{ident}", headers=helper, json={"title": "Mentor B"}).status_code == 200
    assert client.delete(f"/v1/admin/content/mentorship/{ident}", headers=helper).status_code == 403
    assert client.post("/v1/admin/content/opportunity", headers=helper, json={"title": "x"}).status_code == 403
    assert client.get("/v1/admin/content", headers=helper).json()["opportunities"] == []
    for path in ("/v1/admin/feedback", "/v1/admin/team", "/v1/admin/activity"):
        assert client.get(path, headers=helper).status_code == 403

    log = client.get("/v1/admin/activity", headers=boss).json()["activity"]
    assert [(a["name"], a["action"]) for a in log] == [("Test Helper", "edited"), ("Test Helper", "added"), ("Owner", "added")]
    assert {"field": "title", "from": "Mentor A", "to": "Mentor B"} in log[0]["changes"]

    member = client.get("/v1/admin/team", headers=boss).json()["members"][0]["id"]
    assert client.delete(f"/v1/admin/team/{member}", headers=boss).status_code == 200
    assert client.get("/v1/admin/content", headers=helper).status_code == 403
