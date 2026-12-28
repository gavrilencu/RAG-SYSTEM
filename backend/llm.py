"""Mai multe servere Ollama (ex. două Mac-uri): distribuire, coadă corectă, preluare automată la cădere.

- fiecare server are un număr de „locuri” = câte răspunsuri generează simultan (OLLAMA_NUM_PARALLEL pe acel server);
- o cerere nouă primește un loc pe serverul cu cele mai puține cereri active; dacă toate sunt ocupate, așteaptă
  la coadă, în ordinea sosirii (FIFO), și află poziția ei;
- un server care nu răspunde e scos din rotație 30 s; cererea e reluată pe alt server (dacă nu a început răspunsul)."""
from __future__ import annotations

import itertools, threading, time
from contextlib import contextmanager

import ollama

import config

DOWN_FOR = 30            # secunde în care un server căzut nu mai primește cereri
WAIT_TIMEOUT = 180       # cât așteaptă o cerere la coadă înainte să renunțe


class Busy(Exception):
    pass


class Host:
    def __init__(self, url: str):
        self.url = url
        self.client = ollama.Client(host=url)
        self.active = 0
        self.served = 0
        self.errors = 0
        self.down_until = 0.0
        self.last_error = ""
        self.total_ms = 0.0

    @property
    def up(self) -> bool:
        return time.time() >= self.down_until


_lock = threading.Condition()
_hosts: dict[str, Host] = {}
_queue: list[int] = []                # bilete în așteptare (FIFO)
_tickets = itertools.count(1)


