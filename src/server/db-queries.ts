import { and, asc, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { db, getDbConfig } from '../db/index.ts';
import {
  chatMessages,
  groceryOrders,
  householdSettings,
  households,
  inventoryItems,
  itemEvents,
  notificationsSent,
  paymentHistory,
  payments,
  priceHistory,
  rateLimits,
  shoppingListItems,
} from '../db/schema.ts';
import {
  addDaysISO,
  advanceDueDateByCycle,
  daysBetweenISO,
  formatDateDDMMYYYY,
  formatINR,
  getTodayIST,
  normalizeItemName,
  qtyToBaseUnit,
  toMonthlyEquivalent,
  toYearlyEquivalent,
  type StapleItem,
} from '../shared/types.ts';
import { DEFAULT_STAPLES } from './seed.ts';

const dbErr = (label: string, error: unknown): never => {
  console.error(`[DB] ${label}:`, error);
  const cfg = getDbConfig();
  if (!cfg.host || !cfg.user || !cfg.password || !cfg.database) {
    throw new Error(
      'Database environment variables are missing. Configure SQL_HOST, SQL_DB_NAME, SQL_USER, and SQL_PASSWORD (or Vercel POSTGRES_* variables) and redeploy.',
      { cause: error },
    );
  }
  const pgCode =
    (error as { code?: string; cause?: { code?: string } } | null)?.code ??
    (error as { cause?: { code?: string } } | null)?.cause?.code ??
    '';
  const msg = error instanceof Error ? error.message : '';

  if (pgCode === '42P01' || /does not exist/i.test(msg)) {
    throw new Error(
      'Database tables have not been created yet. Run drizzle/init.sql or push the Drizzle schema once against your PostgreSQL database.',
      { cause: error },
    );
  }
  if (pgCode === '28P01' || pgCode === '28000' || /password|ssl|pg_hba/i.test(msg)) {
    throw new Error(
      'Database sign-in or SSL failed. Check SQL_USER, SQL_PASSWORD, and set SQL_SSL=true for hosted PostgreSQL.',
      { cause: error },
    );
  }
  if (
    pgCode === 'ECONNREFUSED' ||
    pgCode === 'ENOTFOUND' ||
    pgCode === 'ETIMEDOUT' ||
    /ECONNREFUSED|ENOTFOUND|timeout/i.test(msg)
  ) {
    throw new Error(
      'Could not connect to the database server. Check SQL_HOST, SQL_PORT, and SQL_SSL settings.',
      { cause: error },
    );
  }
  throw new Error('Could not complete the database request. Please try again.', { cause: error });
};

export async function checkScopedRateLimit(
  scope: 'household' | 'ip',
  scopeKey: string,
  route: string,
  maxPerHour: number,
): Promise<{ allowed: boolean; remaining: number }> {
  try {
    const windowKey = new Date().toISOString().slice(0, 13); // YYYY-MM-DDTHH
    const [row] = await db
      .insert(rateLimits)
      .values({ scope, scopeKey, route, windowKey, count: 1, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: [rateLimits.scope, rateLimits.scopeKey, rateLimits.route, rateLimits.windowKey],
        set: {
          count: sql`${rateLimits.count} + 1`,
          updatedAt: new Date(),
        },
      })
      .returning();
    return {
      allowed: row.count <= maxPerHour,
      remaining: Math.max(0, maxPerHour - row.count),
    };
  } catch (error) {
    console.error('[DB] rateLimit error:', error);
    return { allowed: true, remaining: maxPerHour };
  }
}

export async function getScopedRateLimitCount(
  scope: 'household' | 'ip',
  scopeKey: string,
  route: string,
): Promise<number> {
  try {
    const windowKey = new Date().toISOString().slice(0, 13); // YYYY-MM-DDTHH
    const [row] = await db
      .select({ count: rateLimits.count })
      .from(rateLimits)
      .where(
        and(
          eq(rateLimits.scope, scope),
          eq(rateLimits.scopeKey, scopeKey),
          eq(rateLimits.route, route),
          eq(rateLimits.windowKey, windowKey),
        ),
      )
      .limit(1);
    return row?.count ?? 0;
  } catch (error) {
    console.error('[DB] getScopedRateLimitCount error:', error);
    return 0;
  }
}

export async function checkAiRateLimit(
  householdId: string,
  clientIp: string,
  route: string,
  maxPerHousehold = 45,
  maxPerIp = 90,
): Promise<{ allowed: boolean }> {
  const [hLim, ipLim] = await Promise.all([
    checkScopedRateLimit('household', householdId, route, maxPerHousehold),
    checkScopedRateLimit('ip', clientIp || 'unknown', route, maxPerIp),
  ]);
  return { allowed: hLim.allowed && ipLim.allowed };
}

export async function getHouseholdByCode(rawCode: string) {
  try {
    const normalized = rawCode.trim().toUpperCase();
    const [row] = await db
      .select()
      .from(households)
      .where(eq(households.householdCode, normalized))
      .limit(1);
    return row ?? null;
  } catch (error) {
    return dbErr('getHouseholdByCode', error);
  }
}

export async function clearAllHouseholdData(householdId: string) {
  try {
    await Promise.all([
      db.delete(chatMessages).where(eq(chatMessages.householdId, householdId)),
      db.delete(notificationsSent).where(eq(notificationsSent.householdId, householdId)),
      db.delete(shoppingListItems).where(eq(shoppingListItems.householdId, householdId)),
      db.delete(priceHistory).where(eq(priceHistory.householdId, householdId)),
      db.delete(groceryOrders).where(eq(groceryOrders.householdId, householdId)),
      db.delete(itemEvents).where(eq(itemEvents.householdId, householdId)),
      db.delete(inventoryItems).where(eq(inventoryItems.householdId, householdId)),
      db.delete(paymentHistory).where(eq(paymentHistory.householdId, householdId)),
      db.delete(payments).where(eq(payments.householdId, householdId)),
    ]);
    await db
      .update(householdSettings)
      .set({
        diet: 'veg',
        allergies: [],
        staples: DEFAULT_STAPLES,
        updatedAt: new Date(),
      })
      .where(eq(householdSettings.householdId, householdId));
    return true;
  } catch (error) {
    return dbErr('clearAllHouseholdData', error);
  }
}

export async function getHouseholdSettingsFull(householdId: string) {
  try {
    const [[hh], [st]] = await Promise.all([
      db.select().from(households).where(eq(households.id, householdId)).limit(1),
      db.select().from(householdSettings).where(eq(householdSettings.householdId, householdId)).limit(1),
    ]);
    return {
      name: hh?.name ?? 'My Household',
      householdCode: hh?.householdCode ?? '',
      reminderEmail: hh?.reminderEmail ?? '',
      remindersOn: hh?.remindersOn ?? false,
      monthlyReportOn: hh?.monthlyReportOn ?? false,
      diet: (st?.diet === 'non-veg' || st?.diet === 'egg' ? st.diet : 'veg') as 'veg' | 'egg' | 'non-veg',
      allergies: Array.isArray(st?.allergies) ? st.allergies : [],
      staples: Array.isArray(st?.staples) ? st.staples : DEFAULT_STAPLES,
    };
  } catch (error) {
    return dbErr('getHouseholdSettingsFull', error);
  }
}

export async function updateHouseholdSettingsFull(
  householdId: string,
  input: {
    name: string;
    diet: 'veg' | 'egg' | 'non-veg';
    allergies: string[];
    staples: StapleItem[];
    reminderEmail: string;
    remindersOn: boolean;
    monthlyReportOn: boolean;
  },
) {
  try {
    await db
      .update(households)
      .set({
        name: input.name.trim() || 'My Household',
        reminderEmail: input.reminderEmail.trim() || null,
        remindersOn: Boolean(input.remindersOn),
        monthlyReportOn: Boolean(input.monthlyReportOn),
        lastSeenAt: new Date(),
      })
      .where(eq(households.id, householdId));

    await db
      .insert(householdSettings)
      .values({
        householdId,
        diet: input.diet,
        allergies: input.allergies,
        staples: input.staples,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: householdSettings.householdId,
        set: {
          diet: input.diet,
          allergies: input.allergies,
          staples: input.staples,
          updatedAt: new Date(),
        },
      });

    return await getHouseholdSettingsFull(householdId);
  } catch (error) {
    return dbErr('updateHouseholdSettingsFull', error);
  }
}

export async function listPayments(
  householdId: string,
  filter?: { category?: string; status?: 'overdue' | 'due_7' | 'due_30' | 'all' | 'inactive' },
) {
  try {
    const rows = await db
      .select()
      .from(payments)
      .where(eq(payments.householdId, householdId))
      .orderBy(asc(payments.nextDueDate), asc(payments.name));

    const today = getTodayIST();
    return rows.filter((p) => {
      if (filter?.status === 'inactive') return !p.isActive;
      if (!p.isActive) return false;
      if (filter?.category && filter.category !== 'All' && p.category.toLowerCase() !== filter.category.toLowerCase()) {
        return false;
      }
      if (!filter?.status || filter.status === 'all') return true;
      const diff = daysBetweenISO(today, p.nextDueDate);
      if (filter.status === 'overdue') return diff < 0;
      if (filter.status === 'due_7') return diff >= 0 && diff <= 7;
      if (filter.status === 'due_30') return diff >= 0 && diff <= 30;
      return true;
    });
  } catch (error) {
    return dbErr('listPayments', error);
  }
}

export async function createPayment(
  householdId: string,
  data: {
    name: string;
    category: string;
    amount: number;
    cycle: string;
    nextDueDate: string;
    method: string;
    autoDebit: boolean;
    lastUsedStatus?: string;
    notes?: string | null;
  },
) {
  try {
    const [row] = await db
      .insert(payments)
      .values({
        householdId,
        name: data.name.trim(),
        category: data.category,
        amount: data.amount,
        cycle: data.cycle,
        nextDueDate: data.nextDueDate,
        method: data.method,
        autoDebit: data.autoDebit,
        lastUsedStatus: data.lastUsedStatus ?? 'unknown',
        lastUsedDate: data.lastUsedStatus === 'used_this_week' ? getTodayIST() : null,
        isActive: true,
        notes: data.notes ?? null,
      })
      .returning();
    return row;
  } catch (error) {
    return dbErr('createPayment', error);
  }
}

export async function updatePayment(
  householdId: string,
  paymentId: number,
  patch: Partial<{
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
  }>,
) {
  try {
    const [row] = await db
      .update(payments)
      .set(patch)
      .where(and(eq(payments.id, paymentId), eq(payments.householdId, householdId)))
      .returning();
    return row ?? null;
  } catch (error) {
    return dbErr('updatePayment', error);
  }
}

export async function deletePayment(householdId: string, paymentId: number) {
  try {
    const [row] = await db
      .delete(payments)
      .where(and(eq(payments.id, paymentId), eq(payments.householdId, householdId)))
      .returning();
    return row ?? null;
  } catch (error) {
    return dbErr('deletePayment', error);
  }
}

export async function markPaymentPaid(
  householdId: string,
  paymentId: number,
  paidDate?: string,
  lateFee = 0,
) {
  try {
    const [existing] = await db
      .select()
      .from(payments)
      .where(and(eq(payments.id, paymentId), eq(payments.householdId, householdId)))
      .limit(1);

    if (!existing) return null;

    const today = paidDate || getTodayIST();
    const wasLate = daysBetweenISO(existing.nextDueDate, today) > 0;

    await db.insert(paymentHistory).values({
      householdId,
      paymentId: existing.id,
      paidDate: today,
      amount: existing.amount,
      wasLate,
      lateFee,
    });

    const isOneTime = existing.cycle === 'one-time';
    const nextDue = isOneTime
      ? existing.nextDueDate
      : advanceDueDateByCycle(existing.nextDueDate, existing.cycle);

    const [updated] = await db
      .update(payments)
      .set({
        nextDueDate: nextDue,
        isActive: isOneTime ? false : true,
      })
      .where(and(eq(payments.id, paymentId), eq(payments.householdId, householdId)))
      .returning();

    return { payment: updated, wasLate, paidDate: today, nextDueDate: nextDue };
  } catch (error) {
    return dbErr('markPaymentPaid', error);
  }
}

const CANCEL_STEPS_MAP: Record<string, string[]> = {
  netflix: ['Open Netflix app or website', 'Go to Account → Membership & Billing', 'Select Cancel Membership and confirm'],
  spotify: ['Open spotify.com/account in a browser', 'Scroll to Your Plan', 'Click Change Plan → Cancel Premium'],
  'apple music': ['Open Settings → Apple Account → Subscriptions', 'Select Apple Music', 'Tap Cancel Subscription'],
  'icloud+': ['Open Settings → Apple Account → iCloud', 'Select Manage Account Storage → Change Storage Plan', 'Tap Downgrade Options and select Free 5 GB'],
  'google one': ['Open Google One app or one.google.com', 'Tap Settings → Manage Membership', 'Select Cancel membership'],
  'cult.fit': ['Open the Cult.fit app → Profile', 'Tap Active Packs / Subscriptions', 'Contact in-app support or toggle off auto-renewal before next billing date'],
  'zepto pass': ['Open the Zepto app → Profile', 'Tap Zepto Pass', 'Select Manage / Turn off auto-renew'],
  'swiggy one': ['Open Swiggy → Account → Swiggy One', 'Manage Membership → Turn off auto-renew'],
};

function getCancelSteps(name: string): { steps: string[]; confident: boolean } {
  const lower = name.toLowerCase();
  for (const key of Object.keys(CANCEL_STEPS_MAP)) {
    if (lower.includes(key)) {
      return { steps: CANCEL_STEPS_MAP[key], confident: true };
    }
  }
  return {
    steps: [
      'Open the app or website and go to Account → Subscriptions or Billing.',
      'If billed via UPI Autopay, open your UPI app (GPay / PhonePe / Paytm) → Autopay and pause or revoke the mandate.',
      'I am not sure of the exact button path for this specific service — please verify inside the provider app.',
    ],
    confident: false,
  };
}

export async function findUnusedSubscriptions(householdId: string, minDaysUnused = 30) {
  try {
    const all = await listPayments(householdId, { status: 'all' });
    const today = getTodayIST();
    const subCategories = new Set(['OTT', 'Gym', 'Cloud storage', 'App', 'Delivery membership']);

    const unused = all
      .filter((p) => {
        if (!subCategories.has(p.category) && p.lastUsedStatus !== 'not_used_30_plus') return false;
        if (p.lastUsedStatus === 'not_used_30_plus') return true;
        if (p.lastUsedDate && daysBetweenISO(p.lastUsedDate, today) >= minDaysUnused) return true;
        return false;
      })
      .map((p) => {
        const cancelInfo = getCancelSteps(p.name);
        return {
          id: p.id,
          name: p.name,
          category: p.category,
          amount: p.amount,
          cycle: p.cycle,
          yearlySaving: toYearlyEquivalent(p.amount, p.cycle),
          lastUsedStatus: p.lastUsedStatus,
          lastUsedDate: p.lastUsedDate,
          cancelSteps: cancelInfo.steps,
          cancelStepsConfident: cancelInfo.confident,
        };
      });

    const totalYearlySavings = unused.reduce((acc, s) => acc + s.yearlySaving, 0);
    return { unused, totalYearlySavings };
  } catch (error) {
    return dbErr('findUnusedSubscriptions', error);
  }
}

export async function findDuplicateSubscriptions(householdId: string) {
  try {
    const all = await listPayments(householdId, { status: 'all' });
    const groups: Array<{ groupLabel: string; reason: string; items: typeof all; potentialYearlySaving: number }> = [];

    const rules: Array<{ label: string; test: (name: string, cat: string) => boolean }> = [
      { label: 'Music streaming', test: (n) => /spotify|apple music|yt music|youtube music|gaana|jiosaavn|wynk|amazon music/.test(n) },
      { label: 'Cloud storage', test: (n, c) => c === 'Cloud storage' || /icloud|google one|dropbox|onedrive/.test(n) },
      { label: 'Video OTT', test: (n) => /netflix|prime video|hotstar|jiohotstar|jiocinema|sonyliv|zee5/.test(n) },
      { label: 'Grocery delivery pass', test: (n, c) => c === 'Delivery membership' || /zepto pass|swiggy one|bbstar|bigbasket|blinkit/.test(n) },
    ];

    for (const rule of rules) {
      const matches = all.filter((p) => rule.test(p.name.toLowerCase(), p.category));
      if (matches.length >= 2) {
        const sorted = [...matches].sort(
          (a, b) => toYearlyEquivalent(a.amount, a.cycle) - toYearlyEquivalent(b.amount, b.cycle),
        );
        const potentialYearlySaving = sorted
          .slice(0, sorted.length - 1)
          .reduce((acc, item) => acc + toYearlyEquivalent(item.amount, item.cycle), 0);
        groups.push({
          groupLabel: rule.label,
          reason: `You have ${matches.length} active ${rule.label.toLowerCase()} plans.`,
          items: matches,
          potentialYearlySaving,
        });
      }
    }

    return groups;
  } catch (error) {
    return dbErr('findDuplicateSubscriptions', error);
  }
}

export async function listInventory(
  householdId: string,
  filter?: { storage?: string; category?: string; expiringWithinDays?: number; includeInactive?: boolean },
) {
  try {
    const rows = await db
      .select()
      .from(inventoryItems)
      .where(eq(inventoryItems.householdId, householdId))
      .orderBy(asc(inventoryItems.expiryDate), asc(inventoryItems.name));

    const today = getTodayIST();
    return rows.filter((item) => {
      if (!filter?.includeInactive && item.status !== 'active') return false;
      if (filter?.storage && filter.storage !== 'All' && item.storage.toLowerCase() !== filter.storage.toLowerCase()) {
        return false;
      }
      if (filter?.category && filter.category !== 'All' && item.category.toLowerCase() !== filter.category.toLowerCase()) {
        return false;
      }
      if (typeof filter?.expiringWithinDays === 'number') {
        if (!item.expiryDate) return false;
        const diff = daysBetweenISO(today, item.expiryDate);
        return diff <= filter.expiringWithinDays;
      }
      return true;
    });
  } catch (error) {
    return dbErr('listInventory', error);
  }
}

function formatHomeWarning(
  qty: number,
  unit: string,
  name: string,
  daysLeft: number | null,
  estimated: boolean,
): string {
  const base = `You already have ${qty} ${unit} ${name}`;
  if (daysLeft === null) return `${base} at home.`;
  if (daysLeft < 0) return `${base} (past expiry — check before using; if in doubt, throw it out).`;
  if (daysLeft === 0) return `${base}, expiring today${estimated ? ' (est.)' : ''}.`;
  if (daysLeft === 1) return `${base}, expiring tomorrow${estimated ? ' (est.)' : ''}.`;
  if (daysLeft <= 5) return `${base}, expiring in ${daysLeft} days${estimated ? ' (est.)' : ''}.`;
  return `${base} at home.`;
}

export async function checkItemAtHome(householdId: string, queryName: string) {
  try {
    const norm = normalizeItemName(queryName);
    const items = await listInventory(householdId);
    const today = getTodayIST();

    const matches = items.filter((item) => {
      const n = item.normalizedName;
      const lower = item.name.toLowerCase();
      return (norm && (n.includes(norm) || norm.includes(n))) || lower.includes(queryName.toLowerCase());
    });

    return matches.map((m) => {
      const daysLeft = m.expiryDate ? daysBetweenISO(today, m.expiryDate) : null;
      return {
        ...m,
        daysUntilExpiry: daysLeft,
        warningText: formatHomeWarning(m.qty, m.unit, m.name, daysLeft, m.expiryIsEstimated),
      };
    });
  } catch (error) {
    return dbErr('checkItemAtHome', error);
  }
}

export async function addInventoryItems(
  householdId: string,
  items: Array<{
    name: string;
    category: string;
    qty: number;
    unit: string;
    storage: string;
    purchaseDate?: string;
    expiryDate?: string | null;
    expiryIsEstimated?: boolean;
    price?: number;
    platform?: string;
  }>,
  orderMeta?: {
    platform?: string;
    orderDate?: string;
    total?: number;
    deliveryFee?: number;
    feeSaved?: number;
  },
) {
  try {
    const today = getTodayIST();
    const inserted = [];

    for (const item of items) {
      const norm = normalizeItemName(item.name) || item.name.toLowerCase().trim();
      const purchaseDate = item.purchaseDate || orderMeta?.orderDate || today;
      const platform = item.platform || orderMeta?.platform || 'Other';
      const price = typeof item.price === 'number' && Number.isFinite(item.price) ? item.price : 0;

      const [row] = await db
        .insert(inventoryItems)
        .values({
          householdId,
          name: item.name.trim(),
          normalizedName: norm,
          category: item.category || 'Other',
          qty: item.qty > 0 ? item.qty : 1,
          unit: item.unit || 'pcs',
          storage: item.storage || 'Fridge',
          purchaseDate,
          expiryDate: item.expiryDate || null,
          expiryIsEstimated: Boolean(item.expiryIsEstimated),
          price,
          platform,
          status: 'active',
        })
        .returning();

      await db.insert(itemEvents).values({
        householdId,
        itemId: row.id,
        type: 'added',
        qty: row.qty,
        reason: `${platform} purchase`,
        date: purchaseDate,
        valueEstimate: price,
      });

      if (price > 0) {
        await db.insert(priceHistory).values({
          householdId,
          itemName: row.name,
          normalizedName: norm,
          platform,
          price,
          qty: row.qty,
          unit: row.unit,
          date: purchaseDate,
        });
      }

      inserted.push(row);
    }

    if (orderMeta && (orderMeta.total || inserted.length > 0)) {
      const total =
        typeof orderMeta.total === 'number' && orderMeta.total > 0
          ? orderMeta.total
          : inserted.reduce((acc, i) => acc + i.price, 0);
      if (total > 0) {
        await db.insert(groceryOrders).values({
          householdId,
          platform: orderMeta.platform || inserted[0]?.platform || 'Other',
          orderDate: orderMeta.orderDate || today,
          total,
          deliveryFee: orderMeta.deliveryFee ?? 0,
          feeSaved: orderMeta.feeSaved ?? 0,
          itemCount: inserted.length,
        });
      }
    }

    return inserted;
  } catch (error) {
    return dbErr('addInventoryItems', error);
  }
}

export async function updateInventoryItemAction(
  householdId: string,
  itemId: number,
  action: 'used_up' | 'used_some' | 'wasted',
  qty?: number,
  reason?: string,
) {
  try {
    const [item] = await db
      .select()
      .from(inventoryItems)
      .where(and(eq(inventoryItems.id, itemId), eq(inventoryItems.householdId, householdId)))
      .limit(1);

    if (!item) return null;

    const today = getTodayIST();
    const usedQty = qty && qty > 0 ? Math.min(qty, item.qty) : item.qty;
    const ratio = item.qty > 0 ? usedQty / item.qty : 1;
    const valueEstimate = Math.round(item.price * ratio);

    if (action === 'used_up') {
      const [updated] = await db
        .update(inventoryItems)
        .set({ qty: 0, status: 'used_up' })
        .where(and(eq(inventoryItems.id, itemId), eq(inventoryItems.householdId, householdId)))
        .returning();
      await db.insert(itemEvents).values({
        householdId,
        itemId,
        type: 'used',
        qty: item.qty,
        reason: reason || 'Used up',
        date: today,
        valueEstimate: item.price,
      });
      return updated;
    }

    if (action === 'used_some') {
      const newQty = Math.max(0, Number((item.qty - usedQty).toFixed(2)));
      const newPrice = Math.max(0, Number((item.price - valueEstimate).toFixed(2)));
      const [updated] = await db
        .update(inventoryItems)
        .set({ qty: newQty, price: newPrice, status: newQty <= 0 ? 'used_up' : 'active' })
        .where(and(eq(inventoryItems.id, itemId), eq(inventoryItems.householdId, householdId)))
        .returning();
      await db.insert(itemEvents).values({
        householdId,
        itemId,
        type: 'used',
        qty: usedQty,
        reason: reason || 'Used some',
        date: today,
        valueEstimate,
      });
      return updated;
    }

    const remainingQty = qty && qty > 0 && qty < item.qty ? Number((item.qty - qty).toFixed(2)) : 0;
    const [updated] = await db
      .update(inventoryItems)
      .set({
        qty: remainingQty,
        price: remainingQty > 0 ? Math.max(0, item.price - valueEstimate) : item.price,
        status: remainingQty > 0 ? 'active' : 'wasted',
      })
      .where(and(eq(inventoryItems.id, itemId), eq(inventoryItems.householdId, householdId)))
      .returning();

    await db.insert(itemEvents).values({
      householdId,
      itemId,
      type: 'wasted',
      qty: usedQty,
      reason: reason || 'Expired',
      date: today,
      valueEstimate: remainingQty > 0 ? valueEstimate : item.price,
    });

    return updated;
  } catch (error) {
    return dbErr('updateInventoryItemAction', error);
  }
}

export async function editInventoryItem(
  householdId: string,
  itemId: number,
  patch: Partial<{
    name: string;
    category: string;
    qty: number;
    unit: string;
    storage: string;
    expiryDate: string | null;
    expiryIsEstimated: boolean;
    price: number;
    platform: string;
  }>,
) {
  try {
    const updatePayload: Record<string, unknown> = { ...patch };
    if (patch.name) {
      updatePayload['normalizedName'] = normalizeItemName(patch.name) || patch.name.toLowerCase();
    }
    const [updated] = await db
      .update(inventoryItems)
      .set(updatePayload)
      .where(and(eq(inventoryItems.id, itemId), eq(inventoryItems.householdId, householdId)))
      .returning();
    return updated ?? null;
  } catch (error) {
    return dbErr('editInventoryItem', error);
  }
}

export async function getPriceLogSummary(householdId: string) {
  try {
    const rows = await db
      .select()
      .from(priceHistory)
      .where(eq(priceHistory.householdId, householdId))
      .orderBy(desc(priceHistory.date), desc(priceHistory.id));

    const map = new Map<
      string,
      {
        normalizedName: string;
        itemName: string;
        lastPaid: { price: number; platform: string; qty: number; unit: string; date: string };
        lowestPaid: { price: number; platform: string; qty: number; unit: string; date: string };
        historyCount: number;
      }
    >();

    for (const r of rows) {
      const unitPrice = r.qty > 0 ? r.price / r.qty : r.price;
      const existing = map.get(r.normalizedName);
      if (!existing) {
        map.set(r.normalizedName, {
          normalizedName: r.normalizedName,
          itemName: r.itemName,
          lastPaid: { price: r.price, platform: r.platform, qty: r.qty, unit: r.unit, date: r.date },
          lowestPaid: { price: r.price, platform: r.platform, qty: r.qty, unit: r.unit, date: r.date },
          historyCount: 1,
        });
      } else {
        existing.historyCount += 1;
        const lowUnitPrice =
          existing.lowestPaid.qty > 0 ? existing.lowestPaid.price / existing.lowestPaid.qty : existing.lowestPaid.price;
        if (unitPrice < lowUnitPrice) {
          existing.lowestPaid = { price: r.price, platform: r.platform, qty: r.qty, unit: r.unit, date: r.date };
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => a.itemName.localeCompare(b.itemName));
  } catch (error) {
    return dbErr('getPriceLogSummary', error);
  }
}

export async function listShoppingListWithWarnings(householdId: string) {
  try {
    const [items, inventory, prices] = await Promise.all([
      db
        .select()
        .from(shoppingListItems)
        .where(eq(shoppingListItems.householdId, householdId))
        .orderBy(asc(shoppingListItems.isChecked), asc(shoppingListItems.category), asc(shoppingListItems.name)),
      listInventory(householdId),
      getPriceLogSummary(householdId),
    ]);

    const today = getTodayIST();
    const priceByNorm = new Map(prices.map((p) => [p.normalizedName, p]));

    return items.map((s) => {
      const match = inventory.find(
        (inv) =>
          (s.normalizedName && (inv.normalizedName.includes(s.normalizedName) || s.normalizedName.includes(inv.normalizedName))) ||
          inv.name.toLowerCase().includes(s.name.toLowerCase()),
      );
      const priceInfo =
        priceByNorm.get(s.normalizedName) ||
        prices.find((p) => p.normalizedName.includes(s.normalizedName) || s.normalizedName.includes(p.normalizedName));

      let homeWarning: string | null = null;
      if (match) {
        const daysLeft = match.expiryDate ? daysBetweenISO(today, match.expiryDate) : null;
        homeWarning = formatHomeWarning(match.qty, match.unit, match.name, daysLeft, match.expiryIsEstimated);
      }

      return {
        ...s,
        homeWarning,
        lastPaid: priceInfo?.lastPaid ?? null,
        lowestPaid: priceInfo?.lowestPaid ?? null,
      };
    });
  } catch (error) {
    return dbErr('listShoppingListWithWarnings', error);
  }
}

export async function addShoppingListItem(
  householdId: string,
  input: { name: string; qty?: number; unit?: string; category?: string; source?: string; notes?: string | null },
) {
  try {
    const norm = normalizeItemName(input.name) || input.name.toLowerCase().trim();
    const [row] = await db
      .insert(shoppingListItems)
      .values({
        householdId,
        name: input.name.trim(),
        normalizedName: norm,
        qty: input.qty && input.qty > 0 ? input.qty : 1,
        unit: input.unit || 'pcs',
        category: input.category || 'Other',
        source: input.source || 'manual',
        isChecked: false,
        notes: input.notes ?? null,
      })
      .returning();

    const homeMatches = await checkItemAtHome(householdId, input.name);
    return {
      item: row,
      warning: homeMatches.length > 0 ? homeMatches[0].warningText : null,
      matches: homeMatches,
    };
  } catch (error) {
    return dbErr('addShoppingListItem', error);
  }
}

export async function toggleOrDeleteShoppingItem(
  householdId: string,
  itemId: number,
  action: 'toggle' | 'delete',
  isChecked?: boolean,
) {
  try {
    if (action === 'delete') {
      await db
        .delete(shoppingListItems)
        .where(and(eq(shoppingListItems.id, itemId), eq(shoppingListItems.householdId, householdId)));
      return { deleted: true };
    }
    const [updated] = await db
      .update(shoppingListItems)
      .set({ isChecked: Boolean(isChecked) })
      .where(and(eq(shoppingListItems.id, itemId), eq(shoppingListItems.householdId, householdId)))
      .returning();
    return { item: updated ?? null };
  } catch (error) {
    return dbErr('toggleOrDeleteShoppingItem', error);
  }
}

export async function buildShoppingListFromStaples(householdId: string) {
  try {
    const [settings, inventory, existingList] = await Promise.all([
      getHouseholdSettingsFull(householdId),
      listInventory(householdId),
      db.select().from(shoppingListItems).where(eq(shoppingListItems.householdId, householdId)),
    ]);

    const added: Array<{ name: string; qty: number; unit: string; category: string }> = [];
    const existingNorms = new Set(existingList.filter((i) => !i.isChecked).map((i) => i.normalizedName));

    for (const staple of settings.staples) {
      const sNorm = normalizeItemName(staple.name) || staple.name.toLowerCase().trim();
      if (existingNorms.has(sNorm)) continue;

      const matchingInv = inventory.filter(
        (inv) => inv.normalizedName.includes(sNorm) || sNorm.includes(inv.normalizedName),
      );
      const minBase = qtyToBaseUnit(staple.minQty, staple.unit);
      const currentBaseTotal = matchingInv.reduce((acc, item) => {
        const b = qtyToBaseUnit(item.qty, item.unit);
        return b.base === minBase.base ? acc + b.value : acc;
      }, 0);

      if (currentBaseTotal < minBase.value) {
        const shortfall =
          staple.unit === 'kg' && minBase.base === 'g'
            ? Number(((minBase.value - currentBaseTotal) / 1000).toFixed(2))
            : staple.unit === 'L' && minBase.base === 'ml'
              ? Number(((minBase.value - currentBaseTotal) / 1000).toFixed(2))
              : Number((minBase.value - currentBaseTotal).toFixed(2));

        if (shortfall > 0) {
          await db.insert(shoppingListItems).values({
            householdId,
            name: staple.name,
            normalizedName: sNorm,
            qty: shortfall,
            unit: staple.unit,
            category: staple.category || 'Other',
            source: 'staple',
            isChecked: false,
            notes: `Low stock (min ${staple.minQty} ${staple.unit})`,
          });
          added.push({ name: staple.name, qty: shortfall, unit: staple.unit, category: staple.category });
        }
      }
    }

    const updatedList = await listShoppingListWithWarnings(householdId);
    return { added, list: updatedList };
  } catch (error) {
    return dbErr('buildShoppingListFromStaples', error);
  }
}

export async function getSpendSummary(householdId: string, monthPrefix?: string) {
  try {
    const today = getTodayIST();
    const targetMonth = monthPrefix && /^\d{4}-\d{2}$/.test(monthPrefix) ? monthPrefix : today.slice(0, 7);
    const start = `${targetMonth}-01`;
    const end = `${targetMonth}-31`;

    const [paidRows, activePayments, orders, wastedEvents] = await Promise.all([
      db
        .select({
          amount: paymentHistory.amount,
          paidDate: paymentHistory.paidDate,
          wasLate: paymentHistory.wasLate,
          lateFee: paymentHistory.lateFee,
          category: payments.category,
          name: payments.name,
        })
        .from(paymentHistory)
        .innerJoin(payments, eq(paymentHistory.paymentId, payments.id))
        .where(
          and(
            eq(paymentHistory.householdId, householdId),
            gte(paymentHistory.paidDate, start),
            lte(paymentHistory.paidDate, end),
          ),
        ),
      listPayments(householdId, { status: 'all' }),
      db
        .select()
        .from(groceryOrders)
        .where(
          and(
            eq(groceryOrders.householdId, householdId),
            gte(groceryOrders.orderDate, start),
            lte(groceryOrders.orderDate, end),
          ),
        ),
      db
        .select({
          qty: itemEvents.qty,
          reason: itemEvents.reason,
          date: itemEvents.date,
          valueEstimate: itemEvents.valueEstimate,
          name: inventoryItems.name,
        })
        .from(itemEvents)
        .innerJoin(inventoryItems, eq(itemEvents.itemId, inventoryItems.id))
        .where(
          and(
            eq(itemEvents.householdId, householdId),
            eq(itemEvents.type, 'wasted'),
            gte(itemEvents.date, start),
            lte(itemEvents.date, end),
          ),
        ),
    ]);

    const subCategories = new Set(['OTT', 'Gym', 'Cloud storage', 'App', 'Delivery membership']);
    let billsPaid = 0;
    let subscriptionsPaid = 0;
    const byCategory: Record<string, number> = {};

    for (const r of paidRows) {
      if (subCategories.has(r.category)) subscriptionsPaid += r.amount;
      else billsPaid += r.amount;
      byCategory[r.category] = (byCategory[r.category] ?? 0) + r.amount;
    }

    const groceriesTotal = orders.reduce((acc, o) => acc + o.total, 0);
    const deliveryFees = orders.reduce((acc, o) => acc + o.deliveryFee, 0);
    const deliveryFeesSaved = orders.reduce((acc, o) => acc + o.feeSaved, 0);
    byCategory['Groceries'] = groceriesTotal;

    const monthlyRecurringBills = activePayments
      .filter((p) => !subCategories.has(p.category))
      .reduce((acc, p) => acc + toMonthlyEquivalent(p.amount, p.cycle), 0);
    const monthlyRecurringSubs = activePayments
      .filter((p) => subCategories.has(p.category))
      .reduce((acc, p) => acc + toMonthlyEquivalent(p.amount, p.cycle), 0);

    const wastedTotal = wastedEvents.reduce((acc, e) => acc + e.valueEstimate, 0);

    return {
      month: targetMonth,
      billsPaid,
      subscriptionsPaid,
      groceriesTotal,
      totalSpent: billsPaid + subscriptionsPaid + groceriesTotal,
      deliveryFees,
      deliveryFeesSaved,
      orderCount: orders.length,
      wastedTotal,
      wastedItems: wastedEvents,
      byCategory,
      monthlyRecurringBills,
      monthlyRecurringSubs,
      paidCount: paidRows.length,
      onTimeCount: paidRows.filter((r) => !r.wasLate).length,
      lateFeeTotal: paidRows.reduce((acc, r) => acc + r.lateFee, 0),
    };
  } catch (error) {
    return dbErr('getSpendSummary', error);
  }
}

export async function checkDeliveryMembershipValue(householdId: string, membershipId?: number) {
  try {
    const allPayments = await listPayments(householdId, { status: 'all' });
    const memberships = allPayments.filter(
      (p) =>
        p.category === 'Delivery membership' ||
        /zepto pass|swiggy one|blinkit|bigbasket|bbstar/i.test(p.name),
    );
    const selected = membershipId ? memberships.filter((m) => m.id === membershipId) : memberships;

    const thirtyDaysAgo = addDaysISO(getTodayIST(), -30);
    const orders = await db
      .select()
      .from(groceryOrders)
      .where(and(eq(groceryOrders.householdId, householdId), gte(groceryOrders.orderDate, thirtyDaysAgo)));

    return selected.map((m) => {
      const mLower = m.name.toLowerCase();
      let platform = 'Other';
      if (mLower.includes('zepto')) platform = 'Zepto';
      else if (mLower.includes('swiggy') || mLower.includes('instamart')) platform = 'Instamart';
      else if (mLower.includes('blinkit')) platform = 'Blinkit';
      else if (mLower.includes('bigbasket') || mLower.includes('bbstar')) platform = 'BigBasket';

      const matchedOrders = orders.filter((o) => o.platform.toLowerCase() === platform.toLowerCase());
      const monthlyCost = toMonthlyEquivalent(m.amount, m.cycle);
      const feesSaved = matchedOrders.reduce((acc, o) => acc + o.feeSaved, 0);
      const feesPaid = matchedOrders.reduce((acc, o) => acc + o.deliveryFee, 0);
      const worthKeeping = feesSaved >= monthlyCost;
      const netValue = feesSaved - monthlyCost;

      return {
        id: m.id,
        name: m.name,
        platform,
        monthlyCost,
        orderCount30Days: matchedOrders.length,
        feesSaved30Days: feesSaved,
        feesPaid30Days: feesPaid,
        netValue,
        worthKeeping,
        verdict:
          matchedOrders.length === 0
            ? `No ${platform} orders logged in the last 30 days. Based on your data, consider pausing it.`
            : worthKeeping
              ? `Worth keeping: saved ${formatINR(feesSaved)} in delivery fees across ${matchedOrders.length} orders vs ${formatINR(monthlyCost)}/month cost (+${formatINR(netValue)} net).`
              : `May not be worth keeping: saved ${formatINR(feesSaved)} across ${matchedOrders.length} orders vs ${formatINR(monthlyCost)}/month cost (${formatINR(Math.abs(netValue))} short).`,
      };
    });
  } catch (error) {
    return dbErr('checkDeliveryMembershipValue', error);
  }
}

export async function getHomeDashboard(householdId: string) {
  try {
    const today = getTodayIST();
    const [allPayments, inventory, spend, unusedInfo, duplicates, memberships] = await Promise.all([
      listPayments(householdId, { status: 'all' }),
      listInventory(householdId),
      getSpendSummary(householdId),
      findUnusedSubscriptions(householdId, 30),
      findDuplicateSubscriptions(householdId),
      checkDeliveryMembershipValue(householdId),
    ]);

    const overdueBills = allPayments.filter((p) => daysBetweenISO(today, p.nextDueDate) < 0);
    const dueIn7Days = allPayments.filter((p) => {
      const d = daysBetweenISO(today, p.nextDueDate);
      return d >= 0 && d <= 7;
    });
    const expiringIn3Days = inventory.filter((i) => {
      if (!i.expiryDate) return false;
      return daysBetweenISO(today, i.expiryDate) <= 3;
    });

    return {
      today,
      isEmpty: allPayments.length === 0 && inventory.length === 0,
      overdueBills,
      dueIn7Days,
      expiringIn3Days,
      monthlySpend: spend,
      unusedSavingsYearly: unusedInfo.totalYearlySavings,
      unusedCount: unusedInfo.unused.length,
      duplicateCount: duplicates.length,
      memberships,
    };
  } catch (error) {
    return dbErr('getHomeDashboard', error);
  }
}

export async function getMonthlyReport(householdId: string, month?: string) {
  try {
    const [spend, unusedInfo, duplicates, memberships] = await Promise.all([
      getSpendSummary(householdId, month),
      findUnusedSubscriptions(householdId, 30),
      findDuplicateSubscriptions(householdId),
      checkDeliveryMembershipValue(householdId),
    ]);

    const lateFeesAvoidedEstimate = spend.onTimeCount * 250;

    return {
      month: spend.month,
      billsPaidOnTime: spend.onTimeCount,
      totalBillsPaidCount: spend.paidCount,
      lateFeesPaid: spend.lateFeeTotal,
      lateFeesAvoidedNote: `Estimated based on ₹250 typical late charge per on-time payment: ${formatINR(lateFeesAvoidedEstimate)}`,
      totalSpend: spend.totalSpent,
      breakdown: {
        bills: spend.billsPaid,
        subscriptions: spend.subscriptionsPaid,
        groceries: spend.groceriesTotal,
      },
      subscriptionsToCancel: unusedInfo.unused,
      possibleYearlySavings: unusedInfo.totalYearlySavings,
      duplicateGroups: duplicates,
      foodWastedTotal: spend.wastedTotal,
      topWastedItems: spend.wastedItems.slice(0, 5),
      groceryOrdersCount: spend.orderCount,
      deliveryFeesPaid: spend.deliveryFees,
      deliveryFeesSaved: spend.deliveryFeesSaved,
      memberships,
    };
  } catch (error) {
    return dbErr('getMonthlyReport', error);
  }
}

export async function listChatHistory(householdId: string) {
  try {
    const rows = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.householdId, householdId))
      .orderBy(asc(chatMessages.createdAt), asc(chatMessages.id))
      .limit(60);
    return rows.map((r) => ({
      id: r.id,
      role: r.role as 'user' | 'assistant',
      content: r.content,
      proposals: Array.isArray(r.proposals) ? r.proposals : [],
      toolsUsed: Array.isArray(r.toolsUsed) ? r.toolsUsed : [],
      createdAt: r.createdAt.toISOString(),
    }));
  } catch (error) {
    return dbErr('listChatHistory', error);
  }
}

export async function saveChatMessage(
  householdId: string,
  role: 'user' | 'assistant',
  content: string,
  proposals: unknown[] = [],
  toolsUsed: string[] = [],
) {
  try {
    const [row] = await db
      .insert(chatMessages)
      .values({ householdId, role, content, proposals, toolsUsed })
      .returning();
    return row;
  } catch (error) {
    return dbErr('saveChatMessage', error);
  }
}

export async function markChatProposalSaved(householdId: string, messageId: number, proposalId: string) {
  try {
    const [msg] = await db
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.id, messageId), eq(chatMessages.householdId, householdId)))
      .limit(1);
    if (!msg || !Array.isArray(msg.proposals)) return null;
    const updated = msg.proposals.map((p) => {
      const obj = p as Record<string, unknown>;
      return obj['id'] === proposalId ? { ...obj, saved: true } : obj;
    });
    await db
      .update(chatMessages)
      .set({ proposals: updated })
      .where(and(eq(chatMessages.id, messageId), eq(chatMessages.householdId, householdId)));
    return updated;
  } catch (error) {
    return dbErr('markChatProposalSaved', error);
  }
}

