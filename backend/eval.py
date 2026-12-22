"""Evaluare automată a calității RAG pe un set de întrebări cu răspuns cunoscut.

    python eval.py                      # căutare + răspuns, prin API-ul care rulează pe :8000
    python eval.py --retrieval-only     # doar căutarea (rapid)
    python eval.py --local chat_model=qwen3.5:4b rerank=true   # în proces, cu setări suprascrise
                                                               # doar în memorie (configurația live nu se schimbă)

Măsoară: (1) dacă fragmentul corect ajunge în contextul modelului, (2) dacă răspunsul conține valoarea corectă.
"""
import json, re, sys, time, urllib.request
from pathlib import Path

API = "http://localhost:8000"
QUESTIONS = json.loads((Path(__file__).parent / "eval_questions.json").read_text("utf-8"))


def norm(s: str) -> str:   # „0,6 %” == „0.6%”, „15000” == „15 000”
    return re.sub(r"\s+", "", s.lower()).replace(",", ".")


def has(text: str, expect: list[str]) -> bool:
    return all(norm(e) in norm(text) for e in expect)


def post(path, payload, token=None):
    req = urllib.request.Request(API + path, json.dumps(payload).encode(), {"Content-Type": "application/json",
                                 **({"Authorization": f"Bearer {token}"} if token else {})})
    return urllib.request.urlopen(req, timeout=300)


def login():   # doar pentru --retrieval-only (endpoint de admin); parola din RAG_ADMIN_PASSWORD
    import os
    return json.load(post("/api/auth/login", {"password": os.environ.get("RAG_ADMIN_PASSWORD", "admin")}))["token"]


LOCAL = None


def chat(q, history):
    if LOCAL:
        return LOCAL(q, history)
    ans, ctx, meta, done = "", "", {}, {}
    for line in post("/api/chat", {"q": q, "history": history}):
        e = json.loads(line)
        if e["type"] == "meta":
            meta = e; ctx = "\n".join(s["text"] for s in e["sources"])
        elif e["type"] == "token":
            ans += e["t"]
        elif e["type"] == "done":
            done = e
    return ans, ctx, meta, done


def setup_local(overrides: list[str]):
    """Rulează motorul direct, cu setări modificate doar în memorie; nu scrie în jurnalul de interogări."""
    global LOCAL
    import shutil, tempfile
    import config
    # Copie a indexului: Chroma nu sincronizează scrierile între procese, iar serverul poate rula în paralel.
    snap = Path(tempfile.mkdtemp(prefix="rag-eval-")) / "db"
    shutil.copytree(config.DB_DIR, snap)
    config.DB_DIR = snap
    import engine
    upd = {}
    for kv in overrides:
        k, v = kv.split("=", 1)
        upd[k] = {"true": True, "false": False}.get(v.lower(), v)
    config._settings = config.get().model_copy(update=upd)
    engine.log_query = lambda *a, **k: None
    print("Configurație evaluată:", {k: getattr(config.get(), k) for k in
          ("chat_model", "embed_model", "hybrid_search", "rerank", "rewrite_followups", "date_awareness")})

    def run(q, history):
        ans, ctx, meta, done = "", "", {}, {}
        for e in engine.chat_stream(q, history):
            if e["type"] == "meta":
                meta = e; ctx = "\n".join(h["text"] for h in e["sources"])
            elif e["type"] == "token":
                ans += e["t"]
            elif e["type"] == "done":
                done = e
        return ans, ctx, meta, done
    LOCAL = run


def main():
    if "--local" in sys.argv:
        setup_local([a for a in sys.argv[1:] if "=" in a])
    only_ret = "--retrieval-only" in sys.argv
    token = login() if only_ret else None
    rows, ok_ret, ok_ans, n, lat = [], 0, 0, 0, []
    for item in QUESTIONS:
        history = []
        for it in [item, item.get("followup")]:
            if not it:
                continue
            n += 1
            if only_ret and not history:
                req = urllib.request.Request(f"{API}/api/admin/search?q={urllib.parse.quote(it['q'])}", headers={"Authorization": f"Bearer {token}"})
                hits = json.load(urllib.request.urlopen(req))["hits"]
                ctx, ans, done = "\n".join(h["text"] for h in hits), "", {}
            else:
                ans, ctx, meta, done = chat(it["q"], history)
                lat.append(done.get("first_token_ms", 0))
            r, a = has(ctx, it["expect"]), has(ans, it["expect"])
            ok_ret += r; ok_ans += a
            rows.append((("  ↳ " if history else "") + it["q"][:78], r, a))
            history = [{"role": "user", "content": it["q"]}, {"role": "assistant", "content": ans}]
            if only_ret:
                break
    for q, r, a in rows:
        print(f"{'✔' if r else '✘'} căutare  {'✔' if a else ('-' if only_ret else '✘')} răspuns   {q}")
    print(f"\nCăutare: {ok_ret}/{n}   Răspuns corect: {'-' if only_ret else f'{ok_ans}/{n}'}"
          + (f"   Primul token mediu: {int(sum(lat) / len(lat))} ms" if lat else ""))


if __name__ == "__main__":
    import urllib.parse  # noqa
    main()
