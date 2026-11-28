import type { ReactNode } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "../AuthContext";
import { useTheme } from "../ThemeContext";

const ROLE_LABEL: Record<string, string> = {
  admin: "Administrador",
  creator: "Creador",
};

export function AppLayout({
  children,
  title,
  action,
}: {
  children: ReactNode;
  title?: string;
  action?: ReactNode;
}) {
  const { user, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const nav = useNavigate();
  const isAdmin = user?.role === "admin";

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `block rounded-lg px-3 py-2 text-sm font-medium transition ${
      isActive
        ? "bg-[var(--card-hover)] text-[var(--txt-primary)]"
        : "text-[var(--txt-secondary)] hover:bg-[var(--card-hover)]"
    }`;

  return (
    <div className="flex min-h-full">
      <aside className="w-64 shrink-0 border-r border-[var(--border-card)] bg-[var(--card)] p-4 flex flex-col">
        <div className="mb-6">
          <div className="text-lg font-bold text-[var(--txt-primary)]">
            EDUDIN
          </div>
          <div className="text-xs text-[var(--txt-muted)]">
            Servidor de contenidos
          </div>
        </div>

        <nav className="space-y-1 flex-1">
          <NavLink to="/" className={linkClass} end>
            Catálogo
          </NavLink>
          <NavLink to="/nuevo" className={linkClass}>
            Subir contenido
          </NavLink>
          {isAdmin && (
            <>
              <NavLink to="/usuarios" className={linkClass}>
                Usuarios
              </NavLink>
              <NavLink to="/reportes" className={linkClass}>
                Reportes
              </NavLink>
            </>
          )}
        </nav>

        <button onClick={toggle} className="btn-ghost mb-2 w-full text-left">
          {theme === "dark" ? "☀️ Tema claro" : "🌙 Tema oscuro"}
        </button>

        <div className="border-t border-[var(--border-card)] pt-3">
          <div className="text-sm font-medium text-[var(--txt-primary)] truncate">
            {user?.displayName}
          </div>
          <div className="text-xs text-[var(--txt-muted)] mb-2">
            {user ? ROLE_LABEL[user.role] : ""}
          </div>
          <button
            className="btn-ghost w-full"
            onClick={() => {
              logout();
              nav("/login");
            }}
          >
            Cerrar sesión
          </button>
        </div>
      </aside>

      <main className="flex-1 p-6 overflow-y-auto">
        <div className="mb-6 flex items-center justify-between gap-4">
          {title && (
            <h1 className="text-2xl font-bold text-[var(--txt-primary)]">
              {title}
            </h1>
          )}
          {action}
        </div>
        {children}
      </main>
    </div>
  );
}
