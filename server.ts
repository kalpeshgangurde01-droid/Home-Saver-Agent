import 'dotenv/config';
import express, { type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import {
  getClientIp,
  requireHousehold,
  setHouseholdCookie,
  verifyCsrfOrigin,
  type HouseholdRequest,
} from './src/middleware/household.ts';
import {
  addInventoryItems,
  addShoppingListItem,
  buildDailyDigestForHousehold,
  buildShoppingListFromStaples,
  checkAiRateLimit,
  checkDeliveryMembershipValue,
  checkItemAtHome,
  checkScopedRateLimit,
  claimNotificationSlot,
  clearAllHouseholdData,
  clearChatHistory,
  createPayment,
  deletePayment,
  editInventoryItem,
  findDuplicateSubscriptions,
  findUnusedSubscriptions,
  getHomeDashboard,
  getHouseholdByCode,
  getHouseholdSettingsFull,
  getHouseholdsForCronBatch,
  getMonthlyReport,
  getPriceLogSummary,
  getScopedRateLimitCount,
  getSpendSummary,
  listChatHistory,
  listInventory,
  listPayments,
  listShoppingListWithWarnings,
  markChatProposalSaved,
  markPaymentPaid,
  saveChatMessage,
  toggleOrDeleteShoppingItem,
  updateHouseholdSettingsFull,
  updateInventoryItemAction,
  updatePayment,
} from './src/server/db-queries.ts';
import { sendEmail } from './src/server/email.ts';
import {
  estimateExpiryWithAI,
  parseBillTextWithAI,
  parseOrderTextWithAI,
  parseReceiptImageWithAI,
  runHomeSaverAgent,
  suggestMealsForUser,
} from './src/server/gemini.ts';
import { loadSampleDataForHousehold } from './src/server/seed.ts';
import {
  BILL_CATEGORIES,
  BILL_CYCLES,
  GROCERY_PLATFORMS,
  KITCHEN_CATEGORIES,
  KITCHEN_UNITS,
  PAYMENT_METHODS,
  STORAGE_LOCATIONS,
  formatINR,
  getTodayIST,
} from './src/shared/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '10mb' }));

// Block cross-origin mutating requests on browser API routes (exempt CRON route)
app.use('/api', (req, res, next) => {
  if (req.path === '/cron/daily') {
    next();
    return;
  }
  verifyCsrfOrigin(req, res, next);
});

function handleRouteError(res: Response, error: unknown, fallback: string) {
  console.error(`[API] ${fallback}:`, error);
  const message = error instanceof Error ? error.message : fallback;
  res.status(500).json({ error: message || fallback });
}

function handleGeminiError(res: Response, error: unknown, fallback: string) {
  console.error(`[Gemini API] ${fallback}:`, error);
  const raw = error instanceof Error ? error.message : fallback;
  if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(raw)) {
    res.status(502).json({
      error: 'AI service key could not be verified. Please check GEMINI_API_KEY in Settings > Secrets.',
    });
    return;
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(raw)) {
    res.status(429).json({
      error: 'AI service is temporarily busy. Please try again in a minute.',
    });
    return;
  }
  res.status(500).json({ error: fallback });
}

// Validation schemas
const paymentBodySchema = z.object({
  name: z.string().min(1).max(160),
  category: z.enum(BILL_CATEGORIES),
  amount: z.number().nonnegative().max(10000000),
  cycle: z.enum(BILL_CYCLES),
  nextDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  method: z.enum(PAYMENT_METHODS),
  autoDebit: z.boolean().default(false),
  lastUsedStatus: z.enum(['used_this_week', 'used_this_month', 'not_used_30_plus', 'unknown']).optional(),
  notes: z.string().max(500).nullable().optional(),
});

const inventoryItemBodySchema = z.object({
  name: z.string().min(1).max(160),
  category: z.enum(KITCHEN_CATEGORIES).default('Other'),
  qty: z.number().positive().max(100000).default(1),
  unit: z.enum(KITCHEN_UNITS).default('pcs'),
  storage: z.enum(STORAGE_LOCATIONS).default('Fridge'),
  purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  expiryIsEstimated: z.boolean().optional(),
  price: z.number().nonnegative().max(1000000).default(0),
  platform: z.enum(GROCERY_PLATFORMS).default('Other'),
});

const emailSchema = z.string().email();

