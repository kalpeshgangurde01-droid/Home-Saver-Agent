import { useState, useRef } from 'react';
import {
  Camera,
  Check,
  Copy,
  MessageCircle,
  Plus,
  ShoppingCart,
  Trash2,
  Utensils,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import {
  GROCERY_PLATFORMS,
  KITCHEN_CATEGORIES,
  KITCHEN_UNITS,
  STORAGE_LOCATIONS,
  WASTE_REASONS,
  daysBetweenISO,
  formatDateDDMMYYYY,
  formatINR,
  getTodayIST,
  type InventoryItemDTO,
  type ShoppingListItemDTO,
} from '../shared/types';

export interface PriceLogEntry {
  normalizedName: string;
  itemName: string;
  lastPaid: { price: number; platform: string; qty: number; unit: string; date: string };
  lowestPaid: { price: number; platform: string; qty: number; unit: string; date: string };
  historyCount: number;
}

interface MealIdea {
  title: string;
  timeMinutes: number;
  usesExpiring: string[];
  otherIngredients: string[];
  steps: string[];
  allergySafeNote: string;
}

interface ConfirmItemRow {
  name: string;
  category: string;
  qty: number;
  unit: string;
  storage: string;
  price: number;
  platform: string;
  expiryDate: string;
  expiryIsEstimated: boolean;
}

interface Props {
  items: InventoryItemDTO[];
  shoppingList: ShoppingListItemDTO[];
  priceLog: PriceLogEntry[];
  initialSubTab?: string;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

type KitchenSubTab = 'stock' | 'use_soon' | 'shopping' | 'meals' | 'prices';

const SAMPLE_BLINKIT_ORDER = `Blinkit Order #BL88421
1. Amul Taaza Toned Milk 1 L - Rs 68
2. Malai Paneer 200 g - Rs 92
3. Fresh Coriander 1 packet - Rs 18
4. Tomatoes 500 g - Rs 34
5. Aashirvaad Shudh Chakki Atta 5 kg - Rs 249
Total Paid: Rs 461 (Delivery Fee: Rs 0)`;

export function KitchenView({
  items,
  shoppingList,
  priceLog,
  initialSubTab,
  onRefresh,
  onNotify,
}: Props) {
  const today = getTodayIST();
  const [subTab, setSubTab] = useState<KitchenSubTab>(
    (initialSubTab as KitchenSubTab) || 'stock',
  );
  const [storageFilter, setStorageFilter] = useState<string>('All');
  const [busyId, setBusyId] = useState<number | null>(null);

  // Add item modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [addMode, setAddMode] = useState<'manual' | 'paste' | 'photo'>('manual');
  const [orderText, setOrderText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [estimating, setEstimating] = useState(false);
  const [confirmRows, setConfirmRows] = useState<ConfirmItemRow[] | null>(null);
  const [confirmMeta, setConfirmMeta] = useState<{
    platform: string;
    orderDate: string;
    total: number;
    deliveryFee: number;
    feeSaved: number;
  } | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [manual, setManual] = useState({
    name: '',
    category: 'Dairy',
    qty: '1',
    unit: 'L',
    storage: 'Fridge',
    purchaseDate: today,
    expiryDate: '',
    expiryIsEstimated: false,
    price: '',
    platform: 'Blinkit',
  });

  // Action modal for Used some / Wasted
  const [actionTarget, setActionTarget] = useState<{
    item: InventoryItemDTO;
    mode: 'used_some' | 'wasted';
  } | null>(null);
  const [actionQty, setActionQty] = useState('');
  const [wasteReason, setWasteReason] = useState<string>(WASTE_REASONS[0]);

  // Shopping list add state
  const [newShopName, setNewShopName] = useState('');
  const [newShopQty, setNewShopQty] = useState('1');
  const [newShopUnit, setNewShopUnit] = useState('L');
  const [shopWarning, setShopWarning] = useState<string | null>(null);
  const [buildingList, setBuildingList] = useState(false);

  // Meal ideas state
  const [meals, setMeals] = useState<MealIdea[]>([]);
  const [mealMeta, setMealMeta] = useState<{ diet: string; allergies: string[]; safetyNote: string } | null>(null);
  const [loadingMeals, setLoadingMeals] = useState(false);

  const expiringItems = items.filter((i) => {
    if (!i.expiryDate) return false;
    return daysBetweenISO(today, i.expiryDate) <= 3;
  });

  const visibleStock = (subTab === 'use_soon' ? expiringItems : items).filter(
    (i) => storageFilter === 'All' || i.storage === storageFilter,
  );

  const openAddModal = (mode: 'manual' | 'paste' | 'photo' = 'manual') => {
    setAddMode(mode);
    setConfirmRows(null);
    setConfirmMeta(null);
    setOrderText('');
    setModalOpen(true);
  };

  const handleEstimateExpiry = async () => {
    if (!manual.name.trim()) {
      onNotify('Enter the item name first.', 'error');
      return;
    }
    setEstimating(true);
    try {
      const res = await authFetch('/api/kitchen/estimate-expiry', {
        method: 'POST',
        body: JSON.stringify({
          name: manual.name.trim(),
          storage: manual.storage,
          purchaseDate: manual.purchaseDate,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not estimate.');
      setManual((prev) => ({
        ...prev,
        expiryDate: data.expiryDate,
        expiryIsEstimated: true,
      }));
      onNotify(`Estimated expiry set to ${formatDateDDMMYYYY(data.expiryDate)} (Estimated).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Estimate failed.', 'error');
    } finally {
      setEstimating(false);
    }
  };

  const handleManualReview = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manual.name.trim()) return;
    setConfirmRows([
      {
        name: manual.name.trim(),
        category: manual.category,
        qty: Number(manual.qty) || 1,
        unit: manual.unit,
        storage: manual.storage,
        price: Number(manual.price) || 0,
        platform: manual.platform,
        expiryDate: manual.expiryDate || today,
        expiryIsEstimated: manual.expiryIsEstimated || !manual.expiryDate,
      },
    ]);
    setConfirmMeta({
      platform: manual.platform,
      orderDate: manual.purchaseDate,
      total: Number(manual.price) || 0,
      deliveryFee: 0,
      feeSaved: 0,
    });
  };

  const handleParseOrderText = async () => {
    if (!orderText.trim()) return;
    setParsing(true);
    try {
      const res = await authFetch('/api/kitchen/parse-order', {
        method: 'POST',
        body: JSON.stringify({ text: orderText }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not parse order text.');
      setConfirmRows(
        (data.items || []).map((it: Record<string, unknown>) => ({
          name: String(it['name'] ?? ''),
          category: String(it['category'] ?? 'Other'),
          qty: Number(it['qty'] ?? 1),
          unit: String(it['unit'] ?? 'pcs'),
          storage: String(it['storage'] ?? 'Fridge'),
          price: Number(it['price'] ?? 0),
          platform: String(it['platform'] ?? data.platform ?? 'Other'),
          expiryDate: String(it['estimatedExpiryDate'] ?? today),
          expiryIsEstimated: true,
        })),
      );
      setConfirmMeta({
        platform: data.platform || 'Other',
        orderDate: data.orderDate || today,
        total: Number(data.total ?? 0),
        deliveryFee: Number(data.deliveryFee ?? 0),
        feeSaved: Number(data.feeSaved ?? 0),
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Order parse failed.', 'error');
    } finally {
      setParsing(false);
    }
  };

  const handleReceiptUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParsing(true);
    try {
      const reader = new FileReader();
      const base64: string = await new Promise((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Could not read file.'));
        reader.readAsDataURL(file);
      });
      const res = await authFetch('/api/kitchen/parse-receipt', {
        method: 'POST',
        body: JSON.stringify({ imageBase64: base64, mimeType: file.type || 'image/jpeg' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not scan receipt.');
      setConfirmRows(
        (data.items || []).map((it: Record<string, unknown>) => ({
          name: String(it['name'] ?? ''),
          category: String(it['category'] ?? 'Other'),
          qty: Number(it['qty'] ?? 1),
          unit: String(it['unit'] ?? 'pcs'),
          storage: String(it['storage'] ?? 'Fridge'),
          price: Number(it['price'] ?? 0),
          platform: String(it['platform'] ?? data.platform ?? 'Other'),
          expiryDate: String(it['estimatedExpiryDate'] ?? today),
          expiryIsEstimated: true,
        })),
      );
      setConfirmMeta({
        platform: data.platform || 'Other',
        orderDate: data.orderDate || today,
        total: Number(data.total ?? 0),
        deliveryFee: Number(data.deliveryFee ?? 0),
        feeSaved: Number(data.feeSaved ?? 0),
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Receipt scan failed.', 'error');
    } finally {
      setParsing(false);
    }
  };

  const handleConfirmSaveItems = async () => {
    if (!confirmRows || confirmRows.length === 0) return;
    setSaving(true);
    try {
      const res = await authFetch('/api/kitchen/items', {
        method: 'POST',
        body: JSON.stringify({
          items: confirmRows.map((r) => ({
            name: r.name,
            category: r.category,
            qty: Number(r.qty) || 1,
            unit: r.unit,
            storage: r.storage,
            purchaseDate: confirmMeta?.orderDate || today,
            expiryDate: r.expiryDate || null,
            expiryIsEstimated: r.expiryIsEstimated,
            price: Number(r.price) || 0,
            platform: r.platform,
          })),
          orderMeta: confirmMeta ?? undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save items.');
      await onRefresh();
      setModalOpen(false);
      setConfirmRows(null);
      setConfirmMeta(null);
      onNotify(`Saved ${confirmRows.length} item${confirmRows.length === 1 ? '' : 's'} to kitchen stock.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Save failed.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleItemAction = async (
    itemId: number,
    action: 'used_up' | 'used_some' | 'wasted',
    qty?: number,
    reason?: string,
  ) => {
    setBusyId(itemId);
    try {
      const res = await authFetch(`/api/kitchen/items/${itemId}/action`, {
        method: 'POST',
        body: JSON.stringify({ action, qty, reason }),
      });
      if (!res.ok) throw new Error('Could not update item.');
      await onRefresh();
      setActionTarget(null);
      onNotify(
        action === 'used_up'
          ? 'Marked as used up.'
          : action === 'wasted'
            ? 'Logged as wasted.'
            : 'Updated remaining quantity.',
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Action failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleAddShoppingItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newShopName.trim()) return;
    setShopWarning(null);
    try {
      const res = await authFetch('/api/shopping-list', {
        method: 'POST',
        body: JSON.stringify({
          name: newShopName.trim(),
          qty: Number(newShopQty) || 1,
          unit: newShopUnit,
          source: 'manual',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not add item.');
      if (data.warning) {
        setShopWarning(data.warning);
      }
      setNewShopName('');
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Add failed.', 'error');
    }
  };

  const handleBuildWeeklyList = async () => {
    setBuildingList(true);
    try {
      const res = await authFetch('/api/shopping-list/build', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not build list.');
      await onRefresh();
      onNotify(
        data.added?.length
          ? `Added ${data.added.length} low-stock staple${data.added.length === 1 ? '' : 's'} to your weekly order.`
          : 'All staples are already stocked or on your list.',
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Build failed.', 'error');
    } finally {
      setBuildingList(false);
    }
  };

  const handleToggleShop = async (id: number, checked: boolean) => {
    try {
      await authFetch(`/api/shopping-list/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isChecked: checked }),
      });
      await onRefresh();
    } catch {
      onNotify('Could not update item.', 'error');
    }
  };

  const handleDeleteShop = async (id: number) => {
    try {
      await authFetch(`/api/shopping-list/${id}`, { method: 'DELETE' });
      await onRefresh();
    } catch {
      onNotify('Could not remove item.', 'error');
    }
  };

  const formatWeeklyOrderText = () => {
    const unchecked = shoppingList.filter((i) => !i.isChecked);
    const grouped = new Map<string, ShoppingListItemDTO[]>();
    for (const item of unchecked) {
      const list = grouped.get(item.category) ?? [];
      list.push(item);
      grouped.set(item.category, list);
    }
    const lines = ['Weekly Grocery Order (Home Saver Agent):', ''];
    for (const [cat, list] of grouped.entries()) {
      lines.push(`${cat}:`);
      for (const it of list) {
        const hint = it.lowestPaid ? ` (best seen: ${formatINR(it.lowestPaid.price)} on ${it.lowestPaid.platform})` : '';
        lines.push(`- ${it.name}: ${it.qty} ${it.unit}${hint}`);
      }
      lines.push('');
    }
    return lines.join('\n').trim();
  };

  const handleCopyList = async () => {
    try {
      await navigator.clipboard.writeText(formatWeeklyOrderText());
      onNotify('Weekly order list copied.');
    } catch {
      onNotify('Could not copy automatically.', 'error');
    }
  };

  const handleShareWhatsApp = () => {
    const text = encodeURIComponent(formatWeeklyOrderText());
    const link = document.createElement('a');
    link.href = `https://wa.me/?text=${text}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.click();
  };

  const handleLoadMeals = async () => {
    setLoadingMeals(true);
    try {
      const res = await authFetch('/api/kitchen/meals', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not suggest meals.');
      setMeals(data.meals || []);
      setMealMeta({
        diet: data.diet,
        allergies: data.allergies || [],
        safetyNote: data.safetyNote,
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Meal generation failed.', 'error');
    } finally {
      setLoadingMeals(false);
    }
  };

  // Group shopping list by category for "One planned weekly order"
  const groupedShopping = new Map<string, ShoppingListItemDTO[]>();
  for (const item of shoppingList) {
    const arr = groupedShopping.get(item.category) ?? [];
    arr.push(item);
    groupedShopping.set(item.category, arr);
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-sm text-slate-500 mb-1">
            Module B · {items.length} items at home · {expiringItems.length} expiring soon
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            Kitchen &amp; Groceries
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => openAddModal('paste')}
            className="min-h-[42px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-medium text-slate-800 whitespace-nowrap cursor-pointer"
          >
            Paste order
          </button>
          <button
            onClick={() => openAddModal('photo')}
            className="min-h-[42px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-medium text-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Camera className="w-4 h-4" />
            Scan bill
          </button>
          <button
            onClick={() => openAddModal('manual')}
            className="min-h-[42px] px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Quick add
          </button>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto">
        {(
          [
            { key: 'stock', label: `Stock (${items.length})` },
            { key: 'use_soon', label: `Use soon (${expiringItems.length})` },
            { key: 'shopping', label: `Weekly list (${shoppingList.filter((i) => !i.isChecked).length})` },
            { key: 'meals', label: 'Meal ideas' },
            { key: 'prices', label: 'Price log' },
          ] as Array<{ key: KitchenSubTab; label: string }>
        ).map((t) => (
          <button
            key={t.key}
            onClick={() => setSubTab(t.key)}
            className={`min-h-[38px] px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === t.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Stock / Use Soon views */}
      {(subTab === 'stock' || subTab === 'use_soon') && (
        <div className="space-y-4">
          <div className="flex items-center gap-2 overflow-x-auto">
            {['All', ...STORAGE_LOCATIONS].map((loc) => (
              <button
                key={loc}
                onClick={() => setStorageFilter(loc)}
                className={`min-h-[34px] px-3 py-1 rounded-md text-xs font-medium border whitespace-nowrap cursor-pointer ${
                  storageFilter === loc
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                }`}
              >
                {loc}
              </button>
            ))}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {visibleStock.length === 0 ? (
              <div className="p-8 text-center">
                <img
                  src="/src/assets/images/kitchen_pantry_fresh_1797656225050.jpg"
                  alt="Neatly organized Indian pantry staples"
                  referrerPolicy="no-referrer"
                  className="w-56 h-36 object-cover rounded-lg mx-auto mb-4 opacity-90"
                />
                <p className="text-sm text-slate-600 mb-3">
                  {subTab === 'use_soon'
                    ? 'Nothing expiring in the next 3 days.'
                    : 'No items in this storage location yet.'}
                </p>
                <button
                  onClick={() => openAddModal('paste')}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-medium cursor-pointer"
                >
                  Paste a grocery order
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleStock.map((item) => {
                  const daysLeft = item.expiryDate ? daysBetweenISO(today, item.expiryDate) : null;
                  return (
                    <div
                      key={item.id}
                      className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900">{item.name}</p>
                        <p className="text-xs text-slate-500 mt-1">
                          {item.qty} {item.unit} · {item.storage} · {item.category} · {item.platform}
                          {item.price > 0 ? ` (${formatINR(item.price)})` : ''} ·{' '}
                          {daysLeft === null ? (
                            'No expiry set'
                          ) : (
                            <span
                              className={
                                daysLeft < 0
                                  ? 'text-red-700 font-medium'
                                  : daysLeft <= 3
                                    ? 'text-amber-700 font-medium'
                                    : 'text-slate-600'
                              }
                            >
                              {item.expiryIsEstimated ? 'Estimated · ' : ''}
                              {daysLeft < 0
                                ? `Expired ${formatDateDDMMYYYY(item.expiryDate)}`
                                : daysLeft === 0
                                  ? 'Expires today'
                                  : daysLeft === 1
                                    ? 'Expires tomorrow'
                                    : `Exp ${formatDateDDMMYYYY(item.expiryDate)} (${daysLeft}d)`}
                            </span>
                          )}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          onClick={() => handleItemAction(item.id, 'used_up')}
                          disabled={busyId === item.id}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-800 cursor-pointer"
                        >
                          Used up
                        </button>
                        <button
                          onClick={() => {
                            setActionTarget({ item, mode: 'used_some' });
                            setActionQty(String(Math.max(0.1, Number((item.qty / 2).toFixed(2)))));
                          }}
                          disabled={busyId === item.id}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-800 cursor-pointer"
                        >
                          Used some
                        </button>
                        <button
                          onClick={() => {
                            setActionTarget({ item, mode: 'wasted' });
                            setActionQty(String(item.qty));
                            setWasteReason(WASTE_REASONS[0]);
                          }}
                          disabled={busyId === item.id}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-medium text-red-800 cursor-pointer"
                        >
                          Wasted
                        </button>
                      </div>
                    </div>
                  );
                })}
                <div className="px-5 py-2.5 bg-slate-50 text-xs text-slate-500">
                  Estimated dates are only a guide. If in doubt, throw it out.
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Shopping List / Weekly Planned Order */}
      {subTab === 'shopping' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddShoppingItem}
            className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3"
          >
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                value={newShopName}
                onChange={(e) => setNewShopName(e.target.value)}
                placeholder="Add item (e.g. Milk, Paneer, Atta)"
                className="flex-1 min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
              />
              <div className="flex gap-2">
                <input
                  type="number"
                  step="0.1"
                  min="0.1"
                  value={newShopQty}
                  onChange={(e) => setNewShopQty(e.target.value)}
                  className="w-20 min-h-[42px] px-2.5 rounded-lg border border-slate-300 text-sm font-mono tabular-nums"
                />
                <select
                  value={newShopUnit}
                  onChange={(e) => setNewShopUnit(e.target.value)}
                  className="w-24 min-h-[42px] px-2 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  {KITCHEN_UNITS.map((u) => (
                    <option key={u} value={u}>{u}</option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="min-h-[42px] px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium whitespace-nowrap cursor-pointer"
                >
                  Add
                </button>
              </div>
            </div>

            {shopWarning && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                <strong>Already at home:</strong> {shopWarning}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={handleBuildWeeklyList}
                disabled={buildingList}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-800 flex items-center gap-1.5 cursor-pointer"
              >
                <ShoppingCart className="w-3.5 h-3.5" />
                {buildingList ? 'Checking staples...' : 'Build from low-stock staples'}
              </button>

              {shoppingList.some((i) => !i.isChecked) && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyList}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-800 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copy list
                  </button>
                  <button
                    type="button"
                    onClick={handleShareWhatsApp}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    Share on WhatsApp
                  </button>
                </div>
              )}
            </div>
          </form>

          {shoppingList.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
              Your weekly order list is empty. Click &ldquo;Build from low-stock staples&rdquo; or add an item above.
            </div>
          ) : (
            <div className="space-y-4">
              {Array.from(groupedShopping.entries()).map(([category, list]) => (
                <div key={category} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3 bg-slate-50 border-b border-slate-100 text-xs font-semibold text-slate-700">
                    {category}
                  </div>
                  <div className="divide-y divide-slate-100">
                    {list.map((it) => (
                      <div key={it.id} className="px-5 py-3.5 flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={it.isChecked}
                            onChange={(e) => handleToggleShop(it.id, e.target.checked)}
                            className="w-5 h-5 mt-0.5 accent-teal-700 cursor-pointer shrink-0"
                          />
                          <div className="min-w-0">
                            <p className={`text-sm font-medium ${it.isChecked ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                              {it.name} · {it.qty} {it.unit}
                            </p>
                            {it.homeWarning && !it.isChecked && (
                              <p className="text-xs text-amber-800 mt-0.5">{it.homeWarning}</p>
                            )}
                            {it.lowestPaid && (
                              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                                Lowest paid: {formatINR(it.lowestPaid.price)} ({it.lowestPaid.platform})
                                {it.lastPaid ? ` · Last paid: ${formatINR(it.lastPaid.price)} (${it.lastPaid.platform})` : ''}
                              </p>
                            )}
                          </div>
                        </div>
                        <button
                          onClick={() => handleDeleteShop(it.id)}
                          aria-label={`Remove ${it.name}`}
                          className="min-h-[36px] min-w-[36px] rounded-lg text-slate-400 hover:text-red-700 flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Meal Ideas */}
      {subTab === 'meals' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Simple Indian home meals</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Uses expiring items first and strictly follows the diet and allergies saved in Settings.
              </p>
            </div>
            <button
              onClick={handleLoadMeals}
              disabled={loadingMeals}
              className="min-h-[42px] px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-medium flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Utensils className="w-4 h-4" />
              {loadingMeals ? 'Planning meals...' : 'Suggest meals for tonight'}
            </button>
          </div>

          {mealMeta && (
            <p className="text-xs text-slate-500">
              Diet: <strong>{mealMeta.diet}</strong> · Excluded allergies:{' '}
              <strong>{mealMeta.allergies.length ? mealMeta.allergies.join(', ') : 'None'}</strong> · {mealMeta.safetyNote}
            </p>
          )}

          {meals.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {meals.map((m, idx) => (
                <div key={idx} className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
                  <div>
                    <p className="text-xs text-teal-700 font-medium mb-1">{m.timeMinutes} min</p>
                    <h3 className="text-base font-semibold text-slate-900 mb-2">{m.title}</h3>
                    {m.usesExpiring.length > 0 && (
                      <p className="text-xs text-amber-800 mb-2">
                        Uses soon: {m.usesExpiring.join(', ')}
                      </p>
                    )}
                    <p className="text-xs text-slate-600 mb-3">
                      Also uses: {m.otherIngredients.join(', ')}
                    </p>
                    <ol className="text-xs text-slate-700 space-y-1.5 list-decimal list-inside">
                      {m.steps.map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                    </ol>
                  </div>
                  <p className="mt-4 pt-3 border-t border-slate-100 text-[11px] text-emerald-800">
                    {m.allergySafeNote}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Price Log */}
      {subTab === 'prices' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100">
            <h2 className="text-base font-semibold text-slate-900">Your personal price log</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Based only on your past logged orders across Blinkit, Zepto, BigBasket, and Instamart. No scraping.
            </p>
          </div>
          {priceLog.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-600">
              No past prices logged yet. Add a grocery order to start tracking prices.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-100">
                  <tr>
                    <th className="text-left font-medium px-5 py-3">Item</th>
                    <th className="text-right font-medium px-5 py-3">Last paid</th>
                    <th className="text-right font-medium px-5 py-3">Lowest paid</th>
                    <th className="text-right font-medium px-5 py-3">Entries</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {priceLog.map((p) => (
                    <tr key={p.normalizedName} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3 font-medium text-slate-900">{p.itemName}</td>
                      <td className="px-5 py-3 text-right font-mono text-slate-700">
                        {formatINR(p.lastPaid.price)} · {p.lastPaid.platform}
                        <div className="text-[11px] font-sans text-slate-400">
                          {p.lastPaid.qty} {p.lastPaid.unit} · {formatDateDDMMYYYY(p.lastPaid.date)}
                        </div>
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-emerald-700 font-medium">
                        {formatINR(p.lowestPaid.price)} · {p.lowestPaid.platform}
                        <div className="text-[11px] font-sans text-slate-400 font-normal">
                          {p.lowestPaid.qty} {p.lowestPaid.unit} · {formatDateDDMMYYYY(p.lowestPaid.date)}
                        </div>
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-slate-500">{p.historyCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Add Items Modal (Quick Add / Paste Order / Scan Bill Photo + Confirm Screen) */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl border border-slate-200 max-h-[92vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between sticky top-0 bg-white">
              <h2 className="text-base font-semibold text-slate-900">
                {confirmRows ? 'Confirm items before saving' : 'Add kitchen items'}
              </h2>
              <button
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="min-h-[38px] min-w-[38px] rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {confirmRows ? (
                <div className="space-y-4">
                  <p className="text-xs text-slate-600">
                    Review quantities, prices, and expiry dates. Dates marked &ldquo;Estimated&rdquo; are a guide only.
                  </p>
                  <div className="space-y-3">
                    {confirmRows.map((row, idx) => (
                      <div key={idx} className="p-3 rounded-lg border border-slate-200 space-y-2">
                        <div className="flex items-center gap-2">
                          <input
                            value={row.name}
                            onChange={(e) => {
                              const next = [...confirmRows];
                              next[idx] = { ...row, name: e.target.value };
                              setConfirmRows(next);
                            }}
                            className="flex-1 min-h-[38px] px-2.5 rounded-md border border-slate-300 text-sm font-medium"
                          />
                          <button
                            onClick={() => setConfirmRows(confirmRows.filter((_, i) => i !== idx))}
                            aria-label="Remove row"
                            className="min-h-[38px] min-w-[38px] text-slate-400 hover:text-red-700 flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                          <input
                            type="number"
                            step="0.1"
                            value={row.qty}
                            onChange={(e) => {
                              const next = [...confirmRows];
                              next[idx] = { ...row, qty: Number(e.target.value) };
                              setConfirmRows(next);
                            }}
                            className="min-h-[36px] px-2 rounded-md border border-slate-300 font-mono"
                            aria-label="Quantity"
                          />
                          <select
                            value={row.unit}
                            onChange={(e) => {
                              const next = [...confirmRows];
                              next[idx] = { ...row, unit: e.target.value };
                              setConfirmRows(next);
                            }}
                            className="min-h-[36px] px-2 rounded-md border border-slate-300 bg-white"
                          >
                            {KITCHEN_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                          </select>
                          <input
                            type="number"
                            step="0.01"
                            value={row.price}
                            onChange={(e) => {
                              const next = [...confirmRows];
                              next[idx] = { ...row, price: Number(e.target.value) };
                              setConfirmRows(next);
                            }}
                            placeholder="₹"
                            className="min-h-[36px] px-2 rounded-md border border-slate-300 font-mono"
                          />
                          <input
                            type="date"
                            value={row.expiryDate}
                            onChange={(e) => {
                              const next = [...confirmRows];
                              next[idx] = { ...row, expiryDate: e.target.value, expiryIsEstimated: false };
                              setConfirmRows(next);
                            }}
                            className="min-h-[36px] px-2 rounded-md border border-slate-300 font-mono"
                          />
                        </div>
                        <p className="text-[11px] text-slate-500">
                          {row.storage} · {row.category} · {row.platform} ·{' '}
                          {row.expiryIsEstimated ? 'Estimated expiry' : 'User-set expiry'}
                        </p>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center justify-between pt-2">
                    <button
                      onClick={() => setConfirmRows(null)}
                      className="min-h-[42px] px-4 rounded-lg border border-slate-300 text-sm text-slate-700 cursor-pointer"
                    >
                      Back
                    </button>
                    <button
                      onClick={handleConfirmSaveItems}
                      disabled={saving}
                      className="min-h-[42px] px-5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-medium flex items-center gap-1.5 cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                      {saving ? 'Saving...' : `Save ${confirmRows.length} item${confirmRows.length === 1 ? '' : 's'}`}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                    <button
                      onClick={() => setAddMode('manual')}
                      className={`min-h-[38px] text-xs font-medium rounded-md cursor-pointer ${addMode === 'manual' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                    >
                      Quick add
                    </button>
                    <button
                      onClick={() => setAddMode('paste')}
                      className={`min-h-[38px] text-xs font-medium rounded-md cursor-pointer ${addMode === 'paste' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                    >
                      Paste order
                    </button>
                    <button
                      onClick={() => setAddMode('photo')}
                      className={`min-h-[38px] text-xs font-medium rounded-md cursor-pointer ${addMode === 'photo' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                    >
                      Bill photo
                    </button>
                  </div>

                  {addMode === 'manual' && (
                    <form onSubmit={handleManualReview} className="space-y-3">
                      <input
                        required
                        value={manual.name}
                        onChange={(e) => setManual({ ...manual, name: e.target.value })}
                        placeholder="Item name (e.g. Amul Taaza Milk)"
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
                      />
                      <div className="grid grid-cols-3 gap-2">
                        <input
                          type="number"
                          step="0.1"
                          value={manual.qty}
                          onChange={(e) => setManual({ ...manual, qty: e.target.value })}
                          className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono"
                        />
                        <select
                          value={manual.unit}
                          onChange={(e) => setManual({ ...manual, unit: e.target.value })}
                          className="min-h-[42px] px-2 rounded-lg border border-slate-300 text-sm bg-white"
                        >
                          {KITCHEN_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                        </select>
                        <input
                          type="number"
                          step="0.01"
                          value={manual.price}
                          onChange={(e) => setManual({ ...manual, price: e.target.value })}
                          placeholder="Price ₹"
                          className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono"
                        />
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <select
                          value={manual.category}
                          onChange={(e) => setManual({ ...manual, category: e.target.value })}
                          className="min-h-[42px] px-2 rounded-lg border border-slate-300 text-sm bg-white"
                        >
                          {KITCHEN_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>
                        <select
                          value={manual.storage}
                          onChange={(e) => setManual({ ...manual, storage: e.target.value })}
                          className="min-h-[42px] px-2 rounded-lg border border-slate-300 text-sm bg-white"
                        >
                          {STORAGE_LOCATIONS.map((s) => <option key={s} value={s}>{s}</option>)}
                        </select>
                        <select
                          value={manual.platform}
                          onChange={(e) => setManual({ ...manual, platform: e.target.value })}
                          className="min-h-[42px] px-2 rounded-lg border border-slate-300 text-sm bg-white"
                        >
                          {GROCERY_PLATFORMS.map((p) => <option key={p} value={p}>{p}</option>)}
                        </select>
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
                        <div className="flex-1">
                          <label className="block text-xs text-slate-600 mb-1">
                            Expiry date {manual.expiryIsEstimated ? '(Estimated)' : ''}
                          </label>
                          <input
                            type="date"
                            value={manual.expiryDate}
                            onChange={(e) => setManual({ ...manual, expiryDate: e.target.value, expiryIsEstimated: false })}
                            className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={handleEstimateExpiry}
                          disabled={estimating}
                          className="min-h-[42px] px-3.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-800 whitespace-nowrap cursor-pointer"
                        >
                          {estimating ? 'Estimating...' : 'Estimate expiry'}
                        </button>
                      </div>
                      <div className="flex justify-end pt-2">
                        <button
                          type="submit"
                          className="min-h-[42px] px-5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium cursor-pointer"
                        >
                          Review &amp; confirm
                        </button>
                      </div>
                    </form>
                  )}

                  {addMode === 'paste' && (
                    <div className="space-y-3">
                      <label className="block text-xs text-slate-700 font-medium">
                        Paste order summary from Blinkit, Zepto, BigBasket, or Swiggy Instamart
                      </label>
                      <textarea
                        rows={6}
                        value={orderText}
                        onChange={(e) => setOrderText(e.target.value)}
                        placeholder={SAMPLE_BLINKIT_ORDER}
                        className="w-full rounded-lg border border-slate-300 p-3 text-sm"
                      />
                      <div className="flex items-center justify-between pt-2">
                        <button
                          type="button"
                          onClick={() => setOrderText(SAMPLE_BLINKIT_ORDER)}
                          className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                        >
                          Try sample Blinkit order
                        </button>
                        <button
                          type="button"
                          onClick={handleParseOrderText}
                          disabled={parsing || !orderText.trim()}
                          className="min-h-[42px] px-4 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-medium cursor-pointer"
                        >
                          {parsing ? 'Extracting items...' : 'Extract items'}
                        </button>
                      </div>
                    </div>
                  )}

                  {addMode === 'photo' && (
                    <div className="space-y-4 text-center py-6">
                      <input
                        ref={fileRef}
                        type="file"
                        accept="image/*"
                        onChange={handleReceiptUpload}
                        className="hidden"
                      />
                      <Camera className="w-10 h-10 text-slate-400 mx-auto" />
                      <p className="text-sm text-slate-700">
                        Upload a clear photo of a paper grocery bill or app order screenshot.
                      </p>
                      <button
                        type="button"
                        onClick={() => fileRef.current?.click()}
                        disabled={parsing}
                        className="min-h-[44px] px-5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-medium cursor-pointer"
                      >
                        {parsing ? 'Reading receipt...' : 'Choose photo'}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Used some / Wasted action modal */}
      {actionTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-sm rounded-2xl border border-slate-200 p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              {actionTarget.mode === 'wasted' ? 'Log wasted item' : 'Used some'} · {actionTarget.item.name}
            </h3>
            <div>
              <label className="block text-xs text-slate-600 mb-1">
                Quantity ({actionTarget.item.unit}, available: {actionTarget.item.qty})
              </label>
              <input
                type="number"
                step="0.1"
                min="0.1"
                max={actionTarget.item.qty}
                value={actionQty}
                onChange={(e) => setActionQty(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono"
              />
            </div>
            {actionTarget.mode === 'wasted' && (
              <div>
                <label className="block text-xs text-slate-600 mb-1">Reason</label>
                <select
                  value={wasteReason}
                  onChange={(e) => setWasteReason(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  {WASTE_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setActionTarget(null)}
                className="min-h-[40px] px-4 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() =>
                  handleItemAction(
                    actionTarget.item.id,
                    actionTarget.mode,
                    Number(actionQty) || actionTarget.item.qty,
                    actionTarget.mode === 'wasted' ? wasteReason : 'Used some',
                  )
                }
                className="min-h-[40px] px-4 rounded-lg bg-teal-700 text-white text-xs font-medium cursor-pointer"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
