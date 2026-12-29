"""Motorul RAG: extragere text, fragmentare, indexare în fundal, căutare și generare."""
import hashlib, json, queue, re, threading, time
from functools import lru_cache
from pathlib import Path

import chromadb
from pypdf import PdfReader

import config
import llm
import retrieval as R

INDEX_VERSION = 6          # crește la schimbarea modului de extragere -> reindexare automată la pornire

EXTS = {".pdf", ".docx", ".xlsx", ".txt", ".md", ".csv", ".json", ".html", ".rtf"}
_client = chromadb.PersistentClient(path=str(config.DB_DIR))
_db_lock = threading.RLock()

# ---------- colecție ----------
def collection():
    return _client.get_or_create_collection(config.get().collection, metadata={"hnsw:space": "cosine"})


# ---------- extragere + fragmentare ----------
def read_file(p: Path) -> list[tuple[int, str]]:
    """Returnează [(pagina, text)] — pagina 0 pentru fișiere fără pagini."""
    if p.suffix.lower() == ".pdf":
        return [(i + 1, pg.extract_text() or "") for i, pg in enumerate(PdfReader(p).pages)]
    if p.suffix.lower() == ".docx":
        from extract import docx_text
        return [(0, docx_text(p))]
    if p.suffix.lower() == ".xlsx":
        from extract import xlsx_text
        return [(0, xlsx_text(p))]
    from extract import plain_text
    text = plain_text(p)                     # .txt salvat ca RTF (TextEdit pe macOS) / .rtf -> doar textul
    if p.suffix.lower() == ".html":
        text = re.sub(r"<[^>]+>", " ", re.sub(r"(?is)<(script|style).*?</\1>", " ", text))
    return [(0, text)]


def split(text: str, size: int, overlap: int):
    text = re.sub(r"[ \t]+", " ", text)
    paras = [x.strip() for x in re.split(r"\n\s*\n", text) if x.strip()]
    buf = ""
    for para in paras:
        while len(para) > size:
            if buf:
                yield buf; buf = buf[-overlap:] if overlap else ""
            yield para[:size]; para = para[max(1, size - overlap):]
        if buf and len(buf) + len(para) + 1 > size:
            yield buf; buf = buf[-overlap:] if overlap else ""
        buf = (buf + "\n" + para).strip()
    if buf.strip():
        yield buf


def embed(texts: list[str]) -> list[list[float]]:
    return llm.embed(model=config.get().embed_model, input=texts, keep_alive=-1)["embeddings"]


# ---------- coadă de indexare ----------
status: dict[str, dict] = {}          # nume -> {state, progress, error}
_jobs: "queue.Queue[tuple[str, bool]]" = queue.Queue()


def file_hash(p: Path) -> str:
    return hashlib.md5(p.read_bytes()).hexdigest()


def doc_path(did: str) -> Path:
    """Identificator document -> fișier local (încărcat manual sau din cache-ul S3)."""
    import storage
    if did.startswith("lib:"):
        import library
        vid, _, name = did[4:].partition("/")
        return library.version_path(vid, name)
    ref = storage.parse_id(did)
    return storage.local_path(*ref) if ref else config.DOCS_DIR / Path(did).name


def display_name(did: str) -> str:
    import storage
    return did.rsplit("/", 1)[-1] if did.startswith("lib:") or storage.parse_id(did) else did


def remove_from_index(did: str):
    """Scoate un document din index (versiune înlocuită/retrasă), fără a-i șterge fișierul."""
    with _db_lock:
        collection().delete(where={"source": did})
    R.invalidate()
    status.pop(did, None)


def index_file(did: str, force=False):
    s = config.get()
    col = collection()
    p = doc_path(did)
    h = file_hash(p)
    with _db_lock:
        old = col.get(where={"source": did}, limit=1)["metadatas"]
    if old and old[0].get("hash") == h and old[0].get("v") == INDEX_VERSION and not force:
        status[did] = {"state": "ready", "progress": 1}
        return
    status[did] = {"state": "indexing", "progress": 0}
    pieces, dims = extract(p, s.chunk_size, s.chunk_overlap)
    if not pieces:
        raise ValueError("Nu s-a putut extrage text (document scanat/imagine?)")
    with _db_lock:
        col.delete(where={"source": did})
    title = R._title(p.name)
    for i in range(0, len(pieces), 32):
        batch = pieces[i:i + 32]
        texts = [x.text for x in batch]
        with _db_lock:
            col.add(ids=[f"{did}::{i + j}" for j in range(len(batch))], documents=texts,
                    # titlul documentului intră în embedding: „tarife carduri bancare” ajută la găsire
                    embeddings=embed([f"{title}\n{t}" for t in texts]),
                    metadatas=[{"source": did, "page": x.page, "hash": h, "chunk": i + j, "v": INDEX_VERSION,
                                "kind": x.kind, "boxes": json.dumps(x.boxes), "pw": x.pw, "ph": x.ph, "ocr": x.ocr} for j, x in enumerate(batch)])
        status[did] = {"state": "indexing", "progress": min(1, (i + 32) / len(pieces))}
    R.invalidate()
    status[did] = {"state": "ready", "progress": 1}


