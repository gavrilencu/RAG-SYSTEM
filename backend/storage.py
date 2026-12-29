"""Surse externe de documente, sincronizate incremental în cache-ul local (data/s3/<sursă>/):

  s3          AWS S3 sau compatibil (MinIO, Ceph RGW, NetApp StorageGRID, Dell ECS, Wasabi)
  smb         folder de rețea Windows/Samba (\\\\server\\share\\folder), cu utilizator + parolă
  folder      folder local sau UNC accesibil contului care rulează serverul
  sharepoint  bibliotecă SharePoint Online / OneDrive, prin Microsoft Graph (aplicație Azure AD, doar citire)

Doar fișierele noi/modificate se descarcă (după versiune: ETag / mtime+dimensiune); cele dispărute din sursă
sunt scoase și din index. Identificatorul unui document: src:<id-sursă>/<cale relativă>."""
from __future__ import annotations

import base64, hashlib, json, os, re, secrets, shutil, stat, threading, time
from pathlib import Path, PurePosixPath
from urllib.parse import quote

from cryptography.fernet import Fernet, InvalidToken
from pydantic import BaseModel, Field

import config

STORAGE_FILE = config.DATA / "storage.json"
CACHE = config.DATA / "s3"
SUPPORTED = {".pdf", ".docx", ".xlsx", ".txt", ".md", ".csv", ".json", ".html", ".rtf"}


class Source(BaseModel):
    id: str = Field(default_factory=lambda: secrets.token_hex(4))
    type: str = "s3"                            # s3 | smb | folder | sharepoint
    name: str = "Documente"
    enabled: bool = True
    sync_minutes: int = Field(15, ge=1, le=1440)
    max_file_mb: int = Field(100, ge=1, le=2048)
    space_id: str = "general"                   # spațiul bibliotecii: cine îl poate citi vede documentele sursei
    secret_key: str = ""                        # S3 secret / parolă SMB / client secret — criptat pe disc
    # --- S3 ---
    provider: str = "aws"
    endpoint_url: str = ""
    region: str = "eu-central-1"
    bucket: str = ""
    prefix: str = ""
    access_key: str = ""
    path_style: bool = False
    verify_tls: bool = True
    # --- SMB / folder ---
    server: str = ""                            # smb: fileserver.companie.local
    share: str = ""                             # smb: Documente
    path: str = ""                              # smb: subfolder; folder: C:\\... sau \\\\server\\share\\...
    username: str = ""                          # smb: utilizator (sau DOMENIU\\utilizator)
    domain: str = ""
    port: int = 445
    # --- SharePoint ---
    tenant_id: str = ""
    client_id: str = ""
    site_url: str = ""                          # https://companie.sharepoint.com/sites/Documente
    library: str = ""                           # biblioteca (gol = biblioteca implicită)
    graph_base: str = "https://graph.microsoft.com/v1.0"
    login_base: str = "https://login.microsoftonline.com"


S3Source = Source                               # compatibilitate


# ---------- configurare (secretul criptat) ----------
def _fernet() -> Fernet:
    key = (config.DATA / "secret.key").read_bytes()
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(b"s3:" + key).digest()))


_cfg_lock = threading.Lock()


def load() -> list[Source]:
    if not STORAGE_FILE.exists():
        return []
    out = []
    for d in json.loads(STORAGE_FILE.read_text("utf-8")):
        enc = d.pop("secret_key_enc", "")
        src = Source.model_validate(d)
        try:
            src.secret_key = _fernet().decrypt(enc.encode()).decode() if enc else ""
        except InvalidToken:
            src.secret_key = ""
        out.append(src)
    return out


def save(sources: list[Source]):
    data = []
    for s in sources:
        d = s.model_dump(exclude={"secret_key"})
        d["secret_key_enc"] = _fernet().encrypt(s.secret_key.encode()).decode() if s.secret_key else ""
        data.append(d)
    with _cfg_lock:
        STORAGE_FILE.write_text(json.dumps(data, indent=2, ensure_ascii=False), "utf-8")


def get(sid: str) -> Source | None:
    return next((s for s in load() if s.id == sid), None)


def public(s: Source) -> dict:
    d = s.model_dump(exclude={"secret_key"})
    d["has_secret"] = bool(s.secret_key)
    d["status"] = read_state(s.id)
    d["location"] = location(s)
    return d


