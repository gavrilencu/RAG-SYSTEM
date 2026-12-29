"""Politica de acces pe grupe: cine e administrator, cine poate folosi asistentul, cine vede fiecare document."""
from __future__ import annotations

import json, threading, time
from pydantic import BaseModel, Field

import config

ACCESS_FILE = config.DATA / "access.json"
USERS_FILE = config.DATA / "users.json"
_lock = threading.Lock()


class GroupRef(BaseModel):
    dn: str
    name: str = ""


class Policy(BaseModel):
    auth_mode: str = "public"                                  # public | ldap
    admin_groups: list[GroupRef] = Field(default_factory=list)
    user_groups: list[GroupRef] = Field(default_factory=list)  # gol = orice utilizator LDAP autentificat
    documents: dict[str, list[GroupRef]] = Field(default_factory=dict)  # gol / lipsă = toți


def load() -> Policy:
    if ACCESS_FILE.exists():
        return Policy.model_validate_json(ACCESS_FILE.read_text("utf-8"))
    return Policy()


def save(p: Policy):
    with _lock:
        ACCESS_FILE.write_text(p.model_dump_json(indent=2), "utf-8")


def _norm(dn: str) -> str:
    return dn.strip().lower()


def role_for(group_dns: list[str], p: Policy | None = None) -> str | None:
    """admin | user | None (fără acces)."""
    p = p or load()
    mine = {_norm(d) for d in group_dns}
    if any(_norm(g.dn) in mine for g in p.admin_groups):
        return "admin"
    if not p.user_groups or any(_norm(g.dn) in mine for g in p.user_groups):
        return "user"
    import library
    if mine & library.staff_groups():        # contributorii / validatorii unui spațiu intră în aplicație
        return "user"
    return None


def allowed_sources(identity: dict | None, all_sources: list[str], p: Policy | None = None) -> set[str]:
    """Documentele folosite în răspunsuri pentru această identitate:
    - biblioteca: versiunea activă, aprobată, valabilă azi, dintr-un spațiu unde e cititor (și pentru administratori);
    - surse externe: dacă e cititor în spațiul sursei și trece de restricția pe grupe a documentului (dacă are);
    - fișiere încărcate manual (rămase de dinainte de bibliotecă): restricția pe grupe a documentului."""
    import library, storage
    p = p or load()
    admin = bool(identity) and identity.get("role") == "admin"
    mine = {_norm(g["dn"]) for g in (identity or {}).get("groups", [])}
    lib = library.visible(identity)
    readable = {sp["id"] for sp in library.spaces() if "reader" in library.roles(identity, sp)}
    spaces_of = storage.source_spaces()
    out = set()
    for src in all_sources:
        if src.startswith("lib:"):
            if src in lib:
                out.add(src)
            continue
        ref = storage.parse_id(src)
        acl = p.documents.get(src) or []
        in_acl = not acl or any(_norm(g.dn) in mine for g in acl)
        in_space = not ref or spaces_of.get(ref[0], "general") in readable     # spațiu inexistent -> doar administratorii
        if admin or (in_acl and in_space):
            out.add(src)
    return out


def _users() -> dict:
    return json.loads(USERS_FILE.read_text("utf-8")) if USERS_FILE.exists() else {}


def record_login(user: dict, role: str):
    with _lock:
        users = _users()
        prev = users.get(user["username"].lower(), {})
        users[user["username"].lower()] = {
            "username": user["username"], "name": user.get("name", ""), "email": user.get("email", ""),
            "dn": user.get("dn", ""), "groups": user.get("groups", []), "role": role,
            "last_login": int(time.time()), "logins": prev.get("logins", 0) + 1, "first_login": prev.get("first_login", int(time.time())),
        }
        USERS_FILE.write_text(json.dumps(users, indent=2, ensure_ascii=False), "utf-8")


def get_user(username: str) -> dict | None:
    return _users().get(username.lower())


def list_users() -> list[dict]:
    p = load()
    out = []
    for u in _users().values():
        u = dict(u)
        u["role"] = role_for([g["dn"] for g in u.get("groups", [])], p)   # rolul actual, după politica curentă
        out.append(u)
    return sorted(out, key=lambda u: -u.get("last_login", 0))


# ---------- protecție la încercări repetate ----------
_fails: dict[str, list[float]] = {}


def too_many_attempts(key: str, limit: int = 5, window: int = 300) -> bool:
    now = time.time()
    _fails[key] = [t for t in _fails.get(key, []) if now - t < window]
    return len(_fails[key]) >= limit


def register_failure(key: str):
    _fails.setdefault(key, []).append(time.time())


def clear_failures(key: str):
    _fails.pop(key, None)
