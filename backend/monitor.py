"""Monitorizare: resurse (GPU, CPU, RAM, disc) eșantionate la 5 s, latența cererilor API, erori recente."""
from __future__ import annotations

import threading, time, traceback
from collections import deque

import config

SAMPLE_EVERY = 5
_samples: deque = deque(maxlen=720)          # ultima oră
_requests: deque = deque(maxlen=5000)        # (ts, rută, status, ms)
_errors: deque = deque(maxlen=200)
_lock = threading.Lock()


# ---------- erori ----------
def error(source: str, message: str, exc: BaseException | None = None):
    detail = "".join(traceback.format_exception(exc))[-2000:] if exc else ""
    with _lock:
        _errors.appendleft({"ts": time.time(), "source": source, "message": str(message)[:500], "detail": detail})


# ---------- cereri API ----------
def request(route: str, status: int, ms: float):
    _requests.append((time.time(), route, status, ms))


# ---------- resurse ----------
def _gpu() -> dict | None:
    try:
        import pynvml
        pynvml.nvmlInit()
        h = pynvml.nvmlDeviceGetHandleByIndex(0)
        mem = pynvml.nvmlDeviceGetMemoryInfo(h)
        return {"name": pynvml.nvmlDeviceGetName(h), "util": pynvml.nvmlDeviceGetUtilizationRates(h).gpu,
                "mem_used": mem.used, "mem_total": mem.total,
                "temp": pynvml.nvmlDeviceGetTemperature(h, pynvml.NVML_TEMPERATURE_GPU),
                "power_w": round(pynvml.nvmlDeviceGetPowerUsage(h) / 1000)}
    except Exception:
        return None


def _sample() -> dict:
    import psutil
    disk = psutil.disk_usage(str(config.DATA))
    return {"ts": time.time(), "gpu": _gpu(), "cpu": psutil.cpu_percent(None), "ram": psutil.virtual_memory().percent,
            "disk_free": disk.free, "disk_total": disk.total}


def sampler():
    import psutil
    psutil.cpu_percent(None)                  # primul apel inițializează măsurarea
    while True:
        try:
            _samples.append(_sample())
        except Exception as e:
            error("monitorizare", f"Eșantionare resurse: {e}", e)
        time.sleep(SAMPLE_EVERY)


# ---------- rapoarte ----------
def _pct(values: list[float], p: float) -> int | None:
    if not values:
        return None
    v = sorted(values)
    return int(v[min(len(v) - 1, int(round(p / 100 * (len(v) - 1))))])


def endpoints(window_s: int = 3600) -> list[dict]:
    since = time.time() - window_s
    by: dict[str, list] = {}
    for ts, route, status, ms in list(_requests):
        if ts >= since:
            by.setdefault(route, []).append((status, ms))
    out = [{"route": r, "count": len(v), "p50": _pct([m for _, m in v], 50), "p95": _pct([m for _, m in v], 95),
            "errors": sum(1 for s, _ in v if s >= 500)} for r, v in by.items()]
    return sorted(out, key=lambda x: -x["count"])


def chat_latency(queries: list[dict], window_s: int, buckets: int = 24) -> dict:
    """p50/p95 pentru primul token / total / căutare, pe intervale de timp, din jurnalul de interogări."""
    now = time.time()
    since = now - window_s
    qs = [q for q in queries if q.get("ts", 0) >= since]
    step = window_s / buckets
    series = []
    for i in range(buckets):
        a, b = since + i * step, since + (i + 1) * step
        ft = [q["first_token_ms"] for q in qs if a <= q["ts"] < b and q.get("first_token_ms")]
        series.append({"ts": b, "count": len(ft), "p50": _pct(ft, 50), "p95": _pct(ft, 95)})
    col = lambda k: [q[k] for q in qs if q.get(k)]
    return {"count": len(qs), "series": series,
            "first_token": {"p50": _pct(col("first_token_ms"), 50), "p95": _pct(col("first_token_ms"), 95)},
            "total": {"p50": _pct(col("total_ms"), 50), "p95": _pct(col("total_ms"), 95)},
            "retrieval": {"p50": _pct(col("retrieval_ms"), 50), "p95": _pct(col("retrieval_ms"), 95)}}


def snapshot(queries: list[dict], window_s: int) -> dict:
    samples = list(_samples)
    reqs = [r for r in list(_requests) if r[0] >= time.time() - window_s]
    return {
        "now": samples[-1] if samples else _sample(),
        "samples": samples,
        "chat": chat_latency(queries, window_s),
        "endpoints": endpoints(window_s),
        "requests": {"total": len(reqs), "errors_5xx": sum(1 for r in reqs if r[2] >= 500),
                     "errors_4xx": sum(1 for r in reqs if 400 <= r[2] < 500 and r[2] not in (401, 403))},
        "errors": list(_errors)[:100],
    }