def location(s: Source) -> str:
    return {"s3": f"s3://{s.bucket}/{s.prefix}", "smb": f"\\\\{s.server}\\{s.share}\\{s.path}".rstrip("\\"),
            "folder": s.path, "sharepoint": f"{s.site_url} › {s.library or 'Documente'}{' › ' + s.path if s.path else ''}"}.get(s.type, "")


# ---------- căi locale + identificatori ----------
def doc_id(sid: str, key: str) -> str:
    return f"src:{sid}/{key}"


def parse_id(did: str) -> tuple[str, str] | None:
    for pre in ("src:", "s3:"):
        if did.startswith(pre) and "/" in did:
            sid, key = did[len(pre):].split("/", 1)
            return sid, key
    return None


def _long(p: Path) -> Path:
    """Windows: căile peste 260 de caractere (foldere adânc imbricate) merg doar cu prefixul \\\\?\\."""
    s = os.path.abspath(p)
    if os.name != "nt" or s.startswith("\\\\?\\"):
        return Path(p)
    return Path("\\\\?\\UNC\\" + s[2:] if s.startswith("\\\\") else "\\\\?\\" + s)


def local_path(sid: str, key: str) -> Path:
    """Cale relativă din sursă -> cale în cache, fără ieșire din director (.., căi absolute, litere de disc)."""
    parts = [re.sub(r'[<>:"|?*\x00-\x1f]', "_", p) for p in PurePosixPath(key.replace("\\", "/")).parts if p not in ("", ".", "..", "/")]
    root = _long((CACHE / sid).resolve())
    p = root.joinpath(*parts).resolve() if parts else root / "_"
    if root not in p.parents:
        raise ValueError("Cale invalidă")
    return p


def cached_docs() -> list[str]:
    out = []
    for s in load():
        man = _manifest(s.id)
        out += [doc_id(s.id, k) for k in man.get("objects", {}) if local_path(s.id, k).exists()]
    return out


def source_names() -> dict[str, str]:
    return {s.id: s.name for s in load()}


def source_spaces() -> dict[str, str]:
    return {s.id: s.space_id for s in load()}


def source_types() -> dict[str, str]:
    return {s.id: s.type for s in load()}


_man_lock = threading.Lock()          # manifestul se salvează și în timpul sincronizării, cât alții îl citesc


def _manifest(sid: str) -> dict:
    f = CACHE / sid / ".manifest.json"
    with _man_lock:
        return json.loads(f.read_text("utf-8")) if f.exists() else {}


def _save_manifest(sid: str, man: dict):
    with _man_lock:
        (CACHE / sid).mkdir(parents=True, exist_ok=True)
        (CACHE / sid / ".manifest.json").write_text(json.dumps(man, ensure_ascii=False), "utf-8")


_state: dict[str, dict] = {}


def read_state(sid: str) -> dict:
    man = _manifest(sid)
    st = dict(man.get("status", {}))
    st.update(_state.get(sid, {}))
    st.setdefault("state", "idle")
    st["objects"] = len(man.get("objects", {}))
    return st


class StorageError(Exception):
    pass


def _wanted(key: str, size: int, s: Source) -> bool:
    return not key.endswith("/") and Path(key).suffix.lower() in SUPPORTED and size <= s.max_file_mb * 1024 * 1024 \
        and not PurePosixPath(key).name.startswith("~$")          # fișiere temporare Office


# =====================================================================
#  Furnizori: iter_objects(s) -> [{"key","version","size","ref"}], fetch(s, obj, dest)
#  Toți parcurg recursiv subfolderele. Un subfolder care nu poate fi citit se notează în `skipped` și se trece
#  mai departe (documentele lui deja indexate se păstrează); dacă folderul-rădăcină nu poate fi citit -> eroare.
# =====================================================================

# ---------- S3 ----------
def _s3_client(s: Source):
    import boto3
    from botocore.config import Config
    if not s.bucket:
        raise StorageError("Bucket-ul este obligatoriu")
    return boto3.client(
        "s3", endpoint_url=s.endpoint_url or None, region_name=s.region or None,
        aws_access_key_id=s.access_key or None, aws_secret_access_key=s.secret_key or None, verify=s.verify_tls,
        config=Config(s3={"addressing_style": "path" if s.path_style else "auto"}, connect_timeout=8, read_timeout=60,
                      retries={"max_attempts": 3, "mode": "standard"}, signature_version="s3v4"))