def extract(p: Path, size: int, overlap: int):
    """PDF -> extragere structurată (tabele + coordonate); restul -> text simplu."""
    from extract import Piece, extract_docx, extract_pdf, extract_xlsx
    if p.suffix.lower() == ".docx":
        return extract_docx(p, size, overlap), None
    if p.suffix.lower() == ".xlsx":
        return extract_xlsx(p, size, overlap), None
    if p.suffix.lower() == ".pdf":
        try:
            pieces, dims = extract_pdf(p, size, overlap, ocr=config.get().ocr_enabled)
            if pieces:
                return pieces, dims
        except Exception as e:
            print(f"[extract] {p.name}: {e} — revin la extragerea simplă")
    return [Piece(pg, c) for pg, txt in read_file(p) for c in split(txt, size, overlap)], None


def _worker():
    while True:
        name, force = _jobs.get()
        try:
            if doc_path(name).exists():
                for attempt in range(30):        # serverul AI pornește mai greu decât aplicația: aștept până la ~5 min
                    try:
                        index_file(name, force)
                        break
                    except llm.Busy:
                        if attempt == 29:
                            raise
                        status[name] = {"state": "queued", "progress": 0, "error": "Se așteaptă serverul AI…"}
                        time.sleep(10)
        except Exception as e:
            status[name] = {"state": "error", "progress": 0, "error": str(e)}
            print(f"[index] {name}: {e}")
            import monitor
            monitor.error("indexare", f"{display_name(name)}: {e}", e)
        _jobs.task_done()


threading.Thread(target=_worker, daemon=True).start()


def enqueue(name: str, force=False):
    status[name] = {"state": "queued", "progress": 0}
    _jobs.put((name, force))


def enqueue_all(force=False):
    for did in all_sources():
        enqueue(did, force)


def rebuild():
    """Șterge colecția și reindexează tot (necesar la schimbarea modelului de embedding / fragmentării)."""
    with _db_lock:
        try:
            _client.delete_collection(config.get().collection)
        except Exception:
            pass
    R.invalidate()
    enqueue_all(force=True)


def is_busy() -> bool:
    return any(v["state"] in ("queued", "indexing") for v in status.values())


def list_documents():
    import storage
    with _db_lock:
        metas = collection().get(include=["metadatas"])["metadatas"]
    counts, pages = {}, {}
    for m in metas:
        counts[m["source"]] = counts.get(m["source"], 0) + 1
        pages[m["source"]] = max(pages.get(m["source"], 0), m.get("page") or 0)
    import library
    names, types, src_space = storage.source_names(), storage.source_types(), storage.source_spaces()
    space_names = {sp["id"]: sp["name"] for sp in library.spaces()}
    out = []
    for did in all_sources():
        p = doc_path(did)
        if not p.exists():
            continue
        ref = storage.parse_id(did)
        lib = library.space_of_index_id(did) if did.startswith("lib:") else None
        if lib:
            origin, origin_name, path, space = "library", lib["space"]["name"], lib["title"], lib["space"]["name"]
        elif ref:
            origin, origin_name, path = types.get(ref[0], "s3"), names.get(ref[0], "Sursă externă"), ref[1]
            space = space_names.get(src_space.get(ref[0], "general"))
        else:
            origin, origin_name, path, space = "local", "Încărcat manual", did, None
        st = status.get(did) or {"state": "ready" if counts.get(did) else "pending", "progress": 0}
        out.append({"name": did, "display": display_name(did), "type": p.suffix[1:].lower(), "size": p.stat().st_size,
                    "modified": int(p.stat().st_mtime), "chunks": counts.get(did, 0), "pages": pages.get(did, 0),
                    "origin": origin, "origin_name": origin_name, "path": path, "space": space, **st})
    return sorted(out, key=lambda d: (d["origin"] != "local", d["display"].lower()))


