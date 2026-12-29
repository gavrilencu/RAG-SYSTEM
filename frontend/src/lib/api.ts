// Client pentru API-ul FastAPI.
// "/" = aceeași adresă cu aplicația (în spatele reverse proxy-ului HTTPS); gol = același host, portul NEXT_PUBLIC_API_PORT (implicit 8000).
const API_PORT = process.env.NEXT_PUBLIC_API_PORT || "8000";
export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL === "/" ? "" :
  process.env.NEXT_PUBLIC_API_URL ||
  (typeof window !== "undefined" ? `${window.location.protocol}//${window.location.hostname}:${API_PORT}` : `http://localhost:${API_PORT}`);

const TOKEN_KEY = "rag_admin_token";
export const getToken = () => (typeof window !== "undefined" ? localStorage.getItem(TOKEN_KEY) : null);
export const setToken = (t: string | null) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(init.json);
  }
  let res: Response;
  try {
    res = await fetch(API_BASE + path, { ...init, headers, body });
  } catch {
    throw new ApiError(0, "Serverul API nu răspunde. Pornește backend-ul (python backend/main.py).");
  }
  if (res.status === 401 && !path.startsWith("/api/auth/login")) goToLogin();
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const j = await res.json();
      msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail);
    } catch {}
    throw new ApiError(res.status, msg);
  }
  return res.json() as Promise<T>;
}

/** Sesiune expirată / acces retras -> pagina de autentificare, cu revenire la pagina curentă. */
export function goToLogin() {
  setToken(null);
  if (typeof window === "undefined" || location.pathname.startsWith("/login")) return;
  location.assign(`/login?next=${encodeURIComponent(location.pathname)}`);
}

/** URL către fișierul original, cu token (pentru vizualizatorul PDF și deschiderea în tab nou). */
export function fileUrl(name: string) {
  const t = getToken();
  return `${API_BASE}/api/files/${encodeURIComponent(name)}${t ? `?token=${encodeURIComponent(t)}` : ""}`;
}

/** Citește un răspuns NDJSON în flux și apelează onEvent pentru fiecare linie. */
export async function streamNdjson<E>(
  path: string,
  payload: unknown,
  onEvent: (e: E) => void,
  signal?: AbortSignal,
) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(API_BASE + path, { method: "POST", headers, body: JSON.stringify(payload), signal });
  if (res.status === 401) { goToLogin(); throw new ApiError(401, "Sesiunea a expirat"); }
  if (!res.ok || !res.body) throw new ApiError(res.status, `Eroare server (${res.status})`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const l of lines) if (l.trim()) onEvent(JSON.parse(l));
  }
}

// ---------- tipuri ----------
export type GroupRef = { dn: string; name: string };
export type SyncStatus = { state: "idle" | "syncing" | "ok" | "error"; progress?: string; last_sync?: number; last_attempt?: number; duration_s?: number;
  added?: number; updated?: number; removed?: number; unchanged?: number; last_error?: string | null; warning?: string | null; objects: number };
