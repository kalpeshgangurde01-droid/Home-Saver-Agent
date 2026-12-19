import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { maskSensitiveText } from '../shared/privacy.ts';
import {
  BILL_CATEGORIES,
  BILL_CYCLES,
  GROCERY_PLATFORMS,
  KITCHEN_CATEGORIES,
  KITCHEN_UNITS,
  PAYMENT_METHODS,
  STORAGE_LOCATIONS,
  addDaysISO,
  daysBetweenISO,
  formatDateDDMMYYYY,
  formatINR,
  getTodayIST,
  parseDDMMYYYYToISO,
  toYearlyEquivalent,
  type AgentProposal,
} from '../shared/types.ts';
import {
  buildShoppingListFromStaples,
  checkDeliveryMembershipValue,
  checkItemAtHome,
  findDuplicateSubscriptions,
  findUnusedSubscriptions,
  getMonthlyReport,
  getSpendSummary,
  getHouseholdSettingsFull,
  listInventory,
  listPayments,
  markPaymentPaid,
  updateInventoryItemAction,
} from './db-queries.ts';

const ai = new GoogleGenAI({
  apiKey: process.env['GEMINI_API_KEY'],
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const MODEL_NAME = process.env['AI_MODEL'] || 'gemini-helium';

const parsedBillSchema = z.object({
  name: z.string().default(''),
  category: z.enum(BILL_CATEGORIES).default('Other'),
  amount: z.number().nonnegative().nullable().default(null),
  cycle: z.enum(BILL_CYCLES).default('monthly'),
  nextDueDate: z.string().nullable().default(null), // DD-MM-YYYY or YYYY-MM-DD
  method: z.enum(PAYMENT_METHODS).default('card'),
  autoDebit: z.boolean().default(false),
  notes: z.string().nullable().default(null),
  confidence: z.enum(['high', 'medium', 'low']).default('medium'),
  missingFields: z.array(z.string()).default([]),
});

const parsedOrderItemSchema = z.object({
  name: z.string(),
  category: z.enum(KITCHEN_CATEGORIES).default('Other'),
  qty: z.number().positive().default(1),
  unit: z.enum(KITCHEN_UNITS).default('pcs'),
  storage: z.enum(STORAGE_LOCATIONS).default('Fridge'),
  price: z.number().nonnegative().default(0),
  platform: z.enum(GROCERY_PLATFORMS).default('Other'),
  estimatedExpiryDate: z.string().nullable().default(null),
});

const parsedOrderSchema = z.object({
  platform: z.enum(GROCERY_PLATFORMS).default('Other'),
  orderDate: z.string().nullable().default(null),
  total: z.number().nonnegative().default(0),
  deliveryFee: z.number().nonnegative().default(0),
  feeSaved: z.number().nonnegative().default(0),
  items: z.array(parsedOrderItemSchema).default([]),
  confidence: z.enum(['high', 'medium', 'low']).default('medium'),
});

const estimatedExpirySchema = z.object({
  expiryDate: z.string(),
  daysFromPurchase: z.number().int().positive(),
  note: z.string().default('Estimated shelf life guide.'),
});

const mealIdeasSchema = z.object({
  meals: z.array(
    z.object({
      title: z.string(),
      timeMinutes: z.number().int().positive(),
      usesExpiring: z.array(z.string()),
      otherIngredients: z.array(z.string()),
      steps: z.array(z.string()),
      allergySafeNote: z.string(),
    }),
  ),
});

function extractJson(text: string | undefined): unknown {
  const raw = (text ?? '').trim();
  if (!raw) throw new Error('Empty response from AI model.');
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  return JSON.parse(cleaned);
}

function normalizeDateToISO(value: string | null | undefined, fallback?: string): string | null {
  if (!value) return fallback ?? null;
  const parsed = parseDDMMYYYYToISO(value);
  return parsed ?? fallback ?? null;
}

export async function parseBillTextWithAI(rawText: string) {
  const { maskedText, warnings, hadSensitiveData } = maskSensitiveText(rawText);
  const today = getTodayIST();

  const interaction = await ai.interactions.create({
    model: MODEL_NAME,
    system_instruction: `You extract Indian household bill, renewal, or auto-debit SMS/email details into structured JSON.
Today's date (IST) is ${today}.
Rules:
- Never invent an amount or date if missing — set them to null and list them in missingFields.
- Convert dates like "05-01-2027" or "5 Jan 2027" to YYYY-MM-DD format.
- Pick the closest category from: ${BILL_CATEGORIES.join(', ')}.
- Pick cycle from: ${BILL_CYCLES.join(', ')}.
- Pick payment method from: ${PAYMENT_METHODS.join(', ')}.`,
    input: `Extract payment fields from this message:\n\n${maskedText}`,
    generation_config: { thinking_level: 'low' },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          category: { type: 'string', enum: [...BILL_CATEGORIES] },
          amount: { type: 'number' },
          cycle: { type: 'string', enum: [...BILL_CYCLES] },
          nextDueDate: { type: 'string', description: 'YYYY-MM-DD if present' },
          method: { type: 'string', enum: [...PAYMENT_METHODS] },
          autoDebit: { type: 'boolean' },
          notes: { type: 'string' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          missingFields: { type: 'array', items: { type: 'string' } },
        },
        required: ['name', 'category', 'cycle', 'method', 'autoDebit', 'confidence'],
      },
    },
    store: false,
  });

  const parsedRaw = extractJson(interaction.output_text);
  const validated = parsedBillSchema.parse(parsedRaw);

  return {
    ...validated,
    nextDueDate: normalizeDateToISO(validated.nextDueDate),
    warnings,
    hadSensitiveData,
    maskedText,
  };
}

