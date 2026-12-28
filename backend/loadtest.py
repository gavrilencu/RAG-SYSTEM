"""Test de încărcare: simulează N utilizatori care pun întrebări simultan și măsoară timpii de răspuns.

    python loadtest.py                          # 1, 5, 10, 20 utilizatori simultani, 2 întrebări fiecare
    python loadtest.py --users 5,10 --per-user 3 --url http://localhost:8000
    python loadtest.py --token <JWT>            # dacă aplicația cere autentificare

Fiecare utilizator simulat are altă adresă IP (X-Forwarded-For, acceptat doar de la localhost/proxy),
ca limita per utilizator să se aplice ca în realitate. Rulează din același server cu backend-ul."""
import argparse, json, statistics, threading, time, urllib.error, urllib.request
from pathlib import Path

QUESTIONS = [q["q"] for q in json.loads((Path(__file__).parent / "eval_questions.json").read_text("utf-8"))]


def ask(url, q, ip, token):
    """Întoarce (primul token s, total s, a stat la coadă?, poziția maximă în coadă, eroare)."""
    headers = {"Content-Type": "application/json", "X-Forwarded-For": ip, **({"Authorization": f"Bearer {token}"} if token else {})}
    t0 = time.time()
    first = done = None
    queued, maxpos, err = False, 0, None
    try:
        r = urllib.request.urlopen(urllib.request.Request(f"{url}/api/chat", json.dumps({"q": q}).encode(), headers), timeout=600)
        for line in r:
            e = json.loads(line)
            if e["type"] == "queue":
                queued, maxpos = True, max(maxpos, e["position"])
            elif e["type"] == "token" and first is None:
                first = time.time() - t0
            elif e["type"] == "done":
                done = time.time() - t0
            elif e["type"] == "error":
                err = e["message"]
    except urllib.error.HTTPError as e:
        err = f"HTTP {e.code}"
    except Exception as e:
        err = str(e)[:80]
    return first, done, queued, maxpos, err


def pct(v, p):
    if not v:
        return None
    v = sorted(v)
    return v[min(len(v) - 1, int(round(p / 100 * (len(v) - 1))))]


def run_level(url, users, per_user, token):
    results, lock = [], threading.Lock()
    barrier = threading.Barrier(users)

    def user(i):
        barrier.wait()                                   # toți pornesc în același moment
        for k in range(per_user):
            q = QUESTIONS[(i * per_user + k) % len(QUESTIONS)]
            res = ask(url, q, f"10.77.{i // 250}.{i % 250 + 1}", token)
            with lock:
                results.append(res)

    t0 = time.time()
    ts = [threading.Thread(target=user, args=(i,)) for i in range(users)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    wall = time.time() - t0
    ok = [r for r in results if not r[4] and r[0] is not None]
    ft, tot = [r[0] for r in ok], [r[1] for r in ok if r[1]]
    fmt = lambda x: "—" if x is None else f"{x:.1f}s"
    return {"users": users, "requests": len(results), "ok": len(ok), "errors": len(results) - len(ok),
            "ft_p50": fmt(pct(ft, 50)), "ft_p95": fmt(pct(ft, 95)), "tot_p50": fmt(pct(tot, 50)), "tot_p95": fmt(pct(tot, 95)),
            "queued": sum(1 for r in results if r[2]), "max_pos": max((r[3] for r in results), default=0),
            "per_min": round(len(ok) / wall * 60, 1), "wall": round(wall, 1),
            "err_sample": next((r[4] for r in results if r[4]), "")}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://localhost:8000")
    ap.add_argument("--users", default="1,5,10,20")
    ap.add_argument("--per-user", type=int, default=2)
    ap.add_argument("--token", default="")
    a = ap.parse_args()
    print(f"Test de încărcare pe {a.url} · {a.per_user} întrebări / utilizator\n")
    head = f"{'Utilizatori':>11} {'Cereri':>7} {'Erori':>6} {'Primul token p50/p95':>22} {'Răspuns complet p50/p95':>25} {'La coadă':>9} {'Poz.max':>8} {'Răspunsuri/min':>15}"
    print(head); print("-" * len(head))
    for n in [int(x) for x in a.users.split(",")]:
        r = run_level(a.url, n, a.per_user, a.token)
        print(f"{r['users']:>11} {r['requests']:>7} {r['errors']:>6} {r['ft_p50'] + ' / ' + r['ft_p95']:>22} "
              f"{r['tot_p50'] + ' / ' + r['tot_p95']:>25} {r['queued']:>9} {r['max_pos']:>8} {r['per_min']:>15}"
              + (f"   ⚠ {r['err_sample']}" if r["errors"] else ""), flush=True)


if __name__ == "__main__":
    main()