const settingsBodySchema = z.object({
  name: z.string().min(1).max(120),
  diet: z.enum(['veg', 'egg', 'non-veg']),
  allergies: z.array(z.string().min(1).max(60)).max(30),
  staples: z
    .array(
      z.object({
        name: z.string().min(1).max(80),
        minQty: z.number().positive().max(10000),
        unit: z.enum(KITCHEN_UNITS),
        category: z.string().max(60),
      }),
    )
    .max(50),
  reminderEmail: z
    .string()
    .max(160)
    .refine((v) => !v.trim() || emailSchema.safeParse(v.trim()).success, {
      message: 'Enter a valid email address or leave it blank.',
    }),
  remindersOn: z.boolean(),
  monthlyReportOn: z.boolean(),
});

// Public health endpoint
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, todayIst: getTodayIST() });
});

// Household session / cookie management (no login)
app.get('/api/household', requireHousehold, (req: HouseholdRequest, res) => {
  const hh = req.household!;
  res.json({
    household: {
      name: hh.name,
      householdCode: hh.householdCode,
      reminderEmail: hh.reminderEmail ?? '',
      remindersOn: hh.remindersOn,
      monthlyReportOn: hh.monthlyReportOn,
    },
  });
});

app.post('/api/household/switch', async (req, res) => {
  try {
    const ip = getClientIp(req);
    const failCount = await getScopedRateLimitCount('ip', ip, 'household_code_fail');
    if (failCount >= 10) {
      res.status(429).json({
        error: 'Too many wrong household code attempts. Please try again in an hour.',
      });
      return;
    }

    const parsed = z.object({ code: z.string().trim().min(4).max(32) }).safeParse(req.body);
    if (!parsed.success) {
      await checkScopedRateLimit('ip', ip, 'household_code_fail', 10);
      res.status(400).json({ error: 'Enter a valid household code (e.g. HS-7K2P-9QXA).' });
      return;
    }

    const row = await getHouseholdByCode(parsed.data.code);
    if (!row) {
      const limit = await checkScopedRateLimit('ip', ip, 'household_code_fail', 10);
      if (!limit.allowed) {
        res.status(429).json({
          error: 'Too many wrong household code attempts. Please try again in an hour.',
        });
        return;
      }
      res.status(404).json({ error: 'No household found with that code. Please check and try again.' });
      return;
    }

    setHouseholdCookie(req, res, row.id);
    res.json({
      ok: true,
      household: {
        name: row.name,
        householdCode: row.householdCode,
        reminderEmail: row.reminderEmail ?? '',
        remindersOn: row.remindersOn,
        monthlyReportOn: row.monthlyReportOn,
      },
    });
  } catch (error) {
    handleRouteError(res, error, 'Could not switch household.');
  }
});

app.post('/api/household/load-sample', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const result = await loadSampleDataForHousehold(req.household!.id);
    res.json(result);
  } catch (error) {
    handleRouteError(res, error, 'Could not load sample data.');
  }
});

app.post('/api/household/clear', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    await clearAllHouseholdData(req.household!.id);
    res.json({ cleared: true });
  } catch (error) {
    handleRouteError(res, error, 'Could not clear household data.');
  }
});

// Home Dashboard
app.get('/api/home', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const hh = req.household!;
    const data = await getHomeDashboard(hh.id);
    res.json({
      household: { name: hh.name, householdCode: hh.householdCode },
      ...data,
    });
  } catch (error) {
    handleRouteError(res, error, 'Could not load dashboard.');
  }
});

// Settings
app.get('/api/settings', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const settings = await getHouseholdSettingsFull(req.household!.id);
    res.json({ settings });
  } catch (error) {
    handleRouteError(res, error, 'Could not load settings.');
  }
});

app.put('/api/settings', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const parsed = settingsBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings data.' });
      return;
    }
    const settings = await updateHouseholdSettingsFull(req.household!.id, parsed.data);
    res.json({ settings });
  } catch (error) {
    handleRouteError(res, error, 'Could not save settings.');
  }
});

// Module A: Bills & Subscriptions
app.get('/api/payments', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const householdId = req.household!.id;
    const category = typeof req.query['category'] === 'string' ? req.query['category'] : undefined;
    const status =
      typeof req.query['status'] === 'string'
        ? (req.query['status'] as 'overdue' | 'due_7' | 'due_30' | 'all' | 'inactive')
        : 'all';
    const [items, unused, duplicates, memberships] = await Promise.all([
      listPayments(householdId, { category, status }),
      findUnusedSubscriptions(householdId, 30),
      findDuplicateSubscriptions(householdId),
      checkDeliveryMembershipValue(householdId),
    ]);
    res.json({ payments: items, unused, duplicates, memberships });
  } catch (error) {
    handleRouteError(res, error, 'Could not load payments.');
  }
});

