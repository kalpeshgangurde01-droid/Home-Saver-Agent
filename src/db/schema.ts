import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export interface StapleSetting {
  name: string;
  minQty: number;
  unit: string;
  category: string;
}

export const households = pgTable('households', {
  id: text('id').primaryKey(), // Random UUID stored in httpOnly cookie
  name: text('name').notNull().default('My Household'),
  householdCode: text('household_code').notNull().unique(), // e.g. HS-7K2P-9QXA
  reminderEmail: text('reminder_email'),
  remindersOn: boolean('reminders_on').notNull().default(false),
  monthlyReportOn: boolean('monthly_report_on').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
});

export const householdSettings = pgTable('household_settings', {
  id: serial('id').primaryKey(),
  householdId: text('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  diet: text('diet').notNull().default('veg'), // veg | non-veg | egg
  allergies: jsonb('allergies').$type<string[]>().notNull().default([]),
  staples: jsonb('staples').$type<StapleSetting[]>().notNull().default([]),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const payments = pgTable('payments', {
  id: serial('id').primaryKey(),
  householdId: text('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  amount: doublePrecision('amount').notNull(),
  cycle: text('cycle').notNull(), // monthly | quarterly | yearly | one-time
  nextDueDate: text('next_due_date').notNull(), // YYYY-MM-DD
  method: text('method').notNull(), // card | UPI autopay | net banking | cash
  autoDebit: boolean('auto_debit').notNull().default(false),
  lastUsedStatus: text('last_used_status').notNull().default('unknown'), // used_this_week | used_this_month | not_used_30_plus | unknown
  lastUsedDate: text('last_used_date'), // YYYY-MM-DD
  isActive: boolean('is_active').notNull().default(true),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const paymentHistory = pgTable('payment_history', {
  id: serial('id').primaryKey(),
  householdId: text('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  paymentId: integer('payment_id')
    .references(() => payments.id, { onDelete: 'cascade' })
    .notNull(),
  paidDate: text('paid_date').notNull(), // YYYY-MM-DD
  amount: doublePrecision('amount').notNull(),
  wasLate: boolean('was_late').notNull().default(false),
  lateFee: doublePrecision('late_fee').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const inventoryItems = pgTable('inventory_items', {
  id: serial('id').primaryKey(),
  householdId: text('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  normalizedName: text('normalized_name').notNull(),
  category: text('category').notNull(),
  qty: doublePrecision('qty').notNull(),
  unit: text('unit').notNull(),
  storage: text('storage').notNull(), // Fridge | Freezer | Pantry
  purchaseDate: text('purchase_date').notNull(), // YYYY-MM-DD
  expiryDate: text('expiry_date'), // YYYY-MM-DD
  expiryIsEstimated: boolean('expiry_is_estimated').notNull().default(false),
  price: doublePrecision('price').notNull().default(0),
  platform: text('platform').notNull().default('Other'),
  status: text('status').notNull().default('active'), // active | used_up | wasted
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const itemEvents = pgTable('item_events', {
  id: serial('id').primaryKey(),
  householdId: text('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  itemId: integer('item_id')
    .references(() => inventoryItems.id, { onDelete: 'cascade' })
    .notNull(),
  type: text('type').notNull(), // added | used | wasted
  qty: doublePrecision('qty').notNull(),
  reason: text('reason'),
  date: text('date').notNull(), // YYYY-MM-DD
  valueEstimate: doublePrecision('value_estimate').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const shoppingListItems = pgTable('shopping_list_items', {
  id: serial('id').primaryKey(),
  householdId: text('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  normalizedName: text('normalized_name').notNull(),
  qty: doublePrecision('qty').notNull().default(1),
  unit: text('unit').notNull().default('pcs'),
  category: text('category').notNull().default('Other'),
  source: text('source').notNull().default('manual'), // manual | staple | meal
  isChecked: boolean('is_checked').notNull().default(false),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const priceHistory = pgTable('price_history', {
  id: serial('id').primaryKey(),
  householdId: text('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  itemName: text('item_name').notNull(),
  normalizedName: text('normalized_name').notNull(),
  platform: text('platform').notNull(),
  price: doublePrecision('price').notNull(),
  qty: doublePrecision('qty').notNull().default(1),
  unit: text('unit').notNull(),
  date: text('date').notNull(), // YYYY-MM-DD
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const groceryOrders = pgTable('grocery_orders', {
  id: serial('id').primaryKey(),
  householdId: text('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  platform: text('platform').notNull(),
  orderDate: text('order_date').notNull(), // YYYY-MM-DD
  total: doublePrecision('total').notNull(),
  deliveryFee: doublePrecision('delivery_fee').notNull().default(0),
  feeSaved: doublePrecision('fee_saved').notNull().default(0),
  itemCount: integer('item_count').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const notificationsSent = pgTable(
  'notifications_sent',
  {
    id: serial('id').primaryKey(),
    householdId: text('household_id')
      .references(() => households.id, { onDelete: 'cascade' })
      .notNull(),
    refType: text('ref_type').notNull(),
    refId: text('ref_id').notNull(),
    date: text('date').notNull(), // YYYY-MM-DD
    type: text('type').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('notifications_unique_idx').on(
      table.householdId,
      table.refType,
      table.refId,
      table.date,
      table.type,
    ),
  ],
);

export const rateLimits = pgTable(
  'rate_limits',
  {
    id: serial('id').primaryKey(),
    scope: text('scope').notNull(), // household | ip
    scopeKey: text('scope_key').notNull(),
    route: text('route').notNull(),
    windowKey: text('window_key').notNull(), // YYYY-MM-DDTHH
    count: integer('count').notNull().default(0),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('rate_limits_unique_idx').on(table.scope, table.scopeKey, table.route, table.windowKey),
  ],
);

export const chatMessages = pgTable('chat_messages', {
  id: serial('id').primaryKey(),
  householdId: text('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  role: text('role').notNull(), // user | assistant
  content: text('content').notNull(),
  proposals: jsonb('proposals').$type<unknown[]>().notNull().default([]),
  toolsUsed: jsonb('tools_used').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