export async function parseOrderTextWithAI(rawText: string) {
  const { maskedText, warnings, hadSensitiveData } = maskSensitiveText(rawText);
  const today = getTodayIST();

  const interaction = await ai.interactions.create({
    model: MODEL_NAME,
    system_instruction: `You extract grocery items and order totals from Indian quick-commerce text (Blinkit, Zepto, BigBasket, Swiggy Instamart).
Today's date (IST) is ${today}.
Rules:
- Extract every line item with realistic qty, unit (${KITCHEN_UNITS.join(', ')}), category (${KITCHEN_CATEGORIES.join(', ')}), storage (${STORAGE_LOCATIONS.join(', ')}), and INR price paid.
- Suggest an estimatedExpiryDate (YYYY-MM-DD) based on typical shelf life in Indian kitchens.
- Never invent prices not implied by the text (use 0 if missing).
- If delivery fee was waived via Zepto Pass/Swiggy One, record feeSaved if shown.`,
    input: `Extract order items from:\n\n${maskedText}`,
    generation_config: { thinking_level: 'low' },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          platform: { type: 'string', enum: [...GROCERY_PLATFORMS] },
          orderDate: { type: 'string' },
          total: { type: 'number' },
          deliveryFee: { type: 'number' },
          feeSaved: { type: 'number' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                category: { type: 'string', enum: [...KITCHEN_CATEGORIES] },
                qty: { type: 'number' },
                unit: { type: 'string', enum: [...KITCHEN_UNITS] },
                storage: { type: 'string', enum: [...STORAGE_LOCATIONS] },
                price: { type: 'number' },
                platform: { type: 'string', enum: [...GROCERY_PLATFORMS] },
                estimatedExpiryDate: { type: 'string' },
              },
              required: ['name', 'category', 'qty', 'unit', 'storage', 'price', 'platform'],
            },
          },
        },
        required: ['platform', 'total', 'items', 'confidence'],
      },
    },
    store: false,
  });

  const parsed = parsedOrderSchema.parse(extractJson(interaction.output_text));
  const orderDate = normalizeDateToISO(parsed.orderDate, today) ?? today;

  return {
    ...parsed,
    orderDate,
    items: parsed.items.map((item) => ({
      ...item,
      platform: item.platform === 'Other' ? parsed.platform : item.platform,
      estimatedExpiryDate: normalizeDateToISO(item.estimatedExpiryDate, addDaysISO(orderDate, 5)),
      expiryIsEstimated: true,
    })),
    warnings,
    hadSensitiveData,
  };
}