app.post('/api/payments', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const parsed = paymentBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please check the payment details and date (YYYY-MM-DD).' });
      return;
    }
    const created = await createPayment(req.household!.id, parsed.data);
    res.status(201).json({ payment: created });
  } catch (error) {
    handleRouteError(res, error, 'Could not save payment.');
  }
});

app.patch('/api/payments/:id', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid payment ID.' });
      return;
    }
    const patchSchema = paymentBodySchema.partial().extend({
      isActive: z.boolean().optional(),
      lastUsedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    });
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid update values.' });
      return;
    }
    const patchData = { ...parsed.data };
    if (patchData.lastUsedStatus === 'used_this_week' || patchData.lastUsedStatus === 'used_this_month') {
      patchData.lastUsedDate = getTodayIST();
    }
    const updated = await updatePayment(req.household!.id, id, patchData);
    if (!updated) {
      res.status(404).json({ error: 'Payment not found.' });
      return;
    }
    res.json({ payment: updated });
  } catch (error) {
    handleRouteError(res, error, 'Could not update payment.');
  }
});

app.delete('/api/payments/:id', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid payment ID.' });
      return;
    }
    const deleted = await deletePayment(req.household!.id, id);
    if (!deleted) {
      res.status(404).json({ error: 'Payment not found.' });
      return;
    }
    res.json({ deleted: true });
  } catch (error) {
    handleRouteError(res, error, 'Could not delete payment.');
  }
});

app.post('/api/payments/:id/mark-paid', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid payment ID.' });
      return;
    }
    const schema = z.object({
      paidDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      lateFee: z.number().nonnegative().optional(),
    });
    const parsed = schema.safeParse(req.body ?? {});
    const result = await markPaymentPaid(
      req.household!.id,
      id,
      parsed.success ? parsed.data.paidDate : undefined,
      parsed.success ? parsed.data.lateFee ?? 0 : 0,
    );
    if (!result) {
      res.status(404).json({ error: 'Payment not found.' });
      return;
    }
    res.json(result);
  } catch (error) {
    handleRouteError(res, error, 'Could not mark payment as paid.');
  }
});

app.post('/api/payments/parse', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const hh = req.household!;
    const ip = req.clientIp || getClientIp(req);
    const limit = await checkAiRateLimit(hh.id, ip, 'parse_bill', 40, 80);
    if (!limit.allowed) {
      res.status(429).json({ error: 'Hourly AI parsing limit reached. Please try again shortly.' });
      return;
    }
    const parsedBody = z.object({ text: z.string().min(4).max(8000) }).safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ error: 'Please paste a bill SMS or email message first.' });
      return;
    }
    const result = await parseBillTextWithAI(parsedBody.data.text);
    res.json(result);
  } catch (error) {
    handleGeminiError(res, error, 'Could not read the pasted bill text. You can fill the form manually.');
  }
});

// Module B: Kitchen & Groceries
app.get('/api/kitchen', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const householdId = req.household!.id;
    const storage = typeof req.query['storage'] === 'string' ? req.query['storage'] : undefined;
    const category = typeof req.query['category'] === 'string' ? req.query['category'] : undefined;
    const [items, shoppingList, priceLog] = await Promise.all([
      listInventory(householdId, { storage, category }),
      listShoppingListWithWarnings(householdId),
      getPriceLogSummary(householdId),
    ]);
    res.json({ items, shoppingList, priceLog });
  } catch (error) {
    handleRouteError(res, error, 'Could not load kitchen stock.');
  }
});

app.post('/api/kitchen/items', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const bodySchema = z.object({
      items: z.array(inventoryItemBodySchema).min(1).max(60),
      orderMeta: z
        .object({
          platform: z.enum(GROCERY_PLATFORMS).optional(),
          orderDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          total: z.number().nonnegative().optional(),
          deliveryFee: z.number().nonnegative().optional(),
          feeSaved: z.number().nonnegative().optional(),
        })
        .optional(),
    });
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please check the item details before saving.' });
      return;
    }
    const items = await addInventoryItems(req.household!.id, parsed.data.items, parsed.data.orderMeta);
    res.status(201).json({ items });
  } catch (error) {
    handleRouteError(res, error, 'Could not save kitchen items.');
  }
});

