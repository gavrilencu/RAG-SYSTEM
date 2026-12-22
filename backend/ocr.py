"""OCR pentru pagini PDF scanate (fără strat de text): EasyOCR (română + engleză), pe GPU când e disponibil.

Rezultatul are coordonate în puncte PDF, la fel ca textul extras normal — deci și paginile scanate
pot fi marcate cu galben în vizualizator."""
from __future__ import annotations

import threading

_reader = None
_lock = threading.Lock()
DPI = 300


def available() -> bool:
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
    import pypdfium2 as pdfium
    scale = DPI / 72
    doc = pdfium.PdfDocument(str(pdf_path))
    try:
        img = doc[page_index].render(scale=scale).to_numpy()
    finally:
        doc.close()
    reader = _get_reader()
    with _lock:                                   # un singur OCR simultan pe GPU
        results = reader.readtext(img, detail=1, paragraph=False, batch_size=32)
    words = []
    for box, text, conf in results:
        if conf < min_conf or not str(text).strip():
            continue
        xs, ys = [p[0] for p in box], [p[1] for p in box]
        words.append({"text": str(text).strip(), "x0": min(xs) / scale, "x1": max(xs) / scale,
                      "top": min(ys) / scale, "bottom": max(ys) / scale})
    return words


def warmup():
    if available():
        _get_reader()
