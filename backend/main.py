"""API RAG — FastAPI.  Pornire: python main.py  (http://localhost:8000, docs: /docs)"""
import json, sys, threading, time
from collections import Counter
from contextlib import asynccontextmanager
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")

import ollama, uvicorn
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, StreamingResponse
from pydantic import BaseModel

import access, auth, backup, config, directory, engine, monitor, sso, storage


@asynccontextmanager
async def lifespan(_):
    threading.Thread(target=lambda: (engine.warmup(), engine.enqueue_all()), daemon=True).start()
    threading.Thread(target=storage.scheduler, daemon=True).start()      # sincronizare automată S3
    threading.Thread(target=monitor.sampler, daemon=True).start()        # GPU / CPU / RAM / disc la 5 s
    threading.Thread(target=backup.scheduler, daemon=True).start()       # backup zilnic în S3
    yield


app = FastAPI(title="RAG Enterprise API", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
admin = Depends(auth.require_admin)


@app.middleware("http")
async def measure(request: Request, call_next):
    """Latența și statusul fiecărei cereri API + capturarea erorilor neprevăzute."""
    t = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception as e:
        route = getattr(request.scope.get("route"), "path", request.url.path)
        monitor.request(route, 500, (time.perf_counter() - t) * 1000)
        monitor.error("api", f"{request.method} {route}: {e}", e)
        raise
    route = getattr(request.scope.get("route"), "path", None)
    if route and route.startswith("/api/") and route != "/api/admin/monitoring":
        monitor.request(f"{request.method} {route}", response.status_code, (time.perf_counter() - t) * 1000)
    return response
User = Depends(auth.require_user)


def ndjson(gen):
    return StreamingResponse((json.dumps(e, ensure_ascii=False) + "\n" for e in gen),
                             media_type="application/x-ndjson", headers={"X-Accel-Buffering": "no"})


# ================= Public =================
@app.get("/api/health")
def health():
    try:
        loaded = [{"name": m.model, "vram": m.size_vram} for m in ollama.ps().models]
        ok = True
    except Exception:
        loaded, ok = [], False
    s = config.get()
    return {"ollama": ok, "loaded": loaded, "chunks": engine.collection().count(),
            "indexing": engine.is_busy(), "chat_model": s.chat_model, "embed_model": s.embed_model}


def visible(ident: dict | None) -> set[str]:
    """Documentele pe care identitatea curentă are voie să le vadă."""
    return access.allowed_sources(ident, engine.all_sources())


@app.get("/api/config")
def public_config(ident: dict | None = User):
    s = config.get()
    return {"chat_model": s.chat_model, "think": s.think and engine.supports_thinking(s.chat_model),
            "documents": len(visible(ident))}


DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
MEDIA = {".pdf": "application/pdf", ".docx": DOCX, ".xlsx": XLSX, ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8",
         ".csv": "text/plain; charset=utf-8", ".json": "text/plain; charset=utf-8", ".html": "text/plain; charset=utf-8"}


@app.get("/api/files/{name:path}")
def get_file(name: str, ident: dict | None = User, download: bool = False):
    """Fișierul original — doar dacă utilizatorul are acces la el (altfel 404, fără a confirma existența).
    Word: implicit textul (pentru vizualizatorul cu marcaj), cu ?download=1 fișierul original."""
    try:
        p = engine.doc_path(name)
    except ValueError:
        raise HTTPException(404, "Fișier inexistent")
    if not p.is_file() or p.suffix.lower() not in MEDIA or name not in visible(ident):
        raise HTTPException(404, "Fișier inexistent")
    if p.suffix.lower() in (".docx", ".xlsx") and not download:
        from extract import docx_text, xlsx_text
        return PlainTextResponse(docx_text(p) if p.suffix.lower() == ".docx" else xlsx_text(p))
    return FileResponse(p, media_type=MEDIA[p.suffix.lower()], content_disposition_type="attachment" if download else "inline", filename=p.name)


class ChatIn(BaseModel):
    q: str
    history: list[dict] = []


@app.post("/api/chat")
def chat(body: ChatIn, ident: dict | None = User):
    if not body.q.strip():
        raise HTTPException(400, "Întrebare goală")
    hist = [{"role": m["role"], "content": m["content"]} for m in body.history
            if m.get("role") in ("user", "assistant")]
    allowed = visible(ident)
    who = ident["username"] if ident else None

    def gen():
        try:
            yield from engine.chat_stream(body.q.strip(), hist, allowed, who)
        except Exception as e:
            monitor.error("chat", str(e), e)
            yield {"type": "error", "message": str(e)}
    return ndjson(gen())


# ================= Auth =================
class LoginIn(BaseModel):
    username: str = ""
    password: str


@app.post("/api/auth/login")
def login(body: LoginIn, request: Request):
    username = body.username.strip()
    key = f"{(username or 'admin').lower()}|{request.client.host if request.client else ''}"
    if access.too_many_attempts(key):
        raise HTTPException(429, "Prea multe încercări eșuate. Reîncearcă peste 5 minute.")

    # 1) administrator local (acces de urgență, funcționează și fără LDAP)
    if username.lower() in ("", "admin"):
        if auth.verify_password(body.password):
            access.clear_failures(key)
            return {"token": auth.make_token(), "default_password": auth.using_default_password(),
                    "user": auth.identity_from_token(auth.make_token())}
        if not username or not directory.load().enabled:
            access.register_failure(key); time.sleep(0.5)
            raise HTTPException(401, "Date de autentificare incorecte")

    # 2) utilizator LDAP
    try:
        user = directory.authenticate(username, body.password)
    except directory.LdapError as e:
        access.register_failure(key); time.sleep(0.5)
        msg = str(e)
        raise HTTPException(401 if "incorecte" in msg or "obligatorii" in msg else 503,
                            msg if "incorecte" in msg or "obligatorii" in msg else "Serverul de directoare nu răspunde. Contactează administratorul.")
    role = access.role_for([g["dn"] for g in user["groups"]])
    if not role:
        access.register_failure(key)
        raise HTTPException(403, "Contul tău nu face parte din grupele care au acces la asistent.")
    access.clear_failures(key)
    access.record_login(user, role)
    token = auth.make_token(user["username"].lower())
    return {"token": token, "user": auth.identity_from_token(token)}


@app.get("/api/auth/session")
def session(ident: dict | None = Depends(auth.optional_identity)):
    """Public: modul de acces + utilizatorul curent (dacă există)."""
    p = access.load()
    return {"auth_mode": p.auth_mode, "ldap_enabled": directory.load().enabled, "user": ident,
            "sso_enabled": sso.settings()["enabled"] and directory.load().enabled}


@app.get("/api/auth/sso")
def sso_login(authorization: str = Header(default="")):
    """Login automat cu contul Windows: 401 + „WWW-Authenticate: Negotiate” -> browserul trimite tichetul Kerberos."""
    if not sso.settings()["enabled"]:
        raise HTTPException(404, "Autentificarea automată nu este activată")
    if not authorization.lower().startswith("negotiate "):
        return JSONResponse({"detail": "Kerberos necesar"}, status_code=401, headers={"WWW-Authenticate": "Negotiate"})
    try:
        username, out = sso.accept(authorization)
    except sso.SsoError as e:
        return JSONResponse({"detail": str(e)}, status_code=401)      # fără WWW-Authenticate: fără bucle în browser
    try:
        user = directory.lookup_user(username)
    except directory.LdapError as e:
        monitor.error("sso", f"Căutare LDAP pentru {username}: {e}")
        raise HTTPException(503, "Serverul de directoare nu răspunde. Contactează administratorul.")
    if not user:
        raise HTTPException(403, "Contul tău nu a fost găsit în director.")
    role = access.role_for([g["dn"] for g in user["groups"]])
    if not role:
        raise HTTPException(403, "Contul tău nu face parte din grupele care au acces la asistent.")
    access.record_login(user, role)
    token = auth.make_token(user["username"].lower())
    return JSONResponse({"token": token, "user": auth.identity_from_token(token)},
                        headers={"WWW-Authenticate": f"Negotiate {out}"} if out else None)


@app.get("/api/admin/sso", dependencies=[Depends(auth.require_admin)])
def sso_status():
    return sso.status()


@app.get("/api/auth/me", dependencies=[admin])
def me():
    return {"ok": True, "default_password": auth.using_default_password()}


class PasswordIn(BaseModel):
    current: str
    new: str


@app.post("/api/auth/password", dependencies=[admin])
def change_password(body: PasswordIn):
    if not auth.verify_password(body.current):
        raise HTTPException(400, "Parola curentă este incorectă")
    if len(body.new) < 8:
        raise HTTPException(400, "Parola nouă trebuie să aibă minim 8 caractere")
    s = config.get().model_copy(update={"admin_password_hash": auth.hash_password(body.new)})
    config.save(s)
    return {"ok": True}


# ================= Admin: setări =================
@app.get("/api/admin/settings", dependencies=[admin])
def get_settings():
    return config.public(config.get())


@app.put("/api/admin/settings", dependencies=[admin])
def put_settings(body: dict):
    old = config.get()
    body.pop("admin_password_hash", None)
    body.pop("collection", None)
    try:
        new = config.Settings.model_validate({**old.model_dump(), **body})
    except Exception as e:
        raise HTTPException(422, str(e))
    rebuild = (new.embed_model, new.chunk_size, new.chunk_overlap) != (old.embed_model, old.chunk_size, old.chunk_overlap)
    if rebuild:
        tag = new.embed_model.replace(":", "-").replace("/", "-")
        new.collection = f"rag-{tag}-{new.chunk_size}-{new.chunk_overlap}"
    config.save(new)
    if rebuild:
        threading.Thread(target=engine.rebuild, daemon=True).start()
    if new.chat_model != old.chat_model or new.num_ctx != old.num_ctx:
        threading.Thread(target=engine.load_model, args=(new.chat_model,), daemon=True).start()
    return {"settings": config.public(new), "reindexing": rebuild}


# ================= Admin: modele =================
@app.get("/api/admin/models", dependencies=[admin])
def models():
    try:
        return {"models": engine.installed_models()}
    except Exception as e:
        raise HTTPException(503, f"Ollama indisponibil: {e}")


class ModelIn(BaseModel):
    name: str


@app.post("/api/admin/models/pull", dependencies=[admin])
def pull(body: ModelIn):
    def gen():
        try:
            for p in ollama.pull(body.name.strip(), stream=True):
                yield {"status": p.status, "completed": p.completed, "total": p.total}
            engine.capabilities.cache_clear()
            yield {"status": "success", "done": True}
        except Exception as e:
            yield {"status": "error", "error": str(e), "done": True}
    return ndjson(gen())


@app.post("/api/admin/models/load", dependencies=[admin])
def load(body: ModelIn):
    engine.load_model(body.name)
    return {"ok": True}


@app.post("/api/admin/models/unload", dependencies=[admin])
def unload(body: ModelIn):
    engine.unload_model(body.name)
    return {"ok": True}


@app.delete("/api/admin/models/{name:path}", dependencies=[admin])
def delete_model(name: str):
    s = config.get()
    if any(engine.same_model(name, m) for m in (s.chat_model, s.embed_model)):
        raise HTTPException(400, "Modelul este folosit în configurația activă")
    ollama.delete(name)
    return {"ok": True}


# ================= Admin: documente =================
@app.get("/api/admin/documents", dependencies=[admin])
def documents():
    acl = access.load().documents
    docs = [{**d, "access": [g.model_dump() for g in acl.get(d["name"], [])]} for d in engine.list_documents()]
    return {"documents": docs, "chunks": engine.collection().count()}


@app.post("/api/admin/documents", dependencies=[admin])
async def upload(request: Request, name: str):
    name = Path(name).name
    if Path(name).suffix.lower() not in engine.EXTS:
        raise HTTPException(400, f"Format nesuportat. Acceptat: {', '.join(sorted(engine.EXTS))}")
    data = await request.body()
    if not data:
        raise HTTPException(400, "Fișier gol")
    (config.DOCS_DIR / name).write_bytes(data)
    engine.enqueue(name, force=True)
    return {"name": name, "state": "queued"}


@app.delete("/api/admin/documents/{name:path}", dependencies=[admin])
def delete_document(name: str):
    if storage.parse_id(name):
        raise HTTPException(400, "Documentele din surse externe se șterg din sursă; la următoarea sincronizare dispar și de aici.")
    engine.delete_document(name)
    p = access.load()
    if p.documents.pop(name, None) is not None:
        access.save(p)
    return {"ok": True}


@app.post("/api/admin/documents/{name:path}/reindex", dependencies=[admin])
def reindex_document(name: str):
    engine.enqueue(name, force=True)
    return {"ok": True}


@app.post("/api/admin/reindex", dependencies=[admin])
def reindex_all():
    threading.Thread(target=engine.rebuild, daemon=True).start()
    return {"ok": True}


@app.get("/api/admin/search", dependencies=[admin])
def test_search(q: str):
    t = time.time()
    hits = engine.search(q)
    return {"hits": hits, "ms": int((time.time() - t) * 1000)}


# ================= Admin: statistici =================
@app.get("/api/admin/stats", dependencies=[admin])
def stats():
    qs = engine.recent_queries(5000)
    now = time.time()
    day = lambda ts: time.strftime("%Y-%m-%d", time.localtime(ts))
    per_day = Counter(day(q["ts"]) for q in qs if now - q["ts"] < 14 * 86400)
    days = [day(now - i * 86400) for i in range(13, -1, -1)]
    avg = lambda k: int(sum(q.get(k) or 0 for q in qs) / len(qs)) if qs else 0
    tps = [q["tokens_per_sec"] for q in qs if q.get("tokens_per_sec")]
    docs = engine.list_documents()
    return {
        "queries_total": len(qs),
        "queries_today": per_day.get(day(now), 0),
        "avg_first_token_ms": avg("first_token_ms"),
        "avg_total_ms": avg("total_ms"),
        "avg_retrieval_ms": avg("retrieval_ms"),
        "avg_tokens_per_sec": round(sum(tps) / len(tps), 1) if tps else 0,
        "documents": len(docs), "chunks": engine.collection().count(),
        "storage_bytes": sum(d["size"] for d in docs),
        "per_day": [{"day": d, "count": per_day.get(d, 0)} for d in days],
        "top_sources": Counter(s for q in qs for s in q.get("sources", [])).most_common(6),
        "models_used": Counter(q["model"] for q in qs).most_common(),
        "recent": qs[:25],
    }


# ================= Admin: LDAP =================
def _ldap_errors(fn):
    try:
        return fn()
    except directory.LdapError as e:
        raise HTTPException(502, str(e))


@app.get("/api/admin/ldap", dependencies=[admin])
def get_ldap():
    return {"config": directory.public(directory.load()), "presets": directory.PRESETS}


def _merge_ldap(body: dict) -> directory.LdapConfig:
    cur = directory.load()
    data = {**cur.model_dump(), **{k: v for k, v in body.items() if k not in ("has_password",)}}
    if not body.get("bind_password"):                # parola goală = păstrează parola salvată
        data["bind_password"] = cur.bind_password
    return directory.LdapConfig.model_validate(data)


@app.put("/api/admin/ldap", dependencies=[admin])
def put_ldap(body: dict):
    cfg = _merge_ldap(body)
    directory.save(cfg)
    return {"config": directory.public(cfg)}


@app.post("/api/admin/ldap/test", dependencies=[admin])
def test_ldap(body: dict):
    return directory.test(_merge_ldap(body))


@app.get("/api/admin/ldap/users", dependencies=[admin])
def ldap_users(q: str = ""):
    return {"users": _ldap_errors(lambda: directory.search_users(q))}


@app.get("/api/admin/ldap/groups", dependencies=[admin])
def ldap_groups(q: str = ""):
    return {"groups": _ldap_errors(lambda: directory.search_groups(q))}


@app.get("/api/admin/ldap/check", dependencies=[admin])
def ldap_check(username: str):
    """Simulare: ce rol și ce documente ar avea utilizatorul, după grupele lui din director."""
    user = _ldap_errors(lambda: directory.lookup_user(username))
    if not user:
        raise HTTPException(404, "Utilizatorul nu a fost găsit în director")
    role = access.role_for([g["dn"] for g in user["groups"]])
    docs = sorted(access.allowed_sources({"role": role, "groups": user["groups"]}, engine.all_sources())) if role else []
    return {"user": user, "role": role, "documents": docs, "total_documents": len(engine.all_sources())}


# ================= Admin: politica de acces =================
@app.get("/api/admin/access", dependencies=[admin])
def get_access():
    return access.load().model_dump()


@app.put("/api/admin/access")
def put_access(body: dict, ident: dict = admin):
    cur = access.load()
    new = access.Policy.model_validate({**cur.model_dump(), **{k: v for k, v in body.items() if k != "documents"}})
    if new.auth_mode not in ("public", "ldap"):
        raise HTTPException(422, "Mod de acces invalid")
    if new.auth_mode == "ldap" and not directory.load().enabled:
        raise HTTPException(400, "Activează și testează conexiunea LDAP înainte de a cere autentificare.")
    # protecție: un admin LDAP nu își poate retrage singur dreptul de administrare
    if ident["source"] == "ldap" and access.role_for([g["dn"] for g in ident["groups"]], new) != "admin":
        raise HTTPException(400, "Modificarea ți-ar retrage propriul drept de administrare.")
    access.save(new)
    return new.model_dump()


class DocAccessIn(BaseModel):
    groups: list[access.GroupRef] = []


@app.put("/api/admin/documents/{name:path}/access", dependencies=[admin])
def put_doc_access(name: str, body: DocAccessIn):
    if name not in engine.all_sources():
        raise HTTPException(404, "Document inexistent")
    p = access.load()
    if body.groups:
        p.documents[name] = body.groups
    else:
        p.documents.pop(name, None)
    access.save(p)
    return {"name": name, "access": [g.model_dump() for g in body.groups]}


@app.get("/api/admin/users", dependencies=[admin])
def list_users():
    return {"users": access.list_users()}


# ================= Admin: surse S3 =================
def _merge_source(body: dict, sid: str | None = None) -> storage.S3Source:
    cur = storage.get(sid) if sid else None
    data = {**(cur.model_dump() if cur else {}), **{k: v for k, v in body.items() if k not in ("has_secret", "status", "id")}}
    if cur:
        data["id"] = cur.id
        if not body.get("secret_key"):                 # gol = păstrează cheia salvată
            data["secret_key"] = cur.secret_key
    data["prefix"] = (data.get("prefix") or "").lstrip("/")
    if data.get("type") not in storage.PROVIDERS:
        raise HTTPException(422, "Tip de sursă necunoscut")
    return storage.Source.model_validate(data)


@app.get("/api/admin/storage", dependencies=[admin])
def list_storage():
    return {"sources": [storage.public(s) for s in storage.load()]}


@app.post("/api/admin/storage", dependencies=[admin])
def create_storage(body: dict):
    src = _merge_source(body)
    storage.save([*storage.load(), src])
    if src.enabled:
        threading.Thread(target=storage.sync, args=(src.id,), daemon=True).start()
    return storage.public(src)


@app.put("/api/admin/storage/{sid}", dependencies=[admin])
def update_storage(sid: str, body: dict):
    if not storage.get(sid):
        raise HTTPException(404, "Sursă inexistentă")
    src = _merge_source(body, sid)
    storage.save([src if s.id == sid else s for s in storage.load()])
    return storage.public(src)


@app.delete("/api/admin/storage/{sid}", dependencies=[admin])
def delete_storage(sid: str):
    if not storage.get(sid):
        raise HTTPException(404, "Sursă inexistentă")
    storage.remove_source(sid)
    return {"ok": True}


@app.post("/api/admin/storage/test", dependencies=[admin])
def test_storage(body: dict):
    return storage.test(_merge_source(body, body.get("id") or None))


@app.post("/api/admin/storage/{sid}/sync", dependencies=[admin])
def sync_storage(sid: str):
    if not storage.get(sid):
        raise HTTPException(404, "Sursă inexistentă")
    threading.Thread(target=storage.sync, args=(sid,), daemon=True).start()
    return {"ok": True}


# ================= Admin: monitorizare =================
@app.get("/api/admin/monitoring", dependencies=[admin])
def monitoring(window: int = 3600):
    window = max(300, min(window, 7 * 86400))
    snap = monitor.snapshot(engine.recent_queries(5000), window)
    try:
        snap["models"] = [{"name": m.model, "vram": m.size_vram} for m in ollama.ps().models]
        snap["ollama"] = True
    except Exception as e:
        snap["models"], snap["ollama"] = [], False
        snap["errors"].insert(0, {"ts": time.time(), "source": "ollama", "message": f"Ollama indisponibil: {e}", "detail": ""})
    snap["indexing_errors"] = [{"name": k, "error": v.get("error", "")} for k, v in engine.status.items() if v.get("state") == "error"]
    snap["sources"] = [{"name": s.name, "type": s.type, **storage.read_state(s.id)} for s in storage.load()]
    return snap


# ================= Admin: backup =================
def _merge_backup(body: dict) -> backup.BackupConfig:
    cur = backup.load()
    data = {**cur.model_dump(), **{k: v for k, v in body.items() if k not in ("has_secret", "has_passphrase", "status")}}
    for k in ("secret_key", "passphrase"):                 # gol = păstrează valoarea salvată
        if not body.get(k):
            data[k] = getattr(cur, k)
    data["prefix"] = (data.get("prefix") or "").lstrip("/")
    return backup.BackupConfig.model_validate(data)


@app.get("/api/admin/backup", dependencies=[admin])
def get_backup():
    cfg = backup.load()
    try:
        items = backup.list_backups(cfg)
        list_error = None
    except Exception as e:
        items, list_error = [], backup._friendly(e)
    return {"config": backup.public(cfg), "backups": items[:50], "list_error": list_error}


@app.put("/api/admin/backup", dependencies=[admin])
def put_backup(body: dict):
    cfg = _merge_backup(body)
    backup.save(cfg)
    return {"config": backup.public(cfg)}


@app.post("/api/admin/backup/test", dependencies=[admin])
def test_backup(body: dict):
    return backup.test(_merge_backup(body))


@app.post("/api/admin/backup/run", dependencies=[admin])
def run_backup():
    cfg = backup.load()
    if not (cfg.bucket and cfg.passphrase):
        raise HTTPException(400, "Configurează și salvează mai întâi bucket-ul și fraza-parolă.")
    threading.Thread(target=backup.run, daemon=True).start()
    return {"ok": True}


if __name__ == "__main__":
    import os
    # în spatele reverse proxy-ului (Caddy): IP-ul real al clientului din X-Forwarded-For
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("RAG_PORT", 8000)),
                proxy_headers=True, forwarded_allow_ips=os.environ.get("RAG_TRUSTED_PROXIES", "127.0.0.1"))
