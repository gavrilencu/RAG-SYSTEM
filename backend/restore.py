"""Restaurare backup RAG — funcționează și fără serverul original.

  # cel mai recent backup din S3:
  python restore.py --bucket rag-backup --endpoint https://minio.companie.local:9000 --prefix rag-backup/ --latest --target ../data
  # un fișier descărcat manual:
  python restore.py --file rag-backup-20270101-020000.tar.gz.enc --target ../data

Cheile S3 se citesc din AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY, fraza-parolă din RAG_BACKUP_PASSPHRASE
(sau se cere interactiv). Serverul RAG trebuie oprit în timpul restaurării."""
import argparse, getpass, os, shutil, sys, tarfile, tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
os.environ.setdefault("RAG_DATA_DIR", tempfile.gettempdir())     # config nu trebuie să atingă datele reale


def main():
    from backup import decrypt_file
    ap = argparse.ArgumentParser(description="Restaurare backup Knowledge Assistant")
    ap.add_argument("--file", help="fișier .tar.gz.enc local")
    ap.add_argument("--bucket"); ap.add_argument("--endpoint", default=""); ap.add_argument("--region", default="us-east-1")
    ap.add_argument("--prefix", default="rag-backup/"); ap.add_argument("--key", help="cheia exactă a obiectului din S3")
    ap.add_argument("--latest", action="store_true", help="cel mai recent backup din bucket/prefix")
    ap.add_argument("--target", required=True, help="directorul de date de restaurat (ex. ../data)")
    ap.add_argument("--force", action="store_true", help="suprascrie un director de date existent (îl mută în <target>.inainte-de-restaurare)")
    a = ap.parse_args()

    target = Path(a.target).resolve()
    if target.exists() and any(target.iterdir()) and not a.force:
        sys.exit(f"{target} nu este gol. Folosește --force (datele existente vor fi păstrate în {target}.inainte-de-restaurare).")
    passphrase = os.environ.get("RAG_BACKUP_PASSPHRASE") or getpass.getpass("Fraza-parolă de backup: ")

    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        enc = Path(a.file) if a.file else tmp / "backup.enc"
        if not a.file:
            import boto3
            s3 = boto3.client("s3", endpoint_url=a.endpoint or None, region_name=a.region)
            key = a.key
            if a.latest or not key:
                objs = [o for p in s3.get_paginator("list_objects_v2").paginate(Bucket=a.bucket, Prefix=a.prefix)
                        for o in p.get("Contents", []) or [] if o["Key"].endswith(".tar.gz.enc")]
                if not objs:
                    sys.exit("Niciun backup găsit.")
                key = max(objs, key=lambda o: o["LastModified"])["Key"]
            print(f"Descarc s3://{a.bucket}/{key} …")
            s3.download_file(a.bucket, key, str(enc))
        print("Decriptez …")
        archive = tmp / "backup.tar.gz"
        decrypt_file(enc, archive, passphrase)
        print("Extrag …")
        out = tmp / "out"
        with tarfile.open(archive) as tar:
            tar.extractall(out, filter="data")                 # fără căi absolute / ieșiri din director
        if target.exists():
            old = target.with_name(target.name + ".inainte-de-restaurare")
            shutil.rmtree(old, ignore_errors=True)
            target.rename(old)
            print(f"Datele existente au fost mutate în {old}")
        shutil.move(str(out / "data"), str(target))
    print(f"Restaurat în {target}. Pornește serverul; sursele externe (S3/SMB/SharePoint) se re-sincronizează automat.")


if __name__ == "__main__":
    main()
