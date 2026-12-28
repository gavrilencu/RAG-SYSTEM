"""Extragere structurată din PDF cu pdfplumber.

- Tabelele devin rânduri explicite:  "Secțiune › Serviciu | Coloana A: valoare | Coloana B: valoare"
  (celulele unite pe orizontală/verticală sunt completate, ca fiecare rând să fie de sine stătător).
- Textul obișnuit e citit pe coloane (documentele în 2 coloane nu se amestecă).
- Fiecare fragment păstrează coordonatele pe pagină (boxes), folosite la marcarea cu galben în interfață.
"""
from __future__ import annotations

import re
from pathlib import Path
from dataclasses import dataclass, field

import pdfplumber


@dataclass
class Piece:
    page: int
    text: str
    boxes: list[list[float]] = field(default_factory=list)   # [x0, top, x1, bottom] în puncte PDF
    kind: str = "text"                                       # text | table
    pw: float = 0                                            # dimensiunile paginii (puncte PDF)
    ph: float = 0
    ocr: bool = False                                        # text recunoscut din imagine (pagină scanată)


def _clean(s: str | None) -> str:
    return re.sub(r"\s+", " ", s or "").strip()


# ---------------- tabele ----------------
CODE = re.compile(r"^(?:[IVXLC]+\.?|\d+(?:\.\d+)*\.?|[a-z]\)|nr\.?)?$", re.I)   # „2.1.6.”, „II.”, „1”, „a)”, gol


