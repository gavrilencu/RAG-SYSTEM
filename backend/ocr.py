"""OCR pentru pagini PDF scanate (fără strat de text): EasyOCR (română + engleză), pe GPU când e disponibil.

Rezultatul are coordonate în puncte PDF, la fel ca textul extras normal — deci și paginile scanate
pot fi marcate cu galben în vizualizator."""
from __future__ import annotations

import threading

_reader = None
_lock = threading.Lock()
DPI = 300


def remote() -> bool:
    import worker_client
    return bool(worker_client.url())


def available() -> bool:
    if remote():
        return True
    try:
        import easyocr  # noqa: F401
        return True
    except Exception:
        return False


def _get_reader():
    global _reader
    with _lock:
        if _reader is None:
            import easyocr, torch
            _reader = easyocr.Reader(["ro", "en"], gpu=torch.cuda.is_available(), verbose=False)
        return _reader


def page_words(pdf_path, page_index: int, min_conf: float = 0.3) -> list[dict]:
    """Segmentele de text recunoscute pe o pagină: [{text, x0, x1, top, bottom}] în puncte PDF."""
    import io
    import pypdfium2 as pdfium
    scale = DPI / 72
    doc = pdfium.PdfDocument(str(pdf_path))
    try:
        bitmap = doc[page_index].render(scale=scale)
        if remote():                              # pe serviciul GPU: trimit doar imaginea paginii
            import worker_client
            buf = io.BytesIO()
            bitmap.to_pil().convert("RGB").save(buf, format="PNG")
            px = worker_client.post("/ocr", timeout=300, content=buf.getvalue(),
                                    params={"min_conf": min_conf})["words"]
        else:
            import numpy as np
            px = image_words(np.array(bitmap.to_pil().convert("RGB")), min_conf)   # aceeași intrare ca pe serviciul GPU
    finally:
        doc.close()
    return [{**w, "x0": w["x0"] / scale, "x1": w["x1"] / scale, "top": w["top"] / scale, "bottom": w["bottom"] / scale} for w in px]


def image_words(img, min_conf: float = 0.3) -> list[dict]:
    """OCR pe o imagine (numpy): segmentele de text, cu coordonate în pixeli."""
    reader = _get_reader()
    with _lock:                                   # un singur OCR simultan pe GPU
        results = reader.readtext(img, detail=1, paragraph=False, batch_size=32)
    words = []
    for box, text, conf in results:
        if conf < min_conf or not str(text).strip():
            continue
        xs, ys = [float(p[0]) for p in box], [float(p[1]) for p in box]
        words.append({"text": str(text).strip(), "x0": min(xs), "x1": max(xs), "top": min(ys), "bottom": max(ys)})
    return words


def warmup():
    if not remote() and available():
        _get_reader()
