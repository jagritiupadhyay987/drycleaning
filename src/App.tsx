import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { auth } from './lib/firebase.ts';
import { ensureUserAccount } from './lib/store.ts';
import type { AppPage, AuthUser, BillDetail } from './types.ts';
import { AuthScreen } from './components/AuthScreen.tsx';
import { Layout } from './components/Layout.tsx';

const DashboardPage = lazy(() =>
  import('./pages/DashboardPage.tsx').then((module) => ({ default: module.DashboardPage }))
);
const NewBillPage = lazy(() =>
  import('./pages/NewBillPage.tsx').then((module) => ({ default: module.NewBillPage }))
);
const BillsPage = lazy(() =>
  import('./pages/BillsPage.tsx').then((module) => ({ default: module.BillsPage }))
);
const CustomersPage = lazy(() =>
  import('./pages/CustomersPage.tsx').then((module) => ({ default: module.CustomersPage }))
);
const RatesPage = lazy(() =>
  import('./pages/RatesPage.tsx').then((module) => ({ default: module.RatesPage }))
);
const StaffPage = lazy(() =>
  import('./pages/StaffPage.tsx').then((module) => ({ default: module.StaffPage }))
);
const BillDetailModal = lazy(() =>
  import('./pages/BillDetailModal.tsx').then((module) => ({ default: module.BillDetailModal }))
);
const QrPaymentModal = lazy(() =>
  import('./components/QrPaymentModal.tsx').then((module) => ({ default: module.QrPaymentModal }))
);

interface ToastState {
  message: string;
  type: 'success' | 'error';
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activePage, setActivePage] = useState<AppPage>('dashboard');
  const [openBillId, setOpenBillId] = useState<string | null>(null);
  const [editingBillId, setEditingBillId] = useState<string | null>(null);
  const [showQuickQr, setShowQuickQr] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [toast, setToast] = useState<ToastState | null>(null);

  const notify = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      if (!fbUser) {
        setUser(null);
        setOpenBillId(null);
        setEditingBillId(null);
        setBooting(false);
        return;
      }

      Promise.race([
        ensureUserAccount(fbUser),
        new Promise<never>((_, reject) => {
          window.setTimeout(
            () => reject(new Error('Firebase is taking too long to respond. Check the internet connection and Firebase project settings, then try again.')),
            15000
          );
        }),
      ])
        .then((account) => {
          setAuthError(null);
          setUser(account);
        })
        .catch((err) => {
          const message =
            err instanceof Error ? err.message : 'Could not load your account profile.';
          setAuthError(message);
          setUser(null);
        })
        .finally(() => {
          setBooting(false);
        });
    });

    return () => unsubscribe();
  }, [notify]);

  async function handleLogout() {
    try {
      await signOut(auth);
    } catch {
      // Proceed cleanly
    }
    setUser(null);
    setOpenBillId(null);
    setEditingBillId(null);
    setActivePage('dashboard');
  }

  function handleBillCreated(bill: BillDetail) {
    setEditingBillId(null);
    setRefreshTick((t) => t + 1);
    setActivePage('bills');
    setOpenBillId(bill.id);
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-[#F6F6F4] flex items-center justify-center text-sm text-[#52525B]">
        Loading New Express Dry Cleaning…
      </div>
    );
  }

  if (!user) {
    return <AuthScreen initialError={authError} />;
  }

  if (user.status !== 'active') {
    return (
      <AuthScreen
        pendingUser={user}
        onLogoutPending={() => void handleLogout()}
      />
    );
  }

  return (
    <>
      <Layout
        activePage={activePage}
        onNavigate={(page) => {
          if (page === 'staff' && user.role !== 'owner') return;
          if (page !== 'new-bill') setEditingBillId(null);
          setActivePage(page);
        }}
        user={user}
        onLogout={() => void handleLogout()}
      >
        <Suspense
          fallback={
            <div className="p-12 text-center text-sm text-[#71717A]" role="status">
              Loading page…
            </div>
          }
        >
          {activePage === 'dashboard' ? (
            <DashboardPage
              onNavigate={setActivePage}
              onOpenBill={setOpenBillId}
              onOpenQr={() => setShowQuickQr(true)}
              refreshTick={refreshTick}
            />
          ) : null}

          {activePage === 'new-bill' ? (
            <NewBillPage
              currentUser={user}
              billId={editingBillId}
              onBillCreated={handleBillCreated}
              onCancelEdit={() => {
                setEditingBillId(null);
                setActivePage('bills');
              }}
              onNotify={notify}
            />
          ) : null}

          {activePage === 'bills' ? (
            <BillsPage
              onNavigate={setActivePage}
              onOpenBill={setOpenBillId}
              refreshTick={refreshTick}
              onNotify={notify}
              canDeleteBills={user.role === 'owner'}
            />
          ) : null}

          {activePage === 'customers' ? (
            <CustomersPage
              currentUser={user}
              onOpenBill={setOpenBillId}
              onNotify={notify}
            />
          ) : null}

          {activePage === 'rates' ? (
            <RatesPage currentUser={user} onNotify={notify} />
          ) : null}

          {activePage === 'staff' && user.role === 'owner' ? (
            <StaffPage currentUser={user} onNotify={notify} />
          ) : null}
        </Suspense>
      </Layout>

      {openBillId ? (
        <Suspense fallback={null}>
          <BillDetailModal
            billId={openBillId}
            currentUser={user}
            onClose={() => setOpenBillId(null)}
            onEditBill={(id) => {
              setOpenBillId(null);
              setEditingBillId(id);
              setActivePage('new-bill');
            }}
            onBillUpdated={() => setRefreshTick((t) => t + 1)}
            onNotify={notify}
          />
        </Suspense>
      ) : null}

      {showQuickQr ? (
        <Suspense fallback={null}>
          <QrPaymentModal open={showQuickQr} onClose={() => setShowQuickQr(false)} />
        </Suspense>
      ) : null}

      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-20 lg:bottom-6 right-4 sm:right-6 z-50 px-4 py-3 text-sm font-medium rounded-lg shadow-lg border transition-opacity ${
            toast.type === 'error'
              ? 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]'
              : 'bg-[#18181B] text-white border-[#27272A]'
          }`}
        >
          {toast.message}
        </div>
      ) : null}
    </>
  );
}
