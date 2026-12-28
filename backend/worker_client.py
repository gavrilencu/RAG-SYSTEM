"""Client pentru serviciul GPU separat (gpu_worker.py): reranker + OCR rulează acolo, nu în backend.
Se activează din Setări RAG (gpu_worker_url). Token opțional comun: variabila RAG_WORKER_TOKEN pe ambele părți."""
from __future__ import annotations

import os

import httpx

import config


def url() -> str:
    return config.get().gpu_worker_url.strip().rstrip("/")


def _headers() -> dict:
    t = os.environ.get("RAG_WORKER_TOKEN", "")
    return {"X-Worker-Token": t} if t else {}


def post(path: str, timeout: float = 60, **kw):
    r = httpx.post(url() + path, headers=_headers(), timeout=timeout, **kw)
    r.raise_for_status()
    return r.json()


def health(base: str | None = None) -> dict:
    r = httpx.get((base or url()).rstrip("/") + "/health", headers=_headers(), timeout=10)
    r.raise_for_status()
    return r.json()
