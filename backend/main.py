"""API RAG — FastAPI.  Pornire: python main.py  (http://localhost:8000, docs: /docs)"""
import json, sys, threading, time
from collections import Counter
from contextlib import asynccontextmanager
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")

import uvicorn
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, StreamingResponse
from pydantic import BaseModel

import access, auth, backup, config, directory, engine, library, llm, monitor, sso, storage


@asynccontextmanager
async def lifespan(_):
    library.migrate_legacy()                                               # documentele vechi -> spațiul „General”
    library.promote_due()                                                  # versiuni programate, scadente cât aplicația a fost oprită
    threading.Thread(target=lambda: (engine.warmup(), engine.enqueue_all()), daemon=True).start()
    threading.Thread(target=storage.scheduler, daemon=True).start()      # sincronizare automată S3
    threading.Thread(target=library.scheduler, daemon=True).start()      # activează versiunile programate la data lor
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
    loaded = llm.loaded_models()                       # de pe toate serverele AI, nu doar de pe acest calculator
    s = config.get()
    return {"ollama": loaded is not None, "loaded": loaded or [], "chunks": engine.collection().count(),
            "indexing": engine.is_busy(), "chat_model": s.chat_model, "embed_model": s.embed_model}


def visible(ident: dict | None) -> set[str]:
    """Documentele pe care identitatea curentă are voie să le vadă."""
    return access.allowed_sources(ident, engine.all_sources())


@app.get("/api/config")
def public_config(ident: dict | None = User):
    s = config.get()
    return {"chat_model": s.chat_model, "think": engine.thinking_enabled(),
            "documents": len(visible(ident))}


DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
MEDIA = {".pdf": "application/pdf", ".docx": DOCX, ".xlsx": XLSX, ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8", ".rtf": "text/plain; charset=utf-8",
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
    if MEDIA[p.suffix.lower()].startswith("text/") and not download:
        from extract import plain_text                         # RTF (ex. TextEdit pe macOS) -> text curat
        return PlainTextResponse(plain_text(p))
    return FileResponse(p, media_type=MEDIA[p.suffix.lower()], content_disposition_type="attachment" if download else "inline", filename=p.name)


class ChatIn(BaseModel):
    q: str
    history: list[dict] = []


_active_lock = threading.Lock()
_active: dict[str, int] = {}
MAX_PER_USER = 2        # întrebări simultane per utilizator — un singur utilizator nu poate ocupa toate locurile


@app.post("/api/chat")
def chat(body: ChatIn, request: Request, ident: dict | None = User):
    if not body.q.strip():
        raise HTTPException(400, "Întrebare goală")
    hist = [{"role": m["role"], "content": m["content"]} for m in body.history
            if m.get("role") in ("user", "assistant") and isinstance(m.get("content"), str)]
    allowed = visible(ident)
    who_key = ident["username"] if ident else f"anon:{request.client.host if request.client else ''}"
    with _active_lock:
        if _active.get(who_key, 0) >= MAX_PER_USER:
            raise HTTPException(429, "Ai deja întrebări în curs. Așteaptă să se termine.")
        _active[who_key] = _active.get(who_key, 0) + 1
    who = ident["username"] if ident else None

    def gen():
        try:
            yield                                # pornit mai jos: `finally` rulează și dacă clientul pleacă înainte de răspuns
            yield from engine.chat_stream(body.q.strip(), hist, allowed, who)
        except llm.Busy as e:
            yield {"type": "error", "message": str(e)}
        except Exception as e:
            monitor.error("chat", str(e), e)
            yield {"type": "error", "message": str(e)}
        finally:
            with _active_lock:
                _active[who_key] -= 1
                if not _active[who_key]:
                    del _active[who_key]
    g = gen()
    next(g)
    return ndjson(g)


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
            "library_staff": library.is_staff(ident), "sso_enabled": sso.settings()["enabled"] and directory.load().enabled}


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
    if new.chat_model != old.chat_model or new.num_ctx != old.num_ctx or new.llm_servers != old.llm_servers:
        def apply():
            llm.warmup(new.chat_model, new.num_ctx)            # pe toate serverele AI
            if new.llm_servers != old.llm_servers and not rebuild:
                engine.enqueue_all()                           # documentele neindexate cât nu exista un server AI (restul se sar)
        threading.Thread(target=apply, daemon=True).start()
    return {"settings": config.public(new), "reindexing": rebuild}


