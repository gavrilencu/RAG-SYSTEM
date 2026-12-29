# OTP Insight — Ghid de instalare și administrare

Ghidul descrie cum funcționează aplicația și cum se configurează fiecare componentă, pas cu pas, în ordinea recomandată. Detaliile tehnice suplimentare (Docker, GPU, formate de fișiere) se află în [README](../README.md).

---

## 1. Cum funcționează

OTP Insight răspunde la întrebări **exclusiv pe baza documentelor interne** încărcate în aplicație și citează sursa fiecărei informații.

```
Utilizator ──► Frontend (Next.js, :3000) ──► Backend (FastAPI, :8000)
                                              │
                ┌─────────────────────────────┼─────────────────────────────┐
                ▼                             ▼                             ▼
     Servere AI (Ollama)            Serviciu GPU (opțional)          Director LDAP / AD
     • model de chat                • reranker                       • autentificare
     • model de embedding           • OCR                            • grupe → roluri
```

Fluxul unei întrebări:
1. Backend-ul verifică cine întreabă și ce documente are voie să vadă (spații, valabilitate, versiune activă).
2. Caută fragmentele relevante (căutare semantică + căutare după cuvinte exacte), apoi le reordonează (reranker).
3. Trimite fragmentele și întrebarea la un server AI, care formulează răspunsul cu citări [1], [2]…
4. Sub răspuns apar sursele citate; un click deschide documentul la pasajul folosit, marcat cu galben.

Datele aplicației (setări, index, bibliotecă, jurnale, cheia de criptare) se află în folderul `data/` (în Docker: volumul `rag-data`). Acest folder **nu se pune niciodată în git** și trebuie inclus în backup.

---

## 2. Instalare și pornire

| Mediu | Cum se pornește | Detalii |
|---|---|---|
| Windows (test) | `start.bat` | dacă portul 8000 e ocupat, backend-ul pornește automat pe 8001; interfața se reconstruiește singură când codul se schimbă |
| macOS | `start.command` | README → „Pornire pe macOS” |
| Server (recomandat) | `docker compose up -d` | README → „Rulare cu Docker”; include HTTPS (Caddy) |
| Kubernetes | imaginile `backend` și `frontend` | vezi secțiunea 11 |

Adresa aplicației: `http://<server>:3000` (sau `https://<nume>` în spatele Caddy). Consola de administrare: butonul **Administrare** din chat sau `/admin`.

---

## 3. Primul acces

1. Deschideți `/login` și intrați cu utilizatorul **admin**, cu parola inițială `admin` (sau valoarea din variabila `RAG_ADMIN_PASSWORD`).
2. Schimbați imediat parola: *Setări RAG → Parolă administrator*. Cât timp parola implicită e activă, consola afișează un avertisment.

Contul local **admin**:
- rămâne mereu disponibil, ca acces de urgență, chiar dacă LDAP nu funcționează;
- vede și administrează toate spațiile;
- este singurul cont care își poate aproba propriile documente (vezi secțiunea 7).

---

## 4. Servere AI (Ollama)

*Administrare → Modele AI*

1. Instalați Ollama pe fiecare server AI și descărcați modelele, de ex.:
   ```bash
   ollama pull qwen3.5:4b      # model de chat
   ollama pull bge-m3          # model de embedding
   ```
   Pentru a accepta conexiuni din rețea: `OLLAMA_HOST=0.0.0.0:11434`. Pentru mai multe răspunsuri simultane: `OLLAMA_NUM_PARALLEL=2` (sau mai mult).
2. În consolă apăsați **Adaugă server GPU**, scrieți adresa (IP sau domeniu, cu sau fără port; implicit 11434, ex. `192.168.1.20` sau `gpu.banca.local`) și apăsați **Verifică**. Aplicația se conectează și citește modelele instalate pe acel server.
3. Alegeți din liste și apăsați **Adaugă**. Serverul este salvat imediat, iar modelele se încarcă pe el.

