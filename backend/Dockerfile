# ============================================================
#  Knowledge Assistant — backend (FastAPI + RAG)
#  GPU: PyTorch CUDA (reranker + OCR). Necesită NVIDIA Container Toolkit pe host.
#  Fără GPU: rulează și pe CPU (reranker-ul și OCR-ul vor fi lente) —
#            build cu:  --build-arg TORCH_INDEX=https://download.pytorch.org/whl/cpu
# ============================================================
FROM python:3.12-slim

ARG TORCH_INDEX=https://download.pytorch.org/whl/cu130

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    RAG_DATA_DIR=/data \
    RAG_PORT=8000 \
    HF_HOME=/models/huggingface \
    EASYOCR_MODULE_PATH=/models/easyocr \
    OLLAMA_HOST=http://ollama:11434

# biblioteci de sistem pentru OpenCV (EasyOCR), PDF și Kerberos (GSSAPI, pentru login automat cu contul Windows)
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        libgl1 libglib2.0-0 libgomp1 curl ca-certificates libkrb5-dev krb5-user gcc \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 1) PyTorch (strat separat: mare, se schimbă rar -> cache Docker)
RUN pip install torch torchvision --index-url ${TORCH_INDEX}

# 2) dependențele aplicației
COPY requirements.txt .
RUN pip install -r requirements.txt \
    && apt-get purge -y gcc && apt-get autoremove -y --purge && rm -rf /var/lib/apt/lists/*

# 3) codul
COPY *.py eval_questions.json ./

# utilizator fără privilegii
RUN useradd --create-home --uid 10001 rag \
    && mkdir -p /data /models/huggingface /models/easyocr \
    && chown -R rag:rag /app /data /models
USER rag

VOLUME ["/data", "/models"]
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD curl -fs http://localhost:8000/api/health || exit 1

CMD ["python", "main.py"]
