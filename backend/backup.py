"""Backup automat în S3: setări, cheia de criptare, utilizatori, jurnale, documentele încărcate și indexul.

Arhiva (.tar.gz) e criptată pe server cu AES-256-GCM, cu o cheie derivată (scrypt) din fraza-parolă de backup.
Fără fraza-parolă backup-ul nu poate fi restaurat — păstreaz-o separat de server (ex. seif de parole).
Restaurare: python restore.py (funcționează și fără serverul original)."""
from __future__ import annotations

import base64, hashlib, io, json, os, secrets, shutil, struct, tarfile, tempfile, threading, time
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt
from pydantic import BaseModel, Field

import config

BACKUP_FILE = config.DATA / "backup.json"
# ce intră în backup (relativ la directorul de date); cache-ul surselor externe (s3/) se re-sincronizează
INCLUDE = ["secret.key", "settings.json", "access.json", "ldap.json", "storage.json", "users.json", "queries.jsonl", "docs", "db", "library"]   # + library.db (copie consistentă, mai jos)
MAGIC, CHUNK = b"RAGBK1", 4 * 1024 * 1024


class BackupConfig(BaseModel):
    enabled: bool = False
    endpoint_url: str = ""
    region: str = "us-east-1"
    bucket: str = ""
    prefix: str = "rag-backup/"
    access_key: str = ""
    secret_key: str = ""                    # criptate local (cheia serverului)
    passphrase: str = ""
    path_style: bool = True
    verify_tls: bool = True
    hour: int = Field(2, ge=0, le=23)       # zilnic, la această oră (ora serverului)
    keep: int = Field(14, ge=0, le=365)     # 0 = nu șterge nimic (retenție prin reguli lifecycle în S3)


# ---------- configurare ----------
def _fernet() -> Fernet:
    key = (config.DATA / "secret.key").read_bytes()
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(b"backup:" + key).digest()))


def load() -> BackupConfig:
    if not BACKUP_FILE.exists():
        return BackupConfig()
    d = json.loads(BACKUP_FILE.read_text("utf-8"))
    enc = d.pop("secrets_enc", "")
    cfg = BackupConfig.model_validate(d)
    if enc:
        try:
            sec = json.loads(_fernet().decrypt(enc.encode()))
            cfg.secret_key, cfg.passphrase = sec.get("secret_key", ""), sec.get("passphrase", "")
        except InvalidToken:
            pass
    return cfg


def save(cfg: BackupConfig):
    d = cfg.model_dump(exclude={"secret_key", "passphrase"})
    d["secrets_enc"] = _fernet().encrypt(json.dumps({"secret_key": cfg.secret_key, "passphrase": cfg.passphrase}).encode()).decode()
    d["status"] = status()
    BACKUP_FILE.write_text(json.dumps(d, indent=2, ensure_ascii=False), "utf-8")


def public(cfg: BackupConfig) -> dict:
    d = cfg.model_dump(exclude={"secret_key", "passphrase"})
    d.update(has_secret=bool(cfg.secret_key), has_passphrase=bool(cfg.passphrase), status=status())
    return d


_status: dict = {}


def status() -> dict:
    if not _status and BACKUP_FILE.exists():
        _status.update(json.loads(BACKUP_FILE.read_text("utf-8")).get("status", {}))
    return dict(_status)


def _set_status(**kw):
    _status.update(kw)
    if BACKUP_FILE.exists():
        d = json.loads(BACKUP_FILE.read_text("utf-8"))
        d["status"] = {k: v for k, v in _status.items() if k != "progress"}
        BACKUP_FILE.write_text(json.dumps(d, indent=2, ensure_ascii=False), "utf-8")


# ---------- criptare (format: MAGIC | salt[16] | repetat: len[4] nonce[12] ciphertext) ----------
def _key(passphrase: str, salt: bytes) -> bytes:
    return Scrypt(salt=salt, length=32, n=2 ** 15, r=8, p=1).derive(passphrase.encode())


def encrypt_file(src: Path, dst: Path, passphrase: str):
    salt = secrets.token_bytes(16)
    aes = AESGCM(_key(passphrase, salt))
    with open(src, "rb") as fi, open(dst, "wb") as fo:
        fo.write(MAGIC + salt)
        while chunk := fi.read(CHUNK):
            nonce = secrets.token_bytes(12)
            ct = aes.encrypt(nonce, chunk, MAGIC)
            fo.write(struct.pack(">I", len(ct)) + nonce + ct)


def decrypt_file(src: Path, dst: Path, passphrase: str):
    with open(src, "rb") as fi, open(dst, "wb") as fo:
        if fi.read(len(MAGIC)) != MAGIC:
            raise ValueError("Fișierul nu este un backup RAG")
        aes = AESGCM(_key(passphrase, fi.read(16)))
        while head := fi.read(4):
            n = struct.unpack(">I", head)[0]
            nonce, ct = fi.read(12), fi.read(n)
            try:
                fo.write(aes.decrypt(nonce, ct, MAGIC))
            except Exception:
                raise ValueError("Fraza-parolă este greșită sau fișierul a fost modificat")


# ---------- S3 ----------
def _client(cfg: BackupConfig):
    import storage
    return storage._s3_client(storage.Source(type="s3", bucket=cfg.bucket, endpoint_url=cfg.endpoint_url, region=cfg.region,
                                             access_key=cfg.access_key, secret_key=cfg.secret_key,
                                             path_style=cfg.path_style, verify_tls=cfg.verify_tls))