export async function parseReceiptImageWithAI(base64Data: string, mimeType: string) {
  const today = getTodayIST();
  const safeMime = mimeType.startsWith('image/') ? mimeType : 'image/jpeg';

  const interaction = await ai.interactions.create({
    model: MODEL_NAME,
    system_instruction: `You read photos of Indian grocery bills and app order screenshots (Blinkit, Zepto, BigBasket, Instamart, supermarket receipts).
Today's date (IST) is ${today}.
Extract every visible item, quantity, unit, price, platform, delivery fee, and total. Suggest realistic estimatedExpiryDate (YYYY-MM-DD) for each item. If a number is blurry or unclear, use 0 and set confidence to "low".`,
    input: [
      { type: 'image', mime_type: safeMime, data: base64Data },
      { type: 'text', text: 'Read this grocery receipt and return the structured JSON item list.' },
    ],
    generation_config: { thinking_level: 'low' },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          platform: { type: 'string', enum: [...GROCERY_PLATFORMS] },
          orderDate: { type: 'string' },
          total: { type: 'number' },
          deliveryFee: { type: 'number' },
          feeSaved: { type: 'number' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                category: { type: 'string', enum: [...KITCHEN_CATEGORIES] },
                qty: { type: 'number' },
                unit: { type: 'string', enum: [...KITCHEN_UNITS] },
                storage: { type: 'string', enum: [...STORAGE_LOCATIONS] },
                price: { type: 'number' },
                platform: { type: 'string', enum: [...GROCERY_PLATFORMS] },
                estimatedExpiryDate: { type: 'string' },
              },
              required: ['name', 'category', 'qty', 'unit', 'storage', 'price', 'platform'],
            },
          },
        },
        required: ['platform', 'total', 'items', 'confidence'],
      },
    },
    store: false,
  });

  const parsed = parsedOrderSchema.parse(extractJson(interaction.output_text));
  const orderDate = normalizeDateToISO(parsed.orderDate, today) ?? today;

  return {
    ...parsed,
    orderDate,
    items: parsed.items.map((item) => ({
      ...item,
      platform: item.platform === 'Other' ? parsed.platform : item.platform,
      estimatedExpiryDate: normalizeDateToISO(item.estimatedExpiryDate, addDaysISO(orderDate, 5)),
      expiryIsEstimated: true,
    })),
    warnings: [] as string[],
  };
}

export async function estimateExpiryWithAI(itemName: string, storage: string, purchaseDate?: string) {
  const baseDate = normalizeDateToISO(purchaseDate, getTodayIST()) ?? getTodayIST();
  const interaction = await ai.interactions.create({
    model: MODEL_NAME,
    system_instruction: `Estimate typical shelf life in an Indian household for "${itemName}" stored in "${storage}" purchased on ${baseDate}. Err on the side of food safety (shorter conservative estimate). Return YYYY-MM-DD.`,
    input: `Estimate expiry date for ${itemName} in ${storage}.`,
    generation_config: { thinking_level: 'minimal' },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          expiryDate: { type: 'string' },
          daysFromPurchase: { type: 'integer' },
          note: { type: 'string' },
        },
        required: ['expiryDate', 'daysFromPurchase', 'note'],
      },
    },
    store: false,
  });

  const parsed = estimatedExpirySchema.parse(extractJson(interaction.output_text));
  return {
    ...parsed,
    expiryDate: normalizeDateToISO(parsed.expiryDate, addDaysISO(baseDate, 4)) ?? addDaysISO(baseDate, 4),
    isEstimated: true,
  };
}