export type SourceType = "s3" | "smb" | "folder" | "sharepoint";
export type S3Source = {
  id?: string; type: SourceType; name: string; enabled: boolean; sync_minutes: number; max_file_mb: number; space_id: string;
  secret_key?: string; has_secret?: boolean; status?: SyncStatus; location?: string;
  // S3
  provider: "aws" | "minio" | "other"; endpoint_url: string; region: string; bucket: string; prefix: string;
  access_key: string; path_style: boolean; verify_tls: boolean;
  // SMB / folder
  server: string; share: string; path: string; username: string; domain: string; port: number;
  // SharePoint
  tenant_id: string; client_id: string; site_url: string; library: string;
};
/** Numele afișat al unui document (pentru bibliotecă și surse externe: numele fișierului, fără prefix). */
export const docName = (id: string) => (/^(src|s3|lib):/.test(id) ? id.slice(id.lastIndexOf("/") + 1) : id);
export type Identity = { sub: string; username: string; name: string; email: string; role: "admin" | "user"; groups: GroupRef[]; source: "local" | "ldap" };
export type Session = { auth_mode: "public" | "ldap"; ldap_enabled: boolean; user: Identity | null; sso_enabled?: boolean; library_staff?: boolean };
export type AccessPolicy = { auth_mode: "public" | "ldap"; admin_groups: GroupRef[]; user_groups: GroupRef[]; documents: Record<string, GroupRef[]> };
export type LdapConfig = {
  enabled: boolean; preset: "ad" | "openldap"; server_url: string; start_tls: boolean; verify_cert: boolean;
  bind_dn: string; bind_password?: string; has_password?: boolean; base_dn: string; user_filter: string; user_search_filter: string;
  username_attr: string; display_attr: string; email_attr: string; group_filter: string; group_name_attr: string;
  member_attr: string; nested_groups: boolean; timeout: number;
};
export type LdapUser = { dn: string; username: string; name: string; email: string; groups?: GroupRef[] };
export type LdapGroup = GroupRef & { description?: string; members?: number };
export type KnownUser = LdapUser & { groups: GroupRef[]; role: "admin" | "user" | null; last_login: number; logins: number };
export type Source = {
  text: string; source: string; page: number | null; score: number;
  kind?: "text" | "table"; boxes?: number[][]; pw?: number | null; ph?: number | null;   // coordonate pentru marcaj
  ocr?: boolean;                                                                            // text recunoscut prin OCR
  n?: number;                                                                               // numărul citării [n] din răspuns
};
export type ChatEvent =
  | { type: "meta"; model: string; think: boolean; sources: Source[]; retrieval_ms: number; query?: string | null }
  | { type: "queue"; position: number }
  | { type: "thinking"; t: string }
  | { type: "token"; t: string }
  | { type: "done"; retrieval_ms: number; first_token_ms: number; total_ms: number; thinking_ms?: number | null; tokens?: number; tokens_per_sec?: number; suggestions_pending?: boolean }
  | { type: "suggestions"; items: string[] }
  | { type: "replace"; t: string }
  | { type: "error"; message: string };

export type Health = {
  ollama: boolean; loaded: { name: string; vram: number }[]; chunks: number;
  indexing: boolean; chat_model: string; embed_model: string;
};
export type PublicConfig = { chat_model: string; think: boolean; documents: number };

export type Settings = {
  chat_model: string; embed_model: string;
  temperature: number; num_ctx: number; max_tokens: number; top_k: number; min_score: number;
  chunk_size: number; chunk_overlap: number; history_turns: number; think: boolean;
  hybrid_search: boolean; rerank: boolean; rewrite_followups: boolean; date_awareness: boolean; suggest_followups: boolean; translate_answers: boolean;
  ocr_enabled: boolean; rerank_mode: "off" | "gpu" | "llm"; gpu_worker_url: string; llm_hosts: string[]; llm_servers: LlmServer[]; llm_parallel: number;
  system_prompt: string; rules: string[]; collection: string;
};
export type ModelInfo = {
  name: string; size: number; modified: string | null; family: string | null; parameters: string | null;
  quantization: string | null; kind: "chat" | "embedding"; capabilities: string[];
  loaded: boolean; vram: number; context: number | null;
};
export type DocInfo = {
  name: string; type: string; size: number; modified: number; chunks: number; pages: number;
  state: "ready" | "queued" | "indexing" | "error" | "pending"; progress: number; error?: string; access?: GroupRef[];
  display: string; origin: "local" | "library" | SourceType; origin_name: string; path: string; space?: string | null;
};

