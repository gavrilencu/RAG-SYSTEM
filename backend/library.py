"""Biblioteca de documente: spații (departamente / domenii), roluri pe grupe, aprobare, versiuni, valabilitate, audit.

Roluri într-un spațiu (pe grupe LDAP):  cititor (gol = toți) · contributor (încarcă) · validator (aprobă)
Fluxul unei versiuni:  în așteptare -> aprobată (activă) | respinsă ;  aprobată -> înlocuită (de o versiune nouă) | retrasă
  O versiune nouă valabilă din viitor rămâne „programată”: cea activă e folosită până la acea dată.
Reguli:
  - doar versiunea activă, aprobată și în perioada de valabilitate este folosită în răspunsuri;
  - nimeni nu își aprobă propriul document (principiul celor 4 ochi) — excepție: administratorul local (contul de urgență);
  - versiunile vechi rămân în istoric (audit), dar ies din căutare.
Fișierele: data/library/<id-versiune>/<nume>;  identificator în index: lib:<id-versiune>/<nume>."""
from __future__ import annotations

import hashlib, json, re, secrets, shutil, sqlite3, threading, time
from datetime import date
from pathlib import Path

import config

DB_FILE = config.DATA / "library.db"
LIB = config.DATA / "library"
LIB.mkdir(parents=True, exist_ok=True)
_lock = threading.RLock()
_db: sqlite3.Connection | None = None


class LibraryError(Exception):
    def __init__(self, msg: str, code: int = 400):
        super().__init__(msg)
        self.code = code


def db() -> sqlite3.Connection:
    global _db
    if _db is None:
        _db = sqlite3.connect(DB_FILE, check_same_thread=False, isolation_level=None)
        _db.row_factory = sqlite3.Row
        _db.execute("PRAGMA journal_mode=WAL")
        _db.executescript("""
        CREATE TABLE IF NOT EXISTS spaces(id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT DEFAULT '',
            readers TEXT DEFAULT '[]', uploaders TEXT DEFAULT '[]', validators TEXT DEFAULT '[]',
            require_approval INTEGER DEFAULT 1, created_at INTEGER);
        CREATE TABLE IF NOT EXISTS documents(id TEXT PRIMARY KEY, space_id TEXT NOT NULL, title TEXT NOT NULL,
            created_by TEXT, created_at INTEGER, current_version_id TEXT);
        CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY, doc_id TEXT NOT NULL, number INTEGER NOT NULL,
            filename TEXT NOT NULL, size INTEGER, sha256 TEXT, status TEXT NOT NULL,
            uploaded_by TEXT, uploaded_by_name TEXT, uploaded_at INTEGER, note TEXT DEFAULT '',
            reviewed_by TEXT, reviewed_by_name TEXT, reviewed_at INTEGER, review_comment TEXT DEFAULT '',
            valid_from TEXT, valid_until TEXT);
        CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, user TEXT, user_name TEXT,
            action TEXT, doc_id TEXT, version_id TEXT, detail TEXT DEFAULT '');
        CREATE INDEX IF NOT EXISTS ix_versions_doc ON versions(doc_id);
        CREATE INDEX IF NOT EXISTS ix_versions_status ON versions(status);
        CREATE INDEX IF NOT EXISTS ix_docs_space ON documents(space_id);
        CREATE TABLE IF NOT EXISTS doc_spaces(doc_id TEXT NOT NULL, space_id TEXT NOT NULL, PRIMARY KEY(doc_id, space_id));
        CREATE INDEX IF NOT EXISTS ix_doc_spaces_space ON doc_spaces(space_id);
        """)
    return _db


def _q(sql: str, *args) -> list[sqlite3.Row]:
    with _lock:
        return db().execute(sql, args).fetchall()


def _x(sql: str, *args):
    with _lock:
        db().execute(sql, args)


def _today() -> str:
    return date.today().isoformat()


def _event(ident: dict | None, action: str, doc_id: str, version_id: str | None = None, detail: str = ""):
    _x("INSERT INTO events(ts,user,user_name,action,doc_id,version_id,detail) VALUES(?,?,?,?,?,?,?)",
       int(time.time()), (ident or {}).get("username", "sistem"), (ident or {}).get("name", "Sistem"), action, doc_id, version_id, detail)


