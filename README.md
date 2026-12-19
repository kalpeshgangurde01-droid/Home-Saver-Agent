# Home Saver Agent

A full-stack web app for Indian households to manage **Bills & Subscriptions** and **Kitchen & Groceries** in one place with a single AI assistant.

- Currency: INR (₹) · Dates: DD-MM-YYYY · Time zone: Asia/Kolkata · Units: kg / g / L / ml / pcs / packet
- Stack: React + Vite + Tailwind CSS + Express (`server.ts`) + PostgreSQL (Drizzle ORM) + Gemini (`@google/genai` Interactions API)
- **No sign-in / login**: Users land directly on the Home screen. Each browser receives its own random 1-year `HttpOnly` UUID household cookie (`hs_household_id`), with a shareable household code (e.g. `HS-7K2P-9QXA`) in Settings to open the same household on another device.

## Features
- **Home**: Empty-start welcome with optional **Load sample data** button; once populated, shows overdue bills, due in 7 days, kitchen items expiring in 3 days, monthly spend (bills + subscriptions + groceries), money wasted on food, possible savings from unused subscriptions, and delivery membership check.
- **Bills & Subscriptions (Module A)**: Manual entry or paste SMS/email alert (auto-masked for card numbers, CVV, OTP, UPI PIN), one-tap Mark as Paid, Overdue/7d/30d lists, unused subscription check with yearly savings and cancel steps, and duplicate subscription detection.
- **Kitchen & Groceries (Module B)**: Inventory by storage (Fridge / Freezer / Pantry), add via quick-add / paste order text (Blinkit, Zepto, BigBasket, Instamart) / receipt bill photo, AI expiry estimates labelled "Estimated", Use Soon list, Used up / Used some / Wasted actions, Indian meal ideas respecting diet & allergies, weekly shopping list from low-stock staples with "already at home" warnings, Copy list & Share on WhatsApp, and personal price log.
- **Home Saver Agent (Chat)**: Single AI agent using 18 Zod-validated tools scoped strictly by your household cookie, showing confirmation cards before saving new items or payments.
- **Daily Digest & Monthly Report**: Single daily cron endpoint at `/api/cron/daily` (`"30 3 * * *"` = 9:00 AM IST) protected by `CRON_SECRET`. Emails are sent in batches only to households that enter an optional reminder email and turn reminders on. Logs emails to the server console when `RESEND_API_KEY` is not set.

## Setup & Environment Variables
Copy `.env.example` to `.env` and fill in your environment variables:
- `GEMINI_API_KEY` — Gemini API key (configured via Secrets panel in AI Studio or Vercel env vars)
- `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`, `SQL_PORT`, `SQL_SSL` — Discrete PostgreSQL runtime connection parameters (Vercel Postgres `POSTGRES_HOST`, `POSTGRES_DATABASE`, `POSTGRES_USER`, `POSTGRES_PASSWORD` are also supported automatically with SSL)
- `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD` — PostgreSQL credentials for Drizzle migrations
- `AI_MODEL` — Optional Gemini model override (defaults to `gemini-helium`)
- `RESEND_API_KEY`, `RESEND_FROM` — Optional email delivery credentials
- `CRON_SECRET` — Bearer token required by `POST /api/cron/daily`

## Database Setup
- Option 1 (Drizzle push): `npx drizzle-kit push --config=src/db/drizzle.config.ts --force`
- Option 2 (Neon / Vercel Postgres SQL Editor): run `/drizzle/init.sql` once against your database.

## Local Commands
- Run app: `npm run dev`
- Build: `npm run build`
- Type check: `npm run lint`

## Testing the Daily Cron Route
```bash
curl -X POST http://localhost:3000/api/cron/daily \
  -H "Authorization: Bearer $CRON_SECRET"
```

## Safety & Privacy
- Tracks, reminds, and suggests only — never makes payments, places orders, or cancels subscriptions.
- Masks card numbers (keeping only last 4 digits), CVV, OTP, UPI PIN, and passwords before sending pasted text to the AI.
- Every database query and AI tool call is scoped strictly by the server-verified `HttpOnly` household cookie.
- Rate limits are stored in PostgreSQL (`rate_limits`) per household and per IP (including wrong household code attempts).
- Food safety: estimated dates are only a guide. *If in doubt, throw it out.*
- *This app gives reminders, not financial advice.*