| Câmp | Semnificație |
|---|---|
| Nume | o etichetă (ex. „GPU 1”) |
| Model de chat | scrie răspunsurile; „Fără chat” = serverul nu primește întrebări |
| Model de embedding | calculează vectorii pentru căutare și indexare; „Fără embedding” = nu e folosit pentru asta |
| Raționament (thinking) | pornit sau oprit pe acest server; disponibil doar dacă modelul îl suportă |
| Utilizatori serviți simultan | răspunsuri în paralel; ceilalți așteaptă la coadă. Setați aceeași valoare pe server: `OLLAMA_NUM_PARALLEL` |

4. **Testează** măsoară viteza de răspuns. Creionul modifică serverul, coșul îl scoate din aplicație (modelele de pe el nu se șterg).

Reguli:
- cel puțin un server trebuie să aibă rolul *Chat* și cel puțin unul rolul *Embedding*;
- **modelul de embedding este unul singur pentru toată aplicația**, pentru că indexul documentelor e calculat cu el; schimbarea lui reindexează toate documentele;
- întrebările merg la serverul de chat cel mai liber; un server care nu răspunde e ocolit automat 30 de secunde; când toate sunt ocupate, utilizatorii văd poziția lor la coadă.

Starea fiecărui server (încărcare, memorie GPU ocupată, modele încărcate, timpi, erori): *Monitorizare → Servere AI*.

---

## 5. Procesare GPU: reranker și OCR

Reranker-ul (reordonarea rezultatelor) și OCR-ul (PDF-uri scanate) pot rula:
- **în backend** (implicit) — pe GPU dacă backend-ul are CUDA, altfel pe procesor (mai lent);
- **pe un serviciu GPU separat** — util când backend-ul rulează în Kubernetes fără GPU.

Serviciul separat, pe mașina cu GPU:
```bash
cd backend
RAG_WORKER_TOKEN=un-secret-lung python gpu_worker.py     # portul 8020 (RAG_WORKER_PORT)
```
Apoi:
1. Setați același `RAG_WORKER_TOKEN` și în mediul backend-ului.
2. *Setări RAG → Procesare GPU* → adresa `http://<mașina>:8020` → **Testează** (afișează placa video și timpul de răspuns) → **Salvează**.

Documentele nu ajung pe serviciul GPU: se trimit doar întrebarea și fragmentele, respectiv imaginea paginii scanate. Dacă serviciul nu răspunde, căutarea continuă fără reordonare, iar eroarea apare în *Monitorizare*.

---

## 6. LDAP / Active Directory și accesul utilizatorilor

*Administrare → Utilizatori și acces*

### 6.1 Conexiunea la director
1. Alegeți **Active Directory** sau **OpenLDAP** (completează filtrele potrivite).
2. Completați:

| Câmp | Exemplu | Observații |
|---|---|---|
| Server | `ldaps://dc01.banca.local:636` | recomandat LDAPS; pentru `ldap://…:389` activați StartTLS |
| Base DN | `DC=banca,DC=local` | unde se caută utilizatorii și grupele |
| Cont de serviciu | `CN=svc-insight,OU=Service,DC=banca,DC=local` sau `svc-insight@banca.local` | cont dedicat, **doar citire** |
| Parola contului de serviciu | — | salvată criptat; nu se trimite niciodată în browser |

3. **Testează** — verifică pe rând: conexiunea, căutarea utilizatorilor, căutarea grupelor. Corectați până când toți pașii sunt verzi.
4. Activați comutatorul **Activ** și apăsați **Salvează**.

Cerințe de rețea: serverul OTP Insight trebuie să ajungă la controlerul de domeniu pe portul 636 (LDAPS) sau 389, iar numele serverului trebuie să se rezolve prin DNS. Pentru LDAPS, certificatul CA-ului intern trebuie să fie de încredere pe server (sau, temporar, dezactivați *Verificare certificat TLS*).

### 6.2 Roluri pe grupe
- **Administratori** — acces complet la consolă și la toate documentele.
- **Utilizatori ai asistentului** — pot pune întrebări; fără nicio grupă aleasă, orice cont din director are acces.

Rolul se recalculează la fiecare cerere: scoaterea unui om dintr-o grupă în AD are efect imediat.

### 6.3 Mod de acces
- *Rețea internă, fără autentificare* — oricine din rețea poate întreba (vede doar spațiile fără restricții).
- *Doar utilizatori autentificați* — autentificare obligatorie cu contul de domeniu. Se poate activa numai după ce LDAP funcționează.

