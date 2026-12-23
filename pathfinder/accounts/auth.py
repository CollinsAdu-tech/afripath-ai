"""Verifies the short-lived login token (JWT) that Neon Auth gives a signed-in student."""

from __future__ import annotations

import sys
from urllib.parse import urlsplit

import jwt

from ..api.errors import ApiError


class TokenVerifier:
    def __init__(self, auth_url: str, jwks_client: object | None = None) -> None:
        url = auth_url.rstrip("/")
        parts = urlsplit(url)
        # Neon sets both `iss` and `aud` to the origin of the auth URL.
        self.origin = f"{parts.scheme}://{parts.netloc}"
        self.jwks = jwks_client or jwt.PyJWKClient(f"{url}/.well-known/jwks.json", cache_keys=True, timeout=10)

    def user_id(self, authorization: str | None) -> str:
        scheme, _, token = (authorization or "").partition(" ")
        if scheme.lower() != "bearer" or not token.strip():
            raise ApiError(401, "NOT_SIGNED_IN", "Sign in to use this.")
        token = token.strip()
        try:
            key = self.jwks.get_signing_key_from_jwt(token).key
            claims = jwt.decode(token, key, algorithms=["EdDSA"], issuer=self.origin, audience=self.origin,
                                options={"require": ["exp", "sub"]}, leeway=30)
        except jwt.PyJWKClientConnectionError:
            raise ApiError(503, "ACCOUNTS_UNAVAILABLE", "Sign-in cannot be checked right now. Please try again.") from None
        except jwt.PyJWTError as e:
            # The reason helps with setup problems. The token itself is never logged.
            print(f"login token rejected: {type(e).__name__}", file=sys.stderr, flush=True)
            raise ApiError(401, "NOT_SIGNED_IN", "Your sign-in has expired. Please sign in again.") from None
        sub = claims.get("sub")
        if not isinstance(sub, str) or not sub or claims.get("role") == "anonymous":
            raise ApiError(401, "NOT_SIGNED_IN", "Sign in to use this.")
        return sub
