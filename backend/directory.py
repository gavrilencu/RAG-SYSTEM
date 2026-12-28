"""Integrare LDAP / Active Directory: configurare, autentificare, căutare utilizatori și grupe."""
from __future__ import annotations

import base64, hashlib, json, ssl, threading
from cryptography.fernet import Fernet, InvalidToken
from ldap3 import ALL_ATTRIBUTES, SUBTREE, Connection, Server, Tls
from ldap3.core.exceptions import LDAPBindError, LDAPException, LDAPInvalidCredentialsResult
from ldap3.utils.conv import escape_filter_chars
from pydantic import BaseModel

import config

LDAP_FILE = config.DATA / "ldap.json"
AD_NESTED = "1.2.840.113556.1.4.1941"          # LDAP_MATCHING_RULE_IN_CHAIN (grupe imbricate în AD)


class LdapConfig(BaseModel):
    enabled: bool = False
    preset: str = "ad"                          # ad | openldap
    server_url: str = ""                        # ex. ldaps://dc.companie.local:636 (gol = neconfigurat)
    start_tls: bool = False
    verify_cert: bool = True
    bind_dn: str = ""                           # cont de serviciu (citire director)
    bind_password: str = ""                     # stocată criptat pe disc
    base_dn: str = ""                           # ex. DC=companie,DC=local
    user_filter: str = "(&(objectCategory=person)(objectClass=user)(sAMAccountName={username}))"
    user_search_filter: str = "(&(objectCategory=person)(objectClass=user)(|(sAMAccountName=*{q}*)(displayName=*{q}*)(mail=*{q}*)))"
    username_attr: str = "sAMAccountName"
    display_attr: str = "displayName"
    email_attr: str = "mail"
    group_filter: str = "(objectClass=group)"
    group_name_attr: str = "cn"
    member_attr: str = "member"
    nested_groups: bool = True                  # doar Active Directory
    timeout: int = 8


PRESETS = {
    "ad": {},
    "openldap": dict(
        server_url="ldap://ldap.companie.local:389", base_dn="dc=companie,dc=local",
        user_filter="(&(objectClass=inetOrgPerson)(uid={username}))",
        user_search_filter="(&(objectClass=inetOrgPerson)(|(uid=*{q}*)(cn=*{q}*)(mail=*{q}*)))",
        username_attr="uid", display_attr="cn", email_attr="mail",
        group_filter="(|(objectClass=groupOfNames)(objectClass=groupOfUniqueNames)(objectClass=posixGroup))",
        group_name_attr="cn", member_attr="member", nested_groups=False),
}


# ---------- stocare (parola criptată cu cheia locală a serverului) ----------
def _fernet() -> Fernet:
    key = (config.DATA / "secret.key").read_bytes()
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(b"ldap:" + key).digest()))


_lock = threading.Lock()


def load() -> LdapConfig:
    if not LDAP_FILE.exists():
        return LdapConfig()
    data = json.loads(LDAP_FILE.read_text("utf-8"))
    enc = data.pop("bind_password_enc", "")
    cfg = LdapConfig.model_validate(data)
    if enc:
        try:
            cfg.bind_password = _fernet().decrypt(enc.encode()).decode()
        except InvalidToken:
            cfg.bind_password = ""
    return cfg


def save(cfg: LdapConfig):
    data = cfg.model_dump(exclude={"bind_password"})
    data["bind_password_enc"] = _fernet().encrypt(cfg.bind_password.encode()).decode() if cfg.bind_password else ""
    with _lock:
        LDAP_FILE.write_text(json.dumps(data, indent=2, ensure_ascii=False), "utf-8")


def public(cfg: LdapConfig) -> dict:
    d = cfg.model_dump(exclude={"bind_password"})
    d["has_password"] = bool(cfg.bind_password)
    return d


# ---------- conexiune ----------
class LdapError(Exception):
    pass


def _server(cfg: LdapConfig) -> Server:
    use_ssl = cfg.server_url.lower().startswith("ldaps://")
    tls = Tls(validate=ssl.CERT_REQUIRED if cfg.verify_cert else ssl.CERT_NONE) if (use_ssl or cfg.start_tls) else None
    return Server(cfg.server_url, use_ssl=use_ssl, tls=tls, connect_timeout=cfg.timeout)


