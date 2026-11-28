import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./AuthContext";
import { AppLayout } from "./components/AppLayout";
import { LoginPage } from "./pages/LoginPage";
import { CatalogPage } from "./pages/CatalogPage";
import { NewItemPage } from "./pages/NewItemPage";
import { ItemDetailPage } from "./pages/ItemDetailPage";
import { UsersPage } from "./pages/UsersPage";
import { ReportsPage } from "./pages/ReportsPage";

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-[var(--txt-muted)]">
        Cargando…
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function RequireAdmin({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (user?.role !== "admin") return <Navigate to="/" replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/"
        element={
          <RequireAuth>
            <AppLayout>
              <CatalogPage />
            </AppLayout>
          </RequireAuth>
        }
      />
      <Route
        path="/nuevo"
        element={
          <RequireAuth>
            <AppLayout>
              <NewItemPage />
            </AppLayout>
          </RequireAuth>
        }
      />
      <Route
        path="/item/:id"
        element={
          <RequireAuth>
            <AppLayout>
              <ItemDetailPage />
            </AppLayout>
          </RequireAuth>
        }
      />
      <Route
        path="/usuarios"
        element={
          <RequireAuth>
            <RequireAdmin>
              <AppLayout>
                <UsersPage />
              </AppLayout>
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/reportes"
        element={
          <RequireAuth>
            <RequireAdmin>
              <AppLayout>
                <ReportsPage />
              </AppLayout>
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
