# OTP Insight — asistentul de cunoștințe OTP Bank

> **Ghid complet de instalare și configurare (pas cu pas):** [docs/Ghid-administrare.md](docs/Ghid-administrare.md)
>
> **Logo:** fișierele oficiale OTP Bank (`logo.svg`, `favicon.svg`) se pun în [frontend/public/brand/](frontend/public/brand/README.md); apar automat în antet, consolă, login și în tab-ul browserului.

Asistent pentru documente interne. Rulează integral local, cu Ollama, fără să trimită date în afara serverului.

| Componentă | Tehnologie | Port |
|---|---|---|
| Frontend | Next.js 16 (React 19, App Router), Tailwind CSS 4 | 3000 |
| Backend | Python, FastAPI, ChromaDB | 8000 |
| Modele | Ollama: chat (ex. `qwen3.5:4b`) + embedding (`bge-m3`) | 11434 |

## Pornire

```bat
start.bat
```

La prima pornire, `start.bat` creează mediul Python `backend/.venv` și instalează pachetele (este nevoie de Python 3.12+, Node.js și internet; dacă lipsește Microsoft Visual C++ Runtime, îl instalează și cere confirmare). OCR-ul și reranker-ul se instalează separat, în fundal.

**Ollama nu trebuie instalat pe același calculator.** Aplicația pornește și fără el; serverul din rețea se adaugă din *Administrare → Modele AI → Servere AI*.

Sau manual, în două terminale:

```bash
cd backend && pip install -r requirements.txt && python main.py
cd frontend && npm install && npm run build && npx next start -p 3000
```

Pentru dezvoltare, folosește `npm run dev` în loc de build + start.

- Asistent: http://localhost:3000
- Administrare: http://localhost:3000/admin (parola inițială este `admin`; schimb-o din *Setări RAG → Securitate* sau setează variabila de mediu `RAG_ADMIN_PASSWORD` înainte de prima pornire)
- Documentația API: http://localhost:8000/docs

Când frontend-ul nu e pe aceeași mașină cu backend-ul, setează `NEXT_PUBLIC_API_URL=http://<server>:8000` înainte de build.

## Funcționalități

**Asistent**
- Răspunsul apare token cu token; primul token vine de obicei sub o secundă.
- Citările `[1]` din text se pot apăsa și deschid fragmentul sursă, cu pagina și scorul de relevanță.
- Istoricul conversațiilor se păstrează local în browser. Poți regenera un răspuns, copia textul sau opri generarea.
- Utilizatorul alege modelul dintre cele permise de administrator.

**Administrare**
- *Dashboard*: număr de interogări, latență, tokeni/s, documentele cele mai citate și jurnalul interogărilor.
- *Modele AI*:
  - alegi modelul de chat și pe cel de embedding;
  - încarci sau descarci modelele din VRAM;
  - descarci modele noi din Ollama și vezi progresul;
  - ștergi modele;
  - alegi ce modele văd utilizatorii.
- *Documente*:
  - încarci fișiere prin drag & drop (PDF, TXT, MD, CSV, JSON, HTML);
  - indexarea rulează în fundal și îi vezi progresul;
  - poți reindexa un document sau toate;
  - poți testa căutarea fără generare.
- *Setări RAG*:
  - temperatură, lungimea maximă a răspunsului, fereastra de context;
  - top-k și pragul de relevanță;
  - fragmentare;
  - memoria conversației, modul thinking;
  - promptul de sistem și parola.
- Setările se aplică imediat. Dacă schimbi modelul de embedding sau fragmentarea, documentele se reindexează automat.

## Pornire pe macOS

Pornești aplicația cu dublu-click pe **`start.command`** în Finder sau cu `./start.command` în Terminal.

Ce face scriptul:
- verifică dacă există Python 3.12+, Node.js și Ollama;
- pornește Ollama și descarcă modelele, dacă lipsesc;
- la prima rulare instalează dependențele;
- construiește interfața doar când s-a modificat ceva;
- pornește backend-ul (`:8000`) și frontend-ul (`:3000`) și deschide browserul.

Oprești totul cu **Ctrl+C**. Jurnalele sunt în `logs/`.

Cerințe, instalate cu Homebrew: `brew install python@3.12 node ollama`.

Pe Mac nu există CUDA, așa că reranker-ul GPU se dezactivează automat și OCR-ul rulează pe procesor, mai lent. Login-ul automat Windows (Kerberos) e destinat serverului Linux.

