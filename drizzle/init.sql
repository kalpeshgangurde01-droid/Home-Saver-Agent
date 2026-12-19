-- Home Saver Agent PostgreSQL schema (NO users table, NO auth tables).
-- Run this once in Neon / PostgreSQL SQL Editor if not using drizzle-kit push.

CREATE TABLE IF NOT EXISTS "households" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text DEFAULT 'My Household' NOT NULL,
  "household_code" text NOT NULL UNIQUE,
  "reminder_email" text,
  "reminders_on" boolean DEFAULT false NOT NULL,
  "monthly_report_on" boolean DEFAULT false NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "last_seen_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "household_settings" (
  "id" serial PRIMARY KEY NOT NULL,
  "household_id" text NOT NULL UNIQUE REFERENCES "households"("id") ON DELETE cascade,
  "diet" text DEFAULT 'veg' NOT NULL,
  "allergies" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "staples" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "payments" (
  "id" serial PRIMARY KEY NOT NULL,
  "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE cascade,
  "name" text NOT NULL,
  "category" text NOT NULL,
  "amount" double precision NOT NULL,
  "cycle" text NOT NULL,
  "next_due_date" text NOT NULL,
  "method" text NOT NULL,
  "auto_debit" boolean DEFAULT false NOT NULL,
  "last_used_status" text DEFAULT 'unknown' NOT NULL,
  "last_used_date" text,
  "is_active" boolean DEFAULT true NOT NULL,
  "notes" text,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "payment_history" (
  "id" serial PRIMARY KEY NOT NULL,
  "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE cascade,
  "payment_id" integer NOT NULL REFERENCES "payments"("id") ON DELETE cascade,
  "paid_date" text NOT NULL,
  "amount" double precision NOT NULL,
  "was_late" boolean DEFAULT false NOT NULL,
  "late_fee" double precision DEFAULT 0 NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "inventory_items" (
  "id" serial PRIMARY KEY NOT NULL,
  "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE cascade,
  "name" text NOT NULL,
  "normalized_name" text NOT NULL,
  "category" text NOT NULL,
  "qty" double precision NOT NULL,
  "unit" text NOT NULL,
  "storage" text NOT NULL,
  "purchase_date" text NOT NULL,
  "expiry_date" text,
  "expiry_is_estimated" boolean DEFAULT false NOT NULL,
  "price" double precision DEFAULT 0 NOT NULL,
  "platform" text DEFAULT 'Other' NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "item_events" (
  "id" serial PRIMARY KEY NOT NULL,
  "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE cascade,
  "item_id" integer NOT NULL REFERENCES "inventory_items"("id") ON DELETE cascade,
  "type" text NOT NULL,
  "qty" double precision NOT NULL,
  "reason" text,
  "date" text NOT NULL,
  "value_estimate" double precision DEFAULT 0 NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "shopping_list_items" (
  "id" serial PRIMARY KEY NOT NULL,
  "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE cascade,
  "name" text NOT NULL,
  "normalized_name" text NOT NULL,
  "qty" double precision DEFAULT 1 NOT NULL,
  "unit" text DEFAULT 'pcs' NOT NULL,
  "category" text DEFAULT 'Other' NOT NULL,
  "source" text DEFAULT 'manual' NOT NULL,
  "is_checked" boolean DEFAULT false NOT NULL,
  "notes" text,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "price_history" (
  "id" serial PRIMARY KEY NOT NULL,
  "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE cascade,
  "item_name" text NOT NULL,
  "normalized_name" text NOT NULL,
  "platform" text NOT NULL,
  "price" double precision NOT NULL,
  "qty" double precision DEFAULT 1 NOT NULL,
  "unit" text NOT NULL,
  "date" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "grocery_orders" (
  "id" serial PRIMARY KEY NOT NULL,
  "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE cascade,
  "platform" text NOT NULL,
  "order_date" text NOT NULL,
  "total" double precision NOT NULL,
  "delivery_fee" double precision DEFAULT 0 NOT NULL,
  "fee_saved" double precision DEFAULT 0 NOT NULL,
  "item_count" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "notifications_sent" (
  "id" serial PRIMARY KEY NOT NULL,
  "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE cascade,
  "ref_type" text NOT NULL,
  "ref_id" text NOT NULL,
  "date" text NOT NULL,
  "type" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "notifications_unique_idx"
  ON "notifications_sent" ("household_id", "ref_type", "ref_id", "date", "type");

CREATE TABLE IF NOT EXISTS "rate_limits" (
  "id" serial PRIMARY KEY NOT NULL,
  "scope" text NOT NULL,
  "scope_key" text NOT NULL,
  "route" text NOT NULL,
  "window_key" text NOT NULL,
  "count" integer DEFAULT 0 NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "rate_limits_unique_idx"
  ON "rate_limits" ("scope", "scope_key", "route", "window_key");

CREATE TABLE IF NOT EXISTS "chat_messages" (
  "id" serial PRIMARY KEY NOT NULL,
  "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE cascade,
  "role" text NOT NULL,
  "content" text NOT NULL,
  "proposals" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "tools_used" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);