class PromptIn(BaseModel):
    system_prompt: str = ""
    rules: list[str] = []


@app.post("/api/admin/prompt/preview", dependencies=[admin])
def prompt_preview(body: PromptIn):
    """Instrucțiunile complete, exact cum le primește modelul (inclusiv modificările nesalvate)."""
    import prompts, retrieval
    s = config.get()
    return {"system": prompts.system(body.system_prompt, body.rules, retrieval.date_rules() if s.date_awareness else ""),
            "security": prompts.SECURITY}


# ================= Admin: modele =================
@app.get("/api/admin/models", dependencies=[admin])
def models():
    return {"models": engine.installed_models()}       # gol dacă niciun server AI nu răspunde (se vede în „Servere AI”)


class ModelIn(BaseModel):
    name: str


def _model_call(fn, name: str):
    try:
        return fn(name)
    except Exception as e:
        raise HTTPException(503, str(e))


@app.post("/api/admin/models/pull", dependencies=[admin])
def pull(body: ModelIn):
    def gen():
        try:
            targets = [h for h, _ in llm.each_host(lambda h: h.probe.list())]
            if not targets:
                raise RuntimeError("Niciun server AI nu răspunde")
            for h in targets:
                for p in h.client.pull(body.name.strip(), stream=True):
                    yield {"status": f"{h.cfg.name or h.url}: {p.status}", "completed": p.completed, "total": p.total}
            engine._show.cache_clear()
            yield {"status": "success", "done": True}
        except Exception as e:
            yield {"status": "error", "error": str(e), "done": True}
    return ndjson(gen())


@app.post("/api/admin/models/load", dependencies=[admin])
def load(body: ModelIn):
    _model_call(engine.load_model, body.name)
    return {"ok": True}


@app.post("/api/admin/models/unload", dependencies=[admin])
def unload(body: ModelIn):
    _model_call(engine.unload_model, body.name)
    return {"ok": True}


@app.delete("/api/admin/models/{name:path}", dependencies=[admin])
def delete_model(name: str):
    s = config.get()
    if any(engine.same_model(name, m) for m in (s.chat_model, s.embed_model, *(x.chat_model for x in s.llm_servers if x.chat_model))):
        raise HTTPException(400, "Modelul este folosit în configurația activă")
    for h in _model_call(engine.hosts_with, name):
        h.client.delete(name)
    return {"ok": True}


# ================= Admin: documente =================
@app.get("/api/admin/documents", dependencies=[admin])
def documents():
    acl = access.load().documents
    docs = [{**d, "access": [g.model_dump() for g in acl.get(d["name"], [])]} for d in engine.list_documents()]
    return {"documents": docs, "chunks": engine.collection().count()}


@app.delete("/api/admin/documents/{name:path}", dependencies=[admin])
def delete_document(name: str):
    if storage.parse_id(name):
        raise HTTPException(400, "Documentele din surse externe se șterg din sursă; la următoarea sincronizare dispar și de aici.")
    if name.startswith("lib:"):
        raise HTTPException(400, "Documentele din bibliotecă se retrag din pagina Bibliotecă (rămân în istoric).")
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


@app.get("/api/admin/search")
def test_search(q: str, ident: dict = admin):
    t = time.time()
    hits = engine.search(q, allowed=visible(ident))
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
    loaded = llm.loaded_models()
    snap["models"], snap["ollama"] = loaded or [], loaded is not None
    if loaded is None:
        snap["errors"].insert(0, {"ts": time.time(), "source": "server AI", "message": "Niciun server AI (Ollama) nu răspunde", "detail": ""})
    snap["llm_hosts"] = llm.status()
    snap["queue"] = llm.queue_length()
    import worker_client
    snap["gpu_worker"] = None
    if worker_client.url():
        try:
            snap["gpu_worker"] = {"url": worker_client.url(), **worker_client.health()}
        except Exception as e:
            snap["gpu_worker"] = {"url": worker_client.url(), "ok": False, "error": str(e).splitlines()[0][:200]}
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