Dacă macOS blochează scriptul la primul dublu-click, ai două variante: click dreapta → *Open*, sau `xattr -d com.apple.quarantine start.command`.

## Rulare cu Docker (recomandat pentru server)

```bash
docker compose up -d --build        # ollama + descărcarea modelelor + backend + frontend
```

- Aplicația e la `http://<server>:3000`, iar API-ul la `http://<server>:8000/docs`.
- **GPU:** ai nevoie de driver NVIDIA și NVIDIA Container Toolkit pe host (pe Windows, Docker Desktop cu WSL2).
- **Fără GPU:** șterge blocurile `deploy:` din `docker-compose.yml` și construiește cu `TORCH_INDEX=https://download.pytorch.org/whl/cpu docker compose build backend`.

Variabile utile (le pui într-un fișier `.env` lângă `docker-compose.yml`):

| Variabilă | Implicit | Rol |
|---|---|---|
| `RAG_ADMIN_PASSWORD` | `admin` | parola inițială a contului local `admin` |
| `CHAT_MODEL` / `EMBED_MODEL` | `qwen3.5:4b` / `bge-m3` | modelele descărcate automat la prima pornire |
| `NEXT_PUBLIC_API_URL` | (gol = același host, portul 8000) | adresa API-ului văzută din browser, de exemplu prin reverse proxy |
| `TORCH_INDEX` | CUDA 13.0 | sursa PyTorch (CUDA sau CPU) |

Volume persistente:
- `rag-data`: index, setări, documente, jurnale și cheia de criptare `secret.key` (fă-i backup!);
- `rag-models`: reranker și modelele OCR;
- `ollama`: modelele LLM.

Folderele locale folosite ca sursă de documente se montează în `backend` (vezi comentariul din `docker-compose.yml`).

**Spațiu pe disc:** imaginea backend are ~3,5 GB, din cauza PyTorch CUDA, la care se adaugă modelele Ollama (~5 GB) și reranker-ul (~2,2 GB). Pe Windows, Docker Desktop ține totul implicit pe C:, iar locația se poate muta din *Settings → Resources → Advanced → Disk image location*.

## Instalare cu GPU (recomandat)

Backend-ul rulează în mediul virtual `backend/.venv`, care conține PyTorch cu suport CUDA. Restul proiectelor Python de pe server nu sunt afectate.

```bash
cd backend
python -m venv .venv
.venv\Scripts\python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu130
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python main.py          # start.bat folosește automat .venv
```

Pe GPU rulează două componente:
- **Reranker-ul** `BAAI/bge-reranker-v2-m3`: ocupă ~1,1 GB VRAM și adaugă ~120 ms la căutare.
- **OCR-ul** (EasyOCR, română și engleză): durează ~3–5 s pe pagină scanată.

Ambele se configurează din *Admin → Setări RAG*.

Prima rulare a OCR-ului pe o placă nouă poate dura 1–2 minute, cât driverul compilează nucleele CUDA. După aceea, rezultatul rămâne în cache.

## Surse de documente și formate suportate

**Formate:** PDF (și scanat, prin OCR), Word (.docx), Excel (.xlsx), TXT, MD, CSV, JSON, HTML.
- **Word:** titlurile secțiunilor intră în contextul fiecărui fragment, iar tabelele devin rânduri explicite.
- **Excel:** fiecare foaie devine un tabel. Celulele unite sunt completate, iar procentele, sumele și datele apar formatate ca în Excel. Formulele sunt citite din valorile calculate și salvate de Excel.
- **PDF scanat:** paginile fără text sunt recunoscute automat prin OCR. Fragmentele au coordonate, deci se marchează cu galben ca la PDF-urile obișnuite, iar în vizualizator apar etichetate „Recunoscut prin OCR”.
- Formatele vechi `.doc` și `.xls` nu sunt suportate; salvează fișierele ca `.docx` / `.xlsx`.

**Surse externe** (*Admin → Surse de date*) se sincronizează automat și **incremental**:

| Tip | Ce trebuie configurat |
|---|---|
| **Folder de rețea (SMB)** | server, share, subfolder, cont de serviciu (doar citire), domeniu, port 445 |
| **SharePoint Online** | aplicație Entra ID cu `Sites.Read.All` sau `Sites.Selected` (Application, cu acord de administrator); Tenant ID, Client ID, secret, adresa site-ului, biblioteca și folderul (opționale) |
| **Folder local / UNC** | calea; se folosesc drepturile contului care rulează serverul |
| **S3** | detalii mai jos |