// ---------- Bibliotecă ----------
export type SpaceRole = "reader" | "uploader" | "validator" | "admin";
export type Space = {
  id: string; name: string; description: string; readers: GroupRef[]; uploaders: GroupRef[]; validators: GroupRef[];
  require_approval: boolean; roles?: SpaceRole[]; documents?: number;
};
export type VersionStatus = "pending" | "scheduled" | "approved" | "rejected" | "superseded" | "withdrawn";
export type LibVersion = {
  id: string; doc_id: string; number: number; filename: string; size: number; status: VersionStatus; index_id: string;
  uploaded_by: string; uploaded_by_name: string; uploaded_at: number; note: string;
  reviewed_by: string | null; reviewed_by_name: string | null; reviewed_at: number | null; review_comment: string;
  valid_from: string | null; valid_until: string | null;
};
export type LibDocState = "active" | "expired" | VersionStatus | "empty";
export type LibDoc = {
  id: string; title: string; space_id: string; space_name: string; extra_spaces: { id: string; name: string }[]; state: LibDocState;
  current: LibVersion | null; pending: LibVersion | null; latest: LibVersion | null; versions: number;
  created_by: string; created_at: number; can_validate: boolean; can_upload: boolean;
};
export type LibEvent = { id: number; ts: number; user: string; user_name: string; action: string; version_id: string | null; detail: string };
export type LibDocDetail = LibDoc & { all_versions: LibVersion[]; events: LibEvent[] };
export type LibCounts = { pending: number; mine_pending: number };
export type LibraryMe = { staff: boolean; admin: boolean; spaces: Space[]; counts: LibCounts };
export type QueryLog = {
  ts: number; q: string; model: string; answer: string; sources: string[];
  retrieval_ms: number; first_token_ms: number; total_ms: number; tokens?: number; tokens_per_sec?: number;
};
export type Stats = {
  queries_total: number; queries_today: number; avg_first_token_ms: number; avg_total_ms: number;
  avg_retrieval_ms: number; avg_tokens_per_sec: number; documents: number; chunks: number; storage_bytes: number;
  per_day: { day: string; count: number }[]; top_sources: [string, number][]; models_used: [string, number][];
  recent: QueryLog[];
};

export type GpuSample = { name: string; util: number; mem_used: number; mem_total: number; temp: number; power_w: number } | null;
export type Sample = { ts: number; gpu: GpuSample; cpu: number; ram: number; disk_free: number; disk_total: number };
export type Pct = { p50: number | null; p95: number | null };
export type Monitoring = {
  now: Sample; samples: Sample[];
  chat: { count: number; series: { ts: number; count: number; p50: number | null; p95: number | null }[]; first_token: Pct; total: Pct; retrieval: Pct };
  endpoints: { route: string; count: number; p50: number | null; p95: number | null; errors: number }[];
  requests: { total: number; errors_5xx: number; errors_4xx: number };
  errors: { ts: number; source: string; message: string; detail: string }[];
  models: { name: string; vram: number }[]; ollama: boolean;
  indexing_errors: { name: string; error: string }[];
  sources: (SyncStatus & { name: string; type: string })[];
  llm_hosts: LlmHost[]; queue: number; gpu_worker: GpuWorker | null;
};
export type GpuWorker = {
  url: string; ok: boolean; error?: string; cuda?: boolean; gpu?: string | null; vram_used?: number | null; vram_total?: number | null;
  rerank_loaded?: boolean; ocr_loaded?: boolean; requests?: { rerank: number; ocr: number }; avg_ms?: { rerank: number | null; ocr: number | null };
  rerank_ms?: number;
};
export type LlmServer = { url: string; name: string; chat: boolean; embed: boolean; chat_model: string; parallel: number; think: boolean };
export type LlmCheck = { ok: boolean; error?: string; url: string; models: { name: string; size: number; parameters: string | null; thinking: boolean; kind: "chat" | "embedding" }[] };
export type LlmHost = {
  url: string; name: string; chat: boolean; embed: boolean; chat_model: string; chat_model_override: string; parallel: number;
  reachable: boolean; up: boolean; version: string | null; active: number; capacity: number; served: number; errors: number;
  last_error: string; avg_ms: number | null; has_chat_model: boolean; has_embed_model: boolean;
  models: string[]; loaded: { name: string; vram: number; size: number }[]; vram_used: number;
};

// ---------- utilitare ----------
export const fmtBytes = (b: number) =>
  b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`;
export const fmtMs = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`);
export const fmtTime = (ts: number) =>
  new Date(ts * 1000).toLocaleString("ro-RO", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
