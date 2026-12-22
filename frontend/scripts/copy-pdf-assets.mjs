// Copiază worker-ul pdf.js + fonturi/cmaps în public/pdfjs (funcționare offline, fără CDN).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const src = path.dirname(require.resolve("pdfjs-dist/package.json", { paths: [require.resolve("react-pdf")] }));
const out = path.join(process.cwd(), "public", "pdfjs");
fs.mkdirSync(out, { recursive: true });
fs.copyFileSync(path.join(src, "build", "pdf.worker.min.mjs"), path.join(out, "pdf.worker.min.mjs"));
for (const dir of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
  const d = path.join(src, dir);
  if (fs.existsSync(d)) fs.cpSync(d, path.join(out, dir), { recursive: true });
}
console.log("pdf.js assets ->", out);