export async function suggestMealsForUser(householdId: string, useExpiringFirst = true) {
  const [inventory, settings] = await Promise.all([
    listInventory(householdId),
    getHouseholdSettingsFull(householdId),
  ]);

  const today = getTodayIST();
  const usableItems = inventory.filter((i) => !i.expiryDate || daysBetweenISO(today, i.expiryDate) >= 0);
  const expiring = usableItems.filter((i) => i.expiryDate && daysBetweenISO(today, i.expiryDate) <= 3);
  const rest = usableItems.filter((i) => !i.expiryDate || daysBetweenISO(today, i.expiryDate) > 3);

  const inventorySummary = {
    diet: settings.diet,
    allergies: settings.allergies,
    expiringSoon: expiring.map((i) => `${i.name} (${i.qty} ${i.unit}, exp ${formatDateDDMMYYYY(i.expiryDate)})`),
    otherAvailable: rest.map((i) => `${i.name} (${i.qty} ${i.unit})`),
  };

  const interaction = await ai.interactions.create({
    model: MODEL_NAME,
    system_instruction: `Suggest 3 simple, everyday Indian home meals for a working family.
STRICT RULES:
- Diet preference: ${settings.diet} (respect strictly).
- Allergies to COMPLETELY EXCLUDE (no exceptions, even as garnish/oil): ${settings.allergies.length > 0 ? settings.allergies.join(', ') : 'None'}.
- Never suggest using food that is past its expiry date.
- ${useExpiringFirst ? 'Prioritize items in expiringSoon first to reduce waste.' : 'Use available kitchen stock.'}
- Keep recipes practical (15–35 minutes).`,
    input: JSON.stringify(inventorySummary),
    generation_config: { thinking_level: 'low' },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          meals: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                timeMinutes: { type: 'integer' },
                usesExpiring: { type: 'array', items: { type: 'string' } },
                otherIngredients: { type: 'array', items: { type: 'string' } },
                steps: { type: 'array', items: { type: 'string' } },
                allergySafeNote: { type: 'string' },
              },
              required: ['title', 'timeMinutes', 'usesExpiring', 'otherIngredients', 'steps', 'allergySafeNote'],
            },
          },
        },
        required: ['meals'],
      },
    },
    store: false,
  });

  const parsed = mealIdeasSchema.parse(extractJson(interaction.output_text));
  return {
    diet: settings.diet,
    allergies: settings.allergies,
    expiringCount: expiring.length,
    safetyNote: 'Estimated dates are only a guide. If in doubt, throw it out.',
    ...parsed,
  };
}

