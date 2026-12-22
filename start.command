#!/bin/bash
# ============================================================
#  Knowledge Assistant — pornire pe macOS
#  Dublu-click în Finder sau, din Terminal:  ./start.command
#  Oprire: Ctrl+C în această fereastră (oprește backend-ul și frontend-ul).
# ============================================================
set -u
cd "$(dirname "$0")" || exit 1
ROOT="$(pwd)"
LOGS="$ROOT/logs"
mkdir -p "$LOGS"
BACKEND_PORT=8000
FRONTEND_PORT=3000

bold() { printf "\033[1m%s\033[0m\n" "$1"; }
ok()   { printf "  \033[32m✔\033[0m %s\n" "$1"; }
fail() { printf "  \033[31m✘ %s\033[0m\n" "$1"; echo; read -r -p "Apasă Enter pentru a închide…" _; exit 1; }

bold "Knowledge Assistant — pornire"

# ---------- 1) cerințe ----------
PY=""
for c in python3.13 python3.12 python3; do
  if command -v "$c" >/dev/null 2>&1 && "$c" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 12) else 1)' 2>/dev/null; then
    PY="$(command -v "$c")"; break
  fi
done
[ -n "$PY" ] || fail "Python 3.12+ lipsește. Instalează cu:  brew install python@3.12"
ok "Python: $("$PY" --version)"
command -v node >/dev/null 2>&1 || fail "Node.js lipsește. Instalează cu:  brew install node"
ok "Node.js: $(node --version)"
command -v ollama >/dev/null 2>&1 || fail "Ollama lipsește. Instalează de pe https://ollama.com/download sau:  brew install ollama"
ok "Ollama: $(ollama --version 2>/dev/null | head -1)"

for p in $BACKEND_PORT $FRONTEND_PORT; do
  if lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1; then
    fail "Portul $p este deja folosit (aplicația rulează deja?). Oprește procesul:  lsof -nP -iTCP:$p -sTCP:LISTEN"
  fi
done

# ---------- 2) Ollama + modele ----------
if ! curl -s -m 2 http://localhost:11434/api/tags >/dev/null; then
  echo "  … pornesc Ollama"
  (open -a Ollama 2>/dev/null || nohup ollama serve >"$LOGS/ollama.log" 2>&1 &)
  for _ in $(seq 1 30); do curl -s -m 2 http://localhost:11434/api/tags >/dev/null && break; sleep 1; done
  curl -s -m 2 http://localhost:11434/api/tags >/dev/null || fail "Ollama nu pornește. Vezi $LOGS/ollama.log"
fi
ok "Ollama rulează"
# modelele din setări (sau cele implicite la prima pornire)
MODELS=$("$PY" - <<'EOF'
import json, pathlib
p = pathlib.Path("data/settings.json")
s = json.loads(p.read_text("utf-8")) if p.exists() else {}
print(s.get("chat_model", "qwen3.5:4b"), s.get("embed_model", "bge-m3"))
EOF
)
for m in $MODELS; do
  if ! ollama list 2>/dev/null | awk 'NR>1{print $1}' | grep -qx -e "$m" -e "$m:latest"; then
    echo "  … descarc modelul $m (o singură dată, poate dura câteva minute)"
    ollama pull "$m" || fail "Nu s-a putut descărca modelul $m"
  fi
done
ok "Modele: $MODELS"

# ---------- 3) backend (Python) ----------
VENV="$ROOT/backend/.venv"
if [ ! -x "$VENV/bin/python" ]; then
  bold "Prima rulare: instalez dependențele backend-ului (câteva minute)…"
  "$PY" -m venv "$VENV" || fail "Nu s-a putut crea mediul virtual Python"
  "$VENV/bin/python" -m pip install -q --upgrade pip
  # PyTorch standard (pe Mac nu există CUDA: reranker-ul GPU se dezactivează automat, OCR-ul rulează pe procesor)
  "$VENV/bin/python" -m pip install -q torch torchvision || fail "Instalarea PyTorch a eșuat"
  # Kerberos (login automat Windows) e pentru serverul Linux — pe Mac pyspnego fără extensia GSSAPI
  sed 's/^pyspnego\[kerberos\]$/pyspnego/' backend/requirements.txt > "$LOGS/requirements-mac.txt"
  "$VENV/bin/python" -m pip install -q -r "$LOGS/requirements-mac.txt" || fail "Instalarea dependențelor a eșuat (vezi mesajele de mai sus)"
fi
ok "Backend pregătit"

# ---------- 4) frontend (Next.js) ----------
cd "$ROOT/frontend" || exit 1
if [ ! -d node_modules ]; then
  bold "Prima rulare: instalez dependențele frontend-ului…"
  npm install --no-audit --no-fund || fail "npm install a eșuat"
fi
# reconstruiește doar dacă lipsește build-ul sau s-au modificat sursele
if [ ! -f .next/BUILD_ID ] || [ -n "$(find src next.config.ts package.json -newer .next/BUILD_ID -print -quit 2>/dev/null)" ]; then
  bold "Construiesc interfața…"
  npm run build >"$LOGS/frontend-build.log" 2>&1 || fail "Build-ul frontend a eșuat. Vezi $LOGS/frontend-build.log"
fi
ok "Frontend pregătit"
cd "$ROOT" || exit 1

# ---------- 5) pornire ----------
cleanup() {
  echo; bold "Opresc aplicația…"
  [ -n "${BACK_PID:-}" ] && kill "$BACK_PID" 2>/dev/null
  [ -n "${FRONT_PID:-}" ] && kill "$FRONT_PID" 2>/dev/null
  wait 2>/dev/null
  ok "Oprită."
  exit 0
}
trap cleanup INT TERM

(cd backend && exec "$VENV/bin/python" main.py) >"$LOGS/backend.log" 2>&1 &
BACK_PID=$!
(cd frontend && exec npx next start -p $FRONTEND_PORT) >"$LOGS/frontend.log" 2>&1 &
FRONT_PID=$!

echo "  … aștept pornirea serviciilor"
for _ in $(seq 1 90); do
  kill -0 "$BACK_PID" 2>/dev/null || { tail -20 "$LOGS/backend.log"; fail "Backend-ul s-a oprit. Vezi $LOGS/backend.log"; }
  curl -s -m 2 "http://localhost:$BACKEND_PORT/api/health" >/dev/null && \
    curl -s -m 2 -o /dev/null "http://localhost:$FRONTEND_PORT" && break
  sleep 1
done
curl -s -m 2 "http://localhost:$BACKEND_PORT/api/health" >/dev/null || fail "Backend-ul nu răspunde. Vezi $LOGS/backend.log"

echo
bold "Aplicația rulează"
echo "  Asistent:      http://localhost:$FRONTEND_PORT"
echo "  Administrare:  http://localhost:$FRONTEND_PORT/admin"
echo "  API:           http://localhost:$BACKEND_PORT/docs"
echo "  Jurnale:       $LOGS"
echo
echo "  Ctrl+C pentru oprire."
open "http://localhost:$FRONTEND_PORT" 2>/dev/null

wait