class S3Provider:
    def __init__(self, s: Source):
        self.s, self.cli = s, _s3_client(s)
        self.skipped: list[str] = []

    def check(self) -> str:
        self.cli.head_bucket(Bucket=self.s.bucket)
        return f"{self.s.endpoint_url or 'AWS S3'} · {self.s.bucket}"

    def iter_objects(self):
        for page in self.cli.get_paginator("list_objects_v2").paginate(Bucket=self.s.bucket, Prefix=self.s.prefix or ""):
            for o in page.get("Contents", []) or []:
                yield {"key": o["Key"], "version": o.get("ETag", "").strip('"'), "size": o.get("Size", 0), "ref": o["Key"]}

    def fetch(self, obj, dest: Path):
        body = self.cli.get_object(Bucket=self.s.bucket, Key=obj["ref"])["Body"]   # o cerere, scriere în flux
        with open(dest, "wb") as f:
            shutil.copyfileobj(body, f, 1024 * 1024)


# ---------- folder local / UNC ----------
class FolderProvider:
    def __init__(self, s: Source):
        if not s.path:
            raise StorageError("Calea folderului este obligatorie")
        self.s, self.root = s, _long(Path(s.path))
        self.skipped: list[str] = []

    def check(self) -> str:
        if not self.root.is_dir():
            raise StorageError(f"Folderul nu există sau nu este accesibil contului care rulează serverul: {self.s.path}")
        return self.s.path

    def iter_objects(self):
        self.check()
        def unreadable(e: OSError):
            if Path(e.filename) == self.root:
                raise e
            self.skipped.append(Path(e.filename).relative_to(self.root).as_posix())
        for dirpath, dirs, files in os.walk(self.root, onerror=unreadable):
            dirs[:] = [d for d in dirs if not d.startswith(".")]
            for f in files:
                p = Path(dirpath) / f
                try:
                    st = p.stat()
                except OSError:
                    self.skipped.append(p.relative_to(self.root).as_posix())
                    continue
                key = p.relative_to(self.root).as_posix()
                yield {"key": key, "version": f"{int(st.st_mtime)}-{st.st_size}", "size": st.st_size, "ref": str(p)}

    def fetch(self, obj, dest: Path):
        shutil.copyfile(obj["ref"], dest)


# ---------- SMB (folder de rețea) ----------
class SmbProvider:
    def __init__(self, s: Source):
        import smbclient
        if not (s.server and s.share):
            raise StorageError("Serverul și share-ul sunt obligatorii")
        self.s, self.smb = s, smbclient
        self.skipped: list[str] = []
        self.cache: dict = {}            # conexiune proprie: o eroare anterioară nu „otrăvește” sesiunile următoare
        user = f"{s.domain}\\{s.username}" if s.domain and s.username and "\\" not in s.username and "@" not in s.username else s.username
        smbclient.register_session(s.server, username=user or None, password=s.secret_key or None, port=s.port,
                                   connection_timeout=10, connection_cache=self.cache)
        self.root = f"\\\\{s.server}\\{s.share}" + (f"\\{s.path.strip(chr(92)).replace('/', chr(92))}" if s.path.strip("\\/") else "")

    def _unc(self, rel: str) -> str:
        return self.root + ("\\" + rel.replace("/", "\\") if rel else "")

    def check(self) -> str:
        self.smb.stat(self.root, port=self.s.port, connection_cache=self.cache)
        return self.root

    def iter_objects(self, rel: str = ""):
        try:
            entries = list(self.smb.scandir(self._unc(rel), port=self.s.port, connection_cache=self.cache))
        except Exception:
            if not rel:
                raise
            self.skipped.append(rel)
            return
        for e in entries:
            key = f"{rel}/{e.name}" if rel else e.name
            if e.is_dir():
                if not e.name.startswith("."):
                    yield from self.iter_objects(key)
                continue
            info = e.smb_info                   # atributele vin din listare: fără cerere suplimentară (și fără a pierde portul)
            size, mtime = int(info.end_of_file), int(info.last_write_time.timestamp())
            yield {"key": key, "version": f"{mtime}-{size}", "size": size, "ref": self._unc(key)}

    def fetch(self, obj, dest: Path):
        with self.smb.open_file(obj["ref"], mode="rb", port=self.s.port, connection_cache=self.cache) as src, open(dest, "wb") as f:
            shutil.copyfileobj(src, f, 1024 * 1024)

    def close(self):
        try:
            self.smb.reset_connection_cache(connection_cache=self.cache)
        except Exception:
            pass