# ======================= spații și roluri =======================
def _space(r: sqlite3.Row) -> dict:
    return {"id": r["id"], "name": r["name"], "description": r["description"], "readers": json.loads(r["readers"]),
            "uploaders": json.loads(r["uploaders"]), "validators": json.loads(r["validators"]),
            "require_approval": bool(r["require_approval"])}


def spaces() -> list[dict]:
    return [_space(r) for r in _q("SELECT * FROM spaces ORDER BY name COLLATE NOCASE")]


def space(sid: str) -> dict | None:
    r = _q("SELECT * FROM spaces WHERE id=?", sid)
    return _space(r[0]) if r else None


def _norm(dn: str) -> str:
    return dn.strip().lower()


def roles(ident: dict | None, sp: dict) -> set[str]:
    """Rolurile identității în spațiu: reader / uploader / validator (+ admin)."""
    if ident and ident.get("role") == "admin":
        return {"reader", "uploader", "validator", "admin"}
    mine = {_norm(g["dn"]) for g in (ident or {}).get("groups", [])}
    has = lambda refs: any(_norm(g["dn"]) in mine for g in refs)
    out = set()
    if not sp["readers"] or has(sp["readers"]):
        out.add("reader")
    if ident and has(sp["uploaders"]):
        out |= {"uploader", "reader"}
    if ident and has(sp["validators"]):
        out |= {"validator", "reader"}
    return out


def my_spaces(ident: dict | None) -> list[dict]:
    return [{**sp, "roles": sorted(roles(ident, sp))} for sp in spaces() if roles(ident, sp)]


def is_staff(ident: dict | None) -> bool:
    """Are acces în consolă (bibliotecă): admin, contributor sau validator în cel puțin un spațiu."""
    return bool(ident) and (ident.get("role") == "admin" or any(roles(ident, sp) & {"uploader", "validator"} for sp in spaces()))


def staff_groups() -> set[str]:
    """Grupele cu rol de contributor/validator (pot intra în aplicație chiar dacă nu sunt în grupele de utilizatori)."""
    return {_norm(g["dn"]) for sp in spaces() for g in sp["uploaders"] + sp["validators"]}


def save_space(data: dict) -> dict:
    sid = data.get("id") or re.sub(r"[^a-z0-9]+", "-", data["name"].lower()).strip("-")[:40] or secrets.token_hex(3)
    if not data.get("id") and space(sid):
        sid = f"{sid}-{secrets.token_hex(2)}"
    with _lock:
        db().execute("""INSERT INTO spaces(id,name,description,readers,uploaders,validators,require_approval,created_at)
            VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, description=excluded.description,
            readers=excluded.readers, uploaders=excluded.uploaders, validators=excluded.validators,
            require_approval=excluded.require_approval""",
            (sid, data["name"].strip(), data.get("description", ""), json.dumps(data.get("readers", [])),
             json.dumps(data.get("uploaders", [])), json.dumps(data.get("validators", [])),
             1 if data.get("require_approval", True) else 0, int(time.time())))
    return space(sid)


def delete_space(sid: str):
    if _q("SELECT 1 FROM documents WHERE space_id=? LIMIT 1", sid):
        raise LibraryError("Spațiul conține documente. Mută sau retrage documentele înainte de ștergere.")
    import storage
    src = [s.name for s in storage.load() if s.space_id == sid]
    if src:
        raise LibraryError(f"Spațiul are surse de date atașate: {', '.join(src)}. Atașează-le altui spațiu (Surse de date) înainte de ștergere.")
    _x("DELETE FROM doc_spaces WHERE space_id=?", sid)       # documentele doar partajate aici rămân în spațiul lor
    _x("DELETE FROM spaces WHERE id=?", sid)


# ======================= documente și versiuni =======================
def _ver(r: sqlite3.Row) -> dict:
    d = dict(r)
    d["index_id"] = f"lib:{d['id']}/{d['filename']}"
    return d


def _valid(v: dict, today: str | None = None) -> bool:
    today = today or _today()
    return (not v.get("valid_from") or v["valid_from"] <= today) and (not v.get("valid_until") or today <= v["valid_until"])


def version_path(vid: str, filename: str) -> Path:
    return LIB / vid / Path(filename).name


def _check_date(d: str | None) -> str | None:
    if not d:
        return None
    try:
        return date.fromisoformat(d).isoformat()
    except ValueError:
        raise LibraryError(f"Dată invalidă: {d} (format AAAA-LL-ZZ)")