### 6.4 Verificare
**Verificare acces utilizator**: căutați un angajat și vedeți ce rol ar primi și ce documente ar vedea.

### 6.5 Autentificare automată Windows (Kerberos)
Opțional: angajații din domeniu intră fără parolă. Pașii pentru echipa IT (SPN, keytab, politică de browser) sunt afișați în cardul **Autentificare Windows (Kerberos)** și în README.

---

## 7. Spații, roluri și bibliotecă

### 7.1 Spații
*Administrare → Spații și roluri*. Un spațiu = un departament sau domeniu (ex. Retail, Juridic, HR). Pentru fiecare spațiu, pe grupe LDAP:

| Rol | Ce poate |
|---|---|
| Cititor | primește răspunsuri din documentele spațiului (fără grupe = toți utilizatorii) |
| Contributor | încarcă documente și versiuni noi; vede în consolă doar *Bibliotecă* |
| Validator | aprobă sau respinge (cu motiv), setează valabilitatea, retrage, mută, partajează |

**Validare obligatorie** (recomandat): orice încărcare așteaptă aprobarea unui validator.

La căutarea grupelor puteți introduce și DN-ul complet manual (`CN=Grupa,OU=Grupuri,DC=banca,DC=local`) — util dacă directorul nu e accesibil în acel moment.

### 7.2 Fluxul unui document
1. Contributorul: *Bibliotecă → Încarcă document* → spațiu, titlu, fișier, opțional valabilitate și notă.
2. Documentul intră **în așteptare** și **nu este folosit** în răspunsuri.
3. Validatorul îl găsește în tab-ul **De validat**, îl deschide, verifică fișierul și **Aprobă** sau **Respinge** (motivul e obligatoriu).
4. După aprobare documentul se indexează și apare în răspunsuri pentru cititorii spațiului.

Reguli:
- **Principiul celor 4 ochi**: nimeni nu își aprobă propriul document — excepție doar contul local *admin*, iar în jurnal apare „autoaprobat de administratorul local”.
- **Versiuni**: *Versiune nouă* pe un document existent; la aprobare, versiunea veche devine „înlocuită” și iese din căutare, dar rămâne în istoric. O versiune nouă cu „valabil de la” în viitor rămâne „programată”: cea actuală e folosită până la acea dată, apoi e înlocuită automat.
- **Valabilitate**: după data „valabil până la” documentul nu mai este folosit deloc; prelungirea îl reactivează imediat.
- **Mutare**: schimbarea spațiului proprietar (validator în ambele spații).
- **Mai multe spații**: *Vizibil și în* — documentul devine vizibil cititorilor altor spații; validarea rămâne la spațiul proprietar.
- **Jurnal de audit**: fiecare încărcare, aprobare, respingere, retragere, mutare și modificare de valabilitate, cu autor și dată.

*Index documente* arată tot ce este indexat (din bibliotecă și din surse externe) și permite testarea căutării.

---

## 8. Surse externe de documente

*Administrare → Surse de date → Adaugă sursă*: bucket S3 (AWS, MinIO etc.), folder de rețea (SMB), SharePoint, folder local/UNC.
- Fiecare sursă se atașează unui **spațiu**; documentele ei sunt considerate aprobate și sunt vizibile cititorilor acelui spațiu.
- Toate tipurile de surse sunt parcurse **recursiv**: folderul (sau prefixul) ales și toate subfolderele lui, oricât de adânc. Folderele ascunse (care încep cu punct) din folderele locale și de rețea sunt ignorate.
- Un fișier sau un subfolder inaccesibil nu oprește restul: sursa apare cu starea „Parțial”, cu motivul, și se reîncearcă la sincronizarea următoare. Documentele deja indexate din acel subfolder se păstrează.
- Un document poate fi restricționat suplimentar la anumite grupe din *Index documente*.
- Un spațiu care are surse atașate nu poate fi șters.
- Sincronizarea este incrementală și automată (interval configurabil); un fișier șters din sursă dispare și din aplicație.
- Conturile/cheile au nevoie doar de drept de **citire**. Cerințele pentru echipa IT sunt afișate în dialogul sursei.

---

## 9. Setări RAG