def _friendly(e: Exception) -> str:
    import storage
    return storage._friendly(e)


def test(cfg: BackupConfig) -> dict:
    steps = []
    try:
        cli = _client(cfg)
        cli.head_bucket(Bucket=cfg.bucket)
        steps.append({"step": "Acces la bucket", "ok": True, "detail": f"{cfg.endpoint_url or 'AWS S3'} · {cfg.bucket}"})
        key = f"{cfg.prefix}.rag-backup-write-test"
        cli.put_object(Bucket=cfg.bucket, Key=key, Body=b"test")
        steps.append({"step": "Drept de scriere", "ok": True, "detail": f"s3://{cfg.bucket}/{cfg.prefix}"})
        try:
            cli.delete_object(Bucket=cfg.bucket, Key=key)
            steps.append({"step": "Drept de ștergere (retenție)", "ok": True, "detail": f"se păstrează ultimele {cfg.keep} backup-uri" if cfg.keep else "retenție dezactivată"})
        except Exception:
            steps.append({"step": "Drept de ștergere (retenție)", "ok": not cfg.keep,
                          "detail": "lipsește — setează „copii păstrate” la 0 și folosește reguli lifecycle în S3"})
    except Exception as e:
        steps.append({"step": "Conexiune S3", "ok": False, "detail": _friendly(e)})
    if not cfg.passphrase:
        steps.append({"step": "Fraza-parolă de criptare", "ok": False, "detail": "obligatorie"})
    return {"ok": all(s["ok"] for s in steps), "steps": steps}


def list_backups(cfg: BackupConfig | None = None) -> list[dict]:
    cfg = cfg or load()
    if not cfg.bucket:
        return []
    out = []
    for page in _client(cfg).get_paginator("list_objects_v2").paginate(Bucket=cfg.bucket, Prefix=cfg.prefix):
        for o in page.get("Contents", []) or []:
            if o["Key"].endswith(".tar.gz.enc"):
                out.append({"key": o["Key"], "size": o["Size"], "ts": o["LastModified"].timestamp()})
    return sorted(out, key=lambda b: -b["ts"])


# ---------- rulare ----------
_run_lock = threading.Lock()


def run() -> dict:
    """Creează arhiva (indexul copiat cu scrierile blocate), o criptează, o urcă în S3, aplică retenția."""
    import engine
    cfg = load()
    if not (cfg.bucket and cfg.passphrase):
        raise ValueError("Configurează bucket-ul și fraza-parolă de criptare")
    if not _run_lock.acquire(blocking=False):
        return status()
    t0 = time.time()
    tmp = Path(tempfile.mkdtemp(prefix="rag-backup-", dir=config.DATA))     # pe același disc cu datele
    try:
        _set_status(state="running", progress="Copiere date…")
        snap = tmp / "data"
        snap.mkdir()
        with engine._db_lock:                                   # indexul nu se modifică în timpul copierii
            for name in INCLUDE:
                p = config.DATA / name
                if p.is_dir():
                    shutil.copytree(p, snap / name)
                elif p.exists():
                    shutil.copy2(p, snap / name)
            import library, sqlite3                             # SQLite în WAL: copie prin API-ul de backup
            with library._lock:
                dst = sqlite3.connect(snap / "library.db")
                library.db().backup(dst)
                dst.close()
        _set_status(progress="Arhivare…")
        archive = tmp / "backup.tar.gz"
        with tarfile.open(archive, "w:gz") as tar:
            tar.add(snap, arcname="data")
        _set_status(progress="Criptare…")
        enc = tmp / "backup.tar.gz.enc"
        encrypt_file(archive, enc, cfg.passphrase)
        key = f"{cfg.prefix}rag-backup-{time.strftime('%Y%m%d-%H%M%S')}.tar.gz.enc"
        _set_status(progress="Încărcare în S3…")
        cli = _client(cfg)
        cli.upload_file(str(enc), cfg.bucket, key)
        removed = 0
        if cfg.keep:
            for old in list_backups(cfg)[cfg.keep:]:
                try:
                    cli.delete_object(Bucket=cfg.bucket, Key=old["key"]); removed += 1
                except Exception:
                    break
        _set_status(state="ok", progress=None, last_backup=int(time.time()), last_key=key, last_size=enc.stat().st_size,
                    duration_s=round(time.time() - t0, 1), removed=removed, last_error=None)
    except Exception as e:
        _set_status(state="error", progress=None, last_error=_friendly(e), last_attempt=int(time.time()))
        import monitor
        monitor.error("backup", f"Backup eșuat: {_friendly(e)}", e)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
        _run_lock.release()
    return status()


def scheduler():
    """Backup zilnic la ora configurată."""
    while True:
        try:
            cfg = load()
            st = status()
            last = st.get("last_backup") or st.get("last_attempt") or 0
            lt = time.localtime()
            due_today = lt.tm_hour >= cfg.hour and time.strftime("%Y%m%d", time.localtime(last)) != time.strftime("%Y%m%d", lt)
            if cfg.enabled and cfg.bucket and cfg.passphrase and due_today:
                run()
        except Exception as e:
            print(f"[backup] {e}")
        time.sleep(60)