app.patch('/api/kitchen/items/:id', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid item ID.' });
      return;
    }
    const parsed = inventoryItemBodySchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid item updates.' });
      return;
    }
    const updated = await editInventoryItem(req.household!.id, id, parsed.data);
    if (!updated) {
      res.status(404).json({ error: 'Item not found.' });
      return;
    }
    res.json({ item: updated });
  } catch (error) {
    handleRouteError(res, error, 'Could not edit item.');
  }
});

app.post('/api/kitchen/items/:id/action', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid item ID.' });
      return;
    }
    const parsed = z
      .object({
        action: z.enum(['used_up', 'used_some', 'wasted']),
        qty: z.number().positive().optional(),
        reason: z.string().max(120).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid action.' });
      return;
    }
    const updated = await updateInventoryItemAction(
      req.household!.id,
      id,
      parsed.data.action,
      parsed.data.qty,
      parsed.data.reason,
    );
    if (!updated) {
      res.status(404).json({ error: 'Item not found.' });
      return;
    }
    res.json({ item: updated });
  } catch (error) {
    handleRouteError(res, error, 'Could not update item.');
  }
});

app.post('/api/kitchen/parse-order', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const hh = req.household!;
    const ip = req.clientIp || getClientIp(req);
    const limit = await checkAiRateLimit(hh.id, ip, 'parse_order', 40, 80);
    if (!limit.allowed) {
      res.status(429).json({ error: 'Hourly AI parsing limit reached. Please try again shortly.' });
      return;
    }
    const parsed = z.object({ text: z.string().min(4).max(12000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please paste your grocery order text first.' });
      return;
    }
    const result = await parseOrderTextWithAI(parsed.data.text);
    res.json(result);
  } catch (error) {
    handleGeminiError(res, error, 'Could not extract items from the order text.');
  }
});

app.post('/api/kitchen/parse-receipt', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const hh = req.household!;
    const ip = req.clientIp || getClientIp(req);
    const limit = await checkAiRateLimit(hh.id, ip, 'parse_receipt', 25, 50);
    if (!limit.allowed) {
      res.status(429).json({ error: 'Hourly receipt scan limit reached. Please try again shortly.' });
      return;
    }
    const parsed = z
      .object({
        imageBase64: z.string().min(20),
        mimeType: z.string().min(5).max(80),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please upload a clear bill or screenshot image.' });
      return;
    }
    const cleanBase64 = parsed.data.imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
    const result = await parseReceiptImageWithAI(cleanBase64, parsed.data.mimeType);
    res.json(result);
  } catch (error) {
    handleGeminiError(res, error, 'Could not read the receipt image. Please try a clearer photo.');
  }
});

app.post('/api/kitchen/estimate-expiry', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const hh = req.household!;
    const ip = req.clientIp || getClientIp(req);
    const limit = await checkAiRateLimit(hh.id, ip, 'estimate_expiry', 60, 120);
    if (!limit.allowed) {
      res.status(429).json({ error: 'Hourly estimate limit reached.' });
      return;
    }
    const parsed = z
      .object({
        name: z.string().min(1).max(120),
        storage: z.enum(STORAGE_LOCATIONS),
        purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide item name and storage location.' });
      return;
    }
    const result = await estimateExpiryWithAI(parsed.data.name, parsed.data.storage, parsed.data.purchaseDate);
    res.json(result);
  } catch (error) {
    handleGeminiError(res, error, 'Could not estimate expiry date.');
  }
});

app.post('/api/kitchen/meals', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const hh = req.household!;
    const ip = req.clientIp || getClientIp(req);
    const limit = await checkAiRateLimit(hh.id, ip, 'meals', 30, 60);
    if (!limit.allowed) {
      res.status(429).json({ error: 'Hourly meal suggestion limit reached.' });
      return;
    }
    const result = await suggestMealsForUser(hh.id, true);
    res.json(result);
  } catch (error) {
    handleGeminiError(res, error, 'Could not generate meal ideas right now.');
  }
});

app.get('/api/kitchen/check-home', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const name = typeof req.query['name'] === 'string' ? req.query['name'].trim() : '';
    if (!name) {
      res.json({ matches: [] });
      return;
    }
    const matches = await checkItemAtHome(req.household!.id, name);
    res.json({ matches });
  } catch (error) {
    handleRouteError(res, error, 'Could not check kitchen stock.');
  }
});