# ---------- SharePoint Online (Microsoft Graph) ----------
class SharePointProvider:
    def __init__(self, s: Source):
        import requests
        if not (s.tenant_id and s.client_id and s.secret_key and s.site_url):
            raise StorageError("Tenant ID, Client ID, Client secret și adresa site-ului sunt obligatorii")
        self.s, self.http = s, requests.Session()
        self.skipped: list[str] = []
        self.drive = None
        self._login()

    def _login(self):
        s = self.s
        self.http.headers.pop("Authorization", None)
        r = self.http.post(f"{s.login_base.rstrip('/')}/{s.tenant_id}/oauth2/v2.0/token", timeout=15, data={
            "grant_type": "client_credentials", "client_id": s.client_id, "client_secret": s.secret_key,
            "scope": "https://graph.microsoft.com/.default"})
        if r.status_code != 200:
            err = r.json().get("error_description", r.text) if "json" in r.headers.get("content-type", "") else r.text
            raise StorageError(f"Autentificare Azure AD eșuată: {str(err).splitlines()[0][:200]}")
        self.http.headers["Authorization"] = f"Bearer {r.json()['access_token']}"

    def _get(self, url: str, **kw):
        if not url.startswith("http"):
            url = self.s.graph_base.rstrip("/") + url
        for attempt in range(6):
            r = self.http.get(url, timeout=30, **kw)
            if r.status_code == 401 and attempt == 0:          # tokenul ține ~1 h; o bibliotecă mare durează mai mult
                self._login()
            elif r.status_code in (429, 503) and attempt < 5:  # Graph limitează cererile dese (multe foldere)
                wait = r.headers.get("Retry-After", "")
                time.sleep(min(int(wait) if wait.isdigit() else 2 ** attempt, 60))
            else:
                break
        if r.status_code == 403:
            raise StorageError("Acces refuzat de Microsoft Graph. Aplicația are nevoie de permisiunea Sites.Read.All (sau Sites.Selected) cu acordul administratorului.")
        if r.status_code == 404:
            raise StorageError("Site-ul, biblioteca sau folderul nu au fost găsite.")
        r.raise_for_status()
        return r

    def _drive(self) -> str:
        if self.drive:
            return self.drive
        m = re.match(r"https?://([^/]+)(/.*)?$", self.s.site_url.strip().rstrip("/"))
        if not m:
            raise StorageError("Adresa site-ului trebuie să fie de forma https://companie.sharepoint.com/sites/Nume")
        host, path = m.group(1), (m.group(2) or "")
        site = self._get(f"/sites/{host}:{path}" if path else f"/sites/{host}").json()
        drives = self._get(f"/sites/{site['id']}/drives").json().get("value", [])
        want = (self.s.library or "").strip().lower()
        drive = next((d for d in drives if want and d.get("name", "").lower() == want), None) or \
            (None if want else next((d for d in drives if d.get("name", "").lower() in ("documents", "documente", "shared documents", "documente partajate")), drives[0] if drives else None))
        if not drive:
            raise StorageError(f"Biblioteca „{self.s.library}” nu există. Disponibile: {', '.join(d.get('name', '') for d in drives)}")
        self.drive = drive["id"]
        return self.drive

    def check(self) -> str:
        self.drive = None
        self._drive()
        return f"{self.s.site_url} › {self.s.library or 'biblioteca implicită'}"

    def _children(self, rel: str):
        base = f"/drives/{self._drive()}/root" + (f":/{quote(rel.strip('/'))}:" if rel.strip("/") else "")
        url = f"{base}/children?$top=200&$select=id,name,size,eTag,cTag,file,folder,lastModifiedDateTime"
        while url:
            data = self._get(url).json()
            yield from data.get("value", [])
            url = data.get("@odata.nextLink")

    def iter_objects(self, rel: str = ""):
        start = self.s.path.strip("/")
        try:
            items = list(self._children("/".join(x for x in (start, rel) if x)))
        except Exception:
            if not rel:
                raise
            self.skipped.append(rel)
            return
        for it in items:
            key = f"{rel}/{it['name']}" if rel else it["name"]
            if "folder" in it:
                yield from self.iter_objects(key)
            elif "file" in it:
                yield {"key": key, "version": it.get("cTag") or it.get("eTag") or it.get("lastModifiedDateTime", ""),
                       "size": it.get("size", 0), "ref": it["id"]}

    def fetch(self, obj, dest: Path):
        r = self._get(f"/drives/{self._drive()}/items/{obj['ref']}/content", stream=True, allow_redirects=True)
        with open(dest, "wb") as f:
            for chunk in r.iter_content(1024 * 1024):
                f.write(chunk)


