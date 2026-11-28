import { useCallback, useEffect, useState } from "react";
import { AppLayout } from "../components/AppLayout";
import { api, type AdminUserRow, type Role } from "../api";

const ROLE_LABEL: Record<Role, string> = {
  admin: "Administrador",
  creator: "Creador",
};

export function UsersPage() {
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("creator");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setUsers(await api.listUsers());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al cargar");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.createUser({ email, password, displayName, role });
      setEmail("");
      setDisplayName("");
      setPassword("");
      setRole("creator");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al crear usuario");
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(u: AdminUserRow) {
    setError(null);
    try {
      await api.updateUser(u.id, { isActive: !u.isActive });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al actualizar");
    }
  }

  async function changeRole(u: AdminUserRow, nextRole: Role) {
    setError(null);
    try {
      await api.updateUser(u.id, { role: nextRole });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al cambiar rol");
    }
  }

  async function remove(u: AdminUserRow) {
    if (!confirm(`¿Eliminar a ${u.displayName}?`)) return;
    setError(null);
    try {
      await api.deleteUser(u.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al eliminar");
    }
  }

  return (
    <AppLayout title="Usuarios">
      <div className="mb-6 max-w-4xl space-y-6">
        <form onSubmit={createUser} className="card p-5 space-y-3">
          <div className="text-sm font-semibold text-[var(--txt-primary)]">
            Nuevo usuario
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              className="input"
              placeholder="Nombre"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
            />
            <input
              className="input"
              type="email"
              placeholder="Correo"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <input
              className="input"
              type="password"
              placeholder="Contraseña (mín. 8)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
            />
            <select
              className="input"
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
            >
              <option value="creator">Creador</option>
              <option value="admin">Administrador</option>
            </select>
          </div>
          <button className="btn-primary" disabled={busy}>
            {busy ? "Creando…" : "Crear usuario"}
          </button>
        </form>

        {error && <p className="text-sm text-[var(--danger)]">{error}</p>}

        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-[var(--card-hover)] text-left text-[var(--txt-muted)]">
              <tr>
                <th className="px-4 py-2 font-medium">Nombre</th>
                <th className="px-4 py-2 font-medium">Correo</th>
                <th className="px-4 py-2 font-medium">Rol</th>
                <th className="px-4 py-2 font-medium">Estado</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-[var(--txt-muted)]">
                    Cargando…
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.id} className="border-t border-[var(--border-card)]">
                    <td className="px-4 py-2 text-[var(--txt-primary)]">
                      {u.displayName}
                    </td>
                    <td className="px-4 py-2 text-[var(--txt-secondary)]">
                      {u.email}
                    </td>
                    <td className="px-4 py-2">
                      <select
                        className="input max-w-[160px] py-1"
                        value={u.role}
                        onChange={(e) =>
                          void changeRole(u, e.target.value as Role)
                        }
                      >
                        <option value="creator">Creador</option>
                        <option value="admin">Administrador</option>
                      </select>
                    </td>
                    <td className="px-4 py-2">
                      <span
                        className={
                          u.isActive
                            ? "text-[var(--glow)]"
                            : "text-[var(--txt-muted)]"
                        }
                      >
                        {u.isActive ? "Activo" : "Inactivo"}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-right">
                      <button
                        className="btn-ghost text-xs"
                        onClick={() => void toggleActive(u)}
                      >
                        {u.isActive ? "Desactivar" : "Activar"}
                      </button>
                      <button
                        className="btn-ghost ml-2 text-xs"
                        onClick={() => void remove(u)}
                      >
                        Eliminar
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <p className="text-xs text-[var(--txt-muted)]">
          Roles: el <strong>administrador</strong> gestiona usuarios, reportes y
          publicación; el <strong>creador</strong> sube contenido y solo edita lo
          que él mismo creó.
        </p>
      </div>
    </AppLayout>
  );
}
