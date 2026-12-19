import { AlertCircle, ArrowRight, Check, Clock, UtensilsCrossed } from 'lucide-react';
import {
  daysBetweenISO,
  formatDateDDMMYYYY,
  formatINR,
  type InventoryItemDTO,
  type PaymentDTO,
} from '../shared/types';

export interface HomeData {
  today: string;
  isEmpty?: boolean;
  household?: {
    name: string;
    householdCode: string;
  };
  overdueBills: PaymentDTO[];
  dueIn7Days: PaymentDTO[];
  expiringIn3Days: InventoryItemDTO[];
  monthlySpend: {
    month: string;
    billsPaid: number;
    subscriptionsPaid: number;
    groceriesTotal: number;
    totalSpent: number;
    deliveryFees: number;
    deliveryFeesSaved: number;
    orderCount: number;
    wastedTotal: number;
    monthlyRecurringBills: number;
    monthlyRecurringSubs: number;
  };
  unusedSavingsYearly: number;
  unusedCount: number;
  duplicateCount: number;
  memberships: Array<{
    id: number;
    name: string;
    platform: string;
    monthlyCost: number;
    orderCount30Days: number;
    feesSaved30Days: number;
    worthKeeping: boolean;
    verdict: string;
  }>;
}

interface Props {
  data: HomeData;
  onMarkPaid: (paymentId: number) => Promise<void>;
  onNavigate: (tab: 'home' | 'bills' | 'kitchen' | 'agent' | 'settings', subFilter?: string) => void;
  onLoadSample: () => Promise<void>;
  loadingSample: boolean;
  busyId: number | null;
}

