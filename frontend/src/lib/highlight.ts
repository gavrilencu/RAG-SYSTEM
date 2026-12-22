/**
 * Localizarea fragmentului citat în textul documentului.
 * Textul extras de backend (pypdf) și cel din vizualizator (pdf.js) diferă la spații,
 * rânduri noi și variante de diacritice, așa că potrivirea se face pe o formă normalizată:
 * fără spații, litere mici, ş/ţ unificate cu ș/ț, cratime unificate.
 */
const FOLD: Record<string, string> = { "ş": "ș", "ţ": "ț", "ſ": "s", "–": "-", "—": "-", "‐": "-", "’": "'", "‘": "'", "“": '"', "”": '"', "„": '"' };

/** Forma normalizată + pentru fiecare caracter normalizat, poziția din textul original. */
export function normalize(s: string): { text: string; map: number[] } {
  let text = "";
  const map: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (/\s/.test(ch)) continue;
    const c = ch.toLowerCase();
    text += FOLD[c] ?? c;
    map.push(i);
  }
  return { text, map };
}

/** Caută `needle` în `hay` (ambele deja normalizate). Întoarce [start, end) sau null. */
export function locate(hay: string, needle: string): [number, number] | null {
  if (!needle || !hay) return null;
  const exact = hay.indexOf(needle);
  if (exact >= 0) return [exact, exact + needle.length];

  // Potrivire parțială: ancoră la început și ancoră la sfârșit.
  const anchor = (fromEnd: boolean): [number, number] | null => {
    for (const k of [120, 80, 50, 32, 20]) {
      if (needle.length < k) continue;
      for (let off = 0; off + k <= Math.min(needle.length, 400); off += Math.max(10, k >> 1)) {
        const piece = fromEnd ? needle.slice(needle.length - off - k, needle.length - off) : needle.slice(off, off + k);
        const at = hay.indexOf(piece);
        if (at >= 0) return fromEnd ? [at + k + off, off] : [at - off, off];
      }
    }
    return null;
  };
  const head = anchor(false);
  const tail = anchor(true);
  if (head && tail && tail[0] > head[0]) return [Math.max(0, head[0]), Math.min(hay.length, tail[0])];
  if (head) return [Math.max(0, head[0]), Math.min(hay.length, head[0] + needle.length)];
  if (tail) return [Math.max(0, tail[0] - needle.length), Math.min(hay.length, tail[0])];
  return null;
}

/**
 * Pentru o listă de bucăți de text (elementele stratului de text pdf.js),
 * întoarce pentru fiecare bucată intervalul [start, end) din string-ul ei original care trebuie marcat.
 */
export function highlightItems(items: string[], fragment: string): Map<number, [number, number]> {
  const out = new Map<number, [number, number]>();
  const norm = items.map(normalize);
  const starts: number[] = [];
  let hay = "";
  for (const n of norm) { starts.push(hay.length); hay += n.text; }
  const range = locate(hay, normalize(fragment).text);
  if (!range) return out;
  const [s, e] = range;
  norm.forEach((n, i) => {
    const a = starts[i], b = a + n.text.length;
    if (b <= s || a >= e || !n.text.length) return;
    const ls = Math.max(s, a) - a, le = Math.min(e, b) - a;
    out.set(i, [n.map[ls], n.map[le - 1] + 1]);
  });
  return out;
}

/** Pentru text simplu: intervalul [start, end) din textul original. */
export function highlightText(text: string, fragment: string): [number, number] | null {
  fragment = fragment.replace(/^\[[^\]\n]*\]\n/, "");   // linia de context „[Secțiune › …]” nu apare în document
  const n = normalize(text);
  const r = locate(n.text, normalize(fragment).text);
  return r ? [n.map[r[0]], n.map[r[1] - 1] + 1] : null;
}

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
