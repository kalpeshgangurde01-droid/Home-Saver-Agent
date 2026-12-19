import { useEffect, useState } from 'react';
import {
  Home,
  MessageSquare,
  Receipt,
  Settings,
  Utensils,
} from 'lucide-react';
import { authFetch } from './lib/firebase';
import { HomeView, type HomeData } from './components/HomeView';
import { BillsView, type DuplicateGroup, type MembershipCheck, type UnusedSub } from './components/BillsView';
import { KitchenView, type PriceLogEntry } from './components/KitchenView';
import { AgentView } from './components/AgentView';
import { SettingsView } from './components/SettingsView';
import type { InventoryItemDTO, PaymentDTO, ShoppingListItemDTO } from './shared/types';

type TabKey = 'home' | 'bills' | 'kitchen' | 'agent' | 'settings';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [subFilter, setSubFilter] = useState<string | undefined>(undefined);

  const [homeData, setHomeData] = useState<HomeData | null>(null);
  const [payments, setPayments] = useState<PaymentDTO[]>([]);
  const [unused, setUnused] = useState<{ unused: UnusedSub[]; totalYearlySavings: number }>({
    unused: [],
    totalYearlySavings: 0,
  });
  const [duplicates, setDuplicates] = useState<DuplicateGroup[]>([]);
  const [memberships, setMemberships] = useState<MembershipCheck[]>([]);
  const [inventory, setInventory] = useState<InventoryItemDTO[]>([]);
  const [shoppingList, setShoppingList] = useState<ShoppingListItemDTO[]>([]);
  const [priceLog, setPriceLog] = useState<PriceLogEntry[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: 'success' | 'error' } | null>(null);

  const notify = (msg: string, tone: 'success' | 'error' = 'success') => {
    setToast({ msg, tone });
    setTimeout(() => {
      setToast((curr) => (curr?.msg === msg ? null : curr));
    }, 3600);
  };

  const refreshAll = async () => {
    setLoadingData(true);
    setErrorBanner(null);
    try {
      const homeRes = await authFetch('/api/home');
      if (!homeRes.ok) {
        let detail = '';
        try {
          const errJson = await homeRes.json();
          if (typeof errJson?.error === 'string') detail = errJson.error;
        } catch {
          // Non-JSON response
        }
        throw new Error(
          detail || `Could not load household data (/api/home returned HTTP ${homeRes.status}).`,
        );
      }

      const [billsRes, kitchenRes] = await Promise.all([
        authFetch('/api/payments'),
        authFetch('/api/kitchen'),
      ]);

      const failed = [
        { name: '/api/payments', res: billsRes },
        { name: '/api/kitchen', res: kitchenRes },
      ].find((entry) => !entry.res.ok);

      if (failed) {
        let detail = '';
        try {
          const errJson = await failed.res.json();
          if (typeof errJson?.error === 'string') detail = errJson.error;
        } catch {
          // Non-JSON response
        }
        throw new Error(
          detail ||
            `Could not load household data (${failed.name} returned HTTP ${failed.res.status}).`,
        );
      }

      const [homeJson, billsJson, kitchenJson] = await Promise.all([
        homeRes.json(),
        billsRes.json(),
        kitchenRes.json(),
      ]);

      setHomeData(homeJson);
      setPayments(billsJson.payments || []);
      setUnused(billsJson.unused || { unused: [], totalYearlySavings: 0 });
      setDuplicates(billsJson.duplicates || []);
      setMemberships(billsJson.memberships || []);
      setInventory(kitchenJson.items || []);
      setShoppingList(kitchenJson.shoppingList || []);
      setPriceLog(kitchenJson.priceLog || []);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Something went wrong loading your data.');
    } finally {
      setLoadingData(false);
    }
  };

  useEffect(() => {
    refreshAll();
  }, []);

  const handleMarkPaid = async (paymentId: number) => {
    setBusyId(paymentId);
    try {
      const res = await authFetch(`/api/payments/${paymentId}/mark-paid`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not mark paid.');
      await refreshAll();
      notify('Payment recorded and next due date updated.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to mark paid.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleLoadSample = async () => {
    setLoadingSample(true);
    try {
      const res = await authFetch('/api/household/load-sample', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load sample data.');
      await refreshAll();
      if (data.alreadyLoaded) {
        notify('Sample data can only be loaded into an empty household.');
      } else {
        notify(`Loaded ${data.paymentsAdded} payments and ${data.itemsAdded} kitchen items.`);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load sample data.', 'error');
    } finally {
      setLoadingSample(false);
    }
  };

  const handleNavigate = (tab: TabKey, filter?: string) => {
    setSubFilter(filter);
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const navItems: Array<{ key: TabKey; label: string; icon: typeof Home }> = [
    { key: 'home', label: 'Home', icon: Home },
    { key: 'bills', label: 'Bills', icon: Receipt },
    { key: 'kitchen', label: 'Kitchen', icon: Utensils },
    { key: 'agent', label: 'Agent', icon: MessageSquare },
    { key: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Desktop 3-zone top bar / Mobile compact header */}
      <header className="sticky top-0 z-30 h-14 md:h-16 bg-white/95 backdrop-blur-sm border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-8">
        <a
          href="#home"
          onClick={(e) => {
            e.preventDefault();
            handleNavigate('home');
          }}
          className="text-base sm:text-lg font-semibold font-display tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          Home Saver Agent
        </a>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          {navItems.map((item) => (
            <button
              key={item.key}
              onClick={() => handleNavigate(item.key)}
              className={`py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
                activeTab === item.key
                  ? 'text-teal-700 border-teal-700'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <button
          onClick={() => handleNavigate('agent')}
          className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-xs font-medium text-white whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          Ask Agent
        </button>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-6 pb-24 md:pb-10">
        {errorBanner && (
          <div className="mb-6 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800 flex items-center justify-between gap-3">
            <span>{errorBanner}</span>
            <button
              onClick={refreshAll}
              className="px-3 py-1.5 rounded-lg bg-red-700 text-white text-xs font-medium whitespace-nowrap cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {loadingData && !homeData ? (
          <div className="space-y-4">
            <div className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
            <div className="h-32 bg-white border border-slate-200 rounded-xl animate-pulse" />
            <div className="h-32 bg-white border border-slate-200 rounded-xl animate-pulse" />
          </div>
        ) : activeTab === 'home' && homeData ? (
          <HomeView
            data={homeData}
            onMarkPaid={handleMarkPaid}
            onNavigate={handleNavigate}
            onLoadSample={handleLoadSample}
            loadingSample={loadingSample}
            busyId={busyId}
          />
        ) : activeTab === 'bills' ? (
          <BillsView
            payments={payments}
            unused={unused}
            duplicates={duplicates}
            memberships={memberships}
            initialFilter={subFilter}
            onRefresh={refreshAll}
            onNotify={notify}
          />
        ) : activeTab === 'kitchen' ? (
          <KitchenView
            items={inventory}
            shoppingList={shoppingList}
            priceLog={priceLog}
            initialSubTab={subFilter}
            onRefresh={refreshAll}
            onNotify={notify}
          />
        ) : activeTab === 'agent' ? (
          <AgentView onDataChanged={refreshAll} onNotify={notify} />
        ) : activeTab === 'settings' ? (
          <SettingsView onNotify={notify} onHouseholdChanged={refreshAll} />
        ) : null}

        <footer className="mt-10 pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500">
          <span>This app gives reminders, not financial advice.</span>
          <span>Currency INR (₹) · Dates DD-MM-YYYY · Asia/Kolkata</span>
        </footer>
      </main>

      {/* Mobile fixed bottom navigation (5 tabs, compact height under 15% viewport cap) */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-5 h-16 pb-safe">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.key;
          return (
            <button
              key={item.key}
              onClick={() => handleNavigate(item.key)}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
                active ? 'text-teal-700' : 'text-slate-500'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-20 md:bottom-6 right-4 z-50 px-4 py-3 rounded-xl text-xs font-medium shadow-md border ${
            toast.tone === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-slate-900 border-slate-800 text-white'
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}
