"""Configurare persistentă (data/settings.json), editabilă din panoul Admin."""
import json, threading
from pathlib import Path
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parent.parent
import os
DATA = Path(os.environ.get("RAG_DATA_DIR") or ROOT / "data")   # suprascriere: medii separate (test/producție)
DOCS_DIR = DATA / "docs"
DB_DIR = DATA / "db"
SETTINGS_FILE = DATA / "settings.json"
QUERY_LOG = DATA / "queries.jsonl"
for d in (DATA, DOCS_DIR, DB_DIR):
    d.mkdir(parents=True, exist_ok=True)

DEFAULT_PROMPT = (
    "Ești un asistent enterprise care răspunde STRICT pe baza contextului furnizat.\n"
    "- Răspunde concis și structurat, în limba întrebării.\n"
    "- Citează sursele folosite între paranteze drepte, ex. [1] sau [2].\n"
    "- Dacă informația nu se află în context, spune clar că nu o găsești în documente. Nu inventa."
)


class Settings(BaseModel):
    chat_model: str = "qwen3.5:4b"
    embed_model: str = "bge-m3"
    temperature: float = Field(0.2, ge=0, le=2)
    num_ctx: int = Field(4096, ge=1024, le=131072)
    max_tokens: int = Field(1024, ge=64, le=16384)
    top_k: int = Field(5, ge=1, le=20)
    min_score: float = Field(0.25, ge=0, le=1)
    chunk_size: int = Field(900, ge=200, le=4000)
    chunk_overlap: int = Field(150, ge=0, le=1000)
    history_turns: int = Field(3, ge=0, le=10)
    hybrid_search: bool = True        # vectori + BM25 (termeni exacți)
    rerank: bool = False              # reordonare cu modelul de chat (mai precis, +~1 s)
    rewrite_followups: bool = True    # „Și pentru Premium?” -> întrebare completă înainte de căutare
    date_awareness: bool = True       # marchează tarifele în vigoare / expirate / viitoare
    suggest_followups: bool = True
    ocr_enabled: bool = True          # OCR pentru paginile PDF scanate (fără text)
    rerank_mode: str = "gpu"          # off | gpu (cross-encoder bge-reranker-v2-m3) | llm (experimental)    # „Te-ar mai putea interesa…” după fiecare răspuns
    think: bool = False
    system_prompt: str = DEFAULT_PROMPT
    collection: str = "rag-documents"
    admin_password_hash: str = ""


_lock = threading.Lock()
_settings: Settings | None = None


def get() -> Settings:
    global _settings
    if _settings is None:
        _settings = (Settings.model_validate_json(SETTINGS_FILE.read_text("utf-8"))
                     if SETTINGS_FILE.exists() else Settings())
        save(_settings)
    return _settings


def save(s: Settings):
    global _settings
    with _lock:
        _settings = s
        SETTINGS_FILE.write_text(s.model_dump_json(indent=2), "utf-8")


def public(s: Settings) -> dict:
    return s.model_dump(exclude={"admin_password_hash"})
