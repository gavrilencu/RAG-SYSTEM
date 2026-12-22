"""Autentificare: admin local (acces de urgență) + utilizatori LDAP. Token semnat HMAC (identitate + rol).

Grupele utilizatorului nu stau în token: rolul se recalculează la fiecare cerere din grupele înregistrate
la autentificare și politica curentă — retragerea unui acces are efect imediat."""
import base64, hashlib, hmac, json, os, secrets, time
from fastapi import Header, HTTPException, Query
import access, config

SECRET_FILE = config.DATA / "secret.key"
if not SECRET_FILE.exists():
    SECRET_FILE.write_bytes(secrets.token_bytes(32))
SECRET = SECRET_FILE.read_bytes()
TOKEN_TTL = 12 * 3600
DEFAULT_PASSWORD = os.environ.get("RAG_ADMIN_PASSWORD", "admin")
LOCAL_ADMIN = "local:admin"


def hash_password(pw: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), 200_000).hex()
    return f"{salt}${dk}"


def verify_password(pw: str) -> bool:
    stored = config.get().admin_password_hash
    if not stored:                                  # încă nesetată -> parola implicită
        return hmac.compare_digest(pw, DEFAULT_PASSWORD)
    salt, dk = stored.split("$", 1)
    return hmac.compare_digest(hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), 200_000).hex(), dk)


def using_default_password() -> bool:
    return not config.get().admin_password_hash


def make_token(sub: str = LOCAL_ADMIN) -> str:
    now = int(time.time())
    payload = base64.urlsafe_b64encode(json.dumps({"sub": sub, "iat": now, "exp": now + TOKEN_TTL}).encode()).decode()
    sig = hmac.new(SECRET, payload.encode(), hashlib.sha256).hexdigest()
    return f"{payload}.{sig}"


def _parse(token: str) -> dict | None:
    try:
        payload, sig = token.rsplit(".", 1)
        if not hmac.compare_digest(sig, hmac.new(SECRET, payload.encode(), hashlib.sha256).hexdigest()):
            return None
        data = json.loads(base64.urlsafe_b64decode(payload))
        return data if data.get("exp", 0) > time.time() else None
    except Exception:
        return None


def identity_from_token(token: str | None) -> dict | None:
    """Identitatea curentă (cu rolul recalculat) sau None."""
    data = _parse(token or "")
    if not data:
        return None
    sub = data.get("sub", LOCAL_ADMIN)
    if sub == LOCAL_ADMIN:
        return {"sub": sub, "username": "admin", "name": "Administrator local", "email": "", "role": "admin",
                "groups": [], "source": "local"}
    user = access.get_user(sub)
    if not user:
        return None
    role = access.role_for([g["dn"] for g in user.get("groups", [])])
    if not role:
        return None                                  # accesul a fost retras între timp
    return {"sub": sub, "username": user["username"], "name": user.get("name", ""), "email": user.get("email", ""),
            "role": role, "groups": user.get("groups", []), "source": "ldap"}


def _token(authorization: str, token_q: str | None) -> str:
    return authorization.removeprefix("Bearer ").strip() or (token_q or "")


def optional_identity(authorization: str = Header(default=""), token: str | None = Query(default=None)) -> dict | None:
    return identity_from_token(_token(authorization, token))


def require_user(authorization: str = Header(default=""), token: str | None = Query(default=None)) -> dict | None:
    """Mod public: oricine (anonim = None). Mod LDAP: obligatoriu autentificat."""
    ident = identity_from_token(_token(authorization, token))
    if ident is None and access.load().auth_mode == "ldap":
        raise HTTPException(401, "Autentificare necesară")
    return ident


def require_admin(authorization: str = Header(default=""), token: str | None = Query(default=None)) -> dict:
    ident = identity_from_token(_token(authorization, token))
    if ident is None:
        raise HTTPException(401, "Autentificare necesară")
    if ident["role"] != "admin":
        raise HTTPException(403, "Nu ai drept de administrare")
    return ident