def upload(ident: dict, space_id: str, filename: str, data: bytes, title: str = "", doc_id: str | None = None,
           note: str = "", valid_from: str | None = None, valid_until: str | None = None) -> dict:
    """Încarcă un document nou sau o versiune nouă. Intră „în așteptare” (sau direct aprobat, dacă spațiul nu cere aprobare)."""
    sp = space(space_id)
    if not sp:
        raise LibraryError("Spațiu inexistent", 404)
    if doc_id:
        doc = _q("SELECT * FROM documents WHERE id=?", doc_id)
        if not doc:
            raise LibraryError("Document inexistent", 404)
        sp = space(doc[0]["space_id"])
    if "uploader" not in roles(ident, sp):
        raise LibraryError("Nu ai drept de încărcare în acest spațiu", 403)
    valid_from, valid_until = _check_date(valid_from), _check_date(valid_until)
    if valid_from and valid_until and valid_until < valid_from:
        raise LibraryError("„Valabil până la” este înaintea datei „Valabil de la”")
    sha = hashlib.sha256(data).hexdigest()
    if doc_id:
        cur = _q("SELECT v.sha256 FROM documents d JOIN versions v ON v.id=d.current_version_id WHERE d.id=?", doc_id)
        if cur and cur[0]["sha256"] == sha:
            raise LibraryError("Fișierul este identic cu versiunea activă")
        if _q("SELECT 1 FROM versions WHERE doc_id=? AND status='pending' AND sha256=?", doc_id, sha):
            raise LibraryError("Această versiune așteaptă deja validarea")
    else:
        doc_id = secrets.token_hex(6)
        _x("INSERT INTO documents(id,space_id,title,created_by,created_at) VALUES(?,?,?,?,?)",
           doc_id, sp["id"], (title or Path(filename).stem).strip()[:200], ident.get("username"), int(time.time()))
    number = (_q("SELECT COALESCE(MAX(number),0) AS n FROM versions WHERE doc_id=?", doc_id)[0]["n"]) + 1
    vid = secrets.token_hex(8)
    p = version_path(vid, filename)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(data)
    _x("""INSERT INTO versions(id,doc_id,number,filename,size,sha256,status,uploaded_by,uploaded_by_name,uploaded_at,note,valid_from,valid_until)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""", vid, doc_id, number, Path(filename).name, len(data), sha, "pending",
       ident.get("username"), ident.get("name", ""), int(time.time()), note[:1000], valid_from, valid_until)
    _event(ident, "upload", doc_id, vid, f"versiunea {number}" + (f" — {note}" if note else ""))
    if not sp["require_approval"]:
        _activate(ident, vid, "aprobare automată (spațiul nu cere validare)")
    return version(vid)


def version(vid: str) -> dict:
    r = _q("SELECT * FROM versions WHERE id=?", vid)
    if not r:
        raise LibraryError("Versiune inexistentă", 404)
    return _ver(r[0])


def _doc_of(vid: str) -> tuple[dict, dict, dict]:
    v = version(vid)
    d = dict(_q("SELECT * FROM documents WHERE id=?", v["doc_id"])[0])
    return v, d, space(d["space_id"])


def _activate(ident: dict | None, vid: str, detail: str):
    """Versiunea aprobată devine activă, în locul celei vechi. Dacă e valabilă abia din viitor, iar cea veche e încă
    valabilă, rămâne programată (indexată din timp) și o înlocuiește la data ei — vezi promote_due."""
    import engine
    with _lock:
        v, d, _ = _doc_of(vid)
        old = version(d["current_version_id"]) if d["current_version_id"] else None
        if old and _valid(old) and v["valid_from"] and v["valid_from"] > _today():
            db().execute("UPDATE versions SET status='scheduled' WHERE id=?", (vid,))
            old = None
        else:
            _switch(v, old)
    _event(ident, "approve", d["id"], vid, detail)
    if old:
        engine.remove_from_index(old["index_id"])          # în afara _lock: backup-ul ia blocările în ordine inversă
    engine.enqueue(v["index_id"], force=True)


def _switch(v: dict, old: dict | None):
    """Doar în baza de date; se apelează cu _lock ținut."""
    if old:
        db().execute("UPDATE versions SET status='superseded' WHERE id=?", (old["id"],))
    db().execute("UPDATE versions SET status='approved' WHERE id=?", (v["id"],))
    db().execute("UPDATE documents SET current_version_id=? WHERE id=?", (v["id"], v["doc_id"]))