def delete_document(name: str):
    with _db_lock:
        collection().delete(where={"source": name})
    R.invalidate()
    try:
        doc_path(name).unlink(missing_ok=True)
    except ValueError:
        pass
    status.pop(name, None)


# ---------- căutare + generare ----------
def _hit(doc: str, meta: dict, score: float) -> dict:
    return {"text": doc, "source": meta["source"], "page": meta.get("page") or None, "score": round(score, 3),
            "kind": meta.get("kind", "text"), "boxes": json.loads(meta.get("boxes") or "[]"),
            "pw": meta.get("pw") or None, "ph": meta.get("ph") or None, "ocr": bool(meta.get("ocr"))}


def all_sources() -> list[str]:
    """Toate documentele indexabile: biblioteca (versiunile active aprobate) + încărcate manual (vechi) + surse externe."""
    import library, storage
    local = [p.name for p in config.DOCS_DIR.iterdir() if p.suffix.lower() in EXTS]
    return library.indexable() + local + storage.cached_docs()


def search(q: str, rerank: bool | None = None, allowed: set[str] | None = None) -> list[dict]:
    """Căutare hibridă: vectori (sens) + BM25 (termeni exacți), fuzionate prin RRF, opțional rerank.
    `allowed` = documentele pe care utilizatorul are voie să le vadă (None = toate)."""
    s = config.get()
    col = collection()
    n = col.count()
    if not n or (allowed is not None and not allowed):
        return []
    restricted = allowed is not None and not set(all_sources()) <= allowed
    where = {"source": {"$in": sorted(allowed)}} if restricted else None
    pool = min(n, 30)
    qv = embed([q])
    with _db_lock:
        r = col.query(query_embeddings=qv, n_results=pool, include=["documents", "metadatas", "distances"], where=where)
    vec_ids = r["ids"][0]
    cos = {i: 1 - d for i, d in zip(vec_ids, r["distances"][0])}
    docs = {i: (d, m) for i, d, m in zip(vec_ids, r["documents"][0], r["metadatas"][0])}

    if s.hybrid_search:
        lex = R.lexical_index(col).top(q, pool * 3 if restricted else pool)
        lex_ids = [i for i, _ in lex if not restricted or i.rsplit("::", 1)[0] in allowed][:pool]
        missing = [i for i in lex_ids if i not in docs]
        if missing:                       # rezultate găsite doar lexical: aduc textul + scorul cosinus
            with _db_lock:
                g = col.get(ids=missing, include=["documents", "metadatas", "embeddings"])
            for i, d, m, e in zip(g["ids"], g["documents"], g["metadatas"], g["embeddings"]):
                docs[i] = (d, m)
                cos[i] = float(sum(a * b for a, b in zip(qv[0], e)) /
                               ((sum(a * a for a in qv[0]) ** .5) * (sum(b * b for b in e) ** .5) or 1))
        order = R.rrf(vec_ids, lex_ids)
        strong_lex = set(lex_ids[:5])
    else:
        order, strong_lex = vec_ids, set()

    # prag de relevanță: semantic sau potrivire puternică pe cuvinte cheie
    order = [i for i in order if cos.get(i, 0) >= s.min_score or i in strong_lex] or order[:2]
    hits = [_hit(*docs[i], cos.get(i, 0)) for i in order]
    mode = ("llm" if rerank else "off") if rerank is not None else s.rerank_mode
    if mode == "gpu":
        import rerank as RR
        sc = None
        if RR.available():
            cand = hits[:20]
            try:
                sc = RR.scores(q, [h["text"] for h in cand])
            except Exception as e:                 # serviciul GPU indisponibil: răspunsul nu se blochează
                import monitor
                monitor.error("reranker", f"Reordonarea a eșuat, se continuă fără ea: {e}", e)
        if sc is not None:
            for h, v in zip(cand, sc):
                h["score"] = round(v, 3)                   # relevanța afișată = cea a reranker-ului
            cand.sort(key=lambda h: -h["score"])
            keep = [h for h in cand if h["score"] >= 0.02] or cand[:2]
            return keep[:s.top_k]
    elif mode == "llm":
        return R.llm_rerank(q, hits[:12], s.top_k)
    return hits[:s.top_k]


def thinking_enabled() -> bool:
    """Cel puțin un server de chat are raționamentul pornit (fiecare server are propria setare)."""
    g = config.get().think
    return any(h.cfg.think if h.cfg.think is not None else g for h in llm.chat_hosts())


