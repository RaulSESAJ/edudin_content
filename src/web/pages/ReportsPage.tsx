import { useEffect, useState } from "react";
import { AppLayout } from "../components/AppLayout";
import { api, KIND_LABEL, type ContentReport } from "../api";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function ReportsPage() {
  const [report, setReport] = useState<ContentReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .report()
      .then(setReport)
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Error al cargar"),
      );
  }, []);

  const totalBytes =
    report?.storage.reduce((sum, s) => sum + s.bytes, 0) ?? 0;

  return (
    <AppLayout title="Reportes de contenido">
      {error && <p className="text-[var(--danger)]">{error}</p>}

      {!report ? (
        <p className="text-[var(--txt-muted)]">Cargando…</p>
      ) : (
        <div className="max-w-4xl space-y-6">
          <section className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Ítems" value={report.catalog.total} />
            <Stat label="Publicados" value={report.catalog.published} />
            <Stat label="Borradores" value={report.catalog.draft} />
            <Stat label="Archivados" value={report.catalog.archived} />
          </section>

          <section className="card p-5">
            <h2 className="mb-3 text-sm font-semibold text-[var(--txt-primary)]">
              Contenido por tipo
            </h2>
            {report.byKind.length === 0 ? (
              <p className="text-sm text-[var(--txt-muted)]">Sin datos.</p>
            ) : (
              <ul className="space-y-2">
                {report.byKind.map((k) => (
                  <li
                    key={k.kind}
                    className="flex items-center justify-between text-sm"
                  >
                    <span className="text-[var(--txt-secondary)]">
                      {KIND_LABEL[k.kind] ?? k.kind}
                    </span>
                    <span className="font-semibold text-[var(--txt-primary)]">
                      {k.total}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card p-5">
            <h2 className="mb-3 text-sm font-semibold text-[var(--txt-primary)]">
              Aportación por usuario
            </h2>
            <table className="w-full text-sm">
              <thead className="text-left text-[var(--txt-muted)]">
                <tr>
                  <th className="py-1 font-medium">Usuario</th>
                  <th className="py-1 font-medium">Correo</th>
                  <th className="py-1 font-medium">Rol</th>
                  <th className="py-1 text-right font-medium">Ítems</th>
                </tr>
              </thead>
              <tbody>
                {report.byCreator.map((c) => (
                  <tr key={c.userId} className="border-t border-[var(--border-card)]">
                    <td className="py-2 text-[var(--txt-primary)]">
                      {c.displayName}
                    </td>
                    <td className="py-2 text-[var(--txt-secondary)]">{c.email}</td>
                    <td className="py-2 text-[var(--txt-muted)]">
                      {c.role === "admin" ? "Administrador" : "Creador"}
                    </td>
                    <td className="py-2 text-right font-semibold text-[var(--txt-primary)]">
                      {c.items}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="card p-5">
            <h2 className="mb-3 text-sm font-semibold text-[var(--txt-primary)]">
              Almacenamiento
            </h2>
            <ul className="space-y-2 text-sm">
              {report.storage.map((s) => (
                <li
                  key={s.origin}
                  className="flex items-center justify-between"
                >
                  <span className="text-[var(--txt-secondary)]">
                    {s.origin === "uploaded"
                      ? "Subido a este servidor"
                      : "Referencias externas"}
                  </span>
                  <span className="text-[var(--txt-muted)]">
                    {s.files} archivo(s) · {formatBytes(s.bytes)}
                  </span>
                </li>
              ))}
              <li className="flex items-center justify-between border-t border-[var(--border-card)] pt-2 font-semibold">
                <span className="text-[var(--txt-primary)]">Total</span>
                <span className="text-[var(--txt-primary)]">
                  {formatBytes(totalBytes)}
                </span>
              </li>
            </ul>
          </section>
        </div>
      )}
    </AppLayout>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="card p-4">
      <div className="text-2xl font-bold text-[var(--txt-primary)]">{value}</div>
      <div className="text-xs text-[var(--txt-muted)]">{label}</div>
    </div>
  );
}
