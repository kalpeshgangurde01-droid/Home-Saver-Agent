export const BILL_CATEGORIES = [
  'Credit card',
  'Electricity',
  'Mobile',
  'Broadband',
  'EMI',
  'OTT',
  'Gym',
  'Cloud storage',
  'App',
  'Insurance',
  'Delivery membership',
  'Other',
] as const;

export const BILL_CYCLES = ['monthly', 'quarterly', 'yearly', 'one-time'] as const;

export const PAYMENT_METHODS = ['card', 'UPI autopay', 'net banking', 'cash'] as const;

export const LAST_USED_OPTIONS = [
  { value: 'used_this_week', label: 'Used this week' },
  { value: 'used_this_month', label: 'Used this month' },
  { value: 'not_used_30_plus', label: 'Not used in 30+ days' },
  { value: 'unknown', label: 'Not checked yet' },
] as const;

export const KITCHEN_CATEGORIES = [
  'Dairy',
  'Vegetables',
  'Fruits',
  'Grains & Pulses',
  'Snacks',
  'Spices',
  'Frozen',
  'Beverages',
  'Cleaning',
  'Other',
] as const;

export const KITCHEN_UNITS = ['kg', 'g', 'L', 'ml', 'pcs', 'packet'] as const;

export const STORAGE_LOCATIONS = ['Fridge', 'Freezer', 'Pantry'] as const;

export const GROCERY_PLATFORMS = ['Blinkit', 'Zepto', 'BigBasket', 'Instamart', 'Local store', 'Other'] as const;

export const WASTE_REASONS = [
  'Expired',
  'Spoiled early',
  'Cooked too much',
  'Forgot about it',
  'Other',
] as const;

export const DIET_OPTIONS = [
  { value: 'veg', label: 'Vegetarian' },
  { value: 'egg', label: 'Eggetarian' },
  { value: 'non-veg', label: 'Non-vegetarian' },
] as const;

export interface StapleItem {
  name: string;
  minQty: number;
  unit: string;
  category: string;
}

export interface HouseholdSettingsDTO {
  name: string;
  householdCode: string;
  diet: 'veg' | 'egg' | 'non-veg';
  allergies: string[];
  staples: StapleItem[];
  reminderEmail: string;
  remindersOn: boolean;
  monthlyReportOn: boolean;
}

export interface PaymentDTO {
  id: number;
  name: string;
  category: string;
  amount: number;
  cycle: string;
  nextDueDate: string;
  method: string;
  autoDebit: boolean;
  lastUsedStatus: string;
  lastUsedDate: string | null;
  isActive: boolean;
  notes: string | null;
}

export interface InventoryItemDTO {
  id: number;
  name: string;
  normalizedName: string;
  category: string;
  qty: number;
  unit: string;
  storage: string;
  purchaseDate: string;
  expiryDate: string | null;
  expiryIsEstimated: boolean;
  price: number;
  platform: string;
  status: string;
}

export interface ShoppingListItemDTO {
  id: number;
  name: string;
  normalizedName: string;
  qty: number;
  unit: string;
  category: string;
  source: string;
  isChecked: boolean;
  notes: string | null;
  homeWarning?: string | null;
  lastPaid?: { price: number; platform: string; unit: string; date: string } | null;
  lowestPaid?: { price: number; platform: string; unit: string; date: string } | null;
}

export interface AgentProposal {
  id: string;
  kind: 'payment' | 'items';
  title: string;
  payload: Record<string, unknown> | Array<Record<string, unknown>>;
  meta?: {
    platform?: string;
    orderDate?: string;
    total?: number;
    deliveryFee?: number;
    feeSaved?: number;
    warnings?: string[];
  };
  saved?: boolean;
}

export interface ChatMessageDTO {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  proposals: AgentProposal[];
  toolsUsed: string[];
  createdAt: string;
}

export function normalizeItemName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(amul|mother dairy|nandini|aashirvaad|fortune|india gate|tata|fresh|organic|gold|taaza|toned|full cream|malai|pack|pouch)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatINR(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: Math.round(safe) === safe ? 0 : 2,
  }).format(safe);
}

/** Returns YYYY-MM-DD in Asia/Kolkata timezone */
export function getTodayIST(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

export function formatDateDDMMYYYY(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  return `${match[3]}-${match[2]}-${match[1]}`;
}

export function parseDDMMYYYYToISO(input: string): string | null {
  const trimmed = input.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(trimmed);
  if (!m) return null;
  const day = m[1].padStart(2, '0');
  const month = m[2].padStart(2, '0');
  const year = m[3];
  return `${year}-${month}-${day}`;
}

export function addDaysISO(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function daysBetweenISO(fromISO: string, toISO: string): number {
  const [fy, fm, fd] = fromISO.split('-').map(Number);
  const [ty, tm, td] = toISO.split('-').map(Number);
  const from = Date.UTC(fy, fm - 1, fd);
  const to = Date.UTC(ty, tm - 1, td);
  return Math.round((to - from) / 86400000);
}

export function advanceDueDateByCycle(isoDate: string, cycle: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (cycle === 'monthly') {
    dt.setUTCMonth(dt.getUTCMonth() + 1);
  } else if (cycle === 'quarterly') {
    dt.setUTCMonth(dt.getUTCMonth() + 3);
  } else if (cycle === 'yearly') {
    dt.setUTCFullYear(dt.getUTCFullYear() + 1);
  }
  return dt.toISOString().slice(0, 10);
}

export function toMonthlyEquivalent(amount: number, cycle: string): number {
  if (cycle === 'quarterly') return amount / 3;
  if (cycle === 'yearly') return amount / 12;
  if (cycle === 'one-time') return 0;
  return amount;
}

export function toYearlyEquivalent(amount: number, cycle: string): number {
  if (cycle === 'monthly') return amount * 12;
  if (cycle === 'quarterly') return amount * 4;
  if (cycle === 'yearly') return amount;
  return 0;
}

export function qtyToBaseUnit(qty: number, unit: string): { value: number; base: string } {
  if (unit === 'kg') return { value: qty * 1000, base: 'g' };
  if (unit === 'g') return { value: qty, base: 'g' };
  if (unit === 'L') return { value: qty * 1000, base: 'ml' };
  if (unit === 'ml') return { value: qty, base: 'ml' };
  return { value: qty, base: unit };
}