// Tool declarations for Home Saver Agent (18 tools covering Section 8)
const AGENT_TOOLS = [
  {
    type: 'function' as const,
    name: 'list_payments',
    description: 'List active bills and subscriptions, optionally filtered by category or status (overdue, due_7, due_30, all).',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string' },
        status: { type: 'string', enum: ['overdue', 'due_7', 'due_30', 'all'] },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_upcoming_payments',
    description: 'Get bills and subscriptions due within the next N days (including overdue bills).',
    parameters: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'Number of days ahead to check, e.g. 7 or 30.' },
      },
      required: ['days'],
    },
  },
  {
    type: 'function' as const,
    name: 'parse_bill_text',
    description: 'Parse pasted SMS or email text of a bill alert, renewal notice, or auto-debit message.',
    parameters: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
    },
  },
  {
    type: 'function' as const,
    name: 'propose_payment',
    description: 'Show a confirmation card so the user can review and click Save to add a payment. Never saves directly.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        category: { type: 'string', enum: [...BILL_CATEGORIES] },
        amount: { type: 'number' },
        cycle: { type: 'string', enum: [...BILL_CYCLES] },
        nextDueDate: { type: 'string', description: 'YYYY-MM-DD' },
        method: { type: 'string', enum: [...PAYMENT_METHODS] },
        autoDebit: { type: 'boolean' },
        notes: { type: 'string' },
      },
      required: ['name', 'amount', 'nextDueDate'],
    },
  },
  {
    type: 'function' as const,
    name: 'mark_paid',
    description: 'Record a payment as paid and advance its due date by the billing cycle.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'number' },
        paid_date: { type: 'string', description: 'YYYY-MM-DD' },
      },
      required: ['id'],
    },
  },
  {
    type: 'function' as const,
    name: 'find_unused_subscriptions',
    description: 'Find subscriptions not used in the last N days with yearly savings and general cancel steps.',
    parameters: {
      type: 'object',
      properties: { min_days_unused: { type: 'number' } },
    },
  },
  {
    type: 'function' as const,
    name: 'find_duplicate_subscriptions',
    description: 'Find overlapping/duplicate subscriptions (like two music apps or two cloud storage plans).',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function' as const,
    name: 'list_inventory',
    description: 'List kitchen items filtered optionally by storage, category, or expiring_within_days.',
    parameters: {
      type: 'object',
      properties: {
        storage: { type: 'string', enum: ['Fridge', 'Freezer', 'Pantry'] },
        category: { type: 'string' },
        expiring_within_days: { type: 'number' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'check_item_at_home',
    description: 'Check if a specific grocery item (e.g. paneer, milk, curd) is already at home.',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
    },
  },
  {
    type: 'function' as const,
    name: 'parse_order_text',
    description: 'Parse pasted Blinkit, Zepto, BigBasket, or Swiggy Instamart order text into structured items.',
    parameters: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
    },
  },
  {
    type: 'function' as const,
    name: 'estimate_expiry',
    description: 'Suggest a conservative estimated expiry date for a kitchen item.',
    parameters: {
      type: 'object',
      properties: {
        item_name: { type: 'string' },
        storage: { type: 'string', enum: ['Fridge', 'Freezer', 'Pantry'] },
      },
      required: ['item_name', 'storage'],
    },
  },
  {
    type: 'function' as const,
    name: 'propose_items',
    description: 'Show a confirmation card so the user can review and click Save to add kitchen items. Never saves directly.',
    parameters: {
      type: 'object',
      properties: {
        platform: { type: 'string' },
        orderDate: { type: 'string' },
        total: { type: 'number' },
        deliveryFee: { type: 'number' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              category: { type: 'string' },
              qty: { type: 'number' },
              unit: { type: 'string' },
              storage: { type: 'string' },
              price: { type: 'number' },
              platform: { type: 'string' },
              expiryDate: { type: 'string' },
              expiryIsEstimated: { type: 'boolean' },
            },
            required: ['name', 'qty', 'unit'],
          },
        },
      },
      required: ['items'],
    },
  },
  {
    type: 'function' as const,
    name: 'update_item',
    description: 'Update a kitchen inventory item as used_up, used_some, or wasted.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'number' },
        action: { type: 'string', enum: ['used_up', 'used_some', 'wasted'] },
        qty: { type: 'number' },
        reason: { type: 'string' },
      },
      required: ['id', 'action'],
    },
  },
  {
    type: 'function' as const,
    name: 'suggest_meals',
    description: 'Suggest simple Indian home meals using expiring items first while strictly respecting diet and allergies.',
    parameters: {
      type: 'object',
      properties: { use_expiring_first: { type: 'boolean' } },
    },
  },
  {
    type: 'function' as const,
    name: 'build_shopping_list',
    description: 'Build or update the weekly shopping list from low-stock staples and show warnings for items already at home.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function' as const,
    name: 'get_spend_summary',
    description: 'Get total household spend summary combining bills, subscriptions, and groceries for a month (YYYY-MM).',
    parameters: {
      type: 'object',
      properties: {
        period: { type: 'string', description: 'YYYY-MM month format, omit for current month.' },
        category: { type: 'string' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'check_delivery_membership_value',
    description: 'Compare delivery membership cost (e.g. Zepto Pass, Swiggy One) against actual delivery fees saved in the user order history.',
    parameters: {
      type: 'object',
      properties: { membership_id: { type: 'number' } },
    },
  },
  {
    type: 'function' as const,
    name: 'get_monthly_report',
    description: 'Get the full monthly household savings report (bills paid on time, food wasted, subscriptions to cancel, grocery orders).',
    parameters: {
      type: 'object',
      properties: { month: { type: 'string', description: 'YYYY-MM' } },
    },
  },
];

// Zod schemas to validate every tool call argument safely
const zId = z.object({ id: z.number().int().positive() });

export async function runHomeSaverAgent(
  householdId: string,
  userMessage: string,
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
) {
  const { maskedText, warnings } = maskSensitiveText(userMessage);
  const today = getTodayIST();
  const proposals: AgentProposal[] = [];
  const toolsUsed = new Set<string>();

  const systemInstruction = `You are "Home Saver Agent", a friendly, concise household assistant for families in India.
Today's date (IST): ${today} (${formatDateDDMMYYYY(today)}).
Currency: INR (₹). Always display dates in DD-MM-YYYY format.

Safety & accuracy rules:
1. ALWAYS call tools to read the user's real data. NEVER guess amounts, dates, or what is in the kitchen.
2. When adding a bill or grocery items, call propose_payment or propose_items so a confirm card appears. Never claim it is already saved.
3. You only track, remind, and suggest. You never make payments, place orders, or cancel subscriptions yourself.
4. Food safety: Never say food past its expiry date is safe. When mentioning estimated dates, label them "Estimated" and include "If in doubt, throw it out." when relevant.
5. Respect saved diet preferences and allergies strictly in all meal suggestions.
6. End money-related recommendations cleanly without pretending to be a financial advisor. Keep replies clear, warm, concise, and easy to scan on a phone.`;

  const compactHistory = history
    .slice(-8)
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
    .join('\n');

  const initialPrompt = compactHistory
    ? `Recent conversation:\n${compactHistory}\n\nUser now asks: ${maskedText}`
    : maskedText;

  const executeTool = async (name: string, rawArgs: Record<string, unknown>) => {
    toolsUsed.add(name);
    switch (name) {
      case 'list_payments': {
        const cat = typeof rawArgs['category'] === 'string' ? rawArgs['category'] : undefined;
        const st = typeof rawArgs['status'] === 'string'
          ? (rawArgs['status'] as 'overdue' | 'due_7' | 'due_30' | 'all')
          : 'all';
        const rows = await listPayments(householdId, { category: cat, status: st });
        return {
          payments: rows.map((p) => ({
            id: p.id,
            name: p.name,
            category: p.category,
            amount: p.amount,
            cycle: p.cycle,
            yearlyEquivalent: toYearlyEquivalent(p.amount, p.cycle),
            nextDueDate: formatDateDDMMYYYY(p.nextDueDate),
            daysUntilDue: daysBetweenISO(today, p.nextDueDate),
            method: p.method,
            autoDebit: p.autoDebit,
            lastUsedStatus: p.lastUsedStatus,
          })),
        };
      }
      case 'get_upcoming_payments': {
        const days = typeof rawArgs['days'] === 'number' ? rawArgs['days'] : 7;
        const all = await listPayments(householdId, { status: 'all' });
        const upcoming = all.filter((p) => daysBetweenISO(today, p.nextDueDate) <= days);
        return {
          daysChecked: days,
          totalAmount: upcoming.reduce((a, b) => a + b.amount, 0),
          payments: upcoming.map((p) => ({
            id: p.id,
            name: p.name,
            category: p.category,
            amount: p.amount,
            dueDate: formatDateDDMMYYYY(p.nextDueDate),
            daysUntilDue: daysBetweenISO(today, p.nextDueDate),
            isOverdue: daysBetweenISO(today, p.nextDueDate) < 0,
            autoDebit: p.autoDebit,
          })),
        };
      }
      case 'parse_bill_text': {
        const text = typeof rawArgs['text'] === 'string' ? rawArgs['text'] : '';
        return await parseBillTextWithAI(text);
      }
      case 'propose_payment': {
        const proposal: AgentProposal = {
          id: `pay_${Date.now()}_${proposals.length}`,
          kind: 'payment',
          title: `Confirm payment: ${String(rawArgs['name'] ?? 'New Payment')}`,
          payload: {
            name: String(rawArgs['name'] ?? ''),
            category: String(rawArgs['category'] ?? 'Other'),
            amount: Number(rawArgs['amount'] ?? 0),
            cycle: String(rawArgs['cycle'] ?? 'monthly'),
            nextDueDate: normalizeDateToISO(String(rawArgs['nextDueDate'] ?? ''), today) ?? today,
            method: String(rawArgs['method'] ?? 'UPI autopay'),
            autoDebit: Boolean(rawArgs['autoDebit']),
            notes: rawArgs['notes'] ? String(rawArgs['notes']) : '',
          },
          meta: warnings.length > 0 ? { warnings } : undefined,
        };
        proposals.push(proposal);
        return { status: 'proposal_shown_to_user', message: 'A confirmation card is shown. Do not say it is saved yet.' };
      }
      case 'mark_paid': {
        const parsed = zId.safeParse({ id: Number(rawArgs['id']) });
        if (!parsed.success) return { error: 'Invalid payment id.' };
        const res = await markPaymentPaid(
          householdId,
          parsed.data.id,
          typeof rawArgs['paid_date'] === 'string' ? normalizeDateToISO(rawArgs['paid_date']) ?? undefined : undefined,
        );
        return res ?? { error: 'Payment not found.' };
      }
      case 'find_unused_subscriptions': {
        const minDays = typeof rawArgs['min_days_unused'] === 'number' ? rawArgs['min_days_unused'] : 30;
        return await findUnusedSubscriptions(householdId, minDays);
      }
      case 'find_duplicate_subscriptions': {
        return { groups: await findDuplicateSubscriptions(householdId) };
      }
      case 'list_inventory': {
        const rows = await listInventory(householdId, {
          storage: typeof rawArgs['storage'] === 'string' ? rawArgs['storage'] : undefined,
          category: typeof rawArgs['category'] === 'string' ? rawArgs['category'] : undefined,
          expiringWithinDays:
            typeof rawArgs['expiring_within_days'] === 'number' ? rawArgs['expiring_within_days'] : undefined,
        });
        return {
          items: rows.map((i) => ({
            id: i.id,
            name: i.name,
            category: i.category,
            qty: i.qty,
            unit: i.unit,
            storage: i.storage,
            expiryDate: formatDateDDMMYYYY(i.expiryDate),
            daysUntilExpiry: i.expiryDate ? daysBetweenISO(today, i.expiryDate) : null,
            expiryIsEstimated: i.expiryIsEstimated,
            price: i.price,
            platform: i.platform,
          })),
        };
      }
      case 'check_item_at_home': {
        const itemName = typeof rawArgs['name'] === 'string' ? rawArgs['name'] : '';
        const matches = await checkItemAtHome(householdId, itemName);
        return { found: matches.length > 0, matches };
      }
      case 'parse_order_text': {
        const text = typeof rawArgs['text'] === 'string' ? rawArgs['text'] : '';
        return await parseOrderTextWithAI(text);
      }
      case 'estimate_expiry': {
        return await estimateExpiryWithAI(
          String(rawArgs['item_name'] ?? ''),
          String(rawArgs['storage'] ?? 'Fridge'),
        );
      }
      case 'propose_items': {
        const rawItems = Array.isArray(rawArgs['items']) ? (rawArgs['items'] as Array<Record<string, unknown>>) : [];
        const proposal: AgentProposal = {
          id: `items_${Date.now()}_${proposals.length}`,
          kind: 'items',
          title: `Confirm ${rawItems.length} kitchen item${rawItems.length === 1 ? '' : 's'}`,
          payload: rawItems.map((it) => ({
            name: String(it['name'] ?? ''),
            category: String(it['category'] ?? 'Other'),
            qty: Number(it['qty'] ?? 1),
            unit: String(it['unit'] ?? 'pcs'),
            storage: String(it['storage'] ?? 'Fridge'),
            price: Number(it['price'] ?? 0),
            platform: String(it['platform'] ?? rawArgs['platform'] ?? 'Other'),
            expiryDate: normalizeDateToISO(it['expiryDate'] ? String(it['expiryDate']) : null, addDaysISO(today, 5)),
            expiryIsEstimated: it['expiryIsEstimated'] !== false,
          })),
          meta: {
            platform: rawArgs['platform'] ? String(rawArgs['platform']) : undefined,
            orderDate: rawArgs['orderDate'] ? normalizeDateToISO(String(rawArgs['orderDate']), today) ?? today : today,
            total: typeof rawArgs['total'] === 'number' ? rawArgs['total'] : undefined,
            deliveryFee: typeof rawArgs['deliveryFee'] === 'number' ? rawArgs['deliveryFee'] : undefined,
            warnings: warnings.length > 0 ? warnings : undefined,
          },
        };
        proposals.push(proposal);
        return { status: 'proposal_shown_to_user', message: 'A confirmation card is shown. Do not say items are saved yet.' };
      }
      case 'update_item': {
        const idNum = Number(rawArgs['id']);
        const action = rawArgs['action'] as 'used_up' | 'used_some' | 'wasted';
        if (!Number.isInteger(idNum) || !['used_up', 'used_some', 'wasted'].includes(action)) {
          return { error: 'Invalid item id or action.' };
        }
        const res = await updateInventoryItemAction(
          householdId,
          idNum,
          action,
          typeof rawArgs['qty'] === 'number' ? rawArgs['qty'] : undefined,
          typeof rawArgs['reason'] === 'string' ? rawArgs['reason'] : undefined,
        );
        return res ?? { error: 'Item not found.' };
      }
      case 'suggest_meals': {
        return await suggestMealsForUser(householdId, rawArgs['use_expiring_first'] !== false);
      }
      case 'build_shopping_list': {
        const result = await buildShoppingListFromStaples(householdId);
        return {
          newlyAddedFromStaples: result.added,
          totalItemsInList: result.list.length,
          items: result.list.map((i) => ({
            name: i.name,
            qty: i.qty,
            unit: i.unit,
            category: i.category,
            homeWarning: i.homeWarning,
            lastPaid: i.lastPaid ? `${formatINR(i.lastPaid.price)} (${i.lastPaid.platform})` : null,
            lowestPaid: i.lowestPaid ? `${formatINR(i.lowestPaid.price)} (${i.lowestPaid.platform})` : null,
          })),
        };
      }
      case 'get_spend_summary': {
        const period = typeof rawArgs['period'] === 'string' ? rawArgs['period'] : undefined;
        return await getSpendSummary(householdId, period);
      }
      case 'check_delivery_membership_value': {
        const id = typeof rawArgs['membership_id'] === 'number' ? rawArgs['membership_id'] : undefined;
        return { memberships: await checkDeliveryMembershipValue(householdId, id) };
      }
      case 'get_monthly_report': {
        const month = typeof rawArgs['month'] === 'string' ? rawArgs['month'] : undefined;
        return await getMonthlyReport(householdId, month);
      }
      default:
        return { error: `Unknown tool: ${name}` };
    }
  };

  let interaction = await ai.interactions.create({
    model: MODEL_NAME,
    input: initialPrompt,
    system_instruction: systemInstruction,
    tools: AGENT_TOOLS,
    store: true,
  });

  // Up to 4 tool-call continuation rounds
  for (let round = 0; round < 4; round++) {
    const calls = (interaction.steps ?? []).filter(
      (step): step is Extract<typeof step, { type: 'function_call' }> => step.type === 'function_call',
    );
    if (calls.length === 0) break;

    const results = await Promise.all(
      calls.map(async (call) => {
        const args = (call.arguments ?? {}) as Record<string, unknown>;
        try {
          const out = await executeTool(call.name, args);
          return {
            type: 'function_result' as const,
            call_id: call.id,
            name: call.name,
            result: JSON.stringify(out),
          };
        } catch (err) {
          console.error(`[Agent Tool] ${call.name} failed:`, err);
          return {
            type: 'function_result' as const,
            call_id: call.id,
            name: call.name,
            result: JSON.stringify({ error: 'Tool execution failed.' }),
          };
        }
      }),
    );

    interaction = await ai.interactions.create({
      model: MODEL_NAME,
      previous_interaction_id: interaction.id,
      input: results,
      system_instruction: systemInstruction,
      tools: AGENT_TOOLS,
      store: true,
    });
  }

  let reply = interaction.output_text?.trim() || 'I checked your data. Please try asking in a slightly different way if you need more detail.';
  if (warnings.length > 0) {
    reply = `${warnings.join(' ')}\n\n${reply}`;
  }

  return {
    reply,
    proposals,
    toolsUsed: Array.from(toolsUsed),
    warnings,
  };
}