export function HomeView({ data, onMarkPaid, onNavigate, onLoadSample, loadingSample, busyId }: Props) {
  const { overdueBills, dueIn7Days, expiringIn3Days, monthlySpend, unusedSavingsYearly, unusedCount, memberships } =
    data;

  const overdueTotal = overdueBills.reduce((a, b) => a + b.amount, 0);
  const due7Total = dueIn7Days.reduce((a, b) => a + b.amount, 0);

  if (data.isEmpty) {
    return (
      <div className="space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-sm text-slate-500 mb-1">
              {data.household?.name || 'My Household'} · {formatDateDDMMYYYY(data.today)}
            </p>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
              Welcome to Home Saver Agent
            </h1>
          </div>
          <button
            onClick={() => onNavigate('agent')}
            className="min-h-[42px] px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            Ask Home Saver Agent
          </button>
        </div>

        <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-5">
          <div className="max-w-2xl space-y-2">
            <h2 className="text-lg font-semibold text-slate-900">
              Your household tracker is ready — no sign-in needed
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Add your bills, subscriptions, and kitchen stock right away, or load realistic Indian sample data
              (12 bills &amp; subscriptions, 20 kitchen items, orders, and price history) to explore every feature.
            </p>
          </div>

          <div className="flex flex-wrap gap-3 pt-1">
            <button
              onClick={onLoadSample}
              disabled={loadingSample}
              className="min-h-[44px] px-5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-medium cursor-pointer transition-colors"
            >
              {loadingSample ? 'Loading sample data...' : 'Load sample data'}
            </button>
            <button
              onClick={() => onNavigate('bills')}
              className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-medium cursor-pointer transition-colors"
            >
              Add a bill or SMS alert
            </button>
            <button
              onClick={() => onNavigate('kitchen')}
              className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-medium cursor-pointer transition-colors"
            >
              Add kitchen items
            </button>
          </div>

          {data.household?.householdCode && (
            <p className="text-xs text-slate-500 pt-3 border-t border-slate-100">
              Your data is linked to this browser. Save your household code{' '}
              <span className="font-mono font-semibold text-slate-800">{data.household.householdCode}</span> in Settings
              to open it on another device.
            </p>
          )}
        </section>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
            <h3 className="text-sm font-semibold text-slate-900">Bills &amp; Subscriptions</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Paste SMS or email alerts to pre-fill due dates, track auto-debits, and spot unused or duplicate plans.
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
            <h3 className="text-sm font-semibold text-slate-900">Kitchen &amp; Groceries</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Paste Blinkit, Zepto, BigBasket, or Instamart orders, track expiry dates, and build one weekly list.
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
            <h3 className="text-sm font-semibold text-slate-900">One Household Agent</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Ask what is due this week, what to cook tonight using expiring items, or whether a delivery pass pays off.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-sm text-slate-500 mb-1">
            {data.household?.name || 'Household overview'} · {formatDateDDMMYYYY(data.today)}
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            What needs your attention today
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => onNavigate('agent')}
            className="min-h-[42px] px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            Ask Home Saver Agent
          </button>
        </div>
      </div>

      {/* Section 1: Overdue bills */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
            <h2 className="text-base font-semibold text-slate-900">Overdue bills</h2>
            <span className="text-sm text-slate-500 tabular-nums">
              {overdueBills.length} · {formatINR(overdueTotal)}
            </span>
          </div>
          <button
            onClick={() => onNavigate('bills', 'overdue')}
            className="text-xs font-medium text-teal-700 hover:text-teal-800 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            View all <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {overdueBills.length === 0 ? (
          <div className="px-5 py-6 text-sm text-slate-600">
            No overdue bills. Every tracked payment is on schedule.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {overdueBills.map((bill) => {
              const daysLate = Math.abs(daysBetweenISO(data.today, bill.nextDueDate));
              return (
                <div
                  key={bill.id}
                  className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">{bill.name}</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {bill.category} · Due {formatDateDDMMYYYY(bill.nextDueDate)} ·{' '}
                      <span className="text-red-700 font-medium">{daysLate} day{daysLate === 1 ? '' : 's'} overdue</span>
                    </p>
                  </div>
                  <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                    <span className="text-base font-semibold font-mono tabular-nums text-slate-900">
                      {formatINR(bill.amount)}
                    </span>
                    <button
                      onClick={() => onMarkPaid(bill.id)}
                      disabled={busyId === bill.id}
                      className="min-h-[40px] px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {busyId === bill.id ? 'Saving...' : 'Mark paid'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Bills due in next 7 days */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-700 shrink-0" />
            <h2 className="text-base font-semibold text-slate-900">Due in next 7 days</h2>
            <span className="text-sm text-slate-500 tabular-nums">
              {dueIn7Days.length} · {formatINR(due7Total)}
            </span>
          </div>
          <button
            onClick={() => onNavigate('bills', 'due_7')}
            className="text-xs font-medium text-teal-700 hover:text-teal-800 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Open Bills <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {dueIn7Days.length === 0 ? (
          <div className="px-5 py-6 text-sm text-slate-600">
            Nothing due in the next 7 days.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {dueIn7Days.map((bill) => {
              const daysLeft = daysBetweenISO(data.today, bill.nextDueDate);
              return (
                <div
                  key={bill.id}
                  className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">{bill.name}</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {bill.category} · {bill.method}
                      {bill.autoDebit ? ' (auto-debit)' : ''} ·{' '}
                      <span className="text-amber-700 font-medium">
                        {daysLeft === 0 ? 'Due today' : daysLeft === 1 ? 'Due tomorrow' : `In ${daysLeft} days`}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                    <span className="text-base font-semibold font-mono tabular-nums text-slate-900">
                      {formatINR(bill.amount)}
                    </span>
                    <button
                      onClick={() => onMarkPaid(bill.id)}
                      disabled={busyId === bill.id}
                      className="min-h-[40px] px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {busyId === bill.id ? 'Saving...' : 'Mark paid'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 3: Kitchen items expiring in 3 days */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <UtensilsCrossed className="w-4 h-4 text-amber-700 shrink-0" />
            <h2 className="text-base font-semibold text-slate-900">Kitchen items expiring in 3 days</h2>
            <span className="text-sm text-slate-500 tabular-nums">{expiringIn3Days.length}</span>
          </div>
          <button
            onClick={() => onNavigate('kitchen', 'use_soon')}
            className="text-xs font-medium text-teal-700 hover:text-teal-800 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Meal ideas <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {expiringIn3Days.length === 0 ? (
          <div className="px-5 py-6 text-sm text-slate-600">
            No items expiring in the next 3 days.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {expiringIn3Days.slice(0, 6).map((item) => {
              const daysLeft = item.expiryDate ? daysBetweenISO(data.today, item.expiryDate) : 0;
              return (
                <div
                  key={item.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 truncate">{item.name}</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {item.qty} {item.unit} · {item.storage} ·{' '}
                      {item.expiryIsEstimated ? 'Estimated · ' : ''}
                      <span className={daysLeft <= 0 ? 'text-red-700 font-medium' : 'text-amber-700 font-medium'}>
                        {daysLeft < 0
                          ? `Expired ${formatDateDDMMYYYY(item.expiryDate)}`
                          : daysLeft === 0
                            ? 'Today'
                            : daysLeft === 1
                              ? 'Tomorrow'
                              : `In ${daysLeft} days`}
                      </span>
                    </p>
                  </div>
                  <button
                    onClick={() => onNavigate('kitchen', 'use_soon')}
                    className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-teal-700 hover:bg-teal-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Manage
                  </button>
                </div>
              );
            })}
            <div className="px-5 py-2.5 bg-slate-50 text-xs text-slate-500">
              Estimated dates are only a guide. If in doubt, throw it out.
            </div>
          </div>
        )}
      </section>

      {/* Sections 4, 5, 6 in exact required order */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500 mb-1">
              This month&apos;s household spend ({monthlySpend.month})
            </p>
            <p className="text-3xl font-semibold font-mono tabular-nums text-slate-900">
              {formatINR(monthlySpend.totalSpent)}
            </p>
          </div>
          <div className="mt-4 pt-3 border-t border-slate-100 space-y-1 text-xs text-slate-600 tabular-nums">
            <div className="flex justify-between">
              <span>Bills paid</span>
              <span className="font-mono font-medium text-slate-900">{formatINR(monthlySpend.billsPaid)}</span>
            </div>
            <div className="flex justify-between">
              <span>Subscriptions paid</span>
              <span className="font-mono font-medium text-slate-900">{formatINR(monthlySpend.subscriptionsPaid)}</span>
            </div>
            <div className="flex justify-between">
              <span>Groceries ({monthlySpend.orderCount} orders)</span>
              <span className="font-mono font-medium text-slate-900">{formatINR(monthlySpend.groceriesTotal)}</span>
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500 mb-1">Money wasted on food this month</p>
            <p className="text-3xl font-semibold font-mono tabular-nums text-red-700">
              {formatINR(monthlySpend.wastedTotal)}
            </p>
          </div>
          <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
            <span className="text-slate-600">Delivery fees paid: {formatINR(monthlySpend.deliveryFees)}</span>
            <button
              onClick={() => onNavigate('kitchen', 'meals')}
              className="text-teal-700 font-medium hover:text-teal-800 whitespace-nowrap cursor-pointer"
            >
              Cook expiring
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500 mb-1">Possible savings from unused subscriptions</p>
            <p className="text-3xl font-semibold font-mono tabular-nums text-emerald-700">
              {formatINR(unusedSavingsYearly)}
              <span className="text-sm font-sans font-normal text-slate-500"> / year</span>
            </p>
          </div>
          <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
            <span className="text-slate-600">
              {unusedCount} unused · {data.duplicateCount} duplicate group{data.duplicateCount === 1 ? '' : 's'}
            </span>
            <button
              onClick={() => onNavigate('bills', 'unused')}
              className="text-teal-700 font-medium hover:text-teal-800 whitespace-nowrap cursor-pointer"
            >
              Review
            </button>
          </div>
        </div>
      </div>

      {/* Connected module check: Delivery membership ROI */}
      {memberships.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
            <h2 className="text-base font-semibold text-slate-900">Delivery membership check</h2>
            <span className="text-xs text-slate-500">Based strictly on your logged orders (last 30 days)</span>
          </div>
          <div className="divide-y divide-slate-100">
            {memberships.map((m) => (
              <div key={m.id} className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    {m.name} ·{' '}
                    <span className={m.worthKeeping ? 'text-emerald-700' : 'text-amber-700'}>
                      {m.worthKeeping ? 'Worth keeping' : 'Review renewal'}
                    </span>
                  </p>
                  <p className="text-xs text-slate-600 mt-0.5">{m.verdict}</p>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap shrink-0">
                  Cost {formatINR(m.monthlyCost)}/mo · Saved {formatINR(m.feesSaved30Days)}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
