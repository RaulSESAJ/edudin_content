import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AppLayout } from "../components/AppLayout";
import { StatusPill } from "../components/StatusPill";
import { useAuth } from "../AuthContext";
import {
  api,
  KIND_LABEL,
  type CatalogItem,
  type CatalogStatus,
} from "../api";

const KINDS = ["", "video", "game", "quiz", "reading", "family", "group"];
const STATUSES: Array<"" | CatalogStatus> = [
  "",
  "draft",
  "published",
  "archived",
];

export function CatalogPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState<"" | CatalogStatus>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.listCatalog({
        kind: kind || undefined,
        status: status || undefined,
      });
      setItems(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al cargar");
    } finally {
      setLoading(false);
    }
  }, [kind, status]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <AppLayout
      title="Catálogo"
      action={
        <Link to="/nuevo" className="btn-primary">
          + Subir contenido
        </Link>
      }
    >
      <div className="mb-4 flex flex-wrap gap-3">
        <select
          className="input max-w-[200px]"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {k ? (KIND_LABEL[k] ?? k) : "Todos los tipos"}
            </option>
          ))}
        </select>

        <select
          className="input max-w-[200px]"
          value={status}
          onChange={(e) => setStatus(e.target.value as "" | CatalogStatus)}
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s === ""
                ? "Todos los estados"
                : s === "draft"
                  ? "Borradores"
                  : s === "published"
                    ? "Publicados"
                    : "Archivados"}
            </option>
          ))}
        </select>

        <span className="ml-auto self-center text-sm text-[var(--txt-muted)]">
          {items.length} {items.length === 1 ? "ítem" : "ítems"}
        </span>
      </div>

      {error && <p className="text-[var(--danger)]">{error}</p>}

      {loading ? (
        <p className="text-[var(--txt-muted)]">Cargando…</p>
      ) : items.length === 0 ? (
        <div className="card p-10 text-center text-[var(--txt-muted)]">
          No hay contenido todavía.{" "}
          <Link to="/nuevo" className="text-[var(--glow)] underline">
            Sube el primero
          </Link>
          .
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {items.map((item) => (
            <Link
              key={item.id}
              to={`/item/${item.id}`}
              className="card overflow-hidden transition hover:-translate-y-1"
            >
              <div className="relative h-40 w-full bg-[var(--card-hover)]">
                {item.coverUrl ? (
                  <img
                    src={item.coverUrl}
                    alt={item.title}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full items-center justify-center text-4xl opacity-60">
                    🖼️
                  </div>
                )}
                <div className="absolute right-2 top-2">
                  <StatusPill status={item.status} />
                </div>
              </div>
              <div className="p-3">
                <div className="truncate font-semibold text-[var(--txt-primary)]">
                  {item.title}
                </div>
                <div className="mt-1 flex items-center justify-between text-xs text-[var(--txt-muted)]">
                  <span>{KIND_LABEL[item.kind] ?? item.kind}</span>
                  {item.durationMinutes != null && (
                    <span>{item.durationMinutes} min</span>
                  )}
                </div>
                {isAdmin && item.creatorName && (
                  <div className="mt-1 truncate text-xs text-[var(--txt-muted)]">
                    por {item.creatorName}
                  </div>
                )}
              </div>
            </Link>
          ))}
        </div>
      )}
    </AppLayout>
  );
}
