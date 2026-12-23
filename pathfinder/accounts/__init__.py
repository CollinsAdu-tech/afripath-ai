"""Student accounts: verifying Neon Auth logins and saving data in Postgres.

Kept apart from the engine, which stays stateless. If DATABASE_URL or NEON_AUTH_URL is missing, the account
endpoints answer 503 and everything else works as before.
"""
