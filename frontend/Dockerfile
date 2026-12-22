# ============================================================
#  Knowledge Assistant — frontend (Next.js, build „standalone”)
# ============================================================
# Adresa API-ului văzută din browser. Gol = același host, portul 8000 (implicit).
# Pentru un reverse proxy / domeniu: --build-arg NEXT_PUBLIC_API_URL=https://rag.companie.local
ARG NEXT_PUBLIC_API_URL=""

# ---------- dependențe ----------
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts ./scripts
# postinstall copiază worker-ul pdf.js + fonturile în public/pdfjs
RUN mkdir -p public && npm ci

# ---------- build ----------
FROM node:22-alpine AS build
ARG NEXT_PUBLIC_API_URL
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_OUTPUT=standalone \
    NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL}
COPY --from=deps /app/node_modules ./node_modules
COPY . .
COPY --from=deps /app/public/pdfjs ./public/pdfjs
RUN npm run build

# ---------- rulare ----------
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
RUN addgroup -S -g 10001 rag && adduser -S -u 10001 -G rag rag
COPY --from=build --chown=rag:rag /app/.next/standalone ./
COPY --from=build --chown=rag:rag /app/.next/static ./.next/static
COPY --from=build --chown=rag:rag /app/public ./public
USER rag
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD wget -qO- http://127.0.0.1:3000/ >/dev/null || exit 1
CMD ["node", "server.js"]
