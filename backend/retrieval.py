"""Căutare de calitate: hibridă (BM25 + vectori), rerank, reformularea întrebărilor de continuare,
adnotarea perioadelor de valabilitate."""
from __future__ import annotations

import math, re, threading, unicodedata
from collections import Counter, defaultdict
from datetime import date


import config
import llm

# ======================= BM25 (căutare după cuvinte cheie) =======================
_WORD = re.compile(r"\d+(?:[.,]\d+)*%?|[^\W\d_]+", re.U)
_STOP = set("si sau de la in din pe cu pentru care este sunt un o al ale a ce cat cum cand unde nu se sa ca prin dupa catre fi mai".split())


def _fold(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", s.lower()) if not unicodedata.combining(c))


def tokens(text: str) -> list[str]:
    """Cuvinte fără diacritice, tăiate la 6 litere (stemming simplu: retragere ≈ retrageri); numerele rămân întregi."""
    out = []
    for t in _WORD.findall(_fold(text)):
        if t[0].isdigit():
            out.append(t.replace(",", "."))
        elif t not in _STOP and len(t) > 1:
            out.append(t[:6])
    return out


class BM25:
    def __init__(self, ids: list[str], texts: list[str], k1=1.4, b=0.75):
        self.ids, self.k1, self.b = ids, k1, b
        self.tf = [Counter(tokens(t)) for t in texts]
        self.len = [sum(c.values()) for c in self.tf]
        self.avg = sum(self.len) / max(1, len(self.len))
        df = Counter(w for c in self.tf for w in c)
        n = len(texts)
        self.idf = {w: math.log(1 + (n - f + 0.5) / (f + 0.5)) for w, f in df.items()}
        self.post = defaultdict(list)
        for i, c in enumerate(self.tf):
            for w in c:
                self.post[w].append(i)

    def top(self, query: str, k: int) -> list[tuple[str, float]]:
        scores: dict[int, float] = defaultdict(float)
        for w in set(tokens(query)):
            idf = self.idf.get(w)
            if not idf:
                continue
            for i in self.post[w]:
                f = self.tf[i][w]
                scores[i] += idf * f * (self.k1 + 1) / (f + self.k1 * (1 - self.b + self.b * self.len[i] / self.avg))
        best = sorted(scores.items(), key=lambda x: -x[1])[:k]
        return [(self.ids[i], s) for i, s in best]


_bm25: BM25 | None = None
_bm25_key = None
_bm25_lock = threading.Lock()


def lexical_index(col) -> BM25:
    """Index BM25 în memorie, reconstruit automat când colecția se schimbă."""
    global _bm25, _bm25_key
    key = (col.name, col.count(), _version)
    with _bm25_lock:
        if _bm25 is None or _bm25_key != key:
            data = col.get(include=["documents", "metadatas"])
            # titlul documentului participă la căutare (ex. „tarife carduri bancare”)
            texts = [f"{_title(m['source'].rsplit('/', 1)[-1])}\n{d}" for d, m in zip(data["documents"], data["metadatas"])]
            _bm25, _bm25_key = BM25(data["ids"], texts), key
        return _bm25


_version = 0


def invalidate():
    global _version
    _version += 1


def _title(source: str) -> str:
    return re.sub(r"[-_]+", " ", source.rsplit(".", 1)[0])


def rrf(*rankings: list[str], k: int = 60) -> list[str]:
    """Reciprocal Rank Fusion: combină clasamentele vectorial și lexical."""
    score: dict[str, float] = defaultdict(float)
    for ranking in rankings:
        for r, doc_id in enumerate(ranking):
            score[doc_id] += 1 / (k + r + 1)
    return sorted(score, key=lambda d: -score[d])


# ======================= Rerank cu modelul de chat (pe GPU) =======================
RERANK_SCHEMA = {"type": "object", "properties": {"ids": {"type": "array", "items": {"type": "integer"}}}, "required": ["ids"]}


def llm_rerank(question: str, candidates: list[dict], keep: int) -> list[dict]:
    """Modelul de chat alege și ordonează fragmentele care conțin efectiv răspunsul."""
    s = config.get()
    listing = "\n\n".join(f"[{i + 1}] ({c['source']}) {re.sub(r'\s+', ' ', c['text'])[:450]}" for i, c in enumerate(candidates))
    prompt = (f"Întrebare: {question}\n\nFragmente:\n{listing}\n\n"
              f"Returnează ID-urile fragmentelor care conțin informația necesară pentru răspuns, "
              f"de la cel mai relevant la cel mai puțin relevant (maxim {keep}). Ignoră fragmentele irelevante.")
    try:
        r = llm.chat(model=s.chat_model, messages=[{"role": "user", "content": prompt}], format=RERANK_SCHEMA,
                        think=False, keep_alive=-1, options={"num_ctx": s.num_ctx, "temperature": 0, "num_predict": 80})
        import json
        ids = [i - 1 for i in json.loads(r.message.content).get("ids", []) if 1 <= i <= len(candidates)]
    except Exception as e:
        print("[rerank]", e)
        return candidates[:keep]
    chosen = list(dict.fromkeys(ids))
    rest = [i for i in range(len(candidates)) if i not in chosen]
    return [candidates[i] for i in (chosen + rest)[:keep]]


# ======================= Întrebări de continuare =======================
def rewrite_query(question: str, history: list[dict]) -> str:
    """„Și pentru cardul Premium?” -> „Care este comisionul ... pentru cardul Premium?” (doar pentru căutare)."""
    if not history:
        return question
    s = config.get()
    convo = "\n".join(f"{'Utilizator' if m['role'] == 'user' else 'Asistent'}: {re.sub(r'\s+', ' ', m['content'])[:300]}"
                      for m in history[-4:])
    prompt = (f"Conversație:\n{convo}\n\nÎntrebare nouă: {question}\n\n"
              "Rescrie întrebarea nouă astfel încât să fie completă și de sine stătătoare, preluând din conversație "
              "subiectul la care se referă (produs, serviciu, card etc.). Dacă este deja completă, returneaz-o neschimbată. "
              "Răspunde DOAR cu întrebarea rescrisă.")
    try:
        r = llm.chat(model=s.chat_model, messages=[{"role": "user", "content": prompt}], think=False, keep_alive=-1,
                        options={"num_ctx": s.num_ctx, "temperature": 0, "num_predict": 100})
        out = r.message.content.strip().strip('"„”').splitlines()[0].strip()
        return out if 5 < len(out) < 400 else question
    except Exception as e:
        print("[rewrite]", e)
        return question


# ======================= Traducerea completă a răspunsului =======================
def translate(answer: str, lang: str) -> str | None:
    """Răspunsul tradus integral; None dacă traducerea a eșuat, s-a tăiat sau a schimbat cifre / citări (rămâne originalul)."""
    import prompts
    s = config.get()
    try:
        r = llm.chat(model=s.chat_model, messages=[{"role": "user", "content": prompts.translate_message(answer, lang)}], think=False,
                     keep_alive=-1, options={"num_ctx": s.num_ctx, "temperature": 0, "num_predict": s.num_ctx // 2})
        out = re.sub(r"</?text>", "", r.message.content or "").strip()
    except Exception as e:
        print("[translate]", e)
        return None
    if not out or r.done_reason == "length" or not prompts.same_facts(answer, out):
        print("[translate] traducere respinsă (tăiată sau cu alte cifre / citări)")
        return None
    return out


# ======================= Perioade de valabilitate =======================
_DATE = r"(\d{1,2})[./](\d{1,2})[./](\d{4})"
_UNTIL = re.compile(rf"\b(p[âîa]n[ăa] (?:la|pe)|inclusiv p[âîa]n[ăa] la)\s+{_DATE}", re.I)


def _d(m, off=0):
    try:
        return date(int(m.group(off + 3)), int(m.group(off + 2)), int(m.group(off + 1)))
    except ValueError:
        return None


def annotate_dates(text: str, today: date | None = None) -> str:
    """Marchează în context ce perioadă e în vigoare azi, ca modelul să aleagă tariful corect."""
    today = today or date.today()

    def until(m):
        d = _d(m, 1)
        if not d:
            return m.group(0)
        return f"{m.group(0)} [{'ÎN VIGOARE ACUM' if today <= d else 'EXPIRAT'}]"

    text = _UNTIL.sub(until, text)
    # „X - din 28.12.2026” / „începând cu 28.12.2026”
    def since(m):
        d = _d(m)
        if not d:
            return m.group(0)
        return f"{m.group(0)} [{'ÎN VIGOARE ACUM' if today >= d else 'VIITOR – încă nu se aplică'}]"
    return re.sub(rf"(?:-\s*din|[îi]ncep[âa]nd cu|[îi]ncepind cu|valabil din)\s+{_DATE}", since, text, flags=re.I)


def date_rules(today: date | None = None) -> str:
    today = today or date.today()
    return (f"\n\nData de azi: {today.strftime('%d.%m.%Y')}. Unele tarife au perioade de valabilitate, marcate în context cu "
            "[ÎN VIGOARE ACUM], [EXPIRAT] sau [VIITOR]. Răspunde cu valoarea [ÎN VIGOARE ACUM] și, dacă există, "
            "menționează pe scurt și valoarea viitoare cu data de la care se aplică. Nu prezenta un tarif expirat ca fiind actual.")


# ======================= Întrebări sugerate („Te-ar mai putea interesa…”) =======================
SUGGEST_SCHEMA = {"type": "object", "properties": {"questions": {"type": "array", "items": {"type": "string"}}},
                  "required": ["questions"]}


def suggest_questions(question: str, answer: str, hits: list[dict], lang: str = "română", n: int = 3) -> list[str]:
    """Întrebări de continuare la care documentele găsite CHIAR conțin răspunsul."""
    s = config.get()
    ctx = "\n\n".join(f"[{h['source']}] {re.sub(r'[ \t]+', ' ', h['text'])[:700]}" for h in hits[:5])
    prompt = (
        f"Utilizatorul a întrebat: {question}\n\nA primit răspunsul:\n{answer[:800]}\n\n"
        f"Fragmente din documentele băncii:\n{ctx}\n\n"
        f"Propune {n + 1} întrebări noi, scurte (maxim 12 cuvinte), pe care utilizatorul le-ar putea pune în continuare. Reguli:\n"
        "- fiecare întrebare trebuie să aibă răspunsul în fragmentele de mai sus, dar să NU fi fost deja acoperită de răspuns;\n"
        "- întrebări complete, de sine stătătoare: numește explicit produsul/serviciul/cardul (fără „acesta”, „și pentru…”);\n"
        "- variate: alte servicii, condiții, limite sau tarife înrudite; nu reformula întrebarea inițială;\n"
        f"- obligatoriu în limba {lang}, formulate ca de un client, cu semnul întrebării la final."
    )
    try:
        import json
        r = llm.chat(model=s.chat_model, messages=[{"role": "user", "content": prompt}], format=SUGGEST_SCHEMA,
                        think=False, keep_alive=-1, options={"num_ctx": s.num_ctx, "temperature": 0.4, "num_predict": 200})
        items = json.loads(r.message.content).get("questions", [])
    except Exception as e:
        print("[suggest]", e)
        return []
    out, seen = [], {_fold(question).strip(" ?")}
    for q in items:
        q = re.sub(r"\s+", " ", str(q)).strip().strip('"„”-•* ')
        if not q or len(q) < 12 or len(q) > 140:
            continue
        q = q if q.endswith("?") else q.rstrip(".") + "?"
        key = _fold(q).strip(" ?")
        if key in seen or any(_overlap(key, k) > 0.8 for k in seen):   # fără duplicate / reformulări
            continue
        seen.add(key)
        out.append(q)
    return out[:n]


def _overlap(a: str, b: str) -> float:
    ta, tb = set(tokens(a)), set(tokens(b))
    return len(ta & tb) / max(1, min(len(ta), len(tb)))
