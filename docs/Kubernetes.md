# OTP Insight pe Kubernetes

## De ce nu se pierd datele la o versiune nouă

Podul este temporar, dar datele nu stau în el. Backend-ul scrie totul în `/data`, iar `/data` este un volum persistent (PVC), un disc separat de pod:

```
versiunea 1.0:  pod backend (șters) ──┐
                                      ├──► volumul insight-data (rămâne)
versiunea 1.1:  pod backend (nou) ────┘
```

De aceea fișierele sunt în două foldere:

| Folder | Conține | Când se aplică |
|---|---|---|
| `k8s/1-date` | namespace-ul și discurile | **o singură dată** |
| `k8s/2-aplicatie` | backend, frontend, ingress | la fiecare versiune |

## Ce vă trebuie

- `kubectl` conectat la cluster și un calculator Linux cu Docker, pentru construirea imaginilor;
- un registru de imagini la care are acces clusterul;
- ingress-nginx în cluster (pentru alt controller, adaptați `ingress.yaml`);
- o clasă de stocare de tip bloc (`kubectl get storageclass`), **nu NFS sau SMB**;
- acces din cluster la serverul Ollama, pe portul 11434.

## Prima instalare

**1. Construiți și trimiteți imaginile** (din folderul proiectului; înlocuiți `registry.banca.local`):

```bash
R=registry.banca.local; V=1.0
docker build -t $R/insight-backend:$V --build-arg TORCH_INDEX=https://download.pytorch.org/whl/cpu backend
docker build -t $R/insight-frontend:$V --build-arg NEXT_PUBLIC_API_URL=/ frontend
docker push $R/insight-backend:$V
docker push $R/insight-frontend:$V
```

`NEXT_PUBLIC_API_URL=/` este obligatoriu: interfața și API-ul au aceeași adresă.

**2. Creați discurile** (verificați întâi `storageClassName` și mărimea în `volume.yaml`):

```bash
kubectl apply -f k8s/1-date
```

**3. Creați parola inițială și certificatul HTTPS:**

```bash
kubectl -n otp-insight create secret generic insight-secrets --from-literal=admin-password='O-PAROLA-LUNGA'
kubectl -n otp-insight create secret tls insight-tls --cert=server.crt --key=server.key
```

**4. Completați adresele:** registrul în `k8s/2-aplicatie/kustomization.yaml` și domeniul în `ingress.yaml` (în două locuri).

**5. Porniți aplicația:**

```bash
kubectl apply -k k8s/2-aplicatie
kubectl -n otp-insight get pods,pvc      # podurile: Running · volumele: Bound
```

**6.** Deschideți `https://<domeniul>/admin`, intrați cu `admin` și adăugați serverul din *Modele AI → Adaugă server GPU*. Folosiți adresa lui din rețea, nu `localhost`.

## Versiune nouă

```bash
V=1.1      # mereu un număr nou, nu „latest”
# construiți și trimiteți imaginile ca la pasul 1, cu noul număr
# schimbați newTag în k8s/2-aplicatie/kustomization.yaml, la ambele imagini
kubectl apply -k k8s/2-aplicatie
kubectl -n otp-insight rollout status deployment/backend
```

Podul vechi se oprește, cel nou pornește pe același disc. Aplicația este indisponibilă în acest timp, de obicei sub un minut sau două. Este intenționat: două backend-uri pe aceleași date ar strica indexul.

Înainte de actualizare faceți un backup din consolă (*Backup*). Revenirea la versiunea veche: puneți la loc `newTag`-ul anterior și aplicați din nou.

## Mutarea datelor existente

Dacă aveți deja un folder `data/` (de exemplu de pe Windows), copiați-l după pasul 5. **Opriți întâi aplicația veche.** Copierea înlocuiește datele din cluster.

```bash
kubectl -n otp-insight scale deployment/backend --replicas=0
kubectl -n otp-insight wait --for=delete pod -l app=backend --timeout=120s
kubectl -n otp-insight apply -f k8s/copiere-date.yaml
kubectl -n otp-insight wait --for=condition=Ready pod/copiere-date --timeout=120s
kubectl -n otp-insight exec copiere-date -- sh -c 'mkdir -p /data/vechi && find /data -mindepth 1 -maxdepth 1 ! -name vechi ! -name lost+found -exec mv {} /data/vechi/ \;'
kubectl -n otp-insight cp data/. copiere-date:/data
kubectl -n otp-insight delete pod copiere-date
kubectl -n otp-insight scale deployment/backend --replicas=1
```

Datele care erau în cluster rămân în `/data/vechi`; după ce verificați că totul merge, le puteți șterge. Parola de admin și serverele AI sunt cele din datele copiate. Sursele de tip „folder local” cu căi Windows nu vor funcționa: folosiți tipul „Folder de rețea”.

## Ce șterge datele cu adevărat

- `kubectl delete namespace otp-insight`
- `kubectl delete -f k8s/1-date` sau `kubectl delete pvc insight-data`

`kubectl delete -k k8s/2-aplicatie` este sigur: șterge doar aplicația, nu și discurile.

Ca protecție în plus, setați discul să rămână chiar dacă PVC-ul e șters din greșeală, și activați backup-ul zilnic în S3 din consolă:

```bash
PV=$(kubectl -n otp-insight get pvc insight-data -o jsonpath='{.spec.volumeName}')
kubectl patch pv $PV -p '{"spec":{"persistentVolumeReclaimPolicy":"Retain"}}'
```

## Dacă ceva nu merge

| Simptom | Verificați |
|---|---|
| PVC în starea `Pending` | clasa de stocare; `kubectl -n otp-insight describe pvc insight-data` |
| `ImagePullBackOff` | adresa imaginii sau accesul la registru (`imagePullSecrets`) |
| podul backend repornește | `kubectl -n otp-insight logs deployment/backend --previous` |
| „Nu răspunde” la serverul GPU | din pod: `kubectl -n otp-insight exec deployment/backend -- curl -m 5 http://<server>:11434/api/version` |
| interfața spune „API indisponibil” | frontend-ul a fost construit fără `NEXT_PUBLIC_API_URL=/` |