# ================= Admin: servere AI =================
@app.get("/api/admin/llm", dependencies=[admin])
def llm_servers():
    """Serverele salvate — răspunde imediat, fără să le interogheze (starea lor: /api/admin/llm/status)."""
    s = config.get()
    return {"servers": [{**x.model_dump(), "chat_model": x.chat_model or s.chat_model, "parallel": x.parallel or s.llm_parallel,
                         "think": s.think if x.think is None else x.think} for x in llm._servers()],
            "implicit": not (s.llm_servers or s.llm_hosts), "embed_model": s.embed_model}


@app.get("/api/admin/llm/status", dependencies=[admin])
def llm_status():
    return {"hosts": llm.status(), "queue": llm.queue_length()}


class LlmCheckIn(BaseModel):
    address: str


@app.post("/api/admin/llm/check", dependencies=[admin])
def llm_check(body: LlmCheckIn):
    if not body.address.strip():
        raise HTTPException(400, "Introduceți adresa serverului")
    return llm.check(body.address)


class LlmServerIn(BaseModel):
    old_url: str | None = None        # la editare: serverul modificat
    url: str
    name: str = ""
    chat_model: str = ""              # gol = nu răspunde la întrebări
    embed_model: str = ""             # gol = nu calculează embedding-uri; modelul e comun tuturor serverelor
    think: bool = False
    parallel: int = 1


def _save_servers(servers: list[dict], **extra) -> dict:
    first = next((x["chat_model"] for x in servers if x["chat"] and x["chat_model"]), None)
    return put_settings({"llm_servers": servers, "llm_hosts": [], **({"chat_model": first} if first else {}), **extra})


@app.post("/api/admin/llm/servers", dependencies=[admin])
def save_llm_server(body: LlmServerIn):
    s = config.get()
    if not (body.chat_model or body.embed_model):
        raise HTTPException(400, "Alegeți cel puțin un model: de chat sau de embedding")
    current = [x.model_dump() for x in llm._servers()]
    if not (s.llm_servers or s.llm_hosts):              # serverul implicit (local / Docker) se păstrează doar dacă există cu adevărat
        current = [x for x, h in zip(current, llm.status()) if h["reachable"]]
    new = {"url": body.url.strip().rstrip("/"), "name": body.name.strip(), "chat": bool(body.chat_model), "chat_model": body.chat_model,
           "embed": bool(body.embed_model), "think": body.think, "parallel": body.parallel}
    if any(x["url"] == new["url"] and x["url"] != body.old_url for x in current):
        raise HTTPException(409, "Serverul este deja în listă")
    pos = next((i for i, x in enumerate(current) if x["url"] == body.old_url), None)
    if pos is None:
        current.append(new)
    else:
        current[pos] = new
    em = body.embed_model.removesuffix(":latest")
    r = _save_servers(current, **({"embed_model": em} if em and not engine.same_model(em, s.embed_model) else {}))
    return {"ok": True, "reindexing": r["reindexing"]}


@app.delete("/api/admin/llm/servers", dependencies=[admin])
def delete_llm_server(url: str):
    _save_servers([x.model_dump() for x in config.get().llm_servers if x.url != url])
    return {"ok": True}


class WorkerIn(BaseModel):
    url: str


@app.post("/api/admin/gpu-worker/test", dependencies=[admin])
def gpu_worker_test(body: WorkerIn):
    """Verifică serviciul GPU: răspunde? are CUDA? cât durează o reordonare?"""
    import httpx, worker_client
    base = body.url.strip().rstrip("/")
    try:
        h = worker_client.health(base)
        t = time.time()
        r = httpx.post(base + "/rerank", json={"query": "comision card", "texts": ["Comisionul pentru card este 10 lei.", "Program de lucru."]},
                       headers=worker_client._headers(), timeout=120)
        r.raise_for_status()
        return {"ok": True, **h, "rerank_ms": int((time.time() - t) * 1000)}
    except Exception as e:
        return {"ok": False, "error": str(e).splitlines()[0][:200]}


class LlmHostIn(BaseModel):
    url: str
    chat_model: str = ""
    chat: bool = True


