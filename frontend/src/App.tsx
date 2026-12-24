import { useEffect, useState } from "react";
import Sidebar from "./components/Sidebar";
import { Loading } from "./components/ui";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ToastProvider } from "./context/ToastContext";
import { NAV, PageId } from "./types/navigation";
import LoginPage, { ForcedPasswordChange } from "./pages/Login";
import DashboardPage from "./pages/Dashboard";
import DailySalesPage from "./pages/DailySales";
import KasirPage from "./pages/Kasir";
import JournalPage from "./pages/Journal";
import ReconciliationPage from "./pages/Reconciliation";
import PartyBalancesPage from "./pages/PartyBalances";
import ReportsPage from "./pages/Reports";
import AnalysisPage from "./pages/Analysis";
import AssetsPage from "./pages/Assets";
import PayrollPage from "./pages/Payroll";
import PartiesPage from "./pages/Parties";
import ClosingPage from "./pages/Closing";
import SettingsPage from "./pages/Settings";
import UsersPage from "./pages/Users";

function AppContent() {
  const { user, checking } = useAuth();
  const [page, setPage] = useState<PageId>("dashboard");

  // Pastikan halaman aktif diizinkan untuk peran yang sedang login.
  useEffect(() => {
    if (!user) return;
    const allowed = NAV.filter((n) => n.roles.includes(user.role));
    if (!allowed.some((n) => n.id === page)) setPage(allowed[0].id);
  }, [user, page]);

  if (checking) return <Loading label="Memeriksa sesi…" />;
  if (!user) return <LoginPage />;
  if (user.mustChangePassword) return <ForcedPasswordChange />;

  return (
    <div className="app">
      <Sidebar active={page} onNavigate={(p) => { setPage(p); window.scrollTo(0, 0); }} />
      {/* key: ganti tahun buku → semua halaman dipasang ulang dan memuat data tahun itu. */}
      <main key={user.fiscalYear}>
        {(() => {
          switch (page) {
            case "kasir":
              return <KasirPage />;
            case "omzet":
              return <DailySalesPage />;
            case "jurnal":
              return <JournalPage />;
            case "cocokkan":
              return <ReconciliationPage />;
            case "utang-piutang":
              return <PartyBalancesPage />;
            case "laporan":
              return <ReportsPage />;
            case "analisis":
              return <AnalysisPage />;
            case "aset":
              return <AssetsPage />;
            case "gaji":
              return <PayrollPage />;
            case "pihak":
              return <PartiesPage />;
            case "tutup-buku":
              return <ClosingPage />;
            case "pengaturan":
              return <SettingsPage />;
            case "pengguna":
              return <UsersPage />;
            case "dashboard":
            default:
              return <DashboardPage onNavigate={setPage} />;
          }
        })()}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <AppContent />
      </ToastProvider>
    </AuthProvider>
  );
}
