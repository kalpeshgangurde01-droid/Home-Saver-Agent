import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { householdSettings, households } from '../db/schema.ts';
import { DEFAULT_STAPLES } from '../server/seed.ts';

export const HOUSEHOLD_COOKIE_NAME = 'hs_household_id';
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface HouseholdInfo {
  id: string;
  name: string;
  householdCode: string;
  reminderEmail: string | null;
  remindersOn: boolean;
  monthlyReportOn: boolean;
}

export interface HouseholdRequest extends Request {
  household?: HouseholdInfo;
  clientIp?: string;
}

export function generateHouseholdCode(): string {
  const bytes = crypto.randomBytes(8);
  const chars = Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
  return `HS-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded[0]) {
    return forwarded[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  }
  return result;
}

export function setHouseholdCookie(req: Request, res: Response, householdId: string): void {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const isHttps =
    req.secure ||
    forwardedProto.includes('https') ||
    Boolean(process.env['VERCEL']);

  const parts = [
    `${HOUSEHOLD_COOKIE_NAME}=${encodeURIComponent(householdId)}`,
    'Path=/',
    `Max-Age=${ONE_YEAR_SECONDS}`,
    'HttpOnly',
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function verifyCsrfOrigin(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }
  const origin = req.headers.origin;
  if (!origin) {
    next();
    return;
  }
  const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  try {
    const originHost = new URL(origin).host;
    if (expectedHost && originHost !== expectedHost) {
      res.status(403).json({ error: 'Cross-origin request blocked.' });
      return;
    }
  } catch {
    res.status(403).json({ error: 'Invalid request origin.' });
    return;
  }
  next();
}

async function createNewEmptyHousehold(): Promise<HouseholdInfo> {
  const id = crypto.randomUUID();
  let code = generateHouseholdCode();

  for (let attempt = 0; attempt < 5; attempt++) {
    const inserted = await db
      .insert(households)
      .values({
        id,
        name: 'My Household',
        householdCode: code,
        reminderEmail: null,
        remindersOn: false,
        monthlyReportOn: false,
      })
      .onConflictDoNothing()
      .returning();

    if (inserted.length > 0) {
      await db
        .insert(householdSettings)
        .values({
          householdId: id,
          diet: 'veg',
          allergies: [],
          staples: DEFAULT_STAPLES,
        })
        .onConflictDoNothing();

      const h = inserted[0];
      return {
        id: h.id,
        name: h.name,
        householdCode: h.householdCode,
        reminderEmail: h.reminderEmail,
        remindersOn: h.remindersOn,
        monthlyReportOn: h.monthlyReportOn,
      };
    }
    code = generateHouseholdCode();
  }

  throw new Error('Could not create a new household. Please try again.');
}

export const requireHousehold = async (
  req: HouseholdRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    req.clientIp = getClientIp(req);
    const cookies = parseCookies(req.headers.cookie);
    const existingId = cookies[HOUSEHOLD_COOKIE_NAME];

    if (existingId && UUID_REGEX.test(existingId)) {
      const [row] = await db
        .select()
        .from(households)
        .where(eq(households.id, existingId))
        .limit(1);

      if (row) {
        // Gently update last_seen_at if older than 1 hour
        const ageMs = Date.now() - new Date(row.lastSeenAt).getTime();
        if (ageMs > 3600000) {
          await db
            .update(households)
            .set({ lastSeenAt: new Date() })
            .where(eq(households.id, row.id));
        }

        req.household = {
          id: row.id,
          name: row.name,
          householdCode: row.householdCode,
          reminderEmail: row.reminderEmail,
          remindersOn: row.remindersOn,
          monthlyReportOn: row.monthlyReportOn,
        };
        next();
        return;
      }
    }

    const created = await createNewEmptyHousehold();
    setHouseholdCookie(req, res, created.id);
    req.household = created;
    next();
  } catch (error) {
    console.error('[Household] middleware error:', error);
    const pgCode =
      (error as { code?: string; cause?: { code?: string } } | null)?.code ??
      (error as { cause?: { code?: string } } | null)?.cause?.code ??
      '';
    const msg = error instanceof Error ? error.message : '';
    const hasEnv = Boolean(
      (process.env['SQL_HOST'] || process.env['POSTGRES_HOST']) &&
        (process.env['SQL_USER'] || process.env['POSTGRES_USER']) &&
        (process.env['SQL_PASSWORD'] || process.env['POSTGRES_PASSWORD']) &&
        (process.env['SQL_DB_NAME'] || process.env['POSTGRES_DATABASE']),
    );
    if (!hasEnv) {
      res.status(500).json({
        error:
          'Database environment variables are missing. Configure SQL_HOST, SQL_DB_NAME, SQL_USER, and SQL_PASSWORD (or Vercel POSTGRES_* variables) and redeploy.',
      });
      return;
    }
    if (pgCode === '42P01' || /does not exist/i.test(msg)) {
      res.status(500).json({
        error:
          'Database tables have not been created yet. Run drizzle/init.sql or push the Drizzle schema once against your PostgreSQL database.',
      });
      return;
    }
    if (pgCode === '28P01' || pgCode === '28000' || /password|ssl|pg_hba/i.test(msg)) {
      res.status(500).json({
        error:
          'Database sign-in or SSL failed. Check SQL_USER, SQL_PASSWORD, and set SQL_SSL=true for hosted PostgreSQL.',
      });
      return;
    }
    res.status(500).json({ error: 'Could not initialize your household. Please try again.' });
  }
};