Fișierele temporare Office (`~$…`) sunt ignorate.

**Bucket-uri S3** (*Admin → Surse de date*) funcționează cu AWS S3, MinIO, Ceph RGW, NetApp StorageGRID, Dell ECS, Wasabi și alte servere compatibile S3.
- Configurezi endpoint, bucket, **prefix** (de exemplu `intern/tarife/`), cheile de acces, path-style și verificarea TLS.
- Sincronizarea e automată, la intervalul ales, și **incrementală** (după ETag). Fișierele șterse din bucket dispar și din index.
- Cheile sunt salvate criptat (`data/storage.json`), iar cache-ul local stă în `data/s3/`.
- Ai nevoie doar de permisiuni de **citire**: `s3:ListBucket` și `s3:GetObject`. Politica minimă poate fi copiată din fereastra de configurare.
- Documentele din S3 sunt tratate la fel ca celelalte: citări, vizualizator cu marcaj galben și acces pe grupe.

## Utilizatori, grupe și accese (LDAP / Active Directory)

Totul se configurează din *Admin → Utilizatori și acces*:

1. **Director LDAP:**
   - alege presetarea *Active Directory* sau *OpenLDAP*;
   - completează serverul (recomandat `ldaps://…:636`), Base DN și un cont de serviciu cu drept doar de citire;
   - apasă **Testează conexiunea**, apoi **Salvează**.
   Parola contului de serviciu se salvează criptat (`data/ldap.json`) și nu se trimite niciodată către browser.
2. **Roluri pe grupe:**
   - *Administratori* au acces la consolă și văd toate documentele;
   - *Utilizatori ai asistentului* pot pune întrebări; dacă nu alegi nicio grupă, are acces orice cont autentificat.
   Grupele imbricate din AD sunt recunoscute.
3. **Mod de acces:** *Public* (implicit) sau *Doar utilizatori autentificați*.
4. **Acces pe spații:** vezi secțiunea următoare. Filtrarea se aplică la căutare, deci cine nu are acces nu primește fragmente din document în răspunsuri și nu îl poate deschide prin link.

Detalii de securitate:
- Contul local `admin` rămâne mereu disponibil ca **acces de urgență**.
- Rolul se recalculează la fiecare cerere, deci retragerea unei grupe are efect imediat.
- Un administrator LDAP nu își poate retrage singur dreptul de administrare.
- După 5 încercări eșuate de autentificare, contul se blochează 5 minute.
- Parolele goale și injecția în filtrele LDAP sunt respinse.
- Butonul *Verifică accesul unui utilizator* arată rolul și documentele pe care le-ar vedea oricine din director.

## Bibliotecă: spații, aprobare, versiuni, valabilitate

Documentele sunt organizate pe **spații** (departamente sau domenii). Spațiile se creează din *Admin → Spații și roluri*. Pentru fiecare spațiu, rolurile se atribuie pe grupe LDAP:

| Rol | Ce poate |
|---|---|
| Cititor | primește răspunsuri din documentele spațiului (nicio grupă = toți utilizatorii) |
| Contributor | încarcă documente și versiuni noi |
| Validator | aprobă sau respinge (cu motiv), setează valabilitatea, retrage documente |

Reguli:
- **Fluxul:** un document încărcat intră *în așteptare* și **nu este indexat** până nu îl aprobă un validator.
- **Principiul celor 4 ochi:** nimeni nu își poate aproba propriul document, nici administratorul.
- **Versiuni:** la aprobarea unei versiuni noi, cea veche devine *înlocuită* și iese din căutare. Rămâne în istoric.
- **Valabilitate:** se verifică la fiecare întrebare. Un document expirat nu mai este folosit deloc (nici pentru administratori), iar prelungirea îl reactivează imediat, fără reindexare.
- **Audit:** jurnalul fiecărui document arată cine a încărcat, aprobat, respins sau retras, când și cu ce comentariu.
- **Consola:** contributorii și validatorii văd doar pagina *Bibliotecă*, cu spațiile lor.
- **Surse externe:** S3, SMB și SharePoint se atașează unui spațiu și sunt considerate aprobate.
- **Migrare:** la prima pornire, documentele existente din `data/docs/` sunt mutate în spațiul *General* ca v1 aprobată. Originalele rămân în `data/docs.migrat/`.
- **Stocare:** datele bibliotecii sunt în `data/library.db` (SQLite) și `data/library/` și sunt incluse în backup.

