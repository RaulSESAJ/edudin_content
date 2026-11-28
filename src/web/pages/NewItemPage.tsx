import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { AppLayout } from "../components/AppLayout";
import { api, KIND_LABEL, type ActivityKind } from "../api";
import { useUploader } from "./useUploader";
import { slugify } from "../slug";

const KINDS: ActivityKind[] = [
  "video",
  "game",
  "quiz",
  "reading",
  "family",
  "group",
  "teacher_task",
];

export function NewItemPage() {
  const nav = useNavigate();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [kind, setKind] = useState<ActivityKind>("video");
  const [duration, setDuration] = useState(10);
  const [externalUrl, setExternalUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const up = useUploader();
  const error = saveError ?? up.error;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!up.coverAssetId) {
      setSaveError("La portada es obligatoria");
      return;
    }
    setBusy(true);
    setSaveError(null);
    try {
      const item = await api.createCatalogItem({
        slug: `${slugify(title) || "item"}-${Date.now().toString(36)}`,
        title: title.trim(),
        description: description.trim() || undefined,
        kind,
        durationMinutes: duration,
        coverAssetId: up.coverAssetId,
        resourceIds: up.resourceIds,
        status: "draft",
      });
      nav(`/item/${item.id}`);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Error al guardar");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppLayout title="Subir contenido">
      <form onSubmit={onSubmit} className="max-w-3xl space-y-6">
        <section className="card p-5 space-y-4">
          <label className="block">
            <span className="mb-1 block text-sm text-[var(--txt-secondary)]">
              Título
            </span>
            <input
              className="input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              minLength={2}
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-sm text-[var(--txt-secondary)]">
              Descripción
            </span>
            <textarea
              className="input min-h-[80px]"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>

          <div className="flex gap-4">
            <label className="block flex-1">
              <span className="mb-1 block text-sm text-[var(--txt-secondary)]">
                Tipo
              </span>
              <select
                className="input"
                value={kind}
                onChange={(e) => setKind(e.target.value as ActivityKind)}
              >
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k] ?? k}
                  </option>
                ))}
              </select>
            </label>

            <label className="block w-40">
              <span className="mb-1 block text-sm text-[var(--txt-secondary)]">
                Duración (min)
              </span>
              <input
                className="input"
                type="number"
                min={0}
                value={duration}
                onChange={(e) => setDuration(Number(e.target.value))}
              />
            </label>
          </div>
        </section>

        <CoverSection
          preview={up.coverPreview}
          busy={up.coverBusy}
          ready={Boolean(up.coverAssetId)}
          onFile={(f) => void up.uploadCover(f)}
        />

        <section className="card p-5 space-y-3">
          <div className="text-sm font-semibold text-[var(--txt-primary)]">
            Recursos
          </div>

          <label className="btn-ghost inline-block cursor-pointer">
            Subir archivos
            <input
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) void up.uploadResources(e.target.files);
              }}
            />
          </label>

          {up.resourcesBusy && (
            <p className="text-sm text-[var(--txt-muted)]">Subiendo…</p>
          )}

          <div className="flex gap-2">
            <input
              className="input"
              placeholder="O pega una URL externa (Vimeo, PDF…)"
              value={externalUrl}
              onChange={(e) => setExternalUrl(e.target.value)}
            />
            <button
              type="button"
              className="btn-ghost shrink-0"
              onClick={async () => {
                if (!externalUrl.trim()) return;
                try {
                  await up.addExternal(
                    externalUrl.trim(),
                    kind === "video" ? "video" : "link",
                    title || externalUrl,
                  );
                  setExternalUrl("");
                } catch {
                  /* el error ya se muestra */
                }
              }}
            >
              Añadir
            </button>
          </div>

          {up.resourceNames.length > 0 && (
            <ul className="space-y-1 text-sm text-[var(--txt-secondary)]">
              {up.resourceNames.map((name, i) => (
                <li key={`${name}-${i}`} className="truncate">
                  ✓ {name}
                </li>
              ))}
            </ul>
          )}
        </section>

        {error && <p className="text-sm text-[var(--danger)]">{error}</p>}

        <div className="flex gap-3">
          <button className="btn-primary" disabled={busy}>
            {busy ? "Guardando…" : "Guardar borrador"}
          </button>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => nav("/")}
          >
            Cancelar
          </button>
        </div>
      </form>
    </AppLayout>
  );
}

function CoverSection({
  preview,
  busy,
  ready,
  onFile,
}: {
  preview: string | null;
  busy: boolean;
  ready: boolean;
  onFile: (file: File) => void;
}) {
  return (
    <section className="card p-5">
      <div className="mb-2 text-sm font-semibold text-[var(--txt-primary)]">
        Portada <span className="text-[var(--danger)]">*</span>
      </div>
      <label className="flex cursor-pointer items-center gap-4">
        <div className="flex h-28 w-40 items-center justify-center overflow-hidden rounded-lg border border-dashed border-[var(--border-card)] bg-[var(--card-hover)] text-[var(--txt-muted)]">
          {preview ? (
            <img src={preview} alt="portada" className="h-full w-full object-cover" />
          ) : (
            "Elegir imagen"
          )}
        </div>
        <input
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onFile(f);
          }}
        />
        <div className="text-sm text-[var(--txt-muted)]">
          {busy ? "Subiendo…" : ready ? "✓ Portada lista" : "PNG, JPG o WEBP"}
        </div>
      </label>
    </section>
  );
}
