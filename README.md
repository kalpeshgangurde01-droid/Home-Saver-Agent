# Home Saver Agent

A full-stack web app for Indian households to manage **Bills & Subscriptions** and **Kitchen & Groceries** in one place with a single AI assistant.

- Currency: INR (₹) · Dates: DD-MM-YYYY · Time zone: Asia/Kolkata · Units: kg / g / L / ml / pcs / packet
- Stack: React + Vite + Tailwind CSS + Express (`server.ts`) + PostgreSQL (Drizzle ORM) + Firebase Google Auth + Gemini (`@google/genai` Interactions API)

## Features
- **Home**: Overdue bills, due in 7 days, kitchen items expiring in 3 days, monthly spend (bills + subscriptions + groceries), money wasted on food, possible savings from unused subscriptions, and delivery membership check.
- **Bills & Subscriptions (Module A)**: Manual entry or paste SMS/email alert (auto-masked for card numbers, CVV, OTP, UPI PIN), one-tap Mark as Paid, Overdue/7d/30d lists, unused subscription check with yearly savings and cancel steps, and duplicate subscription detection.
- **Kitchen & Groceries (Module B)**: Inventory by storage (Fridge / Freezer / Pantry), add via quick-add / paste order text (Blinkit, Zepto, BigBasket, Instamart) / receipt bill photo, AI expiry estimates labelled "Estimated", Use Soon list, Used up / Used some / Wasted actions, Indian meal ideas respecting diet & allergies, weekly shopping list from low-stock staples with "already at home" warnings, Copy list & Share on WhatsApp, and personal price log.
- **Home Saver Agent (Chat)**: Single AI agent using 18 Zod-validated tools to read your real household data and show confirmation cards before saving new items or payments.
- **Daily Digest & Monthly Report**: Single daily cron endpoint at `/api/cron/daily` (`"30 3 * * *"` = 9:00 AM IST) protected by `CRON_SECRET`. Logs emails to the server console when `RESEND_API_KEY` is not set.

## Setup & Environment Variables
Copy `.env.example` to `.env` and fill in your environment variables:
- `GEMINI_API_KEY` — Gemini API key (configured via Secrets panel in AI Studio)
- `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD` — PostgreSQL runtime connection parameters
- `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD` — PostgreSQL credentials for Drizzle migrations
- `AI_MODEL` — Optional Gemini model override (defaults to `gemini-helium`)
- `RESEND_API_KEY`, `RESEND_FROM` — Optional email delivery credentials
- `CRON_SECRET` — Bearer token required by `POST /api/cron/daily`

## Local Commands
- Run app: `npm run dev`
- Push Drizzle schema: `npx drizzle-kit push --config=src/db/drizzle.config.ts --force`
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
- Food safety: estimated dates are only a guide. *If in doubt, throw it out.*
- *This app gives reminders, not financial advice.*