## Calitatea răspunsurilor

- **Tabele structurate** ([backend/extract.py](backend/extract.py), cu pdfplumber):
  - fiecare rând de tabel devine o linie explicită, de forma `Secțiune › Serviciu | Card: valoare`;
  - celulele unite, sub-antetele, coloanele de coduri și tabelele continuate pe pagina următoare sunt tratate corect;
  - sub-rândurile aceluiași serviciu rămân în același fragment;
  - documentele pe două coloane sunt citite coloană cu coloană;
  - anteturile și subsolurile repetate sunt eliminate.
- **Căutare hibridă:** căutarea semantică și cea BM25 după cuvinte exacte (ex. „Moldtelecom”, „Visa SIGUR”) sunt combinate prin RRF.
- **Întrebări de continuare:** „Și emiterea urgentă?” devine, înainte de căutare, o întrebare completă, preluând contextul conversației.
- **Perioade de valabilitate:** tarifele „până la / din DATA” sunt marcate în funcție de data curentă cu [ÎN VIGOARE ACUM], [EXPIRAT] sau [VIITOR].
- **Marcaj exact în documente:** fiecare fragment are coordonatele sale pe pagină, iar rândurile de tabel și paragrafele folosite sunt evidențiate cu galben.
- **„Te-ar mai putea interesa”:**
  - după fiecare răspuns apar 3 întrebări sugerate, generate din fragmentele găsite, așa că documentele conțin răspunsul lor;
  - sosesc după răspuns, fără să-l întârzie, iar un click le trimite direct.
- **Reordonare cu LLM** (experimental, oprită implicit): în teste nu a îmbunătățit rezultatele și adaugă aproximativ 0,7 s.

Toate opțiunile de mai sus se pot activa sau dezactiva din *Admin → Setări RAG*.

### Testare automată

[backend/eval_questions.json](backend/eval_questions.json) conține întrebări cu răspunsul corect cunoscut. Adaugă întrebări noi pe măsură ce apar cazuri reale.

```bash
cd backend
python eval.py                                   # pe configurația live (prin API)
python eval.py --local chat_model=qwen3.5:4b     # compară alt model fără să schimbi configurația live
```

## Procesare GPU separată (reranker și OCR)

Chat-ul și embedding-urile rulează pe serverele Ollama (*Admin → Modele AI → Servere AI*). Reranker-ul și OCR-ul pot rula:
- **local**, în backend (implicit; pe GPU dacă backend-ul are CUDA, altfel pe procesor);
- **pe un serviciu GPU separat**, de exemplu când backend-ul stă în Kubernetes fără GPU.

Pe mașina cu GPU (același mediu Python ca backend-ul, cu PyTorch CUDA):

```bash
cd backend
RAG_WORKER_TOKEN=un-secret-lung python gpu_worker.py      # ascultă pe portul 8020 (RAG_WORKER_PORT)
```

În backend se setează același `RAG_WORKER_TOKEN`. Apoi, în *Admin → Setări RAG → Procesare GPU*, se completează `http://<mașina>:8020` și se apasă **Testează**.

- Documentele nu ajung pe serviciul GPU: se trimit doar întrebarea și fragmentele (pentru reordonare) sau imaginea paginii (pentru OCR).
- Dacă serviciul nu răspunde, căutarea continuă fără reordonare, iar eroarea apare în *Monitorizare*.
- Starea serviciului (GPU, VRAM, număr de cereri, timp mediu) apare în *Monitorizare*.

## Structură

```
backend/   main.py (API) · engine.py (indexare, căutare, generare) · config.py · auth.py
frontend/  src/app (pagini) · src/components (chat, admin, ui) · src/lib/api.ts
data/      docs/ (documente) · db/ (ChromaDB) · settings.json · queries.jsonl · secret.key
```

## Performanță

- Modelele active rămân permanent în GPU (`keep_alive=-1`) și sunt încărcate deja la pornire.
- Fereastra de context rămâne fixă, ca Ollama să nu reîncarce modelul între cereri.
- Modul thinking e oprit implicit.
- Embedding-urile se calculează în loturi de câte 32 de fragmente.
- Un fișier neschimbat nu se reindexează (verificare după hash).
- Dacă Ollama Desktop are "Context length" setat foarte mare (ex. 256k), un model poate ieși din VRAM și rula lent pe CPU. Păstrează valoarea la 4k–8k.
"# RAG-SYSTEM" 
