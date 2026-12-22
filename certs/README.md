# Certificate HTTPS

Pune aici certificatul emis de CA-ul intern al companiei pentru numele serverului (ex. `rag.companie.local`):

| Fișier | Conținut |
|---|---|
| `server.crt` | certificatul serverului **urmat de certificatele intermediare** (lanțul complet, format PEM) |
| `server.key` | cheia privată (PEM, necriptată) |

Apoi în `.env` (lângă `docker-compose.yml`):

```
RAG_HOSTNAME=rag.companie.local
TLS=/certs/server.crt /certs/server.key
```

și `docker compose up -d`.

Cererea de certificat (CSR) pentru echipa IT:

```bash
openssl req -new -newkey rsa:3072 -nodes -keyout server.key -out server.csr \
  -subj "/CN=rag.companie.local" -addext "subjectAltName=DNS:rag.companie.local"
```

Până primești certificatul, lasă `TLS=internal`: Caddy generează un certificat de test (browserul va afișa un avertisment).

Fișierele `.crt`, `.key`, `.pem` din acest director **nu se pun în git** (sunt în `.gitignore`).