@app.post("/api/admin/llm/test", dependencies=[admin])
def llm_test(body: LlmHostIn):
    """Verifică un server Ollama: răspunde? are modelele configurate? cât de repede generează?"""
    import ollama as _o
    s = config.get()
    model = body.chat_model.strip() or s.chat_model
    cli = _o.Client(host=body.url.strip(), timeout=10)
    try:
        names = {m.model for m in cli.list().models}
    except Exception as e:
        return {"ok": False, "error": f"Nu răspunde: {str(e).splitlines()[0][:160]}"}
    missing = [m for m in (model, s.embed_model) if m not in names and f"{m}:latest" not in names]
    if not body.chat:                                  # server doar pentru embedding-uri
        if s.embed_model in missing:
            return {"ok": False, "error": f"Lipsește modelul {s.embed_model}. Pe acel server: ollama pull {s.embed_model}", "models": sorted(names)}
        t = time.time()
        _o.Client(host=body.url.strip(), timeout=120).embed(model=s.embed_model, input=["test"], keep_alive=-1)
        return {"ok": True, "models": sorted(names), "missing": [], "load_and_reply_s": round(time.time() - t, 1), "tokens_per_sec": None}
    if model in missing or f"{model}:latest" in missing:
        return {"ok": False, "error": f"Lipsește modelul {model}. Pe acel server: ollama pull {model}", "models": sorted(names)}
    t = time.time()
    r = _o.Client(host=body.url.strip(), timeout=300).chat(model=model, messages=[{"role": "user", "content": "Spune „ok”."}],
                                                           think=False, keep_alive=-1, options={"num_ctx": s.num_ctx, "num_predict": 20})
    ev, ed = r.eval_count or 0, (r.eval_duration or 0) / 1e9
    return {"ok": True, "models": sorted(names), "missing": missing, "load_and_reply_s": round(time.time() - t, 1),
            "tokens_per_sec": round(ev / ed, 1) if ed else None}


# ================= Bibliotecă: spații, încărcare, aprobare, versiuni =================
def require_staff(authorization: str = Header(default=""), token: str | None = None) -> dict:
    """Administrator, contributor sau validator în cel puțin un spațiu."""
    ident = auth.identity_from_token(auth._token(authorization, token))
    if ident is None:
        raise HTTPException(401, "Autentificare necesară")
    if not library.is_staff(ident):
        raise HTTPException(403, "Nu ai drepturi în bibliotecă")
    return ident


Staff = Depends(require_staff)


def lib_call(fn, *args, **kw):
    try:
        return fn(*args, **kw)
    except library.LibraryError as e:
        raise HTTPException(e.code, str(e))


@app.get("/api/library/me")
def library_me(ident: dict | None = Depends(auth.optional_identity)):
    """Ce vede utilizatorul în consolă: spațiile cu rolurile lui (și dacă e administrator)."""
    if not ident or not library.is_staff(ident):
        return {"staff": False, "admin": False, "spaces": [], "counts": {"pending": 0, "mine_pending": 0}}
    return {"staff": True, "admin": ident["role"] == "admin", "counts": library.counts(ident),
            "spaces": [sp for sp in library.my_spaces(ident) if set(sp["roles"]) & {"uploader", "validator"}]}


@app.get("/api/library/documents")
def library_documents(scope: str = "all", space_id: str | None = None, ident: dict = Staff):
    return {"documents": library.list_documents(ident, scope, space_id), "counts": library.counts(ident)}


@app.get("/api/library/documents/{doc_id}")
def library_document(doc_id: str, ident: dict = Staff):
    return lib_call(library.doc_detail, ident, doc_id)


@app.post("/api/library/upload")
async def library_upload(request: Request, space_id: str, filename: str, title: str = "", doc_id: str | None = None,
                         note: str = "", valid_from: str | None = None, valid_until: str | None = None, ident: dict = Staff):
    filename = Path(filename).name
    if Path(filename).suffix.lower() not in engine.EXTS:
        raise HTTPException(400, f"Format nesuportat. Acceptat: {', '.join(sorted(engine.EXTS))}")
    data = await request.body()
    if not data:
        raise HTTPException(400, "Fișier gol")
    return lib_call(library.upload, ident, space_id, filename, data, title, doc_id or None, note, valid_from or None, valid_until or None)


