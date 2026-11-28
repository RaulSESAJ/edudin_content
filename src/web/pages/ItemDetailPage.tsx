import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { AppLayout } from "../components/AppLayout";
import { StatusPill } from "../components/StatusPill";
import { useAuth } from "../AuthContext";
import { api, KIND_LABEL, type CatalogItem, type CatalogStatus } from "../api";

export function ItemDetailPage() {
  const { id } = useParams<{ id: string }>();
  const nav = useNavigate();
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";

  const [item, setItem] = useState<CatalogItem | null>(null);
  const [manifest, setManifest] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const all = await api.listCatalog();
      const found = all.find((x) => x.id === id) ?? null;
      if (!found) {
        setError("Ítem no encontrado o sin acceso");
      }
      setItem(found);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al cargar");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function changeStatus(status: CatalogStatus) {
    if (!id) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.updateCatalogItem(id, { status });
      setItem((prev) => (prev ? { ...prev, status: updated.status } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al actualizar");
    } finally {
      setBusy(false);
    }
  }

  async function viewManifest() {
    if (!id) return;
    try {
      const m = await api.manifest(id);
      setManifest(JSON.stringify(m, null, 2));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al obtener manifest");
    }
  }

  async function remove() {
    if (!id) return;
    if (!confirm("¿Eliminar este ítem del catálogo?")) return;
    setBusy(true);
    try {
      await api.deleteCatalogItem(id);
      nav("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al eliminar");
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <AppLayout title="Cargando…">
        <p className="text-[var(--txt-muted)]">Un momento…</p>
      </AppLayout>
    );
  }

  if (error || !item) {
    return (
      <AppLayout
        title="No disponible"
        action={
          <button className="btn-ghost" onClick={() => nav("/")}>
            ← Volver
          </button>
        }
      >
        <p className="text-[var(--danger)]">{error ?? "Ítem no encontrado"}</p>
      </AppLayout>
    );
  }

  return (
    <AppLayout
      title={item.title}
      action={
        <button className="btn-ghost" onClick={() => nav("/")}>
          ← Volver
        </button>
      }
    >
      <div className="max-w-3xl space-y-6">
        <div className="card overflow-hidden">
          <div className="h-56 w-full bg-[var(--card-hover)]">
            {item.coverUrl ? (
              <img
                src={item.coverUrl}
                alt={item.title}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full items-center justify-center text-5xl opacity-50">
                🖼️
              </div>
            )}
          </div>
          <div className="p-5 space-y-3">
            <div className="flex items-center gap-3">
              <StatusPill status={item.status} />
              <span className="text-sm text-[var(--txt-muted)]">
                {KIND_LABEL[item.kind] ?? item.kind}
                {item.durationMinutes != null
                  ? ` · ${item.durationMinutes} min`
                  : ""}
              </span>
            </div>
            {item.description && (
              <p className="text-[var(--txt-secondary)]">{item.description}</p>
            )}
            <div className="text-xs text-[var(--txt-muted)]">
              Slug: {item.slug}
              {item.creatorName ? ` · Creado por ${item.creatorName}` : ""}
            </div>
          </div>
        </div>

        {isAdmin && (
          <div className="card p-5">
            <div className="mb-3 text-sm font-semibold text-[var(--txt-primary)]">
              Publicación
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                className="btn-primary"
                disabled={busy || item.status === "published"}
                onClick={() => void changeStatus("published")}
              >
                Publicar
              </button>
              <button
                className="btn-ghost"
                disabled={busy || item.status === "draft"}
                onClick={() => void changeStatus("draft")}
              >
                Volver a borrador
              </button>
              <button
                className="btn-ghost"
                disabled={busy || item.status === "archived"}
                onClick={() => void changeStatus("archived")}
              >
                Archivar
              </button>
            </div>
          </div>
        )}

        <div className="card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-sm font-semibold text-[var(--txt-primary)]">
              Manifest (contrato LMS)
            </div>
            <div className="flex gap-2">
              <button className="btn-ghost text-sm" onClick={() => void viewManifest()}>
                Ver JSON
              </button>
              <button className="btn-ghost text-sm" onClick={() => void remove()}>
                Eliminar
              </button>
            </div>
          </div>
          {manifest && (
            <pre className="max-h-80 overflow-auto rounded-lg bg-[var(--app)] p-3 text-xs text-[var(--txt-secondary)]">
              {manifest}
            </pre>
          )}
        </div>

        {error && <p className="text-sm text-[var(--danger)]">{error}</p>}
      </div>
    </AppLayout>
  );
}