def promote_due():
    """Versiunile programate a căror dată a venit înlocuiesc versiunea activă."""
    import engine
    for r in _q("SELECT id FROM versions WHERE status='scheduled' AND valid_from<=? ORDER BY valid_from, number", _today()):
        with _lock:
            v, d, _ = _doc_of(r["id"])
            if v["status"] != "scheduled":                  # retrasă între timp
                continue
            old = version(d["current_version_id"]) if d["current_version_id"] else None
            _switch(v, old)
        _event(None, "activate", d["id"], v["id"], f"valabilă din {v['valid_from']}")
        if old:
            engine.remove_from_index(old["index_id"])
        engine.enqueue(v["index_id"])                       # deja indexată la aprobare: doar se verifică


def scheduler():
    while True:
        time.sleep(60)
        try:
            promote_due()
        except Exception as e:
            print(f"[bibliotecă] activare versiuni programate: {e}")


def approve(ident: dict, vid: str, comment: str = "", valid_from: str | None = None, valid_until: str | None = None) -> dict:
    v, d, sp = _doc_of(vid)
    if "validator" not in roles(ident, sp):
        raise LibraryError("Nu ești validator în acest spațiu", 403)
    if v["status"] != "pending":
        raise LibraryError("Versiunea nu mai este în așteptare")
    own = v["uploaded_by"] == ident.get("username")
    if own and ident.get("source") != "local":
        raise LibraryError("Nu poți valida un document încărcat de tine (principiul celor 4 ochi). Cere unui alt validator.", 403)
    if own:
        comment = ("autoaprobat de administratorul local" + (f" — {comment}" if comment else ""))
    vf = _check_date(valid_from) if valid_from is not None else v["valid_from"]
    vu = _check_date(valid_until) if valid_until is not None else v["valid_until"]
    if vf and vu and vu < vf:
        raise LibraryError("„Valabil până la” este înaintea datei „Valabil de la”")
    _x("UPDATE versions SET reviewed_by=?, reviewed_by_name=?, reviewed_at=?, review_comment=?, valid_from=?, valid_until=? WHERE id=?",
       ident.get("username"), ident.get("name", ""), int(time.time()), comment[:1000], vf, vu, vid)
    _activate(ident, vid, comment)
    return version(vid)


def reject(ident: dict, vid: str, comment: str) -> dict:
    v, d, sp = _doc_of(vid)
    if "validator" not in roles(ident, sp):
        raise LibraryError("Nu ești validator în acest spațiu", 403)
    if v["status"] != "pending":
        raise LibraryError("Versiunea nu mai este în așteptare")
    if not comment.strip():
        raise LibraryError("Scrie motivul respingerii, ca autorul să poată corecta documentul")
    _x("UPDATE versions SET status='rejected', reviewed_by=?, reviewed_by_name=?, reviewed_at=?, review_comment=? WHERE id=?",
       ident.get("username"), ident.get("name", ""), int(time.time()), comment[:1000], vid)
    _event(ident, "reject", d["id"], vid, comment)
    _cleanup_empty(d["id"])
    return version(vid)


def withdraw(ident: dict, vid: str, comment: str = "") -> dict:
    """Autorul își retrage o versiune în așteptare; validatorul retrage documentul activ (nu mai e folosit)."""
    import engine
    v, d, sp = _doc_of(vid)
    r = roles(ident, sp)
    if v["status"] == "pending" and (v["uploaded_by"] == ident.get("username") or "validator" in r):
        _x("UPDATE versions SET status='withdrawn' WHERE id=?", vid)
    elif v["status"] == "approved" and "validator" in r:
        with _lock:
            db().execute("UPDATE versions SET status='withdrawn' WHERE id=?", (vid,))
            db().execute("UPDATE documents SET current_version_id=NULL WHERE id=?", (d["id"],))
        engine.remove_from_index(v["index_id"])
    elif v["status"] == "scheduled" and "validator" in r:
        _x("UPDATE versions SET status='withdrawn' WHERE id=?", vid)
        engine.remove_from_index(v["index_id"])
    else:
        raise LibraryError("Nu poți retrage această versiune", 403)
    _event(ident, "withdraw", d["id"], vid, comment)
    _cleanup_empty(d["id"])
    return version(vid)