PROVIDERS = {"s3": S3Provider, "folder": FolderProvider, "smb": SmbProvider, "sharepoint": SharePointProvider}


def _provider(s: Source):
    cls = PROVIDERS.get(s.type)
    if not cls:
        raise StorageError(f"Tip de sursă necunoscut: {s.type}")
    return cls(s)


def _friendly(e: Exception) -> str:
    if isinstance(e, StorageError):
        return str(e)
    name = type(e).__name__
    try:
        from botocore.exceptions import ClientError, EndpointConnectionError, NoCredentialsError, SSLError
        if isinstance(e, ClientError):
            code = e.response.get("Error", {}).get("Code", "")
            return {
                "NoSuchBucket": "Bucket-ul nu există.", "404": "Bucket-ul nu există.",
                "AccessDenied": "Acces refuzat. Cheia are nevoie de s3:ListBucket și s3:GetObject pe acest bucket/prefix.",
                "403": "Acces refuzat. Verifică cheile și permisiunile (s3:ListBucket, s3:GetObject).",
                "InvalidAccessKeyId": "Access key necunoscut.", "SignatureDoesNotMatch": "Secret key incorect.",
                "PermanentRedirect": "Bucket-ul se află în altă regiune — corectează regiunea.",
                "AuthorizationHeaderMalformed": "Regiune greșită pentru acest bucket.",
            }.get(code, f"Eroare S3: {code or e}")
        if isinstance(e, SSLError):
            return "Certificat TLS invalid. Instalează certificatul CA sau dezactivează verificarea (doar în rețea internă)."
        if isinstance(e, EndpointConnectionError):
            return "Serverul S3 nu răspunde. Verifică adresa (endpoint) și rețeaua."
        if isinstance(e, NoCredentialsError):
            return "Lipsesc cheile de acces."
    except ImportError:
        pass
    msg = str(e)
    if "STATUS_LOGON_FAILURE" in msg or "LogonFailure" in name:
        return "Utilizator sau parolă incorecte pentru folderul de rețea."
    if "STATUS_BAD_NETWORK_NAME" in msg:
        return "Share-ul nu există pe server."
    if "0xc0000225" in msg or "STATUS_NOT_FOUND" in msg:
        return "Share-ul sau folderul nu există pe server."
    if "STATUS_OBJECT_NAME_NOT_FOUND" in msg or "STATUS_OBJECT_PATH_NOT_FOUND" in msg:
        return "Folderul nu există în share."
    if "STATUS_ACCESS_DENIED" in msg:
        return "Acces refuzat la folder. Contul are nevoie de drept de citire."
    if any(x in msg for x in ("timed out", "Failed to connect", "getaddrinfo", "ConnectionRefused", "No connection could be made")):
        return "Serverul nu răspunde. Verifică adresa, portul și rețeaua (firewall)."
    return msg[:300]


def test(s: Source) -> dict:
    steps = []
    label = {"s3": "Conexiune și acces la bucket", "smb": "Conexiune la folderul de rețea",
             "folder": "Acces la folder", "sharepoint": "Autentificare Azure AD și acces la bibliotecă"}.get(s.type, "Conexiune")
    prov = None
    try:
        prov = _provider(s)
        steps.append({"step": label, "ok": True, "detail": prov.check()})
    except Exception as e:
        _close(prov)
        return {"ok": False, "steps": [{"step": label, "ok": False, "detail": _friendly(e)}]}
    try:
        total = docs = 0
        sample, folders = [], set()
        for o in prov.iter_objects():
            total += 1
            if _wanted(o["key"], o["size"], s):
                docs += 1
                folders.add(PurePosixPath(o["key"]).parent)
                if len(sample) < 3:
                    sample.append(PurePosixPath(o["key"]).name)
            if total >= 5000:
                break
        steps.append({"step": "Listare fișiere", "ok": docs > 0,
                      "detail": f"{docs} documente suportate din {total} fișiere, în {len(folders)} foldere (cu tot cu subfoldere)" + (f" (ex. {', '.join(sample)})" if sample else " — verifică calea/prefixul")})
        if prov.skipped:
            steps.append({"step": "Subfoldere inaccesibile", "ok": False, "detail": _some(prov.skipped)})
    except Exception as e:
        steps.append({"step": "Listare fișiere", "ok": False, "detail": _friendly(e)})
    finally:
        _close(prov)
    return {"ok": all(x["ok"] for x in steps), "steps": steps}