class ReviewIn(BaseModel):
    comment: str = ""
    valid_from: str | None = None
    valid_until: str | None = None


@app.post("/api/library/versions/{vid}/approve")
def library_approve(vid: str, body: ReviewIn, ident: dict = Staff):
    return lib_call(library.approve, ident, vid, body.comment, body.valid_from, body.valid_until)


@app.post("/api/library/versions/{vid}/reject")
def library_reject(vid: str, body: ReviewIn, ident: dict = Staff):
    return lib_call(library.reject, ident, vid, body.comment)


@app.post("/api/library/versions/{vid}/withdraw")
def library_withdraw(vid: str, body: ReviewIn, ident: dict = Staff):
    return lib_call(library.withdraw, ident, vid, body.comment)


@app.get("/api/library/versions/{vid}/file")
def library_file(vid: str, download: bool = False, ident: dict = Staff):
    """Fișierul unei versiuni (și în așteptare), ca validatorul să-l poată verifica înainte de aprobare."""
    p = lib_call(library.file_for, ident, vid)
    if not p.is_file() or p.suffix.lower() not in MEDIA:
        raise HTTPException(404, "Fișier inexistent")
    if p.suffix.lower() in (".docx", ".xlsx") and not download:
        from extract import docx_text, xlsx_text
        return PlainTextResponse(docx_text(p) if p.suffix.lower() == ".docx" else xlsx_text(p))
    if MEDIA[p.suffix.lower()].startswith("text/") and not download:
        from extract import plain_text                         # RTF (ex. TextEdit pe macOS) -> text curat
        return PlainTextResponse(plain_text(p))
    return FileResponse(p, media_type=MEDIA[p.suffix.lower()], content_disposition_type="attachment" if download else "inline", filename=p.name)


class ValidityIn(BaseModel):
    valid_from: str | None = None
    valid_until: str | None = None


class MoveIn(BaseModel):
    space_id: str


@app.put("/api/library/documents/{doc_id}/space")
def library_move(doc_id: str, body: MoveIn, ident: dict = Staff):
    return lib_call(library.move, ident, doc_id, body.space_id)


class SpacesIn(BaseModel):
    space_ids: list[str]


@app.put("/api/library/documents/{doc_id}/shared")
def library_share(doc_id: str, body: SpacesIn, ident: dict = Staff):
    return lib_call(library.set_extra_spaces, ident, doc_id, body.space_ids)


@app.put("/api/library/documents/{doc_id}/validity")
def library_validity(doc_id: str, body: ValidityIn, ident: dict = Staff):
    return lib_call(library.set_validity, ident, doc_id, body.valid_from or None, body.valid_until or None)


class SpaceIn(BaseModel):
    id: str | None = None
    name: str
    description: str = ""
    readers: list[access.GroupRef] = []
    uploaders: list[access.GroupRef] = []
    validators: list[access.GroupRef] = []
    require_approval: bool = True


@app.get("/api/admin/spaces", dependencies=[admin])
def list_spaces():
    docs = {}
    for r in library._q("SELECT space_id, COUNT(*) AS n FROM documents GROUP BY space_id"):
        docs[r["space_id"]] = r["n"]
    return {"spaces": [{**sp, "documents": docs.get(sp["id"], 0)} for sp in library.spaces()]}


@app.post("/api/admin/spaces", dependencies=[admin])
def save_space(body: SpaceIn):
    if not body.name.strip():
        raise HTTPException(400, "Numele spațiului este obligatoriu")
    return library.save_space(body.model_dump())


@app.delete("/api/admin/spaces/{sid}", dependencies=[admin])
def delete_space(sid: str):
    if sid == "general":
        raise HTTPException(400, "Spațiul „General” nu poate fi șters")
    lib_call(library.delete_space, sid)
    return {"ok": True}


if __name__ == "__main__":
    import os
    # în spatele reverse proxy-ului (Caddy): IP-ul real al clientului din X-Forwarded-For
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("RAG_PORT", 8000)),
                proxy_headers=True, forwarded_allow_ips=os.environ.get("RAG_TRUSTED_PROXIES", "127.0.0.1"))
