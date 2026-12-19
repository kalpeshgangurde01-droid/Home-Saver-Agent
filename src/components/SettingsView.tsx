import { useState, useEffect } from 'react';
import { Mail, Plus, Trash2 } from 'lucide-react';
import { authFetch } from '../lib/firebase';
import {
  DIET_OPTIONS,
  KITCHEN_CATEGORIES,
  KITCHEN_UNITS,
  formatINR,
  type HouseholdSettingsDTO,
  type StapleItem,
} from '../shared/types';

interface MonthlyReport {
  month: string;
  billsPaidOnTime: number;
  totalBillsPaidCount: number;
  lateFeesAvoidedNote: string;
  totalSpend: number;
  breakdown: { bills: number; subscriptions: number; groceries: number };
  subscriptionsToCancel: Array<{ id: number; name: string; yearlySaving: number }>;
  possibleYearlySavings: number;
  foodWastedTotal: number;
  groceryOrdersCount: number;
  deliveryFeesPaid: number;
  deliveryFeesSaved: number;
}

interface Props {
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function SettingsView({ onNotify }: Props) {
  const [settings, setSettings] = useState<HouseholdSettingsDTO | null>(null);
  const [report, setReport] = useState<MonthlyReport | null>(null);
  const [allergyInput, setAllergyInput] = useState('');
  const [newStaple, setNewStaple] = useState<StapleItem>({
    name: '',
    minQty: 1,
    unit: 'kg',
    category: 'Grains & Pulses',
  });
  const [saving, setSaving] = useState(false);
  const [digestPreview, setDigestPreview] = useState<string | null>(null);
  const [loadingDigest, setLoadingDigest] = useState(false);

  useEffect(() => {
    const load = async () => {
      try {
        const [sRes, rRes] = await Promise.all([
          authFetch('/api/settings'),
          authFetch('/api/reports/monthly'),
        ]);
        const sData = await sRes.json();
        const rData = await rRes.json();
        if (sRes.ok) setSettings(sData.settings);
        if (rRes.ok) setReport(rData.report);
      } catch {
        onNotify('Could not load settings.', 'error');
      }
    };
    load();
  }, []);

  if (!settings) {
    return <div className="text-sm text-slate-500">Loading settings...</div>;
  }

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await authFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      if (!res.ok) throw new Error('Could not save settings.');
      onNotify('Settings saved.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Save failed.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handlePreviewDigest = async (sendTest = false) => {
    setLoadingDigest(true);
    try {
      const res = await authFetch('/api/digest/preview', {
        method: 'POST',
        body: JSON.stringify({ sendTest }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not preview digest.');
      if (data.empty) {
        setDigestPreview(data.message);
      } else {
        setDigestPreview(data.digest.text);
        if (sendTest) {
          onNotify(
            data.mode === 'console'
              ? 'Preview logged to server console (RESEND_API_KEY not set).'
              : 'Test digest sent via email.',
          );
        }
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Preview failed.', 'error');
    } finally {
      setLoadingDigest(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <p className="text-sm text-slate-500 mb-1">Preferences, staples, and reminders</p>
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">Settings</h1>
      </div>

      {/* Diet & Allergies */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">Diet &amp; allergies</h2>
        <div className="flex flex-wrap gap-2">
          {DIET_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => setSettings({ ...settings, diet: opt.value })}
              className={`min-h-[40px] px-4 rounded-lg text-sm font-medium border cursor-pointer ${
                settings.diet === opt.value
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="space-y-2">
          <label className="block text-xs font-medium text-slate-700">
            Allergies (strictly excluded from every meal idea)
          </label>
          <div className="flex gap-2">
            <input
              value={allergyInput}
              onChange={(e) => setAllergyInput(e.target.value)}
              placeholder="e.g. Peanuts, Shellfish, Dairy"
              className="flex-1 min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm"
            />
            <button
              type="button"
              onClick={() => {
                const v = allergyInput.trim();
                if (!v || settings.allergies.includes(v)) return;
                setSettings({ ...settings, allergies: [...settings.allergies, v] });
                setAllergyInput('');
              }}
              className="min-h-[40px] px-4 rounded-lg border border-slate-300 text-sm font-medium text-slate-800 cursor-pointer"
            >
              Add
            </button>
          </div>
          {settings.allergies.length > 0 && (
            <div className="divide-y divide-slate-100 border-t border-slate-100 pt-1">
              {settings.allergies.map((a) => (
                <div key={a} className="py-2 flex items-center justify-between text-sm">
                  <span className="text-slate-800">{a}</span>
                  <button
                    onClick={() =>
                      setSettings({ ...settings, allergies: settings.allergies.filter((x) => x !== a) })
                    }
                    className="text-xs text-red-700 hover:underline cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Staples minimum quantity */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Staples list &amp; minimum stock</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Used when building your weekly shopping list automatically.
          </p>
        </div>

        <div className="divide-y divide-slate-100">
          {settings.staples.map((st, idx) => (
            <div key={idx} className="py-2.5 flex items-center justify-between gap-3 text-sm">
              <div className="min-w-0">
                <span className="font-medium text-slate-900">{st.name}</span>
                <span className="text-xs text-slate-500 ml-2">
                  min {st.minQty} {st.unit} · {st.category}
                </span>
              </div>
              <button
                onClick={() =>
                  setSettings({
                    ...settings,
                    staples: settings.staples.filter((_, i) => i !== idx),
                  })
                }
                aria-label={`Remove ${st.name}`}
                className="min-h-[36px] min-w-[36px] text-slate-400 hover:text-red-700 flex items-center justify-center cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-100">
          <input
            value={newStaple.name}
            onChange={(e) => setNewStaple({ ...newStaple, name: e.target.value })}
            placeholder="Staple name"
            className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm"
          />
          <input
            type="number"
            step="0.1"
            min="0.1"
            value={newStaple.minQty}
            onChange={(e) => setNewStaple({ ...newStaple, minQty: Number(e.target.value) })}
            className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm font-mono"
          />
          <select
            value={newStaple.unit}
            onChange={(e) => setNewStaple({ ...newStaple, unit: e.target.value })}
            className="min-h-[40px] px-2 rounded-lg border border-slate-300 text-sm bg-white"
          >
            {KITCHEN_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
          <div className="flex gap-2">
            <select
              value={newStaple.category}
              onChange={(e) => setNewStaple({ ...newStaple, category: e.target.value })}
              className="flex-1 min-h-[40px] px-2 rounded-lg border border-slate-300 text-sm bg-white"
            >
              {KITCHEN_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <button
              type="button"
              onClick={() => {
                if (!newStaple.name.trim()) return;
                setSettings({ ...settings, staples: [...settings.staples, newStaple] });
                setNewStaple({ name: '', minQty: 1, unit: 'kg', category: 'Grains & Pulses' });
              }}
              aria-label="Add staple"
              className="min-h-[40px] px-3 rounded-lg bg-slate-900 text-white flex items-center justify-center cursor-pointer"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </div>
      </section>

      {/* Reminder Email Settings */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">Daily digest &amp; monthly report (9:00 AM IST)</h2>
        <div className="space-y-3">
          <label className="flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.reminderEmailEnabled}
              onChange={(e) => setSettings({ ...settings, reminderEmailEnabled: e.target.checked })}
              className="w-4 h-4 accent-teal-700"
            />
            Send one combined daily email (bills due in 3d / 1d, overdue, renewals, expiring items)
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.monthlyReportEnabled}
              onChange={(e) => setSettings({ ...settings, monthlyReportEnabled: e.target.checked })}
              className="w-4 h-4 accent-teal-700"
            />
            Send monthly household savings report on the 1st of each month
          </label>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Reminder email address</label>
            <input
              type="email"
              value={settings.reminderEmail}
              onChange={(e) => setSettings({ ...settings, reminderEmail: e.target.value })}
              className="w-full max-w-sm min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm"
            />
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => handlePreviewDigest(false)}
              disabled={loadingDigest}
              className="min-h-[38px] px-3.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-800 flex items-center gap-1.5 cursor-pointer"
            >
              <Mail className="w-3.5 h-3.5" />
              Preview today&apos;s digest
            </button>
            <button
              type="button"
              onClick={() => handlePreviewDigest(true)}
              disabled={loadingDigest}
              className="min-h-[38px] px-3.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-800 cursor-pointer"
            >
              Send test email
            </button>
          </div>
          {digestPreview && (
            <pre className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono whitespace-pre-wrap text-slate-700">
              {digestPreview}
            </pre>
          )}
        </div>
      </section>

      {/* Monthly report summary */}
      {report && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Monthly report · {report.month}</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
            <div>
              <p className="text-slate-500">On-time bills</p>
              <p className="text-lg font-semibold font-mono text-slate-900">
                {report.billsPaidOnTime} / {report.totalBillsPaidCount}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Total spend</p>
              <p className="text-lg font-semibold font-mono text-slate-900">{formatINR(report.totalSpend)}</p>
            </div>
            <div>
              <p className="text-slate-500">Food wasted</p>
              <p className="text-lg font-semibold font-mono text-red-700">{formatINR(report.foodWastedTotal)}</p>
            </div>
            <div>
              <p className="text-slate-500">Grocery orders</p>
              <p className="text-lg font-semibold font-mono text-slate-900">
                {report.groceryOrdersCount} ({formatINR(report.deliveryFeesPaid)} fees)
              </p>
            </div>
          </div>
          <p className="text-xs text-slate-500">
            {report.lateFeesAvoidedNote}. Potential savings from unused subscriptions: {formatINR(report.possibleYearlySavings)}/year.
          </p>
        </section>
      )}

      <div className="flex justify-end">
        <button
          onClick={handleSave}
          disabled={saving}
          className="min-h-[44px] px-6 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-medium cursor-pointer"
        >
          {saving ? 'Saving...' : 'Save settings'}
        </button>
      </div>
    </div>
  );
}
