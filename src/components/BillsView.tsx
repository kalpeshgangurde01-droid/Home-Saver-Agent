import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Plus,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import {
  BILL_CATEGORIES,
  BILL_CYCLES,
  LAST_USED_OPTIONS,
  PAYMENT_METHODS,
  daysBetweenISO,
  formatDateDDMMYYYY,
  formatINR,
  getTodayIST,
  toYearlyEquivalent,
  type PaymentDTO,
} from '../shared/types';

export interface UnusedSub {
  id: number;
  name: string;
  category: string;
  amount: number;
  cycle: string;
  yearlySaving: number;
  cancelSteps: string[];
  cancelStepsConfident: boolean;
}

export interface DuplicateGroup {
  groupLabel: string;
  reason: string;
  items: PaymentDTO[];
  potentialYearlySaving: number;
}

export interface MembershipCheck {
  id: number;
  name: string;
  platform: string;
  monthlyCost: number;
  orderCount30Days: number;
  feesSaved30Days: number;
  worthKeeping: boolean;
  verdict: string;
}

interface Props {
  payments: PaymentDTO[];
  unused: { unused: UnusedSub[]; totalYearlySavings: number };
  duplicates: DuplicateGroup[];
  memberships: MembershipCheck[];
  initialFilter?: string;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

type BillFilter = 'all' | 'overdue' | 'due_7' | 'due_30' | 'unused' | 'duplicates';

const SAMPLE_BILL_TEXT = 'Your HDFC Credit Card bill of Rs 12,450 is due on 05-01-2027';

export function BillsView({
  payments,
  unused,
  duplicates,
  memberships,
  initialFilter,
  onRefresh,
  onNotify,
}: Props) {
  const today = getTodayIST();
  const [filter, setFilter] = useState<BillFilter>(
    (initialFilter as BillFilter) || 'all',
  );
  const [modalOpen, setModalOpen] = useState(false);
  const [addMode, setAddMode] = useState<'manual' | 'paste'>('paste');
  const [pasteText, setPasteText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [parseConfidence, setParseConfidence] = useState<string | null>(null);
  const [missingFields, setMissingFields] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [expandedCancelId, setExpandedCancelId] = useState<number | null>(null);

  const [form, setForm] = useState({
    name: '',
    category: 'Credit card',
    amount: '',
    cycle: 'monthly',
    nextDueDate: today,
    method: 'UPI autopay',
    autoDebit: false,
    notes: '',
  });

  const resetForm = () => {
    setForm({
      name: '',
      category: 'Credit card',
      amount: '',
      cycle: 'monthly',
      nextDueDate: today,
      method: 'UPI autopay',
      autoDebit: false,
      notes: '',
    });
    setPasteText('');
    setParseWarnings([]);
    setParseConfidence(null);
    setMissingFields([]);
  };

  const handleParseText = async () => {
    if (!pasteText.trim()) return;
    setParsing(true);
    setParseWarnings([]);
    setMissingFields([]);
    try {
      const res = await authFetch('/api/payments/parse', {
        method: 'POST',
        body: JSON.stringify({ text: pasteText }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not parse message.');

      setForm({
        name: data.name || '',
        category: data.category || 'Other',
        amount: data.amount !== null && data.amount !== undefined ? String(data.amount) : '',
        cycle: data.cycle || 'monthly',
        nextDueDate: data.nextDueDate || today,
        method: data.method || 'card',
        autoDebit: Boolean(data.autoDebit),
        notes: data.notes || '',
      });
      setParseWarnings(data.warnings || []);
      setParseConfidence(data.confidence || null);
      setMissingFields(data.missingFields || []);
      setAddMode('manual');
      onNotify('Form pre-filled from message. Please check and click Save.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not read pasted text.', 'error');
    } finally {
      setParsing(false);
    }
  };

  const handleSavePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountNum = Number(form.amount);
    if (!form.name.trim() || !Number.isFinite(amountNum) || amountNum < 0) {
      onNotify('Enter a valid name and INR amount.', 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await authFetch('/api/payments', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name.trim(),
          category: form.category,
          amount: amountNum,
          cycle: form.cycle,
          nextDueDate: form.nextDueDate,
          method: form.method,
          autoDebit: form.autoDebit,
          notes: form.notes.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save payment.');
      await onRefresh();
      setModalOpen(false);
      resetForm();
      onNotify(`Saved ${form.name.trim()}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save payment.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleMarkPaid = async (id: number) => {
    setBusyId(id);
    try {
      const res = await authFetch(`/api/payments/${id}/mark-paid`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not mark paid.');
      await onRefresh();
      onNotify(`Recorded as paid. Next due date: ${formatDateDDMMYYYY(data.nextDueDate)}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to mark paid.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleLastUsedChange = async (id: number, status: string) => {
    setBusyId(id);
    try {
      const res = await authFetch(`/api/payments/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ lastUsedStatus: status }),
      });
      if (!res.ok) throw new Error('Could not update status.');
      await onRefresh();
      onNotify('Updated usage status.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Update failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: number, name: string) => {
    setBusyId(id);
    try {
      const res = await authFetch(`/api/payments/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Could not remove payment.');
      await onRefresh();
      onNotify(`Removed ${name}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const filteredPayments = payments.filter((p) => {
    const diff = daysBetweenISO(today, p.nextDueDate);
    if (filter === 'overdue') return diff < 0;
    if (filter === 'due_7') return diff >= 0 && diff <= 7;
    if (filter === 'due_30') return diff >= 0 && diff <= 30;
    return true;
  });

  const subCategories = new Set(['OTT', 'Gym', 'Cloud storage', 'App', 'Delivery membership']);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-sm text-slate-500 mb-1">Module A · {payments.length} active payments</p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            Bills &amp; Subscriptions
          </h1>
        </div>
        <button
          onClick={() => {
            resetForm();
            setAddMode('paste');
            setModalOpen(true);
          }}
          className="min-h-[42px] px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Add payment
        </button>
      </div>

      {/* Segmented filter tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto">
        {(
          [
            { key: 'all', label: `All (${payments.length})` },
            { key: 'overdue', label: `Overdue (${payments.filter((p) => daysBetweenISO(today, p.nextDueDate) < 0).length})` },
            { key: 'due_7', label: `Next 7 days` },
            { key: 'due_30', label: `Next 30 days` },
            { key: 'unused', label: `Unused (${unused.unused.length})` },
            { key: 'duplicates', label: `Duplicates (${duplicates.length})` },
          ] as Array<{ key: BillFilter; label: string }>
        ).map((tab) => (
          <button
            key={tab.key}
            onClick={() => setFilter(tab.key)}
            className={`min-h-[38px] px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              filter === tab.key
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Unused Subscriptions Tab */}
      {filter === 'unused' && (
        <div className="space-y-4">
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-emerald-900">Potential yearly savings</p>
              <p className="text-xs text-emerald-800 mt-0.5">
                Subscriptions marked not used in 30+ days. Cancel inside each app or UPI Autopay.
              </p>
            </div>
            <p className="text-2xl font-semibold font-mono tabular-nums text-emerald-800">
              {formatINR(unused.totalYearlySavings)}/yr
            </p>
          </div>

          {unused.unused.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
              No unused subscriptions flagged. Update the &ldquo;Last used&rdquo; status on any subscription to check.
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
              {unused.unused.map((s) => (
                <div key={s.id} className="p-5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{s.name}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {s.category} · {formatINR(s.amount)}/{s.cycle} · Saves{' '}
                        <span className="font-mono font-medium text-emerald-700">
                          {formatINR(s.yearlySaving)}/year
                        </span>
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => handleLastUsedChange(s.id, 'used_this_week')}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                      >
                        Actually using
                      </button>
                      <button
                        onClick={() =>
                          setExpandedCancelId(expandedCancelId === s.id ? null : s.id)
                        }
                        className="min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        Cancel steps
                        {expandedCancelId === s.id ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                  {expandedCancelId === s.id && (
                    <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-700 space-y-1.5">
                      {!s.cancelStepsConfident && (
                        <p className="text-amber-700 font-medium">
                          Exact app steps may vary — please confirm inside the app.
                        </p>
                      )}
                      <ol className="list-decimal list-inside space-y-1">
                        {s.cancelSteps.map((step, i) => (
                          <li key={i}>{step}</li>
                        ))}
                      </ol>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Duplicate Subscriptions Tab */}
      {filter === 'duplicates' && (
        <div className="space-y-4">
          {duplicates.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
              No overlapping subscriptions detected right now.
            </div>
          ) : (
            duplicates.map((g) => (
              <div key={g.groupLabel} className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                    <h3 className="text-sm font-semibold text-slate-900">{g.groupLabel} overlap</h3>
                  </div>
                  <span className="text-xs font-mono font-medium text-emerald-700">
                    Keep 1 to save ~{formatINR(g.potentialYearlySaving)}/year
                  </span>
                </div>
                <p className="text-xs text-slate-600 mb-3">{g.reason}</p>
                <div className="divide-y divide-slate-100 border-t border-slate-100">
                  {g.items.map((item) => (
                    <div key={item.id} className="py-2.5 flex items-center justify-between text-sm">
                      <span className="text-slate-900 font-medium">{item.name}</span>
                      <span className="font-mono tabular-nums text-slate-600 text-xs">
                        {formatINR(item.amount)}/{item.cycle} ({formatINR(toYearlyEquivalent(item.amount, item.cycle))}/yr)
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}

          {memberships.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-semibold text-slate-900 mb-2">Delivery membership check</h3>
              {memberships.map((m) => (
                <p key={m.id} className="text-xs text-slate-700 py-1">
                  <strong>{m.name}:</strong> {m.verdict}
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Standard Payment Lists */}
      {filter !== 'unused' && filter !== 'duplicates' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {filteredPayments.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm text-slate-600 mb-3">No payments match this filter.</p>
              <button
                onClick={() => setModalOpen(true)}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-medium cursor-pointer"
              >
                Add your first payment
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredPayments.map((p) => {
                const daysLeft = daysBetweenISO(today, p.nextDueDate);
                const isSub = subCategories.has(p.category);
                return (
                  <div
                    key={p.id}
                    className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900">{p.name}</p>
                      <p className="text-xs text-slate-500 mt-1">
                        {p.category} · {p.cycle} · {p.method}
                        {p.autoDebit ? ' (auto-debit)' : ''} ·{' '}
                        <span
                          className={
                            daysLeft < 0
                              ? 'text-red-700 font-medium'
                              : daysLeft <= 7
                                ? 'text-amber-700 font-medium'
                                : 'text-slate-600'
                          }
                        >
                          {daysLeft < 0
                            ? `${Math.abs(daysLeft)}d overdue (${formatDateDDMMYYYY(p.nextDueDate)})`
                            : daysLeft === 0
                              ? 'Due today'
                              : `Due ${formatDateDDMMYYYY(p.nextDueDate)} (${daysLeft}d)`}
                        </span>
                      </p>
                      {p.notes && <p className="text-xs text-slate-400 mt-1">{p.notes}</p>}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 shrink-0">
                      {isSub && (
                        <select
                          aria-label={`Last used status for ${p.name}`}
                          value={p.lastUsedStatus}
                          onChange={(e) => handleLastUsedChange(p.id, e.target.value)}
                          disabled={busyId === p.id}
                          className="min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 cursor-pointer"
                        >
                          {LAST_USED_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      )}

                      <span className="text-base font-semibold font-mono tabular-nums text-slate-900 min-w-[90px] text-right">
                        {formatINR(p.amount)}
                      </span>

                      <button
                        onClick={() => handleMarkPaid(p.id)}
                        disabled={busyId === p.id}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-800 flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Mark paid
                      </button>

                      <button
                        onClick={() => handleDelete(p.id, p.name)}
                        disabled={busyId === p.id}
                        aria-label={`Delete ${p.name}`}
                        className="min-h-[38px] min-w-[38px] rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Add Payment Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border border-slate-200 max-h-[92vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between sticky top-0 bg-white">
              <h2 className="text-base font-semibold text-slate-900">Add bill or subscription</h2>
              <button
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="min-h-[38px] min-w-[38px] rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Two input ways */}
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  onClick={() => setAddMode('paste')}
                  className={`min-h-[38px] text-xs font-medium rounded-md cursor-pointer ${
                    addMode === 'paste' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Paste SMS / Email
                </button>
                <button
                  onClick={() => setAddMode('manual')}
                  className={`min-h-[38px] text-xs font-medium rounded-md cursor-pointer ${
                    addMode === 'manual' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Manual form
                </button>
              </div>

              {addMode === 'paste' ? (
                <div className="space-y-3">
                  <label className="block text-xs font-medium text-slate-700">
                    Paste a bill alert, renewal notice, or auto-debit message
                  </label>
                  <textarea
                    rows={4}
                    value={pasteText}
                    onChange={(e) => setPasteText(e.target.value)}
                    placeholder={SAMPLE_BILL_TEXT}
                    className="w-full rounded-lg border border-slate-300 p-3 text-sm focus:border-teal-700 focus:ring-1 focus:ring-teal-700"
                  />
                  <div className="flex items-start gap-2 text-xs text-slate-500">
                    <ShieldAlert className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    <span>Card numbers, CVV, OTP, and UPI PIN are automatically masked before reading.</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setPasteText(SAMPLE_BILL_TEXT)}
                      className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                    >
                      Try sample HDFC SMS
                    </button>
                    <button
                      type="button"
                      onClick={handleParseText}
                      disabled={parsing || !pasteText.trim()}
                      className="min-h-[42px] px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-medium cursor-pointer"
                    >
                      {parsing ? 'Reading...' : 'Fill form'}
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSavePayment} className="space-y-3">
                  {parseWarnings.length > 0 && (
                    <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800 space-y-1">
                      {parseWarnings.map((w, i) => (
                        <p key={i}>{w}</p>
                      ))}
                    </div>
                  )}
                  {(parseConfidence === 'low' || missingFields.length > 0) && (
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                      Please double-check highlighted details{missingFields.length ? ` (missing: ${missingFields.join(', ')})` : ''} before saving.
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Name</label>
                    <input
                      required
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      placeholder="e.g. HDFC Credit Card"
                      className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Amount (₹)</label>
                      <input
                        required
                        type="number"
                        step="0.01"
                        min="0"
                        value={form.amount}
                        onChange={(e) => setForm({ ...form, amount: e.target.value })}
                        placeholder="12450"
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Next due date</label>
                      <input
                        required
                        type="date"
                        value={form.nextDueDate}
                        onChange={(e) => setForm({ ...form, nextDueDate: e.target.value })}
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                      <select
                        value={form.category}
                        onChange={(e) => setForm({ ...form, category: e.target.value })}
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                      >
                        {BILL_CATEGORIES.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Billing cycle</label>
                      <select
                        value={form.cycle}
                        onChange={(e) => setForm({ ...form, cycle: e.target.value })}
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                      >
                        {BILL_CYCLES.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 items-end">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Payment method</label>
                      <select
                        value={form.method}
                        onChange={(e) => setForm({ ...form, method: e.target.value })}
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                      >
                        {PAYMENT_METHODS.map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                    </div>
                    <label className="min-h-[42px] flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.autoDebit}
                        onChange={(e) => setForm({ ...form, autoDebit: e.target.checked })}
                        className="w-4 h-4 accent-teal-700"
                      />
                      Auto-debit enabled
                    </label>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Notes (optional)</label>
                    <input
                      value={form.notes}
                      onChange={(e) => setForm({ ...form, notes: e.target.value })}
                      placeholder="Short reminder note"
                      className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>

                  <div className="pt-2 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setModalOpen(false)}
                      className="min-h-[42px] px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="min-h-[42px] px-5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-medium cursor-pointer"
                    >
                      {saving ? 'Saving...' : 'Save payment'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