def _cleanup_empty(doc_id: str):
    """Un document nou respins/retras înainte de a fi vreodată aprobat rămâne în istoric (audit) — nu se șterge."""
    return


def move(ident: dict, doc_id: str, space_id: str) -> dict:
    """Mută documentul (cu tot istoricul) în alt spațiu. Cere rol de validator în ambele spații.
    Nu necesită reindexare: vizibilitatea se calculează la fiecare întrebare."""
    d = _q("SELECT * FROM documents WHERE id=?", doc_id)
    if not d:
        raise LibraryError("Document inexistent", 404)
    d = dict(d[0])
    src, dst = space(d["space_id"]), space(space_id)
    if not dst:
        raise LibraryError("Spațiu inexistent", 404)
    if d["space_id"] == space_id:
        return doc_detail(ident, doc_id)
    if "validator" not in roles(ident, src) or "validator" not in roles(ident, dst):
        raise LibraryError("Trebuie să fii validator atât în spațiul actual, cât și în cel nou", 403)
    with _lock:
        db().execute("UPDATE documents SET space_id=? WHERE id=?", (space_id, doc_id))
        db().execute("DELETE FROM doc_spaces WHERE doc_id=? AND space_id=?", (doc_id, space_id))
    _event(ident, "move", doc_id, d["current_version_id"], f"{src['name']} → {dst['name']}")
    return doc_detail(ident, doc_id)


def extra_spaces(doc_id: str) -> list[str]:
    return [r["space_id"] for r in _q("SELECT space_id FROM doc_spaces WHERE doc_id=?", doc_id)]


def set_extra_spaces(ident: dict, doc_id: str, space_ids: list[str]) -> dict:
    """Spațiile suplimentare în care documentul e vizibil (doar citire). Validarea rămâne la spațiul proprietar.
    Cere rol de validator în spațiul proprietar și în fiecare spațiu adăugat sau scos."""
    d = _q("SELECT * FROM documents WHERE id=?", doc_id)
    if not d:
        raise LibraryError("Document inexistent", 404)
    d = dict(d[0])
    if "validator" not in roles(ident, space(d["space_id"])):
        raise LibraryError("Nu ești validator în spațiul proprietar al documentului", 403)
    old, new = set(extra_spaces(doc_id)), {s for s in space_ids if s != d["space_id"]}
    for sid in old ^ new:
        sp = space(sid)
        if not sp:
            raise LibraryError("Spațiu inexistent", 404)
        if "validator" not in roles(ident, sp):
            raise LibraryError(f"Nu ești validator în spațiul „{sp['name']}”", 403)
    with _lock:
        for sid in old - new:
            db().execute("DELETE FROM doc_spaces WHERE doc_id=? AND space_id=?", (doc_id, sid))
        for sid in new - old:
            db().execute("INSERT OR IGNORE INTO doc_spaces(doc_id, space_id) VALUES(?,?)", (doc_id, sid))
    if old != new:
        names = lambda ids: ", ".join(space(s)["name"] for s in ids) or "—"
        _event(ident, "share", doc_id, d["current_version_id"], f"vizibil și în: {names(sorted(new))}")
    return doc_detail(ident, doc_id)


def set_validity(ident: dict, doc_id: str, valid_from: str | None, valid_until: str | None) -> dict:
    d = _q("SELECT * FROM documents WHERE id=?", doc_id)
    if not d:
        raise LibraryError("Document inexistent", 404)
    d = dict(d[0])
    if "validator" not in roles(ident, space(d["space_id"])):
        raise LibraryError("Nu ești validator în acest spațiu", 403)
    if not d["current_version_id"]:
        raise LibraryError("Documentul nu are o versiune activă")
    vf, vu = _check_date(valid_from), _check_date(valid_until)
    if vf and vu and vu < vf:
        raise LibraryError("„Valabil până la” este înaintea datei „Valabil de la”")
    _x("UPDATE versions SET valid_from=?, valid_until=? WHERE id=?", vf, vu, d["current_version_id"])
    _event(ident, "validity", doc_id, d["current_version_id"], f"{vf or '—'} → {vu or 'nelimitat'}")
    return doc_detail(ident, doc_id)