def _table_pieces(table, page, page_no: int, title_hint: str, size: int, carry: dict) -> list[Piece]:
    from collections import Counter
    grid = table.extract()
    rows = table.rows
    if not grid or len(grid[0]) < 2:
        return []
    ncol = len(grid[0])
    filled: list[list[str]] = []
    for r, row in enumerate(grid):
        cur = []
        for c in range(ncol):
            v = row[c] if c < len(row) else None
            if v is None:   # celulă unită: eticheta (col. 0) continuă de sus, valorile se întind din stânga
                v = (filled[r - 1][0] if r > 0 else "") if c == 0 else cur[c - 1]
            cur.append(_clean(v))
        filled.append(cur)

    tb = table.bbox
    fonts = Counter(c.get("fontname") for c in page.chars if tb[0] <= c["x0"] <= tb[2] and tb[1] <= c["top"] <= tb[3])
    body_font = fonts.most_common(1)[0][0] if fonts else None   # fontul dominant = text normal

    def is_bold(r: int) -> bool:          # text îngroșat (antet / secțiune)
        if r >= len(rows):
            return False
        x0, t, x1, b = rows[r].bbox
        ch = [c for c in page.chars if x0 <= c["x0"] <= x1 and t <= c["top"] <= b and c["text"].strip()]
        if not ch:
            return False
        emph = sum(bool(re.search(r"bold|black|heavy", c.get("fontname", ""), re.I)) or c.get("fontname") != body_font for c in ch)
        return emph / len(ch) > 0.8

    def is_single(r: int) -> bool:        # o singură celulă întinsă pe toată lățimea
        raw = grid[r]
        return raw[0] is not None and all(x is None for x in raw[1:])

    def is_section(r: int) -> bool:       # „II. | CONTURI DE ECONOMII” întins pe restul rândului, îngroșat
        raw = grid[r]
        return is_single(r) or (ncol > 2 and raw[1] is not None and all(x is None for x in raw[2:]) and is_bold(r))

    def multi(r: int) -> bool:
        return not is_section(r) and len({_clean(x) for x in grid[r] if x}) >= 2

    # coloana 0 conține doar coduri/numerotare -> eticheta = cod + descrierea din coloana 1
    data_rows = [r for r in range(len(grid)) if multi(r)]
    code_col = ncol > 2 and data_rows and sum(bool(CODE.match(filled[r][0])) for r in data_rows) / len(data_rows) >= 0.6
    first_val = 2 if code_col else 1

    def headerish(r: int) -> bool:        # ≥2 valori distincte, fără cifre (nume de coloane, nu tarife)
        vals = {x for x in filled[r][first_val:] if x}
        return len(vals) >= 2 and not any(re.search(r"\d", x) for x in vals)

    def label_of(cells: list[str]) -> str:
        return _clean(f"{cells[0]} {cells[1]}") if code_col else cells[0]

    # antetul: primul rând cu mai multe valori; dacă tabelul continuă de pe pagina anterioară, se moștenește
    cand = next((r for r in range(len(grid)) if multi(r)), None)
    if cand is None:
        return []
    looks_header = headerish(cand)
    if not looks_header and carry.get("ncol") == ncol:
        header, start = carry["header"], cand
    else:
        header, start = filled[cand], cand + 1
        # antet pe două niveluri (ex. „Tipuri de credite” -> produsele pe rândul următor)
        if start < len(grid) and multi(start) and headerish(start) and is_bold(start):
            header = [h2 if h2 and h2 != h1 else h1 for h1, h2 in zip(header, filled[start])]
            start += 1
    carry.update(header=header, ncol=ncol)

    titles = [filled[r][0] for r in range(cand) if is_single(r)]
    table_title = " › ".join([t for t in [title_hint, *titles[:1]] if t])
    section = titles[-1] if len(titles) > 1 else ""

    lines: list[tuple[str, list[float], str]] = []      # (text, bbox, grup = serviciul/rândul logic)
    for r in range(start, len(grid)):
        bbox = [round(x, 1) for x in (rows[r].bbox if r < len(rows) else table.bbox)]
        if is_section(r):
            section = _clean(" ".join(dict.fromkeys(x for x in filled[r][:2] if x)))
            continue
        if multi(r) and is_bold(r) and headerish(r):
            header = filled[r]                       # sub-tabel cu antet propriu
            section = label_of(filled[r]) or section
            continue
        cells = filled[r]
        if cells == header:                          # antet repetat
            continue
        label = label_of(cells)
        values = [(header[c], cells[c]) for c in range(first_val, ncol) if cells[c]]
        if not label and not values:
            continue
        prefix = f"{section} › " if section and section != label else ""
        lead = f"- {prefix}{label}" if label else f"- {prefix}".rstrip(" ›")
        if len(values) > 1 and len({v for _, v in values}) == 1:   # aceeași valoare pe toate coloanele
            text = f"{lead} | {', '.join(dict.fromkeys(h for h, _ in values if h))}: {values[0][1]}"
            lines.append((text, bbox, lead))
            continue
        text = f"{lead} | " + " | ".join(f"{h}: {v}" if h else v for h, v in values)
        if len(text) <= size:
            lines.append((text, bbox, lead))
        else:                                        # rând foarte lung -> câte o linie pe celulă
            for h, v in values:
                lines.append((f"{lead} | {h}: {v}" if h else f"{lead} | {v}", bbox, lead))

    head = f"[Tabel{': ' + table_title if table_title else ''}]"
    # sub-rândurile aceluiași serviciu (ex. tarif până la / din data X) rămân în același fragment
    groups: list[list[tuple[str, list[float]]]] = []
    for text, bbox, key in lines:
        if groups and groups[-1][0][2] == key:
            groups[-1].append((text, bbox, key))
        else:
            groups.append([(text, bbox, key)])
    pieces, buf, boxes = [], [], []
    for g in groups:
        g_len = sum(len(t) + 1 for t, _, _ in g)
        if buf and len(head) + sum(len(t) + 1 for t in buf) + g_len > size:
            pieces.append(Piece(page_no, head + "\n" + "\n".join(buf), boxes, "table"))
            buf, boxes = [], []
        for text, bbox, _ in g:
            buf.append(text)
            if not boxes or boxes[-1] != bbox:
                boxes.append(bbox)
    if buf:
        pieces.append(Piece(page_no, head + "\n" + "\n".join(buf), boxes, "table"))
    return pieces


