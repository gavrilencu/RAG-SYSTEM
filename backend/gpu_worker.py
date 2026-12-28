"""Serviciu GPU separat pentru OTP Insight: reranker (bge-reranker-v2-m3) + OCR (EasyOCR), pe o mașină cu GPU.

Pornire pe mașina cu GPU (același mediu Python ca backend-ul, cu torch CUDA):
    python gpu_worker.py                         # port 8020
    RAG_WORKER_PORT=8020 RAG_WORKER_TOKEN=secret python gpu_worker.py

Apoi în Admin → Setări RAG → Server GPU: http://<mașina>:8020 (și același RAG_WORKER_TOKEN în backend).
Documentele nu ajung aici: backend-ul trimite doar întrebarea + fragmentele (rerank) sau imaginea unei pagini (OCR)."""
import io, os, sys, time

sys.stdout.reconfigure(encoding="utf-8")

import uvicorn
from fastapi import FastAPI, Header, HTTPException, Request
from pydantic import BaseModel

import ocr, rerank

TOKEN = os.environ.get("RAG_WORKER_TOKEN", "")
app = FastAPI(title="OTP Insight GPU worker")
stats = {"rerank": 0, "rerank_ms": 0.0, "ocr": 0, "ocr_ms": 0.0, "started": time.time()}


def _auth(token: str):
    if TOKEN and token != TOKEN:
        raise HTTPException(401, "Token invalid")


class RerankIn(BaseModel):
    query: str
    texts: list[str]
    max_length: int = 512


@app.post("/rerank")
def do_rerank(body: RerankIn, x_worker_token: str = Header(default="")):
    _auth(x_worker_token)
    t = time.time()
    out = rerank.local_scores(body.query, body.texts[:64], body.max_length)
    stats["rerank"] += 1
    stats["rerank_ms"] += (time.time() - t) * 1000
    return {"scores": out}


@app.post("/ocr")
async def do_ocr(request: Request, min_conf: float = 0.3, x_worker_token: str = Header(default="")):
    """Corpul cererii = imaginea paginii (PNG). Răspuns: segmentele de text cu coordonate în pixeli."""
    _auth(x_worker_token)
    import numpy as np
    from PIL import Image
    data = await request.body()
    if not data or len(data) > 60 * 1024 * 1024:
        raise HTTPException(400, "Imagine lipsă sau prea mare")
    img = np.array(Image.open(io.BytesIO(data)).convert("RGB"))
    t = time.time()
    words = ocr.image_words(img, min_conf)
    stats["ocr"] += 1
    stats["ocr_ms"] += (time.time() - t) * 1000
    return {"words": words}


@app.get("/health")
def health(x_worker_token: str = Header(default="")):
    _auth(x_worker_token)
    info = {"ok": True, "cuda": False, "gpu": None, "vram_used": None, "vram_total": None,
            "rerank_loaded": rerank._model is not None, "ocr_loaded": ocr._reader is not None,
            "requests": {k: stats[k] for k in ("rerank", "ocr")},
            "avg_ms": {k: round(stats[f"{k}_ms"] / stats[k]) if stats[k] else None for k in ("rerank", "ocr")},
            "uptime_s": int(time.time() - stats["started"])}
    try:
        import torch
        if torch.cuda.is_available():
            free, total = torch.cuda.mem_get_info()
            info.update(cuda=True, gpu=torch.cuda.get_device_name(0), vram_used=total - free, vram_total=total)
    except Exception:
        pass
    return info


if __name__ == "__main__":
    print("[worker] încarc reranker-ul și OCR-ul…")
    try:
        rerank.local_scores("test", ["warmup"])
        ocr._get_reader()
    except Exception as e:
        print(f"[worker] încălzire: {e}")
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("RAG_WORKER_PORT", 8020)))
