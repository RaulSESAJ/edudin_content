/**
 * Cliente HTTP de la frontpage del servidor de contenidos.
 * Habla con la API Nest propia (proxy Vite: /api -> localhost:3002).
 */

const TOKEN_KEY = "edudin_content.token";
const USER_KEY = "edudin_content.user";

export type Role = "admin" | "creator";

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function getUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw || raw === "undefined" || raw === "null") return null;
    return JSON.parse(raw) as AuthUser;
  } catch {
    return null;
  }
}

export function setSession(token: string, user: AuthUser) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  auth = true,
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string> | undefined),
  };
  if (auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`/api${path}`, { ...init, headers });
  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }

  if (res.status === 401) {
    clearSession();
    if (window.location.pathname !== "/login") {
      window.location.href = "/login";
    }
  }

  if (!res.ok) {
    const b = body as { message?: string | string[] } | null;
    const msg = Array.isArray(b?.message)
      ? b.message.join(", ")
      : (b?.message ?? `HTTP ${res.status}`);
    throw new ApiError(res.status, String(msg));
  }
  return body as T;
}

/* ---------------- Tipos ---------------- */

export type ActivityKind =
  | "video"
  | "game"
  | "quiz"
  | "reading"
  | "family"
  | "group"
  | "teacher_task";

export type CatalogStatus = "draft" | "published" | "archived";

export interface CatalogItem {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  kind: ActivityKind;
  status: CatalogStatus;
  durationMinutes: number | null;
  coverUrl: string | null;
  createdBy: string;
  creatorName: string | null;
  createdAt: string;
}

export interface AdminUserRow {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface ContentReport {
  catalog: { total: number; published: number; draft: number; archived: number };
  byKind: Array<{ kind: string; total: number }>;
  byCreator: Array<{
    userId: string;
    displayName: string;
    email: string;
    role: Role;
    items: number;
  }>;
  storage: Array<{ origin: string; files: number; bytes: number }>;
}

export interface UploadedAsset {
  id: string;
  kind: string;
  origin: string;
  mime: string | null;
  sizeBytes: number | null;
  url: string;
}

export const KIND_LABEL: Record<string, string> = {
  video: "Video",
  game: "Juego",
  quiz: "Cuestionario",
  reading: "Lectura",
  family: "Familia",
  group: "Grupal",
  teacher_task: "Tarea docente",
};

/* ---------------- API ---------------- */

export const api = {
  login(email: string, password: string) {
    return request<{ accessToken: string; user: AuthUser }>(
      "/auth/login",
      { method: "POST", body: JSON.stringify({ email, password }) },
      false,
    );
  },

  me() {
    return request<AuthUser>("/auth/me");
  },

  /* --- Catálogo --- */
  listCatalog(params?: { kind?: string; status?: string }) {
    const p = new URLSearchParams();
    if (params?.kind) p.set("kind", params.kind);
    if (params?.status) p.set("status", params.status);
    const qs = p.toString();
    return request<CatalogItem[]>(`/catalog/admin${qs ? `?${qs}` : ""}`);
  },

  createCatalogItem(input: {
    slug: string;
    title: string;
    description?: string;
    kind: ActivityKind;
    durationMinutes?: number;
    coverAssetId: string;
    resourceIds: string[];
    status?: CatalogStatus;
  }) {
    return request<CatalogItem>("/catalog", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateCatalogItem(
    id: string,
    input: Partial<{
      title: string;
      description: string;
      kind: ActivityKind;
      durationMinutes: number;
      coverAssetId: string;
      resourceIds: string[];
      status: CatalogStatus;
    }>,
  ) {
    return request<CatalogItem>(`/catalog/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  deleteCatalogItem(id: string) {
    return request<void>(`/catalog/${id}`, { method: "DELETE" });
  },

  manifest(id: string) {
    return request<unknown>(`/catalog/${id}/manifest`);
  },

  /* --- Media --- */
  async upload(file: File): Promise<UploadedAsset> {
    const token = getToken();
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch("/api/media/upload", {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: fd,
    });
    const text = await res.text();
    const body = text ? JSON.parse(text) : null;
    if (!res.ok) {
      throw new ApiError(
        res.status,
        String(body?.message ?? `HTTP ${res.status}`),
      );
    }
    return body as UploadedAsset;
  },

  registerExternal(url: string, kind: string, label?: string) {
    return request<{ id: string; kind: string; origin: string; url: string }>(
      "/media/external",
      { method: "POST", body: JSON.stringify({ url, kind, label }) },
    );
  },

  /* --- Usuarios --- */
  listUsers() {
    return request<AdminUserRow[]>("/users");
  },

  createUser(input: {
    email: string;
    password: string;
    displayName: string;
    role: Role;
  }) {
    return request<AdminUserRow>("/users", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateUser(
    id: string,
    input: Partial<{
      displayName: string;
      role: Role;
      isActive: boolean;
      password: string;
    }>,
  ) {
    return request<AdminUserRow>(`/users/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  deleteUser(id: string) {
    return request<void>(`/users/${id}`, { method: "DELETE" });
  },

  /* --- Reportes --- */
  report() {
    return request<ContentReport>("/reports/content");
  },
};