def chat_stream(q: str, history: list[dict], allowed: set[str] | None = None, user: str | None = None):
    """Modelul și modul thinking sunt stabilite exclusiv de administrator (settings.json)."""
    s = config.get()
    model = s.chat_model
    think = thinking_enabled()
    t0 = time.time()
    hist = history[-2 * s.history_turns:] if s.history_turns else []
    # întrebările de continuare se reformulează (doar pentru căutare)
    query = R.rewrite_query(q, hist) if s.rewrite_followups and hist else q
    hits = search(query, allowed=allowed)
    t_ret = int((time.time() - t0) * 1000)

    import prompts
    lang = prompts.question_language(q, history)
    system = prompts.system(s.system_prompt, s.rules, R.date_rules() if s.date_awareness else "")
    # totul trebuie să încapă în fereastra de context (altfel Ollama respinge cererea). Estimare: ~3,2 caractere / token.
    # 1) schimburile vechi din istoric se scot până rămâne loc și pentru răspuns;
    # 2) fragmentele cele mai puțin relevante se scot doar dacă altfel cererea n-ar încăpea deloc (minim unul).
    size = lambda: len(system) + len(q) + 1100 + sum(len(m.get("content") or "") for m in hist) + sum(len(h["text"]) + 80 for h in hits)
    while hist and size() > (s.num_ctx - min(s.max_tokens, s.num_ctx // 4)) * 3.2:
        hist = hist[2:]
    while len(hits) > 1 and size() > (s.num_ctx - 256) * 3.2:
        hits = hits[:-1]
    yield {"type": "meta", "model": model, "think": think, "sources": hits, "retrieval_ms": t_ret,
           "query": query if query != q else None}

    def block(i, h):
        text = R.annotate_dates(h["text"]) if s.date_awareness else h["text"]
        return f"[{i + 1}] {display_name(h['source'])}{f', pag. {h["page"]}' if h['page'] else ''}\n{text}"
    ctx = "\n\n".join(block(i, h) for i, h in enumerate(hits))
    msgs = [{"role": "system", "content": system}, *hist,
            {"role": "user", "content": prompts.user_message(ctx, q, bool(prompts.clean_rules(s.rules)), lang, s.translate_answers)}]
    first, first_think, answer, stats, waited = None, None, "", {}, None
    for kind, part in llm.chat_stream(model=model, messages=msgs, keep_alive=-1, think_budget=4096,
                                      options={"num_ctx": s.num_ctx, "temperature": s.temperature,
                                               "num_predict": s.max_tokens}):
        if kind == "model":                        # serverul ales poate avea propriul model de chat
            model = part
            continue
        if kind == "queue":                        # toate locurile ocupate: utilizatorul vede poziția în coadă
            waited = waited or time.time()
            yield {"type": "queue", "position": part}
            continue
        th = getattr(part.message, "thinking", None) or ""
        if th:
            first_think = first_think or time.time()
            yield {"type": "thinking", "t": th}
        tok = part.message.content or ""
        if tok:
            first = first or time.time()
            answer += tok
            yield {"type": "token", "t": tok}
        if part.done:
            ev, ed = part.eval_count or 0, (part.eval_duration or 0) / 1e9
            stats = {"tokens": ev, "tokens_per_sec": round(ev / ed, 1) if ed else None}
    if s.translate_answers and prompts.untranslated(answer, lang):      # modelele mici mai copiază din documente
        translated = R.translate(answer, lang)
        if translated:
            answer = translated
            yield {"type": "replace", "t": answer}
    done = {"type": "done", "retrieval_ms": t_ret,
            "first_token_ms": int(((first or time.time()) - t0) * 1000),
            "thinking_ms": int((first - first_think) * 1000) if first and first_think else None,
            "total_ms": int((time.time() - t0) * 1000), **stats, "queued": waited is not None}
    # sub încărcare (alții așteaptă la coadă) sugestiile se omit: locurile rămân pentru răspunsuri
    # fără citări = răspunsul nu s-a bazat pe documente (salut, „nu am găsit”) -> fără întrebări sugerate
    suggest = s.suggest_followups and bool(re.search(r"\[\d", answer)) and bool(hits) and llm.queue_length() == 0
    done["suggestions_pending"] = suggest
    yield done
    log_query(q, model, hits, done, answer, user)
    if suggest:   # după răspuns, ca să nu-l întârzie
        yield {"type": "suggestions", "items": R.suggest_questions(query, answer, hits, prompts.LANGUAGE_NAME.get(lang, "română"))}


_log_lock = threading.Lock()


def log_query(q, model, hits, done, answer, user=None):
    rec = {"ts": int(time.time()), "q": q, "model": model, "answer": answer[:500], "user": user,
           "sources": sorted({h["source"] for h in hits}), **{k: v for k, v in done.items() if k != "type"}}
    with _log_lock, config.QUERY_LOG.open("a", encoding="utf-8") as f:
        f.write(json.dumps(rec, ensure_ascii=False) + "\n")


def recent_queries(limit=200):
    if not config.QUERY_LOG.exists():
        return []
    lines = config.QUERY_LOG.read_text("utf-8").splitlines()[-limit:]
    return [json.loads(l) for l in reversed(lines) if l.strip()]


# ---------- modele Ollama ----------
@lru_cache(maxsize=256)
def _show(name: str, digest: str, url: str) -> tuple[str, ...]:
    return tuple(llm.ollama.Client(host=url, timeout=10).show(name).capabilities or [])      # erorile nu rămân în cache


def capabilities(name: str, digest: str, url: str) -> tuple[str, ...]:
    try:
        caps = _show(name, digest, url)
    except Exception:
        caps = ()
    if not caps:
        caps = ["embedding"] if re.search(r"embed|bge|e5|minilm", name, re.I) else ["completion"]
    return tuple(caps)


def installed_models():
    """Modelele de pe toate serverele AI (un model aflat pe mai multe servere apare o singură dată)."""
    out: dict[str, dict] = {}
    for h, (models, ps) in llm.each_host(lambda h: (h.probe.list().models, h.probe.ps().models)):
        loaded = {m.model: m for m in ps}
        for m in models:
            lm = loaded.get(m.model)
            if m.model in out:
                out[m.model]["loaded"] |= bool(lm)
                out[m.model]["vram"] += (lm.size_vram or 0) if lm else 0
                continue
            d = m.details
            caps = capabilities(m.model, m.digest or "", h.url)
            out[m.model] = {"name": m.model, "size": m.size, "modified": m.modified_at.isoformat() if m.modified_at else None,
                            "family": d.family if d else None, "parameters": d.parameter_size if d else None,
                            "quantization": d.quantization_level if d else None,
                            "kind": "embedding" if "embedding" in caps and "completion" not in caps else "chat",
                            "capabilities": list(caps), "loaded": bool(lm),
                            "vram": (lm.size_vram or 0) if lm else 0, "context": getattr(lm, "context_length", None) if lm else None}
    return list(out.values())


def same_model(a: str, b: str) -> bool:
    """„bge-m3” == „bge-m3:latest” (Ollama adaugă eticheta implicită)."""
    tag = lambda n: n if ":" in n else n + ":latest"
    return tag(a) == tag(b)


def _is_embedding(name: str) -> bool:
    return any(same_model(m["name"], name) and m["kind"] == "embedding" for m in installed_models())


def hosts_with(name: str) -> list:
    """Serverele AI pe care e instalat modelul."""
    hs = [h for h, models in llm.each_host(lambda h: h.probe.list().models) if any(same_model(m.model, name) for m in models)]
    if not hs:
        raise RuntimeError(f"Modelul {name} nu este instalat pe niciun server AI disponibil")
    return hs


def load_model(name: str):
    emb = _is_embedding(name)
    for h in hosts_with(name):
        if emb:
            h.client.embed(model=name, input=["warmup"], keep_alive=-1)
        else:
            h.client.chat(model=name, messages=[{"role": "user", "content": "ok"}], think=False, keep_alive=-1,
                          options={"num_ctx": config.get().num_ctx, "num_predict": 1})


def unload_model(name: str):
    emb = _is_embedding(name)
    for h in hosts_with(name):
        if emb:
            h.client.embed(model=name, input=["x"], keep_alive=0)
        else:
            h.client.generate(model=name, prompt="", keep_alive=0)


def warmup():
    s = config.get()
    try:
        llm.embed(model=s.embed_model, input=["warmup"], keep_alive=-1)
    except Exception as e:
        print(f"[warmup] {s.embed_model}: {e}")
    llm.warmup(s.chat_model, s.num_ctx)          # pe toate serverele AI
    if s.rerank_mode == "gpu":
        try:
            import rerank as RR
            if RR.available():
                print(f"[warmup] reranker GPU încărcat în {RR.warmup():.1f}s")
        except Exception as e:
            print(f"[warmup] reranker: {e}")