# ---------------- text pe coloane ----------------
def _columns(page, words) -> list[tuple[float, float]]:
    """Detectează un jgheab vertical (layout pe 2 coloane). Întoarce intervalele x ale coloanelor."""
    W = page.width
    if len(words) < 40:
        return [(0, W)]
    bins = [0] * int(W // 2 + 1)
    for w in words:
        for b in range(int(w["x0"] // 2), int(w["x1"] // 2) + 1):
            if b < len(bins):
                bins[b] += 1
    lo, hi = int(W * 0.35 / 2), int(W * 0.65 / 2)
    best, run, start = None, 0, 0
    for b in range(lo, hi):
        if bins[b] <= max(1, len(words) * 0.004):
            if run == 0:
                start = b
            run += 1
            if run >= 4 and (best is None or run > best[1]):
                best = (start, run)
        else:
            run = 0
    if not best:
        return [(0, W)]
    gx = (best[0] + best[1] / 2) * 2
    left = sum(1 for w in words if w["x1"] <= gx)
    right = sum(1 for w in words if w["x0"] >= gx)
    if min(left, right) < len(words) * 0.2:
        return [(0, W)]
    return [(0, gx), (gx, W)]


def _text_lines(page, exclude: list[tuple]) -> list[dict]:
    words = [w for w in page.extract_words(keep_blank_chars=False, use_text_flow=False)
             if not any(b[0] - 1 <= (w["x0"] + w["x1"]) / 2 <= b[2] + 1 and b[1] - 1 <= (w["top"] + w["bottom"]) / 2 <= b[3] + 1
                        for b in exclude)]
    return _lines_from_words(page, words)


def _lines_from_words(page, words: list[dict]) -> list[dict]:
    """Cuvinte (din PDF sau din OCR) -> rânduri, citite coloană cu coloană."""
    out = []
    for x0, x1 in _columns(page, words):
        col = sorted((w for w in words if x0 <= (w["x0"] + w["x1"]) / 2 < x1), key=lambda w: (round(w["top"]), w["x0"]))
        line: list[dict] = []
        for w in col:
            if line and abs(w["top"] - line[-1]["top"]) > max(2.5, (w["bottom"] - w["top"]) * 0.45):
                out.append(line); line = []
            line.append(w)
        if line:
            out.append(line)
    res = []
    for ln in out:
        ln.sort(key=lambda w: w["x0"])
        res.append({"text": " ".join(w["text"] for w in ln), "x0": min(w["x0"] for w in ln), "x1": max(w["x1"] for w in ln),
                    "top": min(w["top"] for w in ln), "bottom": max(w["bottom"] for w in ln)})
    return res


def _text_pieces(lines: list[dict], page_no: int, size: int, overlap: int) -> list[Piece]:
    pieces: list[Piece] = []
    buf: list[dict] = []
    def flush():
        if buf and sum(len(l["text"]) for l in buf) > 20:
            text, prev = "", None
            for l in buf:   # paragraf nou la spațiu vertical mare
                if prev is not None:
                    gap = l["top"] - prev["bottom"]
                    text += "\n\n" if gap > (prev["bottom"] - prev["top"]) * 0.9 or l["top"] < prev["top"] else "\n"
                text += l["text"]; prev = l
            pieces.append(Piece(page_no, text, [[round(l["x0"], 1), round(l["top"], 1), round(l["x1"], 1), round(l["bottom"], 1)] for l in buf]))
    for l in lines:
        if buf and sum(len(x["text"]) + 1 for x in buf) + len(l["text"]) > size:
            flush()
            keep, n = [], 0
            for x in reversed(buf):          # suprapunere: ultimele rânduri întregi
                if n + len(x["text"]) > overlap:
                    break
                keep.insert(0, x); n += len(x["text"])
            buf = keep
        buf.append(l)
    flush()
    return pieces


def _furniture_key(line: dict, page_h: float) -> str | None:
    """Cheie pentru linii din zona de antet/subsol (primele/ultimele 9% din pagină); cifrele ignorate („Pagina 3 din 15”)."""
    if line["top"] > page_h * 0.09 and line["bottom"] < page_h * 0.91:
        return None
    return re.sub(r"\d+", "#", _clean(line["text"]).lower())[:30]


def extract_pdf(path, size: int = 900, overlap: int = 150, ocr: bool = True) -> tuple[list[Piece], tuple[float, float] | None]:
    from collections import Counter
    pieces: list[Piece] = []
    dims = None
    carry: dict = {}                     # antetul ultimului tabel (pentru tabele continuate pe pagina următoare)
    with pdfplumber.open(path) as pdf:
        # 1) extragere brută pe pagini
        pages = []
        for i, page in enumerate(pdf.pages, 1):
            dims = dims or (float(page.width), float(page.height))
            try:
                tables = [t for t in page.find_tables() if len(t.rows) >= 2]
            except Exception:
                tables = []
            pages.append((i, page, tables, _text_lines(page, [t.bbox for t in tables])))

        # 2) anteturi/subsoluri repetate pe ≥20% din pagini -> eliminate (zgomot în fiecare fragment)
        seen = Counter(k for _, pg, _, lines in pages for k in {_furniture_key(l, pg.height) for l in lines} if k)
        repeated = {k for k, n in seen.items() if len(pages) >= 3 and n >= max(2, len(pages) * 0.2)}

        # 3) fragmente (paginile fără text -> OCR)
        for i, page, tables, lines in pages:
            lines = [l for l in lines if _furniture_key(l, page.height) not in repeated]
            scanned = ocr and not tables and sum(len(l["text"]) for l in lines) < 25 and bool(page.images)
            if scanned:
                import ocr as ocr_mod
                if ocr_mod.available():
                    lines = _lines_from_words(page, ocr_mod.page_words(path, i - 1))
            first = len(pieces)
            for t in tables:
                # titlul tabelului = rândul de text imediat deasupra
                above = [l for l in lines if l["bottom"] <= t.bbox[1] + 2 and t.bbox[1] - l["bottom"] < 40]
                hint = _clean(above[-1]["text"]) if above else ""
                pieces.extend(_table_pieces(t, page, i, hint, size, carry))
            pieces.extend(_text_pieces(lines, i, size, overlap))
            for pc in pieces[first:]:
                pc.pw, pc.ph, pc.ocr = float(page.width), float(page.height), scanned
    return pieces, dims


# ---------------- Word (.docx) ----------------
def _docx_blocks(path):
    """Blocuri în ordinea din document: ("h", nivel, text) | ("p", text) | ("t", [[celule]])."""
    import docx
    from docx.table import Table
    d = docx.Document(str(path))
    for block in d.iter_inner_content():
        if isinstance(block, Table):
            rows = []
            for r in block.rows:
                cells, prev = [], None
                for c in r.cells:                      # celulele unite apar repetat -> o singură dată
                    if c._tc is prev:
                        continue
                    prev = c._tc
                    cells.append(_clean(c.text))
                if any(cells):
                    rows.append(cells)
            if rows:
                yield ("t", rows)
            continue
        text = _clean(block.text)
        if not text:
            continue
        style = (block.style.name if block.style is not None else "") or ""
        m = re.match(r"(?:Heading|Titlu)\s*(\d)", style, re.I)
        if m or style.lower() in ("title", "titlu"):
            yield ("h", int(m.group(1)) if m else 0, text)
        elif "list" in style.lower() or "listă" in style.lower():
            yield ("p", f"- {text}")
        else:
            yield ("p", text)


def _docx_table_lines(rows: list[list[str]]) -> list[str]:
    """Rândurile unui tabel Word: „- eticheta | Coloană: valoare” (aceeași formă în index și în vizualizator)."""
    header = rows[0]
    lines = [" | ".join(c for c in header if c)] if len(rows) > 1 else []
    for row in rows[1:] if len(rows) > 1 else rows:
        label, vals = row[0], row[1:]
        pairs = [(header[i + 1] if i + 1 < len(header) and len(rows) > 1 else "", v) for i, v in enumerate(vals) if v]
        lines.append(f"- {label} | " + " | ".join(f"{h}: {v}" if h else v for h, v in pairs) if pairs else f"- {label}")
    return lines


def docx_text(path) -> str:
    """Textul documentului Word (pentru vizualizatorul din interfață)."""
    out = []
    for b in _docx_blocks(path):
        if b[0] == "h":
            out.append(("\n" if out else "") + b[2])
        elif b[0] == "p":
            out.append(b[1])
        else:
            out.extend(_docx_table_lines(b[1]))
    return "\n".join(out)


def extract_docx(path, size: int = 900, overlap: int = 150) -> list[Piece]:
    """Fragmente din Word: textul grupat sub titlurile lui (ca și context), tabelele ca rânduri explicite."""
    pieces: list[Piece] = []
    trail: list[tuple[int, str]] = []
    buf: list[str] = []

    def ctx() -> str:
        return " › ".join(t for _, t in trail)

    def flush():
        nonlocal buf
        body = "\n".join(buf).strip()
        if len(body) > 20:
            pieces.append(Piece(0, (f"[{ctx()}]\n" if trail else "") + body))
        keep, n = [], 0
        for line in reversed(buf):               # suprapunere: ultimele rânduri întregi
            if n + len(line) > overlap:
                break
            keep.insert(0, line); n += len(line)
        buf = keep

    for b in _docx_blocks(path):
        if b[0] == "h":
            flush(); buf = []
            level = b[1]
            trail = [t for t in trail if t[0] < level] + [(level, b[2])]
            continue
        if b[0] == "p":
            if buf and sum(len(x) + 1 for x in buf) + len(b[1]) > size:
                flush()
            buf.append(b[1])
            continue
        # tabel: primul rând = antet; fiecare rând devine „eticheta | Coloană: valoare”
        flush(); buf = []
        head = f"[Tabel{': ' + ctx() if trail else ''}]"
        lines = _docx_table_lines(b[1])[1 if len(b[1]) > 1 else 0:]       # fără rândul de antet (e în fiecare linie)
        chunk: list[str] = []
        for line in lines:
            if chunk and len(head) + sum(len(x) + 1 for x in chunk) + len(line) > size:
                pieces.append(Piece(0, head + "\n" + "\n".join(chunk), kind="table")); chunk = []
            chunk.append(line)
        if chunk:
            pieces.append(Piece(0, head + "\n" + "\n".join(chunk), kind="table"))
    flush()
    return pieces


# ---------------- Excel (.xlsx) ----------------
def _xl_fmt(cell) -> str:
    """Valoarea așa cum se vede în Excel: 0.006 cu format % -> „0,6%”, 15000 -> „15 000”, date -> zz.ll.aaaa."""
    import datetime as dt
    v, fmt = cell.value, (cell.number_format or "")
    if v is None:
        return ""
    if isinstance(v, bool):
        return "Da" if v else "Nu"
    if isinstance(v, (dt.datetime, dt.date)):
        return v.strftime("%d.%m.%Y")
    if isinstance(v, (int, float)):
        if "%" in fmt:
            v = v * 100
        txt = f"{v:,.4f}".rstrip("0").rstrip(".") if isinstance(v, float) else f"{v:,}"
        txt = txt.replace(",", " ").replace(".", ",")
        return txt + ("%" if "%" in fmt else "")
    return _clean(str(v))


def _xlsx_sheets(path):
    """[(nume foaie, rânduri)] cu celulele unite completate (valoarea din colțul stânga-sus)."""
    import openpyxl
    wb = openpyxl.load_workbook(str(path), data_only=True, read_only=False)   # data_only: rezultatul formulelor
    out = []
    for ws in wb.worksheets:
        if ws.sheet_state != "visible":
            continue
        merged = {}
        for rng in ws.merged_cells.ranges:
            top = ws.cell(rng.min_row, rng.min_col)
            for r in range(rng.min_row, rng.max_row + 1):
                for c in range(rng.min_col, rng.max_col + 1):
                    merged[(r, c)] = top
        rows = []
        for row in ws.iter_rows(min_row=1, max_row=ws.max_row, max_col=min(ws.max_column, 60)):
            vals = [_xl_fmt(merged.get((c.row, c.column), c)) for c in row]
            while vals and not vals[-1]:
                vals.pop()
            rows.append(vals)
        rows = [r for r in rows if any(r)]
        if rows:
            out.append((ws.title, rows))
    return out


def _xlsx_lines(rows: list[list[str]]) -> tuple[list[str], list[str]]:
    """(titluri de deasupra antetului, linii „- secțiune › etichetă | Coloană: valoare”)."""
    width = max(len(r) for r in rows)
    rows = [r + [""] * (width - len(r)) for r in rows]
    hi = next((i for i, r in enumerate(rows) if len({x for x in r if x}) >= 2), None)   # ≥2 valori distincte (titlurile unite nu)
    if hi is None:
        return [], [f"- {r[0]}" for r in rows if r[0]]
    titles = [next(x for x in r if x) for r in rows[:hi]]
    header, section, lines = rows[hi], "", []
    for r in rows[hi + 1:]:
        filled = [x for x in r if x]
        if len(set(filled)) == 1 and r[0]:                  # rând de secțiune (o celulă, eventual unită)
            section = r[0]
            continue
        if r == header:
            continue
        label = r[0]
        pairs = [(header[c] or f"Coloana {c + 1}", r[c]) for c in range(1, width) if r[c]]
        if len(pairs) > 1 and len({v for _, v in pairs}) == 1:   # celulă unită pe mai multe coloane
            vals = f"{', '.join(dict.fromkeys(h for h, _ in pairs))}: {pairs[0][1]}"
        else:
            vals = " | ".join(f"{h}: {v}" for h, v in pairs)
        prefix = f"{section} › " if section and section != label else ""
        lines.append(f"- {prefix}{label} | {vals}" if vals else f"- {prefix}{label}")
    return titles, lines


def xlsx_text(path) -> str:
    out = []
    for name, rows in _xlsx_sheets(path):
        titles, lines = _xlsx_lines(rows)
        out += [f"Foaia: {name}", *titles, *lines, ""]
    return "\n".join(out).strip()


def extract_xlsx(path, size: int = 900, overlap: int = 150) -> list[Piece]:
    pieces: list[Piece] = []
    for name, rows in _xlsx_sheets(path):
        titles, lines = _xlsx_lines(rows)
        head = f"[Foaia: {name}{' › ' + ' › '.join(titles) if titles else ''}]"
        chunk: list[str] = []
        for line in lines:
            if chunk and len(head) + sum(len(x) + 1 for x in chunk) + len(line) > size:
                pieces.append(Piece(0, head + "\n" + "\n".join(chunk), kind="table")); chunk = []
            chunk.append(line)
        if chunk:
            pieces.append(Piece(0, head + "\n" + "\n".join(chunk), kind="table"))
    return pieces


if __name__ == "__main__":   # inspecție rapidă: python extract.py fisier.pdf [pagina]
    import sys
    f = sys.argv[1].lower()
    ps = extract_docx(sys.argv[1]) if f.endswith(".docx") else extract_xlsx(sys.argv[1]) if f.endswith(".xlsx") else extract_pdf(sys.argv[1])[0]
    pg = int(sys.argv[2]) if len(sys.argv) > 2 else None
    for p in ps:
        if pg is None or p.page == pg:
            print(f"--- pag {p.page} [{p.kind}] {len(p.text)} ch, {len(p.boxes)} boxes\n{p.text}\n")


# ---------------- RTF (și .txt salvat ca RTF de TextEdit pe macOS) ----------------
_RTF_SKIP = {"fonttbl", "colortbl", "expandedcolortbl", "stylesheet", "info", "pict", "header", "footer", "headerl", "headerr",
             "footerl", "footerr", "listtable", "listoverridetable", "rsidtbl", "generator", "themedata", "datastore",
             "latentstyles", "xmlnstbl", "mmathPr", "filetbl", "revtbl", "object", "fldinst"}
_RTF_TOKEN = re.compile(r"\\([a-zA-Z]+)(-?\d+)? ?|\\'([0-9a-fA-F]{2})|\\([^a-zA-Z])|([{}])|[\r\n]+|(.)", re.S)


def is_rtf(raw: bytes | str) -> bool:
    head = raw[:16] if isinstance(raw, str) else raw[:16].decode("latin-1")
    return head.lstrip().startswith("{\\rtf")


def rtf_to_text(rtf: str) -> str:
    """Text simplu dintr-un document RTF (fără formatare, tabele de fonturi/culori etc.)."""
    stack, skip, ucskip, out = [], False, 1, []
    codepage = "cp1252"
    pending_skip = 0
    for word, arg, hexc, sym, brace, char in (m.groups() for m in _RTF_TOKEN.finditer(rtf)):
        if brace == "{":
            stack.append((skip, ucskip))
        elif brace == "}":
            skip, ucskip = stack.pop() if stack else (False, 1)
        elif sym:
            if sym == "*":
                skip = True
            elif not skip and sym in "\\{}":
                out.append(sym)
            elif not skip and sym in "\r\n":            # „\” la final de rând = rând nou (TextEdit)
                out.append("\n")
            elif not skip and sym == "~":
                out.append("\u00a0")
            elif not skip and sym in "-_":
                pass
        elif word:
            if word in _RTF_SKIP:
                skip = True
            elif word == "ansicpg" and arg:
                codepage = f"cp{arg}"
            elif skip:
                continue
            elif word in ("par", "line", "sect", "page", "row"):
                out.append("\n")
            elif word == "cell":
                out.append(" | ")
            elif word == "tab":
                out.append("\t")
            elif word == "uc" and arg:
                ucskip = int(arg)
            elif word == "u" and arg:
                code = int(arg)
                out.append(chr(code + 65536 if code < 0 else code))
                pending_skip = ucskip
        elif hexc:
            if pending_skip:
                pending_skip -= 1
            elif not skip:
                try:
                    out.append(bytes([int(hexc, 16)]).decode(codepage))
                except Exception:
                    out.append(bytes([int(hexc, 16)]).decode("latin-1"))
        elif char and not skip:
            if pending_skip:
                pending_skip -= 1
            else:
                out.append(char)
    text = "".join(out)
    return re.sub(r"\n{3,}", "\n\n", "\n".join(l.rstrip() for l in text.splitlines())).strip()


def plain_text(path) -> str:
    """Conținutul unui fișier text; dacă e de fapt RTF (ex. TextEdit pe macOS), doar textul, fără cod de formatare."""
    raw = Path(path).read_bytes()
    if is_rtf(raw):
        return rtf_to_text(raw.decode("latin-1"))     # RTF e ASCII; caracterele speciale vin ca \'hh / \uN
    return raw.decode("utf-8", errors="ignore")