# ======================= liste pentru consolă =======================
def _doc_row(d: dict, sp: dict, today: str) -> dict:
    vs = [_ver(r) for r in _q("SELECT * FROM versions WHERE doc_id=? ORDER BY number DESC", d["id"])]
    cur = next((v for v in vs if v["id"] == d["current_version_id"]), None)
    pend = next((v for v in vs if v["status"] == "pending"), None)
    if cur:
        state = "active" if _valid(cur, today) else ("expired" if cur.get("valid_until") and cur["valid_until"] < today else "scheduled")
    else:
        state = "pending" if pend else (vs[0]["status"] if vs else "empty")
    return {"id": d["id"], "title": d["title"], "space_id": sp["id"], "space_name": sp["name"], "state": state,
            "extra_spaces": [{"id": s["id"], "name": s["name"]} for s in (space(x) for x in extra_spaces(d["id"])) if s],
            "current": cur, "pending": pend, "latest": vs[0] if vs else None, "versions": len(vs),
            "created_by": d["created_by"], "created_at": d["created_at"]}


def list_documents(ident: dict, scope: str = "all", space_id: str | None = None) -> list[dict]:
    """scope: all (spațiile unde ești contributor/validator) · mine (încărcate de tine) · pending (de validat de tine)."""
    today = _today()
    out, seen = [], set()
    all_spaces = {s["id"]: s for s in spaces()}
    for sp in all_spaces.values():
        if space_id and sp["id"] != space_id:
            continue
        if not roles(ident, sp) & {"uploader", "validator"}:
            continue
        rows = _q("""SELECT * FROM documents WHERE space_id=? OR id IN (SELECT doc_id FROM doc_spaces WHERE space_id=?)
                     ORDER BY title COLLATE NOCASE""", sp["id"], sp["id"])
        for row in rows:
            if row["id"] in seen:
                continue
            seen.add(row["id"])
            owner = all_spaces[row["space_id"]]
            r = roles(ident, owner)                     # drepturile de validare/încărcare vin de la spațiul proprietar
            item = _doc_row(dict(row), owner, today)
            item["can_validate"] = "validator" in r
            item["can_upload"] = "uploader" in r
            if scope == "pending":
                if not (item["pending"] and "validator" in r):
                    continue
            elif scope == "mine":
                if not _q("SELECT 1 FROM versions WHERE doc_id=? AND uploaded_by=? LIMIT 1", row["id"], ident.get("username")):
                    continue
            out.append(item)
    out.sort(key=lambda x: x["title"].lower())
    return out


def counts(ident: dict) -> dict:
    return {"pending": len(list_documents(ident, "pending")), "mine_pending": sum(
        1 for d in list_documents(ident, "mine") if d["pending"] and d["pending"]["uploaded_by"] == ident.get("username"))}


def doc_detail(ident: dict, doc_id: str) -> dict:
    d = _q("SELECT * FROM documents WHERE id=?", doc_id)
    if not d:
        raise LibraryError("Document inexistent", 404)
    d = dict(d[0])
    sp = space(d["space_id"])
    r = roles(ident, sp)
    mine = _q("SELECT 1 FROM versions WHERE doc_id=? AND uploaded_by=? LIMIT 1", doc_id, ident.get("username"))
    shared = any(roles(ident, sp2) & {"uploader", "validator"} for sp2 in map(space, extra_spaces(doc_id)) if sp2)
    if not (r & {"uploader", "validator"} or mine or shared):
        raise LibraryError("Nu ai acces la acest document", 403)
    item = _doc_row(d, sp, _today())
    item["all_versions"] = [_ver(x) for x in _q("SELECT * FROM versions WHERE doc_id=? ORDER BY number DESC", doc_id)]
    item["events"] = [dict(e) for e in _q("SELECT * FROM events WHERE doc_id=? ORDER BY id DESC", doc_id)]
    item["can_validate"], item["can_upload"] = "validator" in r, "uploader" in r
    return item


def file_for(ident: dict, vid: str) -> Path:
    """Fișierul unei versiuni (inclusiv în așteptare) — pentru contributor/validator, ca să-l poată verifica."""
    v, d, sp = _doc_of(vid)
    if not (roles(ident, sp) & {"uploader", "validator"} or v["uploaded_by"] == ident.get("username")):
        raise LibraryError("Nu ai acces", 403)
    return version_path(vid, v["filename"])