// Shopping List
app.post('/api/shopping-list', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const parsed = z
      .object({
        name: z.string().min(1).max(120),
        qty: z.number().positive().max(10000).optional(),
        unit: z.enum(KITCHEN_UNITS).optional(),
        category: z.string().max(60).optional(),
        source: z.enum(['manual', 'staple', 'meal']).optional(),
        notes: z.string().max(240).nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid item name.' });
      return;
    }
    const result = await addShoppingListItem(req.household!.id, parsed.data);
    res.status(201).json(result);
  } catch (error) {
    handleRouteError(res, error, 'Could not add shopping item.');
  }
});

app.post('/api/shopping-list/build', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const result = await buildShoppingListFromStaples(req.household!.id);
    res.json(result);
  } catch (error) {
    handleRouteError(res, error, 'Could not build shopping list.');
  }
});

app.patch('/api/shopping-list/:id', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid item ID.' });
      return;
    }
    const result = await toggleOrDeleteShoppingItem(req.household!.id, id, 'toggle', Boolean(req.body?.isChecked));
    res.json(result);
  } catch (error) {
    handleRouteError(res, error, 'Could not update shopping item.');
  }
});

app.delete('/api/shopping-list/:id', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid item ID.' });
      return;
    }
    await toggleOrDeleteShoppingItem(req.household!.id, id, 'delete');
    res.json({ deleted: true });
  } catch (error) {
    handleRouteError(res, error, 'Could not remove shopping item.');
  }
});

// Monthly report & spend summary
app.get('/api/reports/monthly', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const month = typeof req.query['month'] === 'string' ? req.query['month'] : undefined;
    const report = await getMonthlyReport(req.household!.id, month);
    res.json({ report });
  } catch (error) {
    handleRouteError(res, error, 'Could not load monthly report.');
  }
});

app.get('/api/spend-summary', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const month = typeof req.query['month'] === 'string' ? req.query['month'] : undefined;
    const summary = await getSpendSummary(req.household!.id, month);
    res.json({ summary });
  } catch (error) {
    handleRouteError(res, error, 'Could not load spend summary.');
  }
});

// Agent Chat
app.get('/api/chat', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const messages = await listChatHistory(req.household!.id);
    res.json({ messages });
  } catch (error) {
    handleRouteError(res, error, 'Could not load chat history.');
  }
});

app.delete('/api/chat', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    await clearChatHistory(req.household!.id);
    res.json({ cleared: true });
  } catch (error) {
    handleRouteError(res, error, 'Could not clear chat history.');
  }
});

app.post('/api/chat', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const hh = req.household!;
    const ip = req.clientIp || getClientIp(req);
    const limit = await checkAiRateLimit(hh.id, ip, 'chat', 60, 120);
    if (!limit.allowed) {
      res.status(429).json({ error: 'You have reached the hourly chat limit. Please try again soon.' });
      return;
    }
    const parsed = z.object({ message: z.string().min(1).max(6000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a message for Home Saver Agent.' });
      return;
    }
    const history = await listChatHistory(hh.id);
    await saveChatMessage(hh.id, 'user', parsed.data.message);
    const agentOut = await runHomeSaverAgent(
      hh.id,
      parsed.data.message,
      history.map((m) => ({ role: m.role, content: m.content })),
    );
    const savedAssistant = await saveChatMessage(
      hh.id,
      'assistant',
      agentOut.reply,
      agentOut.proposals,
      agentOut.toolsUsed,
    );
    res.json({
      message: {
        id: savedAssistant.id,
        role: 'assistant',
        content: savedAssistant.content,
        proposals: agentOut.proposals,
        toolsUsed: agentOut.toolsUsed,
        createdAt: savedAssistant.createdAt.toISOString(),
      },
      warnings: agentOut.warnings,
    });
  } catch (error) {
    handleGeminiError(res, error, 'Home Saver Agent could not respond right now. Please try again.');
  }
});

app.post('/api/chat/:messageId/proposals/:proposalId/saved', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const messageId = Number(req.params['messageId']);
    const proposalId = String(req.params['proposalId']);
    if (!Number.isInteger(messageId) || !proposalId) {
      res.status(400).json({ error: 'Invalid proposal reference.' });
      return;
    }
    await markChatProposalSaved(req.household!.id, messageId, proposalId);
    res.json({ ok: true });
  } catch (error) {
    handleRouteError(res, error, 'Could not update proposal state.');
  }
});