def configured(cfg: LdapConfig | None = None) -> bool:
    cfg = cfg or load()
    return bool(cfg.server_url.strip() and cfg.base_dn.strip())


NOT_CONFIGURED = "Directorul LDAP nu este configurat. Completați serverul și Base DN în Administrare → Utilizatori și acces."


def _friendly(e: Exception, cfg: LdapConfig) -> str:
    msg = str(e)
    low = msg.lower()
    if "invalid server address" in low or "socket" in low or "getaddrinfo" in low or "timed out" in low or "unreachable" in low:
        return f"Serverul LDAP {cfg.server_url} nu poate fi contactat (adresă greșită, DNS sau firewall)."
    if "certificate" in low or "ssl" in low:
        return f"Eroare de certificat TLS la {cfg.server_url}. Verificați certificatul sau dezactivați temporar verificarea."
    return f"Eroare LDAP: {msg}"


def _connect(cfg: LdapConfig, user: str | None = None, password: str | None = None) -> Connection:
    if not configured(cfg):
        raise LdapError(NOT_CONFIGURED)
    if user is not None and not password:
        raise LdapError("Parolă goală")              # previne „bind anonim” acceptat de unele servere
    try:
        conn = Connection(_server(cfg), user=user if user is not None else (cfg.bind_dn or None),
                          password=password if user is not None else (cfg.bind_password or None),
                          receive_timeout=cfg.timeout, raise_exceptions=True, read_only=True)
        if cfg.start_tls and not cfg.server_url.lower().startswith("ldaps://"):
            conn.open()
            conn.start_tls()
        conn.bind()
        return conn
    except (LDAPBindError, LDAPInvalidCredentialsResult) as e:
        raise LdapError("Date de autentificare incorecte") from e
    except LDAPException as e:
        raise LdapError(_friendly(e, cfg)) from e


def _first(entry, attr: str) -> str:
    try:
        v = entry[attr].value
    except Exception:
        return ""
    if isinstance(v, list):
        v = v[0] if v else ""
    return str(v or "")


def _user_dict(cfg: LdapConfig, e) -> dict:
    return {"dn": e.entry_dn, "username": _first(e, cfg.username_attr),
            "name": _first(e, cfg.display_attr) or _first(e, "cn") or _first(e, cfg.username_attr),
            "email": _first(e, cfg.email_attr)}


def _groups_of(conn: Connection, cfg: LdapConfig, user_dn: str) -> list[dict]:
    dn = escape_filter_chars(user_dn)
    if cfg.nested_groups and cfg.preset == "ad":
        flt = f"(&{cfg.group_filter}({cfg.member_attr}:{AD_NESTED}:={dn}))"
    else:
        flt = f"(&{cfg.group_filter}(|({cfg.member_attr}={dn})(uniqueMember={dn})))"
    conn.search(cfg.base_dn, flt, SUBTREE, attributes=[cfg.group_name_attr])
    return sorted(({"dn": g.entry_dn, "name": _first(g, cfg.group_name_attr)} for g in conn.entries), key=lambda g: g["name"].lower())


def _find_user(conn: Connection, cfg: LdapConfig, username: str):
    flt = cfg.user_filter.replace("{username}", escape_filter_chars(username))
    conn.search(cfg.base_dn, flt, SUBTREE, attributes=[cfg.username_attr, cfg.display_attr, cfg.email_attr, "cn"], size_limit=2)
    if len(conn.entries) != 1:
        return None
    return conn.entries[0]


# ---------- operații publice ----------
def authenticate(username: str, password: str, cfg: LdapConfig | None = None) -> dict:
    """1) caută utilizatorul cu contul de serviciu, 2) verifică parola prin bind cu DN-ul lui, 3) citește grupele."""
    cfg = cfg or load()
    username = username.strip()
    if not cfg.enabled:
        raise LdapError("Autentificarea LDAP nu este activată")
    if not username or not password:
        raise LdapError("Utilizator și parolă obligatorii")
    svc = _connect(cfg)
    try:
        entry = _find_user(svc, cfg, username)
        if entry is None:
            raise LdapError("Date de autentificare incorecte")
        user = _user_dict(cfg, entry)
        _connect(cfg, user["dn"], password).unbind()     # verificarea parolei
        user["groups"] = _groups_of(svc, cfg, user["dn"])
        return user
    finally:
        svc.unbind()


