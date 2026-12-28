"""Reranker cross-encoder pe GPU: BAAI/bge-reranker-v2-m3 (multilingv, inclusiv română), fp16.

Primește întrebarea + fragmentele candidate și le reordonează după relevanța reală (citește perechea
întrebare–fragment împreună, mult mai precis decât similaritatea vectorială). ~1 GB VRAM, câteva zeci de ms."""
from __future__ import annotations

import math, threading, time

MODEL = "BAAI/bge-reranker-v2-m3"
_model = _tok = None
_device = "cpu"
_lock = threading.Lock()


def remote() -> bool:
    import worker_client
    return bool(worker_client.url())


def available() -> bool:
    if remote():
        return True
    try:
        import torch
        return torch.cuda.is_available()
    except Exception:
        return False


def _load():
    global _model, _tok, _device
    with _lock:
        if _model is None:
            import torch
            from transformers import AutoModelForSequenceClassification, AutoTokenizer
            _device = "cuda" if torch.cuda.is_available() else "cpu"
            _tok = AutoTokenizer.from_pretrained(MODEL)
            _model = AutoModelForSequenceClassification.from_pretrained(
                MODEL, dtype=torch.float16 if _device == "cuda" else torch.float32).to(_device).eval()
    return _model, _tok


def scores(query: str, texts: list[str], max_length: int = 512) -> list[float]:
    """Relevanța 0..1 pentru fiecare fragment (pe serviciul GPU, dacă e configurat; altfel local)."""
    if not texts:
        return []
    if remote():
        import worker_client
        return worker_client.post("/rerank", json={"query": query, "texts": texts, "max_length": max_length})["scores"]
    return local_scores(query, texts, max_length)


def local_scores(query: str, texts: list[str], max_length: int = 512) -> list[float]:
    import torch
    model, tok = _load()
    with _lock, torch.inference_mode():
        batch = tok([query] * len(texts), texts, padding=True, truncation=True, max_length=max_length, return_tensors="pt").to(_device)
        logits = model(**batch).logits.view(-1).float().cpu().tolist()
    return [1 / (1 + math.exp(-x)) for x in logits]


def warmup() -> float:
    t = time.time()
    scores("test", ["warmup"])           # pe worker: îl face să încarce modelul
    return time.time() - t