def _some(names: list[str]) -> str:
    return f"{len(names)} (ex. {', '.join(names[:3])})"


def _close(prov):
    if prov is not None and hasattr(prov, "close"):
        prov.close()


# ---------- sincronizare ----------
_sync_locks: dict[str, threading.Lock] = {}


def sync(sid: str) -> dict:
    """Aduce sursa la zi: descarcă fișierele noi/modificate, scoate din index pe cele dispărute."""
    import engine
    s = get(sid)
    if not s:
        raise StorageError("Sursă inexistentă")
    lock = _sync_locks.setdefault(sid, threading.Lock())
    if not lock.acquire(blocking=False):
        return read_state(sid)
    t0 = time.time()
    _state[sid] = {"state": "syncing", "progress": "Listare fișiere…"}
    man = _manifest(sid)
    objs: dict = man.get("objects", {})
    added = updated = removed = skipped = 0
    failed: list[str] = []
    streak = 0                                   # descărcări eșuate la rând
    status = {}
    prov = None
    try:
        prov = _provider(s)
        listing = [o for o in prov.iter_objects() if _wanted(o["key"], o["size"], s)]
        seen = set()
        for i, o in enumerate(listing, 1):
            key = o["key"]
            seen.add(key)
            _state[sid] = {"state": "syncing", "progress": f"{i}/{len(listing)} · {PurePosixPath(key).name}"}
            prev = objs.get(key)
            dest = local_path(sid, key)
            if prev and prev.get("version") == o["version"] and prev.get("size") == o["size"] and dest.exists():
                skipped += 1
                continue
            tmp = dest.with_name(dest.name + ".part")
            try:
                dest.parent.mkdir(parents=True, exist_ok=True)
                prov.fetch(o, tmp)
                tmp.replace(dest)
            except Exception as e:               # un fișier cu probleme nu le oprește pe celelalte; se reia la sincronizarea următoare
                print(f"[sursă] {s.name} / {key}: {e}")
                failed.append(key)
                streak += 1
                if streak % 5 == 0:
                    prov.check()                 # sursa a căzut de tot? -> eroare, nu mai încerc restul
                continue
            streak = 0
            objs[key] = {"version": o["version"], "size": o["size"]}
            engine.enqueue(doc_id(sid, key), force=True)
            added += prev is None
            updated += prev is not None
            if (added + updated) % 25 == 0:      # sursă mare: documentele aduse sunt folosite pe parcurs, iar o repornire nu reia totul
                _save_manifest(sid, {"objects": objs, "status": man.get("status", {})})
        unread = lambda k: any(k == f or k.startswith(f + "/") for f in prov.skipped)
        for key in [k for k in objs if k not in seen and not unread(k)]:
            engine.delete_document(doc_id(sid, key))
            objs.pop(key, None)
            removed += 1
        status = {"state": "ok", "last_sync": int(time.time()), "duration_s": round(time.time() - t0, 1),
                  "added": added, "updated": updated, "removed": removed, "unchanged": skipped, "last_error": None}
        warn = [f"{label}: {_some(names)}" for label, names in (("Fișiere nedescărcate", failed), ("Foldere/fișiere inaccesibile", prov.skipped)) if names]
        status["warning"] = " · ".join(warn) or None
        if warn:
            import monitor
            monitor.error("sincronizare", f"{s.name}: {status['warning']}")
    except Exception as e:
        status = {**man.get("status", {}), "state": "error", "last_error": _friendly(e), "last_attempt": int(time.time())}
        import monitor
        monitor.error("sincronizare", f"{s.name}: {_friendly(e)}", e)
    finally:
        _close(prov)
        _save_manifest(sid, {"objects": objs, "status": status})
        _state.pop(sid, None)
        lock.release()
    return read_state(sid)


def remove_source(sid: str):
    import engine
    for key in list(_manifest(sid).get("objects", {})):
        engine.delete_document(doc_id(sid, key))
    shutil.rmtree(_long(CACHE / sid), ignore_errors=True)
    save([s for s in load() if s.id != sid])


def scheduler():
    while True:
        for s in load():
            if not s.enabled:
                continue
            st = _manifest(s.id).get("status", {})
            last = st.get("last_sync") or st.get("last_attempt") or 0
            if time.time() - last >= s.sync_minutes * 60:
                try:
                    sync(s.id)
                except Exception as e:
                    print(f"[sursă] {s.name}: {e}")
        time.sleep(30)