def lookup_user(username: str, cfg: LdapConfig | None = None) -> dict | None:
    """Profilul + grupele unui utilizator, fără parolă (pentru verificarea accesului din Admin)."""
    cfg = cfg or load()
    svc = _connect(cfg)
    try:
        entry = _find_user(svc, cfg, username)
        if entry is None:
            return None
        user = _user_dict(cfg, entry)
        user["groups"] = _groups_of(svc, cfg, user["dn"])
        return user
    finally:
        svc.unbind()


def search_users(q: str, limit: int = 25, cfg: LdapConfig | None = None) -> list[dict]:
    cfg = cfg or load()
    flt = cfg.user_search_filter.replace("{q}", escape_filter_chars(q.strip()) or "*").replace("**", "*")
    svc = _connect(cfg)
    try:
        svc.search(cfg.base_dn, flt, SUBTREE, attributes=[cfg.username_attr, cfg.display_attr, cfg.email_attr, "cn"], size_limit=limit)
        return [_user_dict(cfg, e) for e in svc.entries]
    except LDAPException as e:
        if "sizeLimit" in str(e):
            return [_user_dict(cfg, e2) for e2 in svc.entries]
        raise LdapError(str(e)) from e
    finally:
        svc.unbind()


def search_groups(q: str = "", limit: int = 50, cfg: LdapConfig | None = None) -> list[dict]:
    cfg = cfg or load()
    term = escape_filter_chars(q.strip())
    flt = f"(&{cfg.group_filter}({cfg.group_name_attr}=*{term}*))" if term else cfg.group_filter
    svc = _connect(cfg)
    try:
        try:
            svc.search(cfg.base_dn, flt, SUBTREE, attributes=[cfg.group_name_attr, "description", cfg.member_attr], size_limit=limit)
        except LDAPException as e:
            if "sizeLimit" not in str(e):
                raise
        out = []
        for g in svc.entries:
            try:
                members = g[cfg.member_attr].values
            except Exception:
                members = []
            out.append({"dn": g.entry_dn, "name": _first(g, cfg.group_name_attr), "description": _first(g, "description"),
                        "members": len(members)})
        return sorted(out, key=lambda g: g["name"].lower())
    finally:
        svc.unbind()


def test(cfg: LdapConfig) -> dict:
    """Verifică pas cu pas: conexiune + cont de serviciu, căutare utilizatori, căutare grupe."""
    steps = []
    try:
        svc = _connect(cfg)
        steps.append({"step": "Conexiune și autentificare cont de serviciu", "ok": True, "detail": cfg.server_url})
    except LdapError as e:
        return {"ok": False, "steps": [{"step": "Conexiune și autentificare cont de serviciu", "ok": False, "detail": str(e)}]}
    try:
        flt = cfg.user_search_filter.replace("{q}", "").replace("**", "*")
        try:
            svc.search(cfg.base_dn, flt, SUBTREE, attributes=[cfg.username_attr, cfg.display_attr], size_limit=200)
        except LDAPException as e:
            if "sizeLimit" not in str(e):
                raise
        users = len(svc.entries)
        sample = [_first(e, cfg.display_attr) or _first(e, cfg.username_attr) for e in svc.entries[:3]]
        steps.append({"step": "Căutare utilizatori", "ok": users > 0,
                      "detail": f"{users}{'+' if users >= 200 else ''} utilizatori găsiți" + (f" (ex. {', '.join(sample)})" if sample else " — verifică Base DN și filtrul")})
        try:
            svc.search(cfg.base_dn, cfg.group_filter, SUBTREE, attributes=[cfg.group_name_attr], size_limit=500)
        except LDAPException as e:
            if "sizeLimit" not in str(e):
                raise
        groups = len(svc.entries)
        steps.append({"step": "Căutare grupe", "ok": groups > 0, "detail": f"{groups}{'+' if groups >= 500 else ''} grupe găsite"})
    except LDAPException as e:
        steps.append({"step": "Căutare în director", "ok": False, "detail": str(e)})
    finally:
        svc.unbind()
    return {"ok": all(s["ok"] for s in steps), "steps": steps}
