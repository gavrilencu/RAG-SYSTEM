"""Login automat cu contul Windows (Kerberos / SPNEGO „Negotiate”).

Configurare (la nivel de server, prin variabile de mediu — keytab-ul este infrastructură, nu setare din UI):
  RAG_SSO_ENABLED=1
  RAG_SSO_HOSTNAME=rag.companie.local     # numele din SPN-ul HTTP/rag.companie.local
  RAG_SSO_REALM=COMPANIE.LOCAL            # se acceptă doar utilizatori din acest realm
  KRB5_KTNAME=/etc/rag/rag.keytab         # keytab-ul serviciului (Linux); pe Windows în domeniu se folosește SSPI

Utilizatorul e identificat din tichetul Kerberos; grupele (deci rolul) se citesc din LDAP, ca la login-ul cu parolă."""
from __future__ import annotations

import base64, os
from pathlib import Path


def settings() -> dict:
    return {"enabled": os.environ.get("RAG_SSO_ENABLED", "").lower() in ("1", "true", "yes"),
            "hostname": os.environ.get("RAG_SSO_HOSTNAME", ""),
            "realm": os.environ.get("RAG_SSO_REALM", "").upper(),
            "keytab": os.environ.get("KRB5_KTNAME", "").removeprefix("FILE:")}


class SsoError(Exception):
    pass


def accept(authorization: str) -> tuple[str, str | None]:
    """Validează tokenul „Negotiate <base64>”. Întoarce (nume utilizator, token de răspuns pentru client sau None)."""
    import spnego
    cfg = settings()
    if not authorization.lower().startswith("negotiate "):
        raise SsoError("Lipsește tokenul Negotiate")
    try:
        in_token = base64.b64decode(authorization.split(" ", 1)[1].strip())
    except Exception:
        raise SsoError("Token Negotiate invalid")
    if in_token.startswith(b"NTLMSSP"):
        raise SsoError("Browserul a trimis NTLM în loc de Kerberos — adresa nu e în zona Intranet sau SPN-ul lipsește")
    try:
        ctx = spnego.server(hostname=cfg["hostname"] or None, service="HTTP", protocol="kerberos")
        out = ctx.step(in_token)
    except Exception as e:
        raise SsoError(f"Tichet Kerberos respins: {str(e).splitlines()[0][:200]}")
    if not ctx.complete:
        raise SsoError("Autentificare Kerberos incompletă")
    principal = str(ctx.client_principal or "")
    user, _, realm = principal.partition("@")
    if cfg["realm"] and realm.upper() != cfg["realm"]:
        raise SsoError(f"Realm neacceptat: {realm}")
    if not user:
        raise SsoError("Utilizator necunoscut în tichet")
    return user, base64.b64encode(out).decode() if out else None


def status() -> dict:
    cfg = settings()
    kt = cfg["keytab"]
    try:
        import spnego  # noqa: F401
        lib = True
    except Exception:
        lib = False
    return {**cfg, "library": lib, "keytab_found": bool(kt) and Path(kt).is_file(),
            "spn": f"HTTP/{cfg['hostname']}" if cfg["hostname"] else ""}