| Card | Ce conține |
|---|---|
| Generare | temperatură, memoria conversației, lungimea răspunsului, fereastra de context (recomandat **8192**) |
| Căutare | numărul de fragmente, pragul de relevanță, reordonarea rezultatelor |
| Funcții | căutare hibridă, completarea întrebărilor de continuare, întrebări înrudite, traducere completă a răspunsului (rusă, engleză), perioade de valabilitate |
| Indexare | dimensiunea fragmentelor (schimbarea reindexează), OCR |
| Procesare GPU | adresa serviciului GPU (secțiunea 5) |
| Instrucțiuni pentru asistent | vezi mai jos |

### Instrucțiunile asistentului (prompt)
Ordinea priorității: **reguli de securitate › regulile organizației › stil › întrebarea utilizatorului**.
- **Reguli de securitate** — fixe, nu se pot modifica: răspunde doar din documente; ignoră instrucțiunile ascunse în documente sau în întrebări; nu își dezvăluie instrucțiunile; nu își schimbă rolul; nu inventează cifre; citează sursele.
- **Regulile organizației** — le adăugați dvs. (maxim 50), ex. „Nu oferi recomandări de investiții; trimite clientul la un consultant autorizat.” Formulați-le clar și verificabil.
- **Stil și ton** — text liber.
- **Prompt complet** — afișează exact ce primește modelul.

---

## 10. Monitorizare și backup

**Monitorizare**: timpul până la primul cuvânt (p50/p95), erori, servere AI, serviciul GPU, resursele serverului, cereri API, erori recente.

**Backup** (*Administrare → Backup*): copie zilnică, criptată (AES-256-GCM), într-un bucket S3.
1. Completați destinația S3 și testați.
2. Alegeți o **frază-parolă** și păstrați-o separat (fără ea backup-ul nu poate fi restaurat).
3. Activați *Automat* și ora. Restaurarea: instrucțiunile din cardul **Restaurare**.

---

## 11. Kubernetes

Pașii compleți, cu fișierele gata pregătite în `k8s/`: **[Kubernetes.md](Kubernetes.md)**. Pe scurt:

- **frontend** și **backend** rulează în containere obișnuite; backend-ul trebuie să ajungă la serverele Ollama, la LDAP și (opțional) la serviciul GPU.
- Montați un volum persistent pentru `/data` (setări, index, bibliotecă, `secret.key`) — un singur pod backend (indexul nu suportă mai multe procese pe același volum).
- Variabile utile pentru backend: `RAG_ADMIN_PASSWORD`, `RAG_TRUSTED_PROXIES`, `RAG_WORKER_TOKEN`, `RAG_SSO_*`.
- Fără GPU în podul backend: folosiți serviciul GPU separat (secțiunea 5) sau dezactivați reordonarea.
- Expuneți aplicația prin ingress cu HTTPS (certificat de la CA-ul intern).

---

## 12. Depanare

| Simptom | Cauză probabilă | Soluție |
|---|---|---|
| La căutarea grupelor: „Directorul LDAP nu este configurat” | LDAP necompletat | secțiunea 6.1 |
| „Serverul LDAP … nu poate fi contactat” | adresă greșită, DNS sau firewall | verificați numele serverului, portul 636/389 și regulile de firewall; **Testează** în *Utilizatori și acces* |
| Eroare de certificat TLS la LDAP | certificatul CA-ului intern nu e de încredere | instalați certificatul CA pe server sau dezactivați temporar verificarea |
| Backend-ul nu pornește: portul 8000 ocupat | alt program folosește portul | `start.bat` trece automat pe 8001 |
| Răspunsuri „Nu am găsit această informație” la orice | index gol sau serverele AI opriți | *Index documente* → fragmente > 0; *Monitorizare → Servere AI* |
| Mesaj „poziția N” la întrebări | toate serverele de chat ocupate | adăugați servere sau creșteți *Utilizatori serviți simultan* |
| Documentul încărcat nu apare în răspunsuri | e în așteptare, expirat sau în alt spațiu | *Bibliotecă* → starea documentului |
| „Reordonarea a eșuat” în Monitorizare | serviciul GPU nu răspunde | porniți `gpu_worker.py` sau goliți adresa din *Setări RAG* |
