import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { ChangePasswordModal } from './components/ChangePasswordModal';
import { Layout } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { UsersPage } from './pages/master/UsersPage';
import { MachinesPage } from './pages/master/MachinesPage';
import { MenusPage } from './pages/master/MenusPage';
import { PermissionsPage } from './pages/master/PermissionsPage';
import { AuditTrailsPage } from './pages/audit/AuditTrailsPage';
import { QcAndonPage } from './pages/lab/QcAndonPage';
import { LabResultsPage } from './pages/lab/LabResultsPage';
import { CalibrationsPage } from './pages/lab/CalibrationsPage';
import { BpomAuditPage } from './pages/audit/BpomAuditPage';
import { ProductsPage } from './pages/master/ProductsPage';
import { ManualLogbookPage } from './pages/production/ManualLogbookPage';
import { MassBalancePage } from './pages/production/MassBalancePage';
import { HmiCrossCheckPage } from './pages/production/HmiCrossCheckPage';
import { ApprovalInboxPage } from './pages/audit/ApprovalInboxPage';

const ProtectedRoute: React.FC<{
  menuCode?: string;
  children: React.ReactNode;
}> = ({ menuCode, children }) => {
  const { can } = useAuth();
  if (menuCode && !can(menuCode, 'view')) {
    return (
      <div className="bg-white rounded-xl border border-red-200 p-6 text-sm text-red-700">
        Akses ditolak: Anda tidak memiliki hak akses untuk menu <code>{menuCode}</code>.
      </div>
    );
  }
  return <>{children}</>;
};

const AppRoutes: React.FC = () => {
  const { user, loading, refreshSession, logout } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-gray-700 dark:text-slate-200 text-sm">
        Memuat sesi autentikasi...
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  if (user.must_change_password) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center p-4">
        <ChangePasswordModal
          open
          forced
          username={user.username}
          onSuccess={() => refreshSession()}
        />
        <button
          type="button"
          onClick={logout}
          className="mt-4 text-xs text-gray-500 hover:text-gray-800 dark:text-slate-400 dark:hover:text-slate-200 underline"
        >
          Keluar dari akun ini
        </button>
      </div>
    );
  }

  return (
    <Layout>
      <Routes>
        <Route path="/" element={<DashboardPage />} />

        {/* Stage 2: Master & Approval */}
        <Route
          path="/master/users"
          element={
            <ProtectedRoute menuCode="MASTER_USERS">
              <UsersPage initialTab="list" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/master/users/list"
          element={
            <ProtectedRoute menuCode="MASTER_USERS_LIST">
              <UsersPage initialTab="list" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/master/users/approvals"
          element={
            <ProtectedRoute menuCode="MASTER_USERS_APPROVAL">
              <UsersPage initialTab="approvals" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/master/machines"
          element={
            <ProtectedRoute menuCode="MASTER_MACHINES">
              <MachinesPage initialArea="ALL" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/master/machines/lab"
          element={
            <ProtectedRoute menuCode="MASTER_MACHINES_LAB">
              <MachinesPage initialArea="LAB" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/master/machines/prod"
          element={
            <ProtectedRoute menuCode="MASTER_MACHINES_PROD">
              <MachinesPage initialArea="PRODUKSI" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/master/menus"
          element={
            <ProtectedRoute menuCode="MASTER_MENUS">
              <MenusPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/master/permissions"
          element={
            <ProtectedRoute menuCode="MASTER_PERMISSIONS">
              <PermissionsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/master/products"
          element={
            <ProtectedRoute menuCode="MASTER_PRODUCTS">
              <ProductsPage />
            </ProtectedRoute>
          }
        />

        {/* Stage 4: Produksi & Mass Balance */}
        <Route path="/produksi" element={<Navigate to="/produksi/manual-logbook" replace />} />
        <Route
          path="/produksi/manual-logbook"
          element={
            <ProtectedRoute menuCode="PROD_MANUAL_LOGBOOK">
              <ManualLogbookPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/produksi/mass-balance"
          element={
            <ProtectedRoute menuCode="PROD_MASS_BALANCE">
              <MassBalancePage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/produksi/hmi-logs"
          element={
            <ProtectedRoute menuCode="PROD_HMI_CROSSCHECK">
              <HmiCrossCheckPage />
            </ProtectedRoute>
          }
        />

        {/* Stage 3: Lab & BPOM Audit */}
        <Route
          path="/lab-qc/andon"
          element={
            <ProtectedRoute menuCode="QC_ANDON">
              <QcAndonPage initialTab="queue" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/lab-qc/andon/queue"
          element={
            <ProtectedRoute menuCode="QC_ANDON_QUEUE">
              <QcAndonPage initialTab="queue" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/lab-qc/andon/unmatched"
          element={
            <ProtectedRoute menuCode="QC_ANDON_UNMATCHED">
              <QcAndonPage initialTab="unmatched" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/lab-qc/results"
          element={
            <ProtectedRoute menuCode="LAB_RESULTS">
              <LabResultsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/lab-qc/calibrations"
          element={
            <ProtectedRoute menuCode="LAB_CALIBRATIONS">
              <CalibrationsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/audit/bpom-search"
          element={
            <ProtectedRoute menuCode="BPOM_AUDIT_SEARCH">
              <BpomAuditPage initialFormat="FORMAT_BARU" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/audit/bpom-search/active"
          element={
            <ProtectedRoute menuCode="BPOM_AUDIT_ACTIVE">
              <BpomAuditPage initialFormat="FORMAT_BARU" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/audit/bpom-search/archive"
          element={
            <ProtectedRoute menuCode="BPOM_AUDIT_ARCHIVE">
              <BpomAuditPage initialFormat="ARSIP_LAMA" />
            </ProtectedRoute>
          }
        />

        {/* Approval Inbox & Audit Trails */}
        <Route
          path="/audit/approvals-inbox"
          element={
            <ProtectedRoute menuCode="APPROVAL_INBOX">
              <ApprovalInboxPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/audit/trails"
          element={
            <ProtectedRoute menuCode="SYS_AUDIT_TRAILS">
              <AuditTrailsPage />
            </ProtectedRoute>
          }
        />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
};

export const App: React.FC = () => {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </ThemeProvider>
  );
};

export default App;