// Preview the daily digest email for the current household (no duplicate suppression triggered)
app.post('/api/digest/preview', requireHousehold, async (req: HouseholdRequest, res) => {
  try {
    const householdId = req.household!.id;
    const today = getTodayIST();
    const [digest, settings] = await Promise.all([
      buildDailyDigestForHousehold(householdId, today),
      getHouseholdSettingsFull(householdId),
    ]);
    if (!digest) {
      res.json({ empty: true, message: 'Nothing urgent to report today — daily email would be skipped.' });
      return;
    }
    if (req.body?.sendTest === true) {
      if (!settings.reminderEmail.trim()) {
        res.status(400).json({ error: 'Add a reminder email address and save settings first.' });
        return;
      }
      const result = await sendEmail({
        to: settings.reminderEmail.trim(),
        subject: `[Preview] ${digest.subject}`,
        html: digest.html,
        text: digest.text,
      });
      res.json({ empty: false, digest, sent: result.sent, mode: result.mode });
      return;
    }
    res.json({ empty: false, digest });
  } catch (error) {
    handleRouteError(res, error, 'Could not build daily digest preview.');
  }
});

// Daily cron route (9:00 AM IST / "30 3 * * *") protected by CRON_SECRET
app.post('/api/cron/daily', async (req, res) => {
  const secret = process.env['CRON_SECRET'];
  const authHeader = req.headers.authorization;
  if (!secret || authHeader !== `Bearer ${secret}`) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  try {
    const today = getTodayIST();
    const isFirstOfMonth = today.endsWith('-01');
    const batchSize = 50;
    let offset = 0;
    let householdsProcessed = 0;
    let digestsSent = 0;
    let reportsSent = 0;

    while (true) {
      const batch = await getHouseholdsForCronBatch(offset, batchSize);
      if (batch.length === 0) break;

      for (const hh of batch) {
        householdsProcessed += 1;
        const targetEmail = hh.reminderEmail?.trim();
        if (!targetEmail) continue;

        if (hh.remindersOn) {
          const digest = await buildDailyDigestForHousehold(hh.id, today);
          if (digest) {
            const claimed = await claimNotificationSlot(hh.id, 'digest', 'daily', today, 'daily_digest');
            if (claimed) {
              await sendEmail({ to: targetEmail, ...digest });
              digestsSent += 1;
            }
          }
        }

        if (isFirstOfMonth && hh.monthlyReportOn) {
          const monthKey = today.slice(0, 7);
          const claimed = await claimNotificationSlot(hh.id, 'report', monthKey, today, 'monthly_report');
          if (claimed) {
            const report = await getMonthlyReport(hh.id, monthKey);
            const text = [
              `Home Saver Agent — Monthly Report (${monthKey})`,
              `Bills paid on time: ${report.billsPaidOnTime} / ${report.totalBillsPaidCount}`,
              `Total spend: ${formatINR(report.totalSpend)}`,
              `  - Bills: ${formatINR(report.breakdown.bills)}`,
              `  - Subscriptions: ${formatINR(report.breakdown.subscriptions)}`,
              `  - Groceries: ${formatINR(report.breakdown.groceries)}`,
              `Subscriptions to review: ${report.subscriptionsToCancel.length} (save up to ${formatINR(report.possibleYearlySavings)}/yr)`,
              `Food wasted: ${formatINR(report.foodWastedTotal)}`,
              `Grocery orders: ${report.groceryOrdersCount} (Delivery fees paid: ${formatINR(report.deliveryFeesPaid)})`,
              '',
              'This app gives reminders, not financial advice.',
            ].join('\n');
            await sendEmail({
              to: targetEmail,
              subject: `Home Saver Monthly Report · ${monthKey}`,
              text,
              html: `<pre style="font-family:monospace;white-space:pre-wrap;">${text.replace(/</g, '&lt;')}</pre>`,
            });
            reportsSent += 1;
          }
        }
      }

      if (batch.length < batchSize) break;
      offset += batchSize;
    }

    res.json({ ok: true, date: today, householdsProcessed, digestsSent, reportsSent });
  } catch (error) {
    handleRouteError(res, error, 'Cron job failed.');
  }
});

// Export Express app for Vercel serverless handler (/api/index.ts)
export default app;

// Vite dev middleware or static production files (local / Cloud Run server mode)
const port = Number(process.env['PORT'] || 3000);
const isProduction = process.env['NODE_ENV'] === 'production';
const isVercel = Boolean(process.env['VERCEL']);

async function start() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Home Saver Agent listening on http://0.0.0.0:${port}`);
  });
}

if (!isVercel) {
  start().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