# ======================= ce intră în index / ce vede fiecare =======================
def indexable() -> list[str]:
    """Versiunile active aprobate și cele programate (indexate; valabilitatea se verifică la căutare, ca prelungirea să nu ceară reindexare)."""
    return [f"lib:{r['id']}/{r['filename']}" for r in _q(
        "SELECT v.id, v.filename FROM versions v JOIN documents d ON d.id=v.doc_id "
        "WHERE v.status='scheduled' OR (v.status='approved' AND v.id=d.current_version_id)")]


def visible(ident: dict | None, today: str | None = None) -> set[str]:
    """Documentele folosite în răspunsuri pentru această identitate: active, aprobate, valabile azi, în spații unde e cititor."""
    today = today or _today()
    readable = {sp["id"] for sp in spaces() if "reader" in roles(ident, sp)}
    extra: dict[str, set] = {}
    for r in _q("SELECT doc_id, space_id FROM doc_spaces"):
        extra.setdefault(r["doc_id"], set()).add(r["space_id"])
    out = set()
    for r in _q("SELECT d.space_id, d.id AS doc_id, v.* FROM documents d JOIN versions v ON v.id=d.current_version_id WHERE v.status='approved'"):
        in_space = r["space_id"] in readable or bool(extra.get(r["doc_id"], set()) & readable)
        if in_space and _valid(dict(r), today):
            out.add(f"lib:{r['id']}/{r['filename']}")
    return out


def space_of_index_id(index_id: str) -> dict | None:
    m = re.match(r"lib:([0-9a-f]+)/", index_id)
    if not m:
        return None
    r = _q("SELECT d.space_id, d.title FROM versions v JOIN documents d ON d.id=v.doc_id WHERE v.id=?", m.group(1))
    return {"space": space(r[0]["space_id"]), "title": r[0]["title"]} if r else None


# ======================= migrare (documentele existente) =======================
def migrate_legacy():
    """La prima pornire: spațiul „General” + documentele încărcate anterior, ca aprobate (v1).
    Documentele cu acces restricționat pe grupe primesc câte un spațiu cu acele grupe drept cititori."""
    import access, engine
    if _q("SELECT 1 FROM spaces LIMIT 1"):
        return
    save_space({"id": "general", "name": "General", "description": "Documente vizibile pentru toți utilizatorii.", "require_approval": True})
    acl = access.load().documents
    by_groups: dict[tuple, str] = {}
    sysid = {"username": "sistem", "name": "Migrare automată", "role": "admin"}
    for p in sorted(config.DOCS_DIR.iterdir()):
        if p.suffix.lower() not in engine.EXTS or not p.is_file():
            continue
        groups = acl.get(p.name) or []
        sid = "general"
        if groups:
            key = tuple(sorted(g.dn for g in groups))
            if key not in by_groups:
                sp = save_space({"name": "Restricționat: " + ", ".join(g.name or g.dn for g in groups),
                                 "readers": [g.model_dump() for g in groups], "require_approval": True})
                by_groups[key] = sp["id"]
            sid = by_groups[key]
        doc_id, vid = secrets.token_hex(6), secrets.token_hex(8)
        dest = version_path(vid, p.name)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(p, dest)
        data = dest.read_bytes()
        _x("INSERT INTO documents(id,space_id,title,created_by,created_at,current_version_id) VALUES(?,?,?,?,?,?)",
           doc_id, sid, p.stem, "sistem", int(time.time()), vid)
        _x("""INSERT INTO versions(id,doc_id,number,filename,size,sha256,status,uploaded_by,uploaded_by_name,uploaded_at,note,
              reviewed_by,reviewed_by_name,reviewed_at,review_comment) VALUES(?,?,1,?,?,?,'approved','sistem','Migrare automată',?,?,'sistem','Migrare automată',?,?)""",
           vid, doc_id, p.name, len(data), hashlib.sha256(data).hexdigest(), int(time.time()),
           "document existent înainte de bibliotecă", int(time.time()), "aprobat la migrare")
        _event(sysid, "migrate", doc_id, vid, f"din data/docs/{p.name}")
        engine.remove_from_index(p.name)                 # vechiul identificator
        engine.enqueue(f"lib:{vid}/{p.name}", force=True)
        moved = config.DATA / "docs.migrat"
        moved.mkdir(exist_ok=True)
        shutil.move(str(p), moved / p.name)               # originalul păstrat, dar scos din listare