export async function clearChatHistory(householdId: string) {
  try {
    await db.delete(chatMessages).where(eq(chatMessages.householdId, householdId));
    return true;
  } catch (error) {
    return dbErr('clearChatHistory', error);
  }
}

export async function getHouseholdsForCronBatch(offset: number, limit = 50) {
  try {
    return await db
      .select()
      .from(households)
      .orderBy(asc(households.createdAt))
      .limit(limit)
      .offset(offset);
  } catch (error) {
    return dbErr('getHouseholdsForCronBatch', error);
  }
}

export async function claimNotificationSlot(
  householdId: string,
  refType: string,
  refId: string,
  date: string,
  type: string,
): Promise<boolean> {
  try {
    const inserted = await db
      .insert(notificationsSent)
      .values({ householdId, refType, refId, date, type })
      .onConflictDoNothing()
      .returning();
    return inserted.length > 0;
  } catch (error) {
    console.error('[DB] claimNotificationSlot error:', error);
    return false;
  }
}

export async function buildDailyDigestForHousehold(householdId: string, dateISO: string) {
  const [allPayments, inventory] = await Promise.all([
    listPayments(householdId, { status: 'all' }),
    listInventory(householdId),
  ]);

  const overdueBills = allPayments.filter((p) => daysBetweenISO(dateISO, p.nextDueDate) < 0);
  const dueIn1Day = allPayments.filter((p) => daysBetweenISO(dateISO, p.nextDueDate) === 1);
  const dueIn3Days = allPayments.filter((p) => daysBetweenISO(dateISO, p.nextDueDate) === 3);
  const subCats = new Set(['OTT', 'Gym', 'Cloud storage', 'App', 'Delivery membership']);
  const renewalsIn3Days = allPayments.filter(
    (p) => subCats.has(p.category) && daysBetweenISO(dateISO, p.nextDueDate) === 3,
  );
  const expiringSoon = inventory.filter((i) => {
    if (!i.expiryDate) return false;
    const diff = daysBetweenISO(dateISO, i.expiryDate);
    return diff >= 0 && diff <= 2;
  });

  const hasContent =
    overdueBills.length > 0 ||
    dueIn1Day.length > 0 ||
    dueIn3Days.length > 0 ||
    renewalsIn3Days.length > 0 ||
    expiringSoon.length > 0;

  if (!hasContent) return null;

  const lines: string[] = [`Home Saver Agent — Daily Digest (${formatDateDDMMYYYY(dateISO)})`, ''];
  if (overdueBills.length > 0) {
    lines.push('OVERDUE BILLS:');
    overdueBills.forEach((b) =>
      lines.push(`- ${b.name}: ${formatINR(b.amount)} (was due ${formatDateDDMMYYYY(b.nextDueDate)})`),
    );
    lines.push('');
  }
  if (dueIn1Day.length > 0) {
    lines.push('DUE TOMORROW:');
    dueIn1Day.forEach((b) =>
      lines.push(`- ${b.name}: ${formatINR(b.amount)} (${formatDateDDMMYYYY(b.nextDueDate)})`),
    );
    lines.push('');
  }
  if (dueIn3Days.length > 0) {
    lines.push('DUE IN 3 DAYS:');
    dueIn3Days.forEach((b) =>
      lines.push(`- ${b.name}: ${formatINR(b.amount)} (${formatDateDDMMYYYY(b.nextDueDate)})`),
    );
    lines.push('');
  }
  if (renewalsIn3Days.length > 0) {
    lines.push('SUBSCRIPTION RENEWALS IN 3 DAYS:');
    renewalsIn3Days.forEach((b) =>
      lines.push(`- ${b.name}: ${formatINR(b.amount)} (${formatDateDDMMYYYY(b.nextDueDate)})`),
    );
    lines.push('');
  }
  if (expiringSoon.length > 0) {
    lines.push('KITCHEN ITEMS EXPIRING SOON:');
    expiringSoon.forEach((i) =>
      lines.push(
        `- ${i.name} (${i.qty} ${i.unit}, ${i.storage}) — ${formatDateDDMMYYYY(i.expiryDate)}${i.expiryIsEstimated ? ' (Estimated)' : ''}`,
      ),
    );
    lines.push('');
  }
  lines.push('If in doubt about food freshness, throw it out.');
  lines.push('This app gives reminders, not financial advice.');

  const text = lines.join('\n');
  const html = `<div style="font-family:sans-serif;max-width:560px;color:#0f172a;line-height:1.5;">
    <h2 style="margin-bottom:4px;">Home Saver Agent</h2>
    <p style="color:#64748b;margin-top:0;">Daily digest · ${formatDateDDMMYYYY(dateISO)}</p>
    <pre style="background:#f8fafc;padding:16px;border-radius:8px;border:1px solid #e2e8f0;white-space:pre-wrap;font-family:monospace;font-size:13px;">${text.replace(/</g, '&lt;')}</pre>
  </div>`;

  return { subject: `Home Saver Digest · ${formatDateDDMMYYYY(dateISO)}`, text, html };
}