def _urls() -> list[str]:
    import os
    s = config.get()
    return s.llm_hosts or [os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434")]


def hosts() -> list[Host]:
    """Serverele configurate (sincronizate cu setările)."""
    urls = _urls()
    with _lock:
        for u in urls:
            _hosts.setdefault(u, Host(u))
        for u in [u for u in _hosts if u not in urls]:
            del _hosts[u]
        return [_hosts[u] for u in urls]


def primary() -> ollama.Client:
    return hosts()[0].client


def _capacity() -> int:
    return max(1, config.get().llm_parallel)


def _free(hs: list[Host]) -> Host | None:
    cand = [h for h in hs if h.up and h.active < _capacity()]
    return min(cand, key=lambda h: (h.active, h.served)) if cand else None


def queue_length() -> int:
    with _lock:
        return len(_queue)


# ---------- coada: operații de bază ----------
def enqueue() -> int:
    ticket = next(_tickets)
    with _lock:
        _queue.append(ticket)
    return ticket


def position(ticket: int) -> int:
    with _lock:
        return _queue.index(ticket) + 1 if ticket in _queue else 0


def try_take(ticket: int, exclude: set[str] | None = None) -> Host | None:
    """Ia un loc dacă e rândul biletului și există un server liber; altfel None."""
    hs = hosts()
    with _lock:
        avail = [h for h in hs if not exclude or h.url not in exclude]
        if not any(h.up for h in avail):
            _queue.remove(ticket) if ticket in _queue else None
            _lock.notify_all()
            raise Busy("Niciun server AI nu răspunde. Contactează administratorul.")
        host = _free(avail)
        if host and _queue and _queue[0] == ticket:
            host.active += 1
            _queue.remove(ticket)
            _lock.notify_all()
            return host
        return None


def cancel(ticket: int):
    with _lock:
        if ticket in _queue:
            _queue.remove(ticket)
            _lock.notify_all()


def release(host: Host, ms: float | None = None):
    with _lock:
        host.active -= 1
        if ms is not None:
            host.served += 1
            host.total_ms += ms
        _lock.notify_all()


def wait_turn(ticket: int, timeout: float = 1.0):
    with _lock:
        _lock.wait(timeout=timeout)


def take(exclude: set[str] | None = None):
    """Generator: produce („queue”, poziție) cât timp așteaptă, apoi („host”, Host)."""
    ticket = enqueue()
    t0 = time.time()
    try:
        while True:
            host = try_take(ticket, exclude)
            if host:
                yield "host", host
                return
            if time.time() - t0 > WAIT_TIMEOUT:
                raise Busy("Serverul este foarte ocupat. Reîncearcă în câteva momente.")
            yield "queue", position(ticket)
            wait_turn(ticket)
    finally:
        cancel(ticket)


@contextmanager
def slot(exclude: set[str] | None = None):
    """Loc de generare pentru apelurile auxiliare (fără afișarea poziției în coadă)."""
    host = None
    for kind, val in take(exclude):
        if kind == "host":
            host = val
    started = time.time()
    try:
        yield host
    finally:
        release(host, (time.time() - started) * 1000)


def mark_down(host: Host, err: Exception):
    host.errors += 1
    host.last_error = str(err).splitlines()[0][:200]
    host.down_until = time.time() + DOWN_FOR
    import monitor
    monitor.error("server AI", f"{host.url} nu răspunde, scos din rotație {DOWN_FOR}s: {host.last_error}", err)


def _is_connection_error(e: Exception) -> bool:
    name = type(e).__name__
    return isinstance(e, (ConnectionError, TimeoutError)) or name in ("ConnectError", "ConnectTimeout", "ReadTimeout", "RemoteProtocolError") \
        or "Failed to connect" in str(e)


def chat(**kw):
    """ollama.chat distribuit (apeluri auxiliare); reia pe alt server dacă cel ales e căzut."""
    tried: set[str] = set()
    while True:
        with slot(exclude=tried) as h:
            try:
                return h.client.chat(**kw)
            except Exception as e:
                if not _is_connection_error(e):
                    raise
                mark_down(h, e)
                tried.add(h.url)


def chat_stream(**kw):
    """Generator pentru răspunsul principal: („queue”, poziție) cât așteaptă, apoi („part”, bucată de răspuns).
    Preluare automată pe alt server doar înainte de primul token (altfel răspunsul s-ar dubla)."""
    tried: set[str] = set()
    while True:
        host = None
        for kind, val in take(exclude=tried):
            if kind == "queue":
                yield "queue", val
            else:
                host = val
        started_at, started = time.time(), False
        try:
            for part in host.client.chat(stream=True, **kw):
                started = True
                yield "part", part
            release(host, (time.time() - started_at) * 1000)
            return
        except Exception as e:
            release(host)
            if started or not _is_connection_error(e):
                raise
            mark_down(host, e)
            tried.add(host.url)
        except GeneratorExit:                      # clientul a închis conexiunea
            release(host)
            raise


def embed(**kw):
    """Embedding-uri: primul server disponibil (rapide; nu ocupă locuri de generare)."""
    last = None
    hs = hosts()
    for h in [h for h in hs if h.up] or hs:      # toate marcate indisponibile: le încerc totuși (poate și-au revenit)
        try:
            return h.client.embed(**kw)
        except Exception as e:
            if not _is_connection_error(e):
                raise
            mark_down(h, e)
            last = e
    raise Busy(f"Niciun server AI nu răspunde: {last}")


def status() -> list[dict]:
    s = config.get()
    out = []
    for h in hosts():
        try:
            names = {m.model for m in h.client.list().models}
            reachable = True
        except Exception as e:
            names, reachable = set(), False
            h.last_error = str(e).splitlines()[0][:200]
        has = lambda m: m in names or f"{m}:latest" in names
        out.append({"url": h.url, "reachable": reachable, "up": h.up and reachable, "active": h.active,
                    "capacity": _capacity(), "served": h.served, "errors": h.errors, "last_error": h.last_error,
                    "avg_ms": int(h.total_ms / h.served) if h.served else None,
                    "has_chat_model": has(s.chat_model), "has_embed_model": has(s.embed_model)})
    return out


def warmup(model: str, num_ctx: int):
    """Încarcă modelul de chat pe toate serverele (în paralel)."""
    def one(h: Host):
        try:
            h.client.chat(model=model, messages=[{"role": "user", "content": "ok"}], think=False, keep_alive=-1,
                          options={"num_ctx": num_ctx, "num_predict": 1})
        except Exception as e:
            print(f"[warmup] {h.url}: {e}")
    ts = [threading.Thread(target=one, args=(h,), daemon=True) for h in hosts()]
    [t.start() for t in ts]
    [t.join(timeout=300) for t in ts]
