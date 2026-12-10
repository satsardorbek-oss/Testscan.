import 'dotenv/config';
import express from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import { Pool } from 'pg';
import { computeRaschJMLE } from './src/rasch.ts';
import { getOmrTemplate } from './src/omrTemplate.ts';
import {
  calculateWeightedScore,
  getNormalizedQuestionPoints,
  hasCustomQuestionPoints,
} from './src/utils.ts';
import type {
  AnswerValue,
  AppSettings,
  ClassGroup,
  ClassStudent,
  OptionLetter,
  PromoCodeItem,
  PromoDuration,
  PublicUser,
  QuestionCount,
  ScanExtractionResult,
  StudentResult,
  TestDetailPayload,
  TestFormat,
  TestItem,
  TestSummary,
  UserRole,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const IMAGES_DIR = path.resolve(DATA_DIR, 'images');
const DB_FILE = path.join(DATA_DIR, 'db.json');

function normalizeDatabaseUrl(raw: string): string {
  let s = raw.trim();
  if (!s) return '';
  if (/^DATABASE_URL\s*=/i.test(s)) {
    s = s.replace(/^DATABASE_URL\s*=/i, '').trim();
  }
  if (/^psql\s+/i.test(s)) {
    s = s.replace(/^psql\s+/i, '').trim();
  }
  if (
    (s.startsWith("'") && s.endsWith("'")) ||
    (s.startsWith('"') && s.endsWith('"'))
  ) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

const DATABASE_URL = normalizeDatabaseUrl(process.env.DATABASE_URL || '');
const INVALID_PG_HOSTS = new Set([
  'base',
  'host',
  'hostname',
  'db',
  'database',
  'postgres',
  'postgresql',
  'example',
  'example.com',
]);

function createValidatedPgPool(rawUrl: string): Pool | null {
  if (!rawUrl) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    console.warn('Invalid DATABASE_URL format; using local disk storage.');
    return null;
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    console.warn('Unsupported DATABASE_URL protocol; using local disk storage.');
    return null;
  }
  const hostname = parsed.hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const isLocalHost =
    hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  const isRenderInternalHost = hostname.startsWith('dpg-');
  const isResolvableHost =
    hostname.length > 0 &&
    !INVALID_PG_HOSTS.has(hostname) &&
    (isLocalHost || isRenderInternalHost || hostname.includes('.'));

  if (!isResolvableHost) {
    console.warn(
      `Skipping unresolvable PostgreSQL host "${hostname || 'empty'}"; using local disk storage.`
    );
    return null;
  }

  const pool = new Pool({
    connectionString: rawUrl,
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 30000,
    ssl: isLocalHost ? false : { rejectUnauthorized: false },
  });
  pool.on('error', (err) => {
    console.warn('PostgreSQL pool warning:', err instanceof Error ? err.message : String(err));
  });
  return pool;
}

let pgPool: Pool | null = createValidatedPgPool(DATABASE_URL);

function disablePgPool(reason: unknown): void {
  const failedPool = pgPool;
  pgPool = null;
  if (failedPool) {
    const msg = reason instanceof Error ? reason.message : String(reason);
    console.warn(`PostgreSQL unavailable (${msg}); continuing with local disk storage.`);
    void failedPool.end().catch(() => {});
  }
}

interface StoredUser {
  id: string;
  code: string;
  full_name: string;
  role: UserRole;
  password_hash: string;
  active: boolean;
  branding_enabled?: boolean;
  token_version: number;
  created_at: string;
  last_login_at: string | null;
  subscription_expires_at?: string | null;
  subscription_plan?: PromoDuration | null;
  subscription_activated_at?: string | null;
}

interface StoredSession {
  id: string;
  uid: string;
  role: UserRole;
  tv: number;
  exp: number;
}

interface DatabaseState {
  tests: TestItem[];
  results: StudentResult[];
  classes: ClassGroup[];
  settings: AppSettings;
  users: StoredUser[];
  user_settings: Record<string, AppSettings>;
  sessions: StoredSession[];
  promo_codes: PromoCodeItem[];
  telegram_contact: string;
}

const RUNTIME_SESSION_SECRET =
  (process.env.SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
const ENV_ADMIN_PASSCODE = (process.env.ADMIN_PASSCODE || '').trim();
const ENV_ADMIN_CODE = normalizeUserCode(process.env.ADMIN_CODE || 'ADMIN01') || 'ADMIN01';
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_COOKIE_NAME = 'testscan_session';
const GUEST_TRIAL_COOKIE_NAME = 'testscan_guest_trial';
const GUEST_TRIAL_MAX_SCANS = 20;
const GUEST_TRIAL_MAX_AI_CALLS = 45;
const GUEST_TRIAL_COOKIE_TTL_MS = 365 * 24 * 60 * 60 * 1000;

function normalizeUserCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexDigest] = parts;
  if (!salt || !hexDigest) return false;
  try {
    const expected = Buffer.from(hexDigest, 'hex');
    const actual = crypto.scryptSync(password, salt, expected.length);
    if (expected.length !== actual.length) return false;
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function timingSafeStringMatch(a: string, b: string): boolean {
  const da = crypto.createHash('sha256').update(a).digest();
  const db = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(da, db);
}

function toPublicUser(u: StoredUser): PublicUser {
  return {
    id: u.id,
    code: u.code,
    full_name: u.full_name,
    role: u.role,
    active: u.active,
    branding_enabled: u.role === 'admin' ? true : Boolean(u.branding_enabled),
    created_at: u.created_at,
    last_login_at: u.last_login_at,
    subscription_expires_at: u.subscription_expires_at ?? null,
    subscription_plan: u.subscription_plan ?? null,
    subscription_activated_at: u.subscription_activated_at ?? null,
  };
}

function canUseCenterBranding(user: PublicUser): boolean {
  return user.role === 'admin' || Boolean(user.branding_enabled);
}

function sanitizeCenterText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function sanitizeCenterLogoDataUrl(raw: unknown): { valid: boolean; value: string | null } {
  if (raw === null || raw === undefined || raw === '') {
    return { valid: true, value: null };
  }
  if (typeof raw !== 'string') {
    return { valid: false, value: null };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true, value: null };
  if (trimmed.length > 420_000) {
    return { valid: false, value: null };
  }
  const match = trimmed.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    return { valid: false, value: null };
  }
  return { valid: true, value: trimmed };
}

const SAFE_IMAGE_FILENAME_RE = /^(?:id-)?[0-9a-f-]{8,64}\.(?:jpg|jpeg|png|webp)$/i;

function parseSafeImageDataUrl(
  raw: string,
  maxLengthChars: number,
  fallbackMime: 'image/jpeg' | 'image/png' = 'image/jpeg'
): { mimeType: string; ext: 'png' | 'jpg' | 'webp'; base64: string } | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLengthChars) return null;
  const dataMatch = trimmed.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (dataMatch) {
    const sub = dataMatch[1].toLowerCase();
    const mimeType = sub === 'jpg' ? 'image/jpeg' : `image/${sub}`;
    const ext: 'png' | 'jpg' | 'webp' = sub === 'png' ? 'png' : sub === 'webp' ? 'webp' : 'jpg';
    const base64 = dataMatch[2].replace(/\s+/g, '');
    return { mimeType, ext, base64 };
  }
  if (/^[A-Za-z0-9+/=\s]+$/.test(trimmed)) {
    const base64 = trimmed.replace(/\s+/g, '');
    const ext = fallbackMime === 'image/png' ? 'png' : 'jpg';
    return { mimeType: fallbackMime, ext, base64 };
  }
  return null;
}

function normalizeSafeOwnedImagePath(rawUrl: unknown, ownedImagePaths: Set<string>): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('/api/images/')) return null;
  const filename = path.basename(trimmed);
  if (!SAFE_IMAGE_FILENAME_RE.test(filename)) return null;
  const canonical = `/api/images/${filename}`;
  return ownedImagePaths.has(canonical) ? canonical : null;
}

function addCalendarDuration(baseDate: Date, duration: PromoDuration): Date {
  const result = new Date(baseDate.getTime());
  const originalDay = result.getDate();
  if (duration === '1_year') {
    result.setFullYear(result.getFullYear() + 1);
  } else {
    result.setMonth(result.getMonth() + 1);
  }
  // Clamp month-end overflow (e.g. Jan 31 -> Feb 28/29 instead of Mar 3)
  if (result.getDate() < originalDay) {
    result.setDate(0);
  }
  return result;
}

function isUserSubscriptionActive(user: PublicUser, nowMs = Date.now()): boolean {
  if (user.role === 'admin') return true;
  if (!user.subscription_expires_at) return false;
  const expMs = Date.parse(user.subscription_expires_at);
  if (Number.isNaN(expMs)) return false;
  return nowMs < expMs;
}

function sanitizeTelegramContact(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('@')) {
    const handle = trimmed.slice(1).replace(/[^a-zA-Z0-9_]/g, '');
    return handle.length >= 3 && handle.length <= 32 ? `@${handle}` : '';
  }
  const tmeMatch = trimmed.match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([a-zA-Z0-9_]{3,32})\/?$/i);
  if (tmeMatch) {
    return `@${tmeMatch[1]}`;
  }
  const plainHandle = trimmed.replace(/[^a-zA-Z0-9_]/g, '');
  if (plainHandle === trimmed && plainHandle.length >= 3 && plainHandle.length <= 32) {
    return `@${plainHandle}`;
  }
  return '';
}

const PROMO_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function generateSingleUsePromoCode(
  duration: PromoDuration,
  existingCodes: Set<string>
): string {
  const prefix = duration === '1_year' ? 'TS-1Y' : 'TS-1M';
  for (let attempt = 0; attempt < 25; attempt++) {
    let part1 = '';
    let part2 = '';
    for (let i = 0; i < 4; i++) {
      part1 += PROMO_ALPHABET[crypto.randomInt(0, PROMO_ALPHABET.length)];
      part2 += PROMO_ALPHABET[crypto.randomInt(0, PROMO_ALPHABET.length)];
    }
    const candidate = `${prefix}-${part1}-${part2}`;
    if (!existingCodes.has(candidate)) {
      return candidate;
    }
  }
  return `${prefix}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

interface TokenPayload {
  uid: string;
  role: UserRole;
  tv: number;
  exp: number;
}

function signAuthToken(payload: TokenPayload): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', RUNTIME_SESSION_SECRET)
    .update(data)
    .digest('base64url');
  return `${data}.${sig}`;
}

function verifyAuthToken(token: string): TokenPayload | null {
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const data = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!data || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', RUNTIME_SESSION_SECRET)
    .update(data)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf-8')) as TokenPayload;
    if (!parsed || typeof parsed.uid !== 'string' || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function hasAdminAccount(db: DatabaseState): boolean {
  return Boolean(ENV_ADMIN_PASSCODE) || db.users.some((u) => u.role === 'admin');
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function getCookieOptions(req: express.Request): express.CookieOptions {
  const forwardedProto = req.headers['x-forwarded-proto'];
  const isHttps =
    req.secure ||
    (typeof forwardedProto === 'string' && forwardedProto.split(',')[0].trim() === 'https');

  if (isHttps) {
    return {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      path: '/',
      maxAge: TOKEN_TTL_MS,
    } as express.CookieOptions;
  }

  return {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: TOKEN_TTL_MS,
  };
}

function issueUserSession(
  req: express.Request,
  res: express.Response,
  db: DatabaseState,
  payload: TokenPayload
): string {
  const now = Date.now();
  const sessionId = crypto.randomBytes(32).toString('hex');
  db.sessions = db.sessions.filter((s) => s.exp > now).slice(-500);
  db.sessions.push({
    id: sessionId,
    uid: payload.uid,
    role: payload.role,
    tv: payload.tv,
    exp: payload.exp,
  });
  writeDb(db);

  const token = signAuthToken(payload);
  const cookieValue = `${sessionId}.${token}`;
  res.cookie(SESSION_COOKIE_NAME, cookieValue, getCookieOptions(req));
  return token;
}

interface GuestTrialPayload {
  used: number;
  aiCalls: number;
  iat: number;
}

function signGuestTrialToken(payload: GuestTrialPayload): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', RUNTIME_SESSION_SECRET)
    .update(`guest:${data}`)
    .digest('base64url');
  return `${data}.${sig}`;
}

function verifyGuestTrialToken(token: string): GuestTrialPayload | null {
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const data = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!data || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', RUNTIME_SESSION_SECRET)
    .update(`guest:${data}`)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf-8')) as GuestTrialPayload;
    if (
      !parsed ||
      typeof parsed.used !== 'number' ||
      typeof parsed.aiCalls !== 'number' ||
      typeof parsed.iat !== 'number'
    ) {
      return null;
    }
    return {
      used: Math.max(0, Math.min(GUEST_TRIAL_MAX_SCANS, Math.floor(parsed.used))),
      aiCalls: Math.max(0, Math.floor(parsed.aiCalls)),
      iat: parsed.iat,
    };
  } catch {
    return null;
  }
}

function readGuestTrial(req: express.Request): GuestTrialPayload {
  const cookies = parseCookies(req.headers.cookie);
  const raw = cookies[GUEST_TRIAL_COOKIE_NAME];
  if (raw) {
    const parsed = verifyGuestTrialToken(raw);
    if (parsed) return parsed;
  }
  return { used: 0, aiCalls: 0, iat: Date.now() };
}

function writeGuestTrialCookie(
  req: express.Request,
  res: express.Response,
  payload: GuestTrialPayload
): void {
  const opts = getCookieOptions(req);
  opts.maxAge = GUEST_TRIAL_COOKIE_TTL_MS;
  res.cookie(GUEST_TRIAL_COOKIE_NAME, signGuestTrialToken(payload), opts);
}

function clearSessionCookie(req: express.Request, res: express.Response): void {
  const opts = getCookieOptions(req);
  delete opts.maxAge;
  res.clearCookie(SESSION_COOKIE_NAME, opts);
}

function resolvePayloadToUser(payload: TokenPayload, db: DatabaseState): PublicUser | null {
  if (Date.now() > payload.exp) {
    return null;
  }

  if (payload.uid === 'env-admin' && ENV_ADMIN_PASSCODE) {
    return {
      id: 'env-admin',
      code: ENV_ADMIN_CODE,
      full_name: 'Bosh Admin',
      role: 'admin',
      active: true,
      branding_enabled: true,
      created_at: new Date(0).toISOString(),
      last_login_at: null,
    };
  }

  const user = db.users.find((u) => u.id === payload.uid);
  if (!user || !user.active || user.token_version !== payload.tv) {
    return null;
  }

  return toPublicUser(user);
}

function isValidCsrfForCookieMutation(req: express.Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }
  const origin = req.headers.origin;
  const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;
  if (typeof origin === 'string') {
    if (typeof hostHeader !== 'string' || !hostHeader) return false;
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const expectedHost = hostHeader.split(',')[0].trim().toLowerCase();
      if (originHost !== expectedHost) return false;
    } catch {
      return false;
    }
  }
  const xrw = req.headers['x-requested-with'];
  if (typeof xrw === 'string' && xrw.toLowerCase() === 'xmlhttprequest') {
    return true;
  }
  return typeof origin === 'string';
}

function resolveAuthContext(
  req: express.Request,
  db: DatabaseState
): { user: PublicUser | null; authViaCookie: boolean; sessionId: string | null } {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      const payload = verifyAuthToken(token);
      if (payload) {
        const user = resolvePayloadToUser(payload, db);
        if (user) {
          return { user, authViaCookie: false, sessionId: null };
        }
      }
    }
  }

  const cookies = parseCookies(req.headers.cookie);
  const rawCookie = cookies[SESSION_COOKIE_NAME];
  if (!rawCookie) {
    return { user: null, authViaCookie: false, sessionId: null };
  }

  const firstDot = rawCookie.indexOf('.');
  const sessionId = firstDot > 0 ? rawCookie.slice(0, firstDot) : rawCookie;
  const signedToken = firstDot > 0 ? rawCookie.slice(firstDot + 1) : '';

  const storedSession = db.sessions.find((s) => s.id === sessionId);
  if (storedSession) {
    const user = resolvePayloadToUser(storedSession, db);
    return { user, authViaCookie: true, sessionId };
  }

  if (signedToken) {
    const payload = verifyAuthToken(signedToken);
    if (payload) {
      const user = resolvePayloadToUser(payload, db);
      if (user) {
        return { user, authViaCookie: true, sessionId };
      }
    }
  }

  return { user: null, authViaCookie: true, sessionId };
}

function canAccessTest(test: TestItem, user: PublicUser): boolean {
  if (user.role === 'admin') return true;
  return test.owner_id === user.id;
}

function canAccessClass(cls: ClassGroup, user: PublicUser): boolean {
  if (user.role === 'admin') return true;
  return cls.owner_id === user.id;
}

function sanitizeClassStudents(raw: unknown): ClassStudent[] {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set<string>();
  const out: ClassStudent[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const last = typeof obj.last_name === 'string' ? obj.last_name.trim() : '';
    const first = typeof obj.first_name === 'string' ? obj.first_name.trim() : '';
    const sid = typeof obj.student_id === 'string' ? obj.student_id.trim().slice(0, 20) : '';
    if (!last && !first) continue;
    const rawId = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : crypto.randomUUID();
    const id = seenIds.has(rawId) ? crypto.randomUUID() : rawId;
    seenIds.add(id);
    out.push({
      id,
      student_id: sid,
      last_name: last,
      first_name: first,
    });
  }
  return out;
}

// Simple in-memory rate limit for auth attempts
const authAttempts = new Map<string, { count: number; resetAt: number }>();
function checkAuthRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = authAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    authAttempts.set(ip, { count: 1, resetAt: now + 10 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 25) return false;
  entry.count += 1;
  return true;
}

// Simple in-memory rate limit for promo code redemption attempts
const promoAttempts = new Map<string, { count: number; resetAt: number }>();
function checkPromoRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = promoAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    promoAttempts.set(key, { count: 1, resetAt: now + 10 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 15) return false;
  entry.count += 1;
  return true;
}

// Simple in-memory rate limit for guest AI OCR calls + daily IP trial ledger
const guestAiAttempts = new Map<string, { count: number; resetAt: number }>();
function checkGuestAiRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = guestAiAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    guestAiAttempts.set(ip, { count: 1, resetAt: now + 60 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 60) return false;
  entry.count += 1;
  return true;
}

const guestIpDailyTrials = new Map<string, { used: number; aiCalls: number; resetAt: number }>();
function getGuestIpTrialUsage(ip: string): { used: number; aiCalls: number } {
  const now = Date.now();
  const entry = guestIpDailyTrials.get(ip);
  if (!entry || now > entry.resetAt) {
    const fresh = { used: 0, aiCalls: 0, resetAt: now + 24 * 60 * 60 * 1000 };
    guestIpDailyTrials.set(ip, fresh);
    return { used: 0, aiCalls: 0 };
  }
  return { used: entry.used, aiCalls: entry.aiCalls };
}
function recordGuestIpTrialUsage(ip: string, deltaUsed: number, deltaAi: number): { used: number; aiCalls: number } {
  const now = Date.now();
  const entry = guestIpDailyTrials.get(ip);
  if (!entry || now > entry.resetAt) {
    const fresh = {
      used: Math.min(GUEST_TRIAL_MAX_SCANS, Math.max(0, deltaUsed)),
      aiCalls: Math.max(0, deltaAi),
      resetAt: now + 24 * 60 * 60 * 1000,
    };
    guestIpDailyTrials.set(ip, fresh);
    return { used: fresh.used, aiCalls: fresh.aiCalls };
  }
  entry.used = Math.min(GUEST_TRIAL_MAX_SCANS, entry.used + Math.max(0, deltaUsed));
  entry.aiCalls += Math.max(0, deltaAi);
  return { used: entry.used, aiCalls: entry.aiCalls };
}

function emptyDatabaseState(): DatabaseState {
  return {
    tests: [],
    results: [],
    classes: [],
    settings: { save_scanned_images: false },
    users: [],
    user_settings: {},
    sessions: [],
    promo_codes: [],
    telegram_contact: '',
  };
}

function normalizeDatabaseState(parsed: Partial<DatabaseState> | null | undefined): DatabaseState {
  if (!parsed || typeof parsed !== 'object') {
    return emptyDatabaseState();
  }
  return {
    tests: Array.isArray(parsed.tests) ? parsed.tests : [],
    results: Array.isArray(parsed.results) ? parsed.results : [],
    classes: Array.isArray(parsed.classes) ? parsed.classes : [],
    settings: {
      save_scanned_images: Boolean(parsed.settings?.save_scanned_images),
    },
    users: Array.isArray(parsed.users) ? parsed.users : [],
    user_settings:
      parsed.user_settings && typeof parsed.user_settings === 'object'
        ? parsed.user_settings
        : {},
    sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
    promo_codes: Array.isArray(parsed.promo_codes) ? parsed.promo_codes : [],
    telegram_contact: sanitizeTelegramContact(parsed.telegram_contact),
  };
}

function ensureStorage(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(IMAGES_DIR)) {
    fs.mkdirSync(IMAGES_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify(emptyDatabaseState(), null, 2), 'utf-8');
  }
}

function readDbFromDisk(): DatabaseState {
  ensureStorage();
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<DatabaseState>;
    return normalizeDatabaseState(parsed);
  } catch {
    return emptyDatabaseState();
  }
}

let cachedDbState: DatabaseState | null = null;
let pgWriteChain: Promise<void> = Promise.resolve();
let lastPgUpdatedAtMs = 0;
let lastPgCheckAtMs = 0;

async function initStorage(): Promise<void> {
  ensureStorage();
  const diskState = readDbFromDisk();

  if (!pgPool) {
    cachedDbState = diskState;
    return;
  }

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await pgPool.query(`
        CREATE TABLE IF NOT EXISTS testscan_state (
          id TEXT PRIMARY KEY,
          payload JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS testscan_images (
          filename TEXT PRIMARY KEY,
          mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
          data BYTEA NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      const existingRes = await pgPool.query<{
        payload: Partial<DatabaseState>;
        updated_at: Date | string;
      }>(`SELECT payload, updated_at FROM testscan_state WHERE id = 'main' LIMIT 1`);

      if (existingRes.rows.length > 0) {
        const normalized = normalizeDatabaseState(existingRes.rows[0].payload);
        const rowUpdatedMs = new Date(existingRes.rows[0].updated_at).getTime() || Date.now();
        const pgEmpty =
          normalized.users.length === 0 &&
          normalized.tests.length === 0 &&
          normalized.promo_codes.length === 0;
        const diskHasUsers = diskState.users.length > 0 || diskState.tests.length > 0;

        if (pgEmpty && diskHasUsers) {
          cachedDbState = diskState;
          const upRes = await pgPool.query<{ updated_at: Date | string }>(
            `UPDATE testscan_state SET payload = $1::jsonb, updated_at = NOW() WHERE id = 'main' RETURNING updated_at`,
            [JSON.stringify(diskState)]
          );
          lastPgUpdatedAtMs =
            new Date(upRes.rows[0]?.updated_at ?? Date.now()).getTime() || Date.now();
          console.log('Seeded empty PostgreSQL state from local storage.');
        } else {
          cachedDbState = normalized;
          lastPgUpdatedAtMs = rowUpdatedMs;
          fs.writeFileSync(DB_FILE, JSON.stringify(normalized, null, 2), 'utf-8');
          console.log('Loaded TestScan state from PostgreSQL.');
        }
      } else {
        cachedDbState = diskState;
        const insRes = await pgPool.query<{ updated_at: Date | string }>(
          `INSERT INTO testscan_state (id, payload, updated_at)
           VALUES ('main', $1::jsonb, NOW())
           ON CONFLICT (id) DO UPDATE SET updated_at = testscan_state.updated_at
           RETURNING updated_at`,
          [JSON.stringify(diskState)]
        );
        lastPgUpdatedAtMs =
          new Date(insRes.rows[0]?.updated_at ?? Date.now()).getTime() || Date.now();
        console.log('Initialized PostgreSQL state from local storage.');
      }
      lastPgCheckAtMs = Date.now();
      return;
    } catch (err) {
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        continue;
      }
      disablePgPool(err);
      cachedDbState = diskState;
    }
  }
}

async function syncStateFromPg(force = false): Promise<void> {
  const activePool = pgPool;
  if (!activePool) return;
  const now = Date.now();
  if (!force && now - lastPgCheckAtMs < 1200) return;

  try {
    await pgWriteChain;
    const metaRes = await activePool.query<{ updated_at: Date | string }>(
      `SELECT updated_at FROM testscan_state WHERE id = 'main' LIMIT 1`
    );
    lastPgCheckAtMs = Date.now();
    if (metaRes.rows.length === 0) return;
    const remoteUpdatedMs = new Date(metaRes.rows[0].updated_at).getTime() || 0;
    if (!force && remoteUpdatedMs <= lastPgUpdatedAtMs) return;

    const fullRes = await activePool.query<{
      payload: Partial<DatabaseState>;
      updated_at: Date | string;
    }>(`SELECT payload, updated_at FROM testscan_state WHERE id = 'main' LIMIT 1`);
    if (fullRes.rows.length > 0) {
      const normalized = normalizeDatabaseState(fullRes.rows[0].payload);
      cachedDbState = normalized;
      lastPgUpdatedAtMs = new Date(fullRes.rows[0].updated_at).getTime() || remoteUpdatedMs;
      fs.writeFileSync(DB_FILE, JSON.stringify(normalized, null, 2), 'utf-8');
    }
  } catch (err) {
    console.warn('PostgreSQL sync warning:', err instanceof Error ? err.message : String(err));
  }
}

async function flushPgWrites(): Promise<void> {
  try {
    await pgWriteChain;
  } catch {
    // handled inside writeDb chain
  }
}

function readDb(): DatabaseState {
  if (cachedDbState === null) {
    cachedDbState = readDbFromDisk();
  }
  return structuredClone(cachedDbState);
}

function writeDb(state: DatabaseState): void {
  ensureStorage();
  const normalized = normalizeDatabaseState(state);
  cachedDbState = structuredClone(normalized);
  const serialized = JSON.stringify(normalized, null, 2);
  fs.writeFileSync(DB_FILE, serialized, 'utf-8');

  const activePool = pgPool;
  if (activePool) {
    pgWriteChain = pgWriteChain
      .then(async () => {
        if (pgPool !== activePool) return;
        const res = await activePool.query<{ updated_at: Date | string }>(
          `INSERT INTO testscan_state (id, payload, updated_at)
           VALUES ('main', $1::jsonb, NOW())
           ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
           RETURNING updated_at`,
          [serialized]
        );
        if (res.rows[0]?.updated_at) {
          lastPgUpdatedAtMs = new Date(res.rows[0].updated_at).getTime() || Date.now();
        } else {
          lastPgUpdatedAtMs = Date.now();
        }
        lastPgCheckAtMs = Date.now();
      })
      .catch((err) => {
        console.warn('PostgreSQL writeDb warning:', err instanceof Error ? err.message : String(err));
      });
  }
}

function persistImageFile(filename: string, buffer: Buffer, mimeType: string): void {
  ensureStorage();
  const targetPath = path.resolve(IMAGES_DIR, filename);
  if (!targetPath.startsWith(IMAGES_DIR + path.sep)) return;
  fs.writeFileSync(targetPath, buffer);

  const activePool = pgPool;
  if (activePool) {
    activePool
      .query(
        `INSERT INTO testscan_images (filename, mime_type, data, created_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (filename) DO UPDATE SET mime_type = EXCLUDED.mime_type, data = EXCLUDED.data`,
        [filename, mimeType || 'image/jpeg', buffer]
      )
      .catch((err) => {
        console.warn('PostgreSQL image save warning:', err instanceof Error ? err.message : String(err));
      });
  }
}

function deleteImageFile(filename: string): void {
  const imgPath = path.resolve(IMAGES_DIR, filename);
  if (imgPath.startsWith(IMAGES_DIR + path.sep) && fs.existsSync(imgPath)) {
    try {
      fs.unlinkSync(imgPath);
    } catch {
      // ignore cleanup failure
    }
  }
  const activePool = pgPool;
  if (activePool) {
    activePool
      .query(`DELETE FROM testscan_images WHERE filename = $1`, [filename])
      .catch((err) => {
        console.warn('PostgreSQL image delete warning:', err instanceof Error ? err.message : String(err));
      });
  }
}

function normalizeMcLetter(
  val: unknown,
  allowE = false,
  allowF = false
): OptionLetter | null {
  if (typeof val !== 'string') return null;
  const upper = val.trim().toUpperCase();
  if (upper === 'A' || upper === 'B' || upper === 'C' || upper === 'D') {
    return upper;
  }
  if (allowE && upper === 'E') {
    return 'E';
  }
  if (allowF && upper === 'F') {
    return 'F';
  }
  return null;
}

function normalizeOpenGrade(val: unknown): '1' | '0' | null {
  if (val === 1 || val === '1' || val === true) return '1';
  if (val === 0 || val === '0' || val === false) return '0';
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().toLowerCase();
  if (trimmed === '1' || trimmed === '✓' || trimmed === '+' || trimmed === 'correct' || trimmed === 'true' || trimmed === 'togri') {
    return '1';
  }
  if (trimmed === '0' || trimmed === '✗' || trimmed === 'x' || trimmed === '-' || trimmed === 'wrong' || trimmed === 'false' || trimmed === 'xato') {
    return '0';
  }
  return null;
}

function isMilliy45StoredTest(test: TestItem): boolean {
  if (test.number_of_questions !== 45) return false;
  if (test.test_format === 'standard') return false;
  if (test.test_format === 'milliy_45') return true;
  return test.answer_key.length === 55;
}

function normalizeStoredAnswer(val: unknown, test: TestItem, index: number): AnswerValue | null {
  if (isMilliy45StoredTest(test)) {
    if (index < 32) return normalizeMcLetter(val, false, false);
    if (index < 35) return normalizeMcLetter(val, true, true);
    return normalizeOpenGrade(val);
  }
  const allowLegacyE = test.answer_key.includes('E');
  return normalizeMcLetter(val, allowLegacyE, false);
}

function parseMilliyUncertainLabel(label: unknown): number | null {
  if (typeof label === 'number' && Number.isInteger(label)) {
    if (label >= 1 && label <= 35) return label;
    return null;
  }
  if (typeof label !== 'string') return null;
  const clean = label.trim().toLowerCase();
  const abMatch = clean.match(/^(\d{1,2})\s*([ab])$/);
  if (abMatch) {
    const qNum = Number(abMatch[1]);
    const part = abMatch[2];
    if (qNum >= 36 && qNum <= 45) {
      return 35 + (qNum - 36) * 2 + (part === 'a' ? 1 : 2);
    }
  }
  const numOnly = Number(clean);
  if (Number.isInteger(numOnly)) {
    if (numOnly >= 1 && numOnly <= 35) return numOnly;
    if (numOnly >= 36 && numOnly <= 45) {
      return 35 + (numOnly - 36) * 2 + 1;
    }
  }
  return null;
}

function recomputeTestRaschAndPersist(db: DatabaseState, testId: string): TestDetailPayload | null {
  const test = db.tests.find((t) => t.id === testId);
  if (!test) return null;

  const testResults = db.results.filter((r) => r.test_id === testId);
  const { studentThetas, analysis } = computeRaschJMLE(
    test.answer_key,
    testResults.map((r) => ({ id: r.id, answers: r.answers })),
    test.number_of_questions
  );

  for (const r of db.results) {
    if (r.test_id === testId) {
      const est = studentThetas.get(r.id);
      r.theta = est ? est.theta : null;
      r.theta_se = est ? est.se : null;
    }
  }

  writeDb(db);

  const updatedResults = db.results
    .filter((r) => r.test_id === testId)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  return {
    test,
    results: updatedResults,
    rasch: analysis,
  };
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY sozlanmagan. Iltimos, Secrets panelida API kalitni tekshiring.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

let cachedTtsAi: GoogleGenAI | null = null;
function getTtsGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY sozlanmagan. Iltimos, Secrets panelida API kalitni tekshiring.');
  }
  if (!cachedTtsAi) {
    cachedTtsAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedTtsAi;
}

interface ImageInputPart {
  mimeType: string;
  base64: string;
}

function describeTemplateColumnLayout(questionCount: number): string {
  const validCounts: QuestionCount[] = [10, 15, 20, 25, 30, 45, 50, 100, 150];
  const matched = validCounts.includes(questionCount as QuestionCount)
    ? (questionCount as QuestionCount)
    : 30;
  const tpl = getOmrTemplate(matched, false);
  const cols = tpl.mcColumnBoxes
    .map((box, idx) => {
      const firstQ = box.rows[0]?.qNum;
      const lastQ = box.rows[box.rows.length - 1]?.qNum;
      return firstQ && lastQ ? `Column ${idx + 1}: Q${firstQ}-Q${lastQ} top-to-bottom` : null;
    })
    .filter(Boolean);
  return cols.join('; ');
}

async function scanStandardSheetWithRetry(
  images: ImageInputPart[],
  numberOfQuestions: number
): Promise<ScanExtractionResult> {
  const ai = getGeminiClient();
  const columnLayout = describeTemplateColumnLayout(numberOfQuestions);

  const promptText =
    `You are an ultra-accurate Optical Mark Recognition (OMR) grader reading a filled 4-option (A, B, C, D) answer sheet. ` +
    `Read handwritten Familiya (last name), Ism (first name), and student_id (digits from ID bubbles or handwritten box). ` +
    `IMPORTANT SHEET GEOMETRY & ORIENTATION: The image may be rotated or photographed upside-down; locate the printed question numbers ("1.", "2.", ...) to orient yourself first. ` +
    `Standard TestScan layout arranges questions top-to-bottom in vertical columns: ${columnLayout}. Always follow each vertical column sequentially from Q1 to Q${numberOfQuestions} — NEVER read horizontally across columns! ` +
    `CRITICAL MARKING RULE: Every unfilled bubble ALREADY has the faint printed letter ("A", "B", "C", or "D") inside its empty circle. Do NOT mistake an unshaded empty circle containing a printed letter for a marked answer! ` +
    `Count a bubble as marked ONLY if a student physically filled, darkened, crossed, or shaded inside the circle with pen or pencil. ` +
    `NEVER shift question numbers when skipping blank rows — align each answer strictly to its printed question number 1..${numberOfQuestions}. ` +
    `Return an answers array of exact length ${numberOfQuestions} (index 0 = question 1, index ${numberOfQuestions - 1} = question ${numberOfQuestions}), with "A", "B", "C", "D", or null if blank or multiple bubbles are marked. ` +
    `In uncertain_questions, list all 1-based question numbers that are blank, double-marked, smudged, or ambiguous.`;

  const imageParts = images.map((img) => ({
    inlineData: {
      mimeType: img.mimeType,
      data: img.base64,
    },
  }));

  const maxAttempts = 3;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [...imageParts, { text: promptText }],
        },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              familiya: {
                type: Type.STRING,
                description: 'Handwritten Familiya (last name / surname) on the sheet, or empty string if unreadable.',
              },
              ism: {
                type: Type.STRING,
                description: 'Handwritten Ism (first name) on the sheet, or empty string if unreadable.',
              },
              student_name: {
                type: Type.STRING,
                description: 'Combined Familiya and Ism if not separated, or empty string.',
              },
              student_id: {
                type: Type.STRING,
                description: 'Student ID number written or bubbled on the answer sheet, or empty string if unreadable.',
              },
              answers: {
                type: Type.ARRAY,
                items: {
                  type: Type.STRING,
                  nullable: true,
                },
                description: `Array of length ${numberOfQuestions} containing "A", "B", "C", "D", or null for each question.`,
              },
              uncertain_questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.INTEGER,
                },
                description: '1-based question numbers that had no mark, multiple marks, or unclear markings.',
              },
            },
            required: ['familiya', 'ism', 'student_name', 'student_id', 'answers', 'uncertain_questions'],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText) as {
        familiya?: unknown;
        ism?: unknown;
        student_name?: unknown;
        student_id?: unknown;
        answers?: unknown[];
        uncertain_questions?: unknown[];
      };

      const normalizedAnswers: Array<AnswerValue | null> = Array.from(
        { length: numberOfQuestions },
        (_, idx) => {
          const val = Array.isArray(parsed.answers) ? parsed.answers[idx] : null;
          return normalizeMcLetter(val, false, false);
        }
      );

      const uncertainSet = new Set<number>();
      if (Array.isArray(parsed.uncertain_questions)) {
        for (const q of parsed.uncertain_questions) {
          const qNum = Number(q);
          if (Number.isInteger(qNum) && qNum >= 1 && qNum <= numberOfQuestions) {
            uncertainSet.add(qNum);
          }
        }
      }

      normalizedAnswers.forEach((ans, idx) => {
        if (ans === null) {
          uncertainSet.add(idx + 1);
        }
      });

      const lastName = typeof parsed.familiya === 'string' ? parsed.familiya.trim() : '';
      const firstName = typeof parsed.ism === 'string' ? parsed.ism.trim() : '';
      const combinedFallback =
        typeof parsed.student_name === 'string' ? parsed.student_name.trim() : '';
      const fullName = [lastName, firstName].filter(Boolean).join(' ') || combinedFallback;

      return {
        student_name: fullName,
        student_last_name: lastName,
        student_first_name: firstName,
        student_id: typeof parsed.student_id === 'string' ? parsed.student_id.trim() : '',
        answers: normalizedAnswers,
        uncertain_questions: Array.from(uncertainSet).sort((a, b) => a - b),
      };
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        const delayMs = 400 * Math.pow(2, attempt - 1);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Varaqni tahlil qilishda kutilmagan xatolik yuz berdi.');
}

async function scanMilliy45SheetWithRetry(
  images: ImageInputPart[]
): Promise<ScanExtractionResult> {
  const ai = getGeminiClient();

  const promptText =
    `You are an ultra-accurate OMR grader reading a filled 45-question Milliy Sertifikat answer sheet (compact A4 page or 1–2 pages; may be rotated — orient yourself via the printed question numbers first). ` +
    `Read the handwritten Familiya (last name) into familiya, Ism (first name) into ism, combined full name into student_name, and ID raqam into student_id. ` +
    `IMPORTANT MARKING RULE: Every blank bubble already contains a faint printed letter (A–D / A–F) or ✓ / ✗ symbol inside the circle. NEVER treat an empty circle with a printed glyph as filled! Read ONLY physically shaded/darkened/pen-marked bubbles, strictly matching each printed question number without ever shifting indices. ` +
    `Part 1 (mc_answers, length 35): Arranged vertically top-to-bottom across 3 columns (Col 1: 1–12, Col 2: 13–24, Col 3: 25–32 plus 6-option 33–35). For questions 1-32 read A, B, C, or D; for 33-35 read A, B, C, D, E, or F; return null if blank or multiple marks. ` +
    `Part 2 (open_grades, length 20): Questions 36 to 45 (arranged in two vertical columns 36-40 left and 41-45 right) each have a) and b) student boxes plus a teacher column ("Ustoz (✓ / ✗)") with pairs of bubbles for a: ✓ / ✗ and b: ✓ / ✗. ` +
    `Do NOT grade the student's handwriting — read ONLY whether the teacher physically filled ✓ vs ✗ for 36a, 36b, 37a, 37b, ..., 45a, 45b (in exact order, 20 entries). ` +
    `Return "1" ONLY if the ✓ bubble is physically darkened/marked, "0" if the ✗ bubble is marked OR if BOTH bubbles are blank/unmarked, and return null ONLY if BOTH ✓ and ✗ are darkened/smudged. ` +
    `In uncertain_labels, list blank/multi-marked 1–35 MC numbers and ONLY list 36a..45b if both ✓ and ✗ are darkened/ambiguous.`;

  const imageParts = images.map((img) => ({
    inlineData: {
      mimeType: img.mimeType,
      data: img.base64,
    },
  }));

  const maxAttempts = 3;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [...imageParts, { text: promptText }],
        },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              familiya: {
                type: Type.STRING,
                description: 'Handwritten Familiya (last name) on the sheet, or empty string if unreadable.',
              },
              ism: {
                type: Type.STRING,
                description: 'Handwritten Ism (first name) on the sheet, or empty string if unreadable.',
              },
              student_name: {
                type: Type.STRING,
                description: 'Student Familiya and Ism combined, or empty string if not visible.',
              },
              student_id: {
                type: Type.STRING,
                description: 'Student ID raqam (bubbled/written), or empty string if not visible.',
              },
              mc_answers: {
                type: Type.ARRAY,
                items: {
                  type: Type.STRING,
                  nullable: true,
                },
                description: 'Length 35 array: A-D for questions 1-32, A-F for questions 33-35, or null.',
              },
              open_grades: {
                type: Type.ARRAY,
                items: {
                  type: Type.STRING,
                  nullable: true,
                },
                description: 'Length 20 array for 36a, 36b, 37a, 37b, ..., 45a, 45b: "1" if ✓ bubble filled, "0" if ✗ bubble filled, or null.',
              },
              uncertain_labels: {
                type: Type.ARRAY,
                items: {
                  type: Type.STRING,
                },
                description: 'Labels of uncertain items such as "12", "33", "36a", "42b".',
              },
            },
            required: ['familiya', 'ism', 'student_name', 'student_id', 'mc_answers', 'open_grades', 'uncertain_labels'],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText) as {
        familiya?: unknown;
        ism?: unknown;
        student_name?: unknown;
        student_id?: unknown;
        mc_answers?: unknown[];
        open_grades?: unknown[];
        uncertain_labels?: unknown[];
      };

      const mcNormalized: Array<AnswerValue | null> = Array.from({ length: 35 }, (_, idx) => {
        const val = Array.isArray(parsed.mc_answers) ? parsed.mc_answers[idx] : null;
        return normalizeMcLetter(val, idx >= 32, idx >= 32);
      });

      const uncertainSet = new Set<number>();
      if (Array.isArray(parsed.uncertain_labels)) {
        for (const lbl of parsed.uncertain_labels) {
          const mappedIdx = parseMilliyUncertainLabel(lbl);
          if (mappedIdx !== null) {
            uncertainSet.add(mappedIdx);
          }
        }
      }

      const openNormalized: Array<AnswerValue | null> = Array.from({ length: 20 }, (_, idx) => {
        const val = Array.isArray(parsed.open_grades) ? parsed.open_grades[idx] : null;
        return normalizeOpenGrade(val);
      });

      const openFinal: Array<AnswerValue | null> = openNormalized.map((ans, i) => {
        const itemNum = 35 + i + 1;
        if (ans !== null) return ans;
        if (uncertainSet.has(itemNum)) return null;
        return '0';
      });

      const combinedAnswers: Array<AnswerValue | null> = [...mcNormalized, ...openFinal];

      mcNormalized.forEach((ans, idx) => {
        if (ans === null) {
          uncertainSet.add(idx + 1);
        }
      });

      const lastName = typeof parsed.familiya === 'string' ? parsed.familiya.trim() : '';
      const firstName = typeof parsed.ism === 'string' ? parsed.ism.trim() : '';
      const combinedFallback =
        typeof parsed.student_name === 'string' ? parsed.student_name.trim() : '';
      const fullName = [lastName, firstName].filter(Boolean).join(' ') || combinedFallback;

      return {
        student_name: fullName,
        student_last_name: lastName,
        student_first_name: firstName,
        student_id: typeof parsed.student_id === 'string' ? parsed.student_id.trim() : '',
        answers: combinedAnswers,
        uncertain_questions: Array.from(uncertainSet).sort((a, b) => a - b),
      };
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        const delayMs = 400 * Math.pow(2, attempt - 1);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('45 savolli varaqni tahlil qilishda kutilmagan xatolik yuz berdi.');
}

async function startServer(): Promise<void> {
  await initStorage();

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=()');
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });
  app.use(express.json({ limit: '45mb' }));

  const requireAuth: express.RequestHandler = (req, res, next) => {
    const db = readDb();
    const { user, authViaCookie } = resolveAuthContext(req, db);
    if (!user) {
      res.status(401).json({ error: 'Tizimga kirish talab qilinadi.' });
      return;
    }
    if (authViaCookie && !isValidCsrfForCookieMutation(req)) {
      res.status(403).json({ error: 'So‘rov manbasi tasdiqlanmadi.' });
      return;
    }
    (req as express.Request & { authUser: PublicUser }).authUser = user;
    next();
  };

  const requireAdmin: express.RequestHandler = (req, res, next) => {
    const authUser = (req as express.Request & { authUser?: PublicUser }).authUser;
    if (!authUser || authUser.role !== 'admin') {
      res.status(403).json({ error: 'Faqat admin uchun ruxsat etilgan.' });
      return;
    }
    next();
  };

  const requireActiveSubscription: express.RequestHandler = (req, res, next) => {
    const authUser = (req as express.Request & { authUser?: PublicUser }).authUser;
    if (!authUser) {
      res.status(401).json({ error: 'Tizimga kirish talab qilinadi.' });
      return;
    }
    if (!isUserSubscriptionActive(authUser)) {
      res.status(403).json({
        error:
          'Obuna faol emas yoki muddati tugagan. Telegram orqali bog‘lanib promokod oling va faollashtiring.',
        code: 'SUBSCRIPTION_EXPIRED',
      });
      return;
    }
    next();
  };

  // Auth status & first-run check
  app.get('/api/auth/status', async (req, res) => {
    await syncStateFromPg();
    const db = readDb();
    const { user } = resolveAuthContext(req, db);
    const trial = readGuestTrial(req);
    res.json({
      authenticated: Boolean(user),
      user,
      needsAdminSetup: !hasAdminAccount(db),
      hasDatabase: Boolean(pgPool),
      telegramContact: db.telegram_contact,
      guestTrialUsed: trial.used,
      guestTrialLimit: GUEST_TRIAL_MAX_SCANS,
    });
  });

  // One-time first-run admin account setup (locked once claimed or when ADMIN_PASSCODE is set)
  app.post('/api/auth/setup-admin', async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkAuthRateLimit(ip)) {
      res.status(429).json({ error: 'Juda ko‘p urinish. Biroz kutib qayta urining.' });
      return;
    }

    await syncStateFromPg(true);
    const db = readDb();
    if (hasAdminAccount(db)) {
      res.status(409).json({ error: 'Admin hisobi allaqachon yaratilgan.' });
      return;
    }

    const code = normalizeUserCode(req.body?.code || 'ADMIN01');
    const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim().slice(0, 80) : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (code.length < 2 || code.length > 24) {
      res.status(400).json({ error: 'Admin kodi 2–24 ta harf/raqamdan iborat bo‘lishi kerak.' });
      return;
    }
    if (!fullName || fullName.length < 2) {
      res.status(400).json({ error: 'Admin ism-familiyasini kiriting.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Parol 6–128 ta belgidan iborat bo‘lishi kerak.' });
      return;
    }

    const now = new Date().toISOString();
    const adminUser: StoredUser = {
      id: crypto.randomUUID(),
      code,
      full_name: fullName,
      role: 'admin',
      password_hash: hashPassword(password),
      active: true,
      token_version: 1,
      created_at: now,
      last_login_at: now,
    };

    db.users.push(adminUser);

    const token = issueUserSession(req, res, db, {
      uid: adminUser.id,
      role: 'admin',
      tv: adminUser.token_version,
      exp: Date.now() + TOKEN_TTL_MS,
    });
    await flushPgWrites();

    res.status(201).json({
      token,
      user: toPublicUser(adminUser),
    });
  });

  // Login strictly with assigned Code + Password (with atomic Promo Code activation when required)
  app.post('/api/auth/login', async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkAuthRateLimit(ip)) {
      res.status(429).json({ error: 'Juda ko‘p noto‘g‘ri urinish. Biroz kutib qayta urining.' });
      return;
    }

    await syncStateFromPg();
    const code = normalizeUserCode(req.body?.code);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const rawPromo = typeof req.body?.promo_code === 'string' ? req.body.promo_code : '';
    const cleanPromo = rawPromo.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');

    if (!code || !password || password.length > 128) {
      res.status(400).json({ error: 'Kod va parolni to‘g‘ri kiriting.' });
      return;
    }

    // Environment admin passcode override
    if (
      ENV_ADMIN_PASSCODE &&
      timingSafeStringMatch(code, ENV_ADMIN_CODE) &&
      timingSafeStringMatch(password, ENV_ADMIN_PASSCODE)
    ) {
      const db = readDb();
      const envAdminUser: PublicUser = {
        id: 'env-admin',
        code: ENV_ADMIN_CODE,
        full_name: 'Bosh Admin',
        role: 'admin',
        active: true,
        branding_enabled: true,
        created_at: new Date(0).toISOString(),
        last_login_at: new Date().toISOString(),
      };
      const token = issueUserSession(req, res, db, {
        uid: 'env-admin',
        role: 'admin',
        tv: 1,
        exp: Date.now() + TOKEN_TTL_MS,
      });
      await flushPgWrites();
      res.json({ token, user: envAdminUser, telegramContact: db.telegram_contact });
      return;
    }

    const db = readDb();
    const user = db.users.find((u) => u.code === code);
    if (!user || !verifyPassword(password, user.password_hash)) {
      res.status(401).json({ error: 'Kirish kodi yoki parol noto‘g‘ri.' });
      return;
    }

    if (!user.active) {
      res.status(403).json({ error: 'Sizning hisobingiz admin tomonidan bloklangan.' });
      return;
    }

    let activatedPlan: PromoDuration | null = null;
    if (user.role !== 'admin') {
      const hasActiveSub = isUserSubscriptionActive(toPublicUser(user));
      if (!hasActiveSub && !cleanPromo) {
        res.status(402).json({
          error:
            'Skanerlashni yoqish uchun admin bergan 1 oylik yoki 1 yillik promokodni ham kiriting.',
          code: 'PROMO_REQUIRED',
          needsPromo: true,
        });
        return;
      }

      if (cleanPromo) {
        const rateKey = `${ip}:${user.id}`;
        if (!checkPromoRateLimit(rateKey)) {
          res.status(429).json({
            error: 'Juda ko‘p noto‘g‘ri promokod urinishi. Biroz kutib qayta urining.',
            field: 'promo',
          });
          return;
        }
        if (cleanPromo.length < 6 || cleanPromo.length > 32) {
          res.status(400).json({ error: 'Promokodni to‘liq kiriting.', field: 'promo' });
          return;
        }
        const promo = db.promo_codes.find((p) => p.code === cleanPromo);
        if (!promo) {
          res.status(404).json({ error: 'Promokod topilmadi yoki noto‘g‘ri.', field: 'promo' });
          return;
        }
        if (promo.redeemed_at) {
          res.status(409).json({
            error: 'Bu promokod allaqachon ishlatilgan (faqat bir martalik).',
            field: 'promo',
          });
          return;
        }

        const now = new Date();
        const existingExpMs = user.subscription_expires_at
          ? Date.parse(user.subscription_expires_at)
          : NaN;
        const baseDate =
          !Number.isNaN(existingExpMs) && existingExpMs > now.getTime()
            ? new Date(existingExpMs)
            : now;
        const expiresAt = addCalendarDuration(baseDate, promo.duration);
        const nowIso = now.toISOString();
        const expiresIso = expiresAt.toISOString();

        promo.redeemed_at = nowIso;
        promo.redeemed_by_id = user.id;
        promo.redeemed_by_code = user.code;
        promo.redeemed_by_name = user.full_name;
        promo.expires_at_after_redeem = expiresIso;

        user.subscription_activated_at = nowIso;
        user.subscription_plan = promo.duration;
        user.subscription_expires_at = expiresIso;
        activatedPlan = promo.duration;
      }
    }

    user.last_login_at = new Date().toISOString();

    const token = issueUserSession(req, res, db, {
      uid: user.id,
      role: user.role,
      tv: user.token_version,
      exp: Date.now() + TOKEN_TTL_MS,
    });
    await flushPgWrites();

    res.json({
      token,
      user: toPublicUser(user),
      telegramContact: db.telegram_contact,
      promoActivated: activatedPlan,
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const db = readDb();
    const { authViaCookie, sessionId } = resolveAuthContext(req, db);
    if (authViaCookie && !isValidCsrfForCookieMutation(req)) {
      res.status(403).json({ error: 'So‘rov manbasi tasdiqlanmadi.' });
      return;
    }
    if (sessionId) {
      db.sessions = db.sessions.filter((s) => s.id !== sessionId);
      writeDb(db);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // Admin-only user management endpoints
  app.get('/api/admin/users', requireAuth, requireAdmin, async (_req, res) => {
    await syncStateFromPg();
    const db = readDb();
    const users = [...db.users]
      .sort((a, b) => {
        if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      })
      .map(toPublicUser);
    res.json({
      users,
      envPasscodeConfigured: Boolean(ENV_ADMIN_PASSCODE),
      hasDatabase: Boolean(pgPool),
    });
  });

  app.post('/api/admin/users', requireAuth, requireAdmin, async (req, res) => {
    const code = normalizeUserCode(req.body?.code);
    const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim().slice(0, 80) : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (code.length < 2 || code.length > 24) {
      res.status(400).json({ error: 'Kirish kodi 2–24 ta harf yoki raqamdan iborat bo‘lishi kerak.' });
      return;
    }
    if (!fullName || fullName.length < 2) {
      res.status(400).json({ error: 'Foydalanuvchi ism-familiyasini kiriting.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Parol 6–128 ta belgidan iborat bo‘lishi kerak.' });
      return;
    }

    await syncStateFromPg(true);
    const db = readDb();
    if (
      (ENV_ADMIN_PASSCODE && code === ENV_ADMIN_CODE) ||
      db.users.some((u) => u.code === code)
    ) {
      res.status(409).json({ error: `"${code}" kodi allaqachon band. Boshqa kod tanlang.` });
      return;
    }

    const newUser: StoredUser = {
      id: crypto.randomUUID(),
      code,
      full_name: fullName,
      role: 'user',
      password_hash: hashPassword(password),
      active: true,
      branding_enabled: Boolean(req.body?.branding_enabled),
      token_version: 1,
      created_at: new Date().toISOString(),
      last_login_at: null,
    };

    db.users.push(newUser);
    writeDb(db);
    await flushPgWrites();

    res.status(201).json({ user: toPublicUser(newUser) });
  });

  app.patch('/api/admin/users/:id', requireAuth, requireAdmin, async (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    await syncStateFromPg(true);
    const db = readDb();
    const target = db.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
      return;
    }

    if (typeof req.body?.code === 'string' && req.body.code.trim().length > 0) {
      const nextCode = normalizeUserCode(req.body.code);
      if (nextCode.length < 2 || nextCode.length > 24) {
        res.status(400).json({ error: 'Kirish kodi 2–24 ta harf yoki raqamdan iborat bo‘lishi kerak.' });
        return;
      }
      const conflictWithEnv =
        target.role !== 'admin' && Boolean(ENV_ADMIN_PASSCODE) && nextCode === ENV_ADMIN_CODE;
      const conflictWithUser = db.users.some((u) => u.id !== target.id && u.code === nextCode);
      if (conflictWithEnv || conflictWithUser) {
        res.status(409).json({ error: `"${nextCode}" kodi allaqachon band. Boshqa kod tanlang.` });
        return;
      }
      target.code = nextCode;
    }

    if (typeof req.body?.full_name === 'string' && req.body.full_name.trim().length >= 2) {
      target.full_name = req.body.full_name.trim().slice(0, 80);
    }

    if (typeof req.body?.branding_enabled === 'boolean') {
      target.branding_enabled = req.body.branding_enabled;
    }

    if (typeof req.body?.active === 'boolean') {
      if (target.id === authUser.id && !req.body.active) {
        res.status(400).json({ error: 'O‘z admin hisobingizni bloklay olmaysiz.' });
        return;
      }
      target.active = req.body.active;
      if (!target.active) {
        target.token_version += 1;
        db.sessions = db.sessions.filter((s) => s.uid !== target.id);
      }
    }

    if (typeof req.body?.password === 'string' && req.body.password.length > 0) {
      if (req.body.password.length < 6 || req.body.password.length > 128) {
        res.status(400).json({ error: 'Yangi parol 6–128 ta belgidan iborat bo‘lishi kerak.' });
        return;
      }
      target.password_hash = hashPassword(req.body.password);
      target.token_version += 1;
      db.sessions = db.sessions.filter((s) => s.uid !== target.id);
    }

    writeDb(db);
    await flushPgWrites();
    res.json({ user: toPublicUser(target) });
  });

  app.patch('/api/admin/credentials', requireAuth, requireAdmin, async (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const currentPassword =
      typeof req.body?.current_password === 'string' ? req.body.current_password : '';
    const newCode = normalizeUserCode(req.body?.new_code);
    const newPassword =
      typeof req.body?.new_password === 'string' ? req.body.new_password : '';
    const rawFullName =
      typeof req.body?.full_name === 'string' ? req.body.full_name.trim().slice(0, 80) : '';

    if (!currentPassword || currentPassword.length > 128) {
      res.status(400).json({ error: 'Tasdiqlash uchun joriy parolni kiriting.' });
      return;
    }
    if (newCode.length < 2 || newCode.length > 24) {
      res.status(400).json({ error: 'Admin login kodi 2–24 ta harf yoki raqamdan iborat bo‘lishi kerak.' });
      return;
    }
    if (newPassword.length > 0 && (newPassword.length < 6 || newPassword.length > 128)) {
      res.status(400).json({ error: 'Yangi parol 6–128 ta belgidan iborat bo‘lishi kerak.' });
      return;
    }

    await syncStateFromPg(true);
    const db = readDb();
    let targetAdmin =
      authUser.id === 'env-admin'
        ? db.users.find((u) => u.role === 'admin')
        : db.users.find((u) => u.id === authUser.id && u.role === 'admin');

    let currentValid = false;
    if (authUser.id === 'env-admin') {
      if (ENV_ADMIN_PASSCODE && timingSafeStringMatch(currentPassword, ENV_ADMIN_PASSCODE)) {
        currentValid = true;
      } else if (targetAdmin && verifyPassword(currentPassword, targetAdmin.password_hash)) {
        currentValid = true;
      }
    } else if (targetAdmin && verifyPassword(currentPassword, targetAdmin.password_hash)) {
      currentValid = true;
    }

    if (!currentValid) {
      res.status(401).json({ error: 'Joriy parol noto‘g‘ri.' });
      return;
    }

    const excludeId = targetAdmin?.id ?? '';
    if (db.users.some((u) => u.id !== excludeId && u.code === newCode)) {
      res.status(409).json({ error: `"${newCode}" kodi boshqa foydalanuvchi tomonidan band.` });
      return;
    }

    const now = new Date().toISOString();
    if (!targetAdmin) {
      targetAdmin = {
        id: crypto.randomUUID(),
        code: newCode,
        full_name: rawFullName.length >= 2 ? rawFullName : authUser.full_name || 'Bosh Admin',
        role: 'admin',
        password_hash: hashPassword(newPassword || currentPassword),
        active: true,
        branding_enabled: true,
        token_version: 1,
        created_at: now,
        last_login_at: now,
      };
      db.users.push(targetAdmin);
      if (db.user_settings['env-admin'] && !db.user_settings[targetAdmin.id]) {
        db.user_settings[targetAdmin.id] = db.user_settings['env-admin'];
      }
    } else {
      targetAdmin.code = newCode;
      if (rawFullName.length >= 2) {
        targetAdmin.full_name = rawFullName;
      }
      if (newPassword.length > 0) {
        targetAdmin.password_hash = hashPassword(newPassword);
      } else if (authUser.id === 'env-admin' && !verifyPassword(currentPassword, targetAdmin.password_hash)) {
        targetAdmin.password_hash = hashPassword(currentPassword);
      }
      targetAdmin.token_version += 1;
      targetAdmin.last_login_at = now;
    }

    db.sessions = db.sessions.filter((s) => s.uid !== targetAdmin.id);

    const token = issueUserSession(req, res, db, {
      uid: targetAdmin.id,
      role: 'admin',
      tv: targetAdmin.token_version,
      exp: Date.now() + TOKEN_TTL_MS,
    });
    await flushPgWrites();

    res.json({
      token,
      user: toPublicUser(targetAdmin),
      envPasscodeConfigured: Boolean(ENV_ADMIN_PASSCODE),
      hasDatabase: Boolean(pgPool),
    });
  });

  app.delete('/api/admin/users/:id', requireAuth, requireAdmin, async (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    if (req.params.id === authUser.id) {
      res.status(400).json({ error: 'O‘z admin hisobingizni o‘chira olmaysiz.' });
      return;
    }

    await syncStateFromPg(true);
    const db = readDb();
    const target = db.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
      return;
    }

    db.users = db.users.filter((u) => u.id !== req.params.id);
    db.sessions = db.sessions.filter((s) => s.uid !== req.params.id);
    delete db.user_settings[req.params.id];
    writeDb(db);
    await flushPgWrites();
    res.json({ deleted: true });
  });

  // Admin promo code & Telegram payment contact management
  app.get('/api/admin/promos', requireAuth, requireAdmin, (_req, res) => {
    const db = readDb();
    const promos = [...db.promo_codes].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
    res.json({
      promos,
      telegramContact: db.telegram_contact,
    });
  });

  app.post('/api/admin/promos', requireAuth, requireAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const rawDuration = req.body?.duration;
    const duration: PromoDuration | null =
      rawDuration === '1_month' || rawDuration === '1_year' ? rawDuration : null;
    if (!duration) {
      res.status(400).json({ error: 'Muddat turi noto‘g‘ri (1_month yoki 1_year).' });
      return;
    }

    const rawCount = Number(req.body?.count ?? 1);
    const count = Number.isInteger(rawCount) ? Math.max(1, Math.min(50, rawCount)) : 1;

    const db = readDb();
    const existingCodes = new Set(db.promo_codes.map((p) => p.code));
    const createdAt = new Date().toISOString();
    const created: PromoCodeItem[] = [];

    for (let i = 0; i < count; i++) {
      const code = generateSingleUsePromoCode(duration, existingCodes);
      existingCodes.add(code);
      const promo: PromoCodeItem = {
        id: crypto.randomUUID(),
        code,
        duration,
        created_at: createdAt,
        created_by: authUser.code,
        redeemed_at: null,
        redeemed_by_id: null,
        redeemed_by_code: null,
        redeemed_by_name: null,
        expires_at_after_redeem: null,
      };
      db.promo_codes.push(promo);
      created.push(promo);
    }

    writeDb(db);
    res.status(201).json({ promos: created });
  });

  app.delete('/api/admin/promos/:id', requireAuth, requireAdmin, (req, res) => {
    const db = readDb();
    const idx = db.promo_codes.findIndex((p) => p.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Promokod topilmadi.' });
      return;
    }
    db.promo_codes.splice(idx, 1);
    writeDb(db);
    res.json({ deleted: true });
  });

  app.put('/api/admin/subscription-contact', requireAuth, requireAdmin, (req, res) => {
    const raw = typeof req.body?.telegramContact === 'string' ? req.body.telegramContact : '';
    const trimmed = raw.trim();
    const sanitized = sanitizeTelegramContact(trimmed);
    if (trimmed && !sanitized) {
      res.status(400).json({
        error: 'Telegram manzili noto‘g‘ri. Masalan: @username yoki https://t.me/username',
      });
      return;
    }
    const db = readDb();
    db.telegram_contact = sanitized;
    writeDb(db);
    res.json({ telegramContact: sanitized });
  });

  app.post('/api/admin/promo-voiceover', requireAuth, requireAdmin, async (req, res) => {
    try {
      const rawSegments = Array.isArray(req.body?.segments) ? req.body.segments : [];
      if (rawSegments.length === 0 || rawSegments.length > 8) {
        res.status(400).json({ error: 'Kamida 1 ta va ko‘pi bilan 8 ta matn bo‘lagi yuboring.' });
        return;
      }

      const ALLOWED_VOICES = new Set(['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr']);
      const requestedVoice = typeof req.body?.voiceName === 'string' ? req.body.voiceName.trim() : 'Puck';
      const voiceName = ALLOWED_VOICES.has(requestedVoice) ? requestedVoice : 'Puck';
      const stylePrompt =
        typeof req.body?.style === 'string' && req.body.style.trim()
          ? req.body.style.trim().slice(0, 180)
          : 'Energetic, warm, crystal-clear commercial presenter speaking Uzbek smoothly at an upbeat pace';

      const cleanSegments = rawSegments
        .map((seg: unknown, idx: number) => {
          const item = (seg && typeof seg === 'object' ? seg : {}) as Record<string, unknown>;
          const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 40) : `seg-${idx}`;
          const time = typeof item.time === 'number' && Number.isFinite(item.time) ? Math.max(0, item.time) : 0;
          const text = typeof item.text === 'string' ? item.text.trim().slice(0, 260) : '';
          return { id, time, text };
        })
        .filter((s: { text: string }) => s.text.length > 0);

      if (cleanSegments.length === 0) {
        res.status(400).json({ error: 'Diktor o‘qishi uchun matn bo‘sh bo‘lmasligi kerak.' });
        return;
      }

      const ttsAi = getTtsGeminiClient();
      const clips = await Promise.all(
        cleanSegments.map(async (seg: { id: string; time: number; text: string }) => {
          const response = await ttsAi.models.generateContent({
            model: 'gemini-3.8-flash-lite-tts',
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: seg.text,
                    speechMetadata: {
                      style: stylePrompt,
                    },
                  },
                ],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
            },
          });

          const wavBase64 = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
          if (!wavBase64) {
            throw new Error(`"${seg.id}" bo‘lagi uchun ovoz yaratib bo‘lmadi.`);
          }
          return {
            id: seg.id,
            time: seg.time,
            text: seg.text,
            wavBase64,
          };
        })
      );

      res.json({ voiceName, clips });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Diktor ovozini yaratishda xatolik.';
      const statusCode = message.includes('GEMINI_API_KEY') ? 503 : 500;
      res.status(statusCode).json({ error: message });
    }
  });

  // User subscription status & single-use promo redemption
  app.get('/api/subscription/status', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const db = readDb();
    res.json({
      user: authUser,
      active: isUserSubscriptionActive(authUser),
      telegramContact: db.telegram_contact,
    });
  });

  app.post('/api/subscription/redeem', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const rateKey = `${req.ip || 'unknown'}:${authUser.id}`;
    if (!checkPromoRateLimit(rateKey)) {
      res.status(429).json({
        error: 'Juda ko‘p noto‘g‘ri urinish. Biroz kutib qayta urining.',
      });
      return;
    }

    if (authUser.role === 'admin') {
      res.status(400).json({ error: 'Admin hisobi doimiy cheksiz rejimda ishlaydi.' });
      return;
    }

    const rawCode = typeof req.body?.code === 'string' ? req.body.code : '';
    const cleanCode = rawCode.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
    if (cleanCode.length < 6 || cleanCode.length > 32) {
      res.status(400).json({ error: 'Promokodni to‘liq kiriting.' });
      return;
    }

    const db = readDb();
    const promo = db.promo_codes.find((p) => p.code === cleanCode);
    if (!promo) {
      res.status(404).json({ error: 'Promokod topilmadi yoki noto‘g‘ri.' });
      return;
    }

    if (promo.redeemed_at) {
      res.status(409).json({
        error: 'Bu promokod allaqachon ishlatilgan (faqat bir martalik).',
      });
      return;
    }

    const userRecord = db.users.find((u) => u.id === authUser.id);
    if (!userRecord) {
      res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
      return;
    }

    const now = new Date();
    const existingExpMs = userRecord.subscription_expires_at
      ? Date.parse(userRecord.subscription_expires_at)
      : NaN;
    const baseDate =
      !Number.isNaN(existingExpMs) && existingExpMs > now.getTime()
        ? new Date(existingExpMs)
        : now;
    const expiresAt = addCalendarDuration(baseDate, promo.duration);

    const nowIso = now.toISOString();
    const expiresIso = expiresAt.toISOString();

    promo.redeemed_at = nowIso;
    promo.redeemed_by_id = userRecord.id;
    promo.redeemed_by_code = userRecord.code;
    promo.redeemed_by_name = userRecord.full_name;
    promo.expires_at_after_redeem = expiresIso;

    userRecord.subscription_activated_at = nowIso;
    userRecord.subscription_plan = promo.duration;
    userRecord.subscription_expires_at = expiresIso;

    writeDb(db);

    res.json({
      user: toPublicUser(userRecord),
      duration: promo.duration,
      expiresAt: expiresIso,
      telegramContact: db.telegram_contact,
    });
  });

  // Serve saved scanned sheet images safely (authenticated + strict ownership + path confinement)
  app.get('/api/images/:filename', requireAuth, async (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const safeName = path.basename(req.params.filename);
    if (!SAFE_IMAGE_FILENAME_RE.test(safeName)) {
      res.status(400).json({ error: 'Noto‘g‘ri fayl nomi.' });
      return;
    }
    const fullPath = path.resolve(IMAGES_DIR, safeName);
    if (!fullPath.startsWith(IMAGES_DIR + path.sep)) {
      res.status(400).json({ error: 'Noto‘g‘ri fayl yo‘li.' });
      return;
    }

    if (authUser.role !== 'admin') {
      const db = readDb();
      const imagePath = `/api/images/${safeName}`;
      const matchingResults = db.results.filter(
        (r) =>
          r.image_url === imagePath ||
          r.image_urls?.includes(imagePath) ||
          r.identity_crop_url === imagePath
      );
      const hasAuthorizedAccess = matchingResults.some((mr) => {
        const ownerTest = db.tests.find((t) => t.id === mr.test_id);
        return Boolean(ownerTest && canAccessTest(ownerTest, authUser));
      });
      if (!hasAuthorizedAccess) {
        res.status(403).json({ error: 'Ruxsat yo‘q.' });
        return;
      }
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");

    if (fs.existsSync(fullPath)) {
      res.sendFile(fullPath);
      return;
    }

    const activePool = pgPool;
    if (activePool) {
      try {
        const imgRes = await activePool.query<{ mime_type: string; data: Buffer }>(
          `SELECT mime_type, data FROM testscan_images WHERE filename = $1 LIMIT 1`,
          [safeName]
        );
        if (imgRes.rows.length > 0) {
          const row = imgRes.rows[0];
          const safeMime =
            row.mime_type === 'image/png' || row.mime_type === 'image/webp'
              ? row.mime_type
              : 'image/jpeg';
          try {
            ensureStorage();
            fs.writeFileSync(fullPath, row.data);
          } catch {
            // ignore local disk cache write errors
          }
          res.setHeader('Content-Type', safeMime);
          res.send(row.data);
          return;
        }
      } catch (err) {
        console.warn('PostgreSQL image read warning:', err instanceof Error ? err.message : String(err));
      }
    }

    res.status(404).json({ error: 'Rasm topilmadi.' });
  });

  // Per-user settings endpoints
  app.get('/api/settings', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const db = readDb();
    const stored = db.user_settings[authUser.id] ?? db.settings;
    if (!canUseCenterBranding(authUser)) {
      res.json({
        save_scanned_images: Boolean(stored.save_scanned_images),
      });
      return;
    }
    res.json({
      save_scanned_images: Boolean(stored.save_scanned_images),
      center_name: sanitizeCenterText(stored.center_name, 60),
      center_phone: sanitizeCenterText(stored.center_phone, 40),
      center_logo_data_url: stored.center_logo_data_url ?? null,
    });
  });

  app.put('/api/settings', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const db = readDb();
    const prev = db.user_settings[authUser.id] ?? db.settings;
    const saveImages =
      typeof req.body?.save_scanned_images === 'boolean'
        ? req.body.save_scanned_images
        : Boolean(prev.save_scanned_images);

    const hasBrandingInPayload =
      req.body?.center_name !== undefined ||
      req.body?.center_phone !== undefined ||
      req.body?.center_logo_data_url !== undefined;

    if (hasBrandingInPayload && !canUseCenterBranding(authUser)) {
      res.status(403).json({
        error: 'Markaz logosi va brendini sozlash uchun admin ruxsati talab qilinadi.',
      });
      return;
    }

    let nextSettings: AppSettings;
    if (canUseCenterBranding(authUser)) {
      const nextCenterName =
        req.body?.center_name !== undefined
          ? sanitizeCenterText(req.body.center_name, 60)
          : sanitizeCenterText(prev.center_name, 60);
      const nextCenterPhone =
        req.body?.center_phone !== undefined
          ? sanitizeCenterText(req.body.center_phone, 40)
          : sanitizeCenterText(prev.center_phone, 40);

      let nextLogo = prev.center_logo_data_url ?? null;
      if (req.body?.center_logo_data_url !== undefined) {
        const logoCheck = sanitizeCenterLogoDataUrl(req.body.center_logo_data_url);
        if (!logoCheck.valid) {
          res.status(400).json({
            error: 'Logotip PNG, JPG yoki WebP formatida (400 KB dan kichik) bo‘lishi kerak.',
          });
          return;
        }
        nextLogo = logoCheck.value;
      }

      nextSettings = {
        save_scanned_images: saveImages,
        center_name: nextCenterName,
        center_phone: nextCenterPhone,
        center_logo_data_url: nextLogo,
      };
    } else {
      nextSettings = {
        ...prev,
        save_scanned_images: saveImages,
      };
    }

    db.user_settings[authUser.id] = nextSettings;
    writeDb(db);

    if (!canUseCenterBranding(authUser)) {
      res.json({ save_scanned_images: nextSettings.save_scanned_images });
      return;
    }
    res.json(nextSettings);
  });

  // List tests visible to current user (admin sees all, user sees own tests)
  app.get('/api/tests', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const db = readDb();
    const visibleTests = db.tests.filter((t) => canAccessTest(t, authUser));
    const summaries: TestSummary[] = visibleTests
      .map((test) => {
        const testResults = db.results.filter((r) => r.test_id === test.id);
        const avg =
          testResults.length > 0
            ? Math.round(
                (testResults.reduce((sum, r) => sum + r.score_percent, 0) / testResults.length) *
                  10
              ) / 10
            : null;
        return {
          ...test,
          student_count: testResults.length,
          average_score_percent: avg,
        };
      })
      .sort((a, b) => new Date(b.created_date).getTime() - new Date(a.created_date).getTime());

    res.json({ tests: summaries });
  });

  // Classes CRUD endpoints (accessible to signed-in teacher for their own classes, admin sees all)
  app.get('/api/classes', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const db = readDb();
    const visibleClasses = db.classes
      .filter((c) => canAccessClass(c, authUser))
      .sort((a, b) => a.name.localeCompare(b.name, 'uz'));
    res.json({ classes: visibleClasses });
  });

  app.post('/api/classes', requireAuth, requireActiveSubscription, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name || name.length > 60) {
      res.status(400).json({ error: 'Sinf nomini kiriting (1–60 belgi).' });
      return;
    }

    const db = readDb();
    const students = sanitizeClassStudents(req.body?.students);
    const incomingId =
      typeof req.body?.id === 'string' && req.body.id.trim().length >= 4 && req.body.id.trim().length <= 100
        ? req.body.id.trim()
        : crypto.randomUUID();

    const existing = db.classes.find((c) => c.id === incomingId);
    if (existing) {
      if (!canAccessClass(existing, authUser)) {
        res.status(403).json({ error: 'Ushbu sinfga ruxsat yo‘q.' });
        return;
      }
      res.json({ classGroup: existing });
      return;
    }

    const newClass: ClassGroup = {
      id: incomingId,
      name,
      students,
      created_at: new Date().toISOString(),
      owner_id: authUser.id,
      owner_name: authUser.full_name,
    };

    db.classes.push(newClass);
    writeDb(db);
    res.status(201).json({ classGroup: newClass });
  });

  app.patch('/api/classes/:id', requireAuth, requireActiveSubscription, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const db = readDb();
    const cls = db.classes.find((c) => c.id === req.params.id);
    if (!cls) {
      res.status(404).json({ error: 'Sinf topilmadi.' });
      return;
    }
    if (!canAccessClass(cls, authUser)) {
      res.status(403).json({ error: 'Ushbu sinfni tahrirlashga ruxsat yo‘q.' });
      return;
    }

    if (typeof req.body?.name === 'string') {
      const nextName = req.body.name.trim();
      if (!nextName || nextName.length > 60) {
        res.status(400).json({ error: 'Sinf nomi 1–60 belgi bo‘lishi kerak.' });
        return;
      }
      cls.name = nextName;
      for (const t of db.tests) {
        if (t.class_id === cls.id) {
          t.class_name = nextName;
        }
      }
    }

    if (Array.isArray(req.body?.students)) {
      cls.students = sanitizeClassStudents(req.body.students);
    }

    writeDb(db);
    res.json({ classGroup: cls });
  });

  app.delete('/api/classes/:id', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const db = readDb();
    const cls = db.classes.find((c) => c.id === req.params.id);
    if (!cls) {
      res.status(404).json({ error: 'Sinf topilmadi.' });
      return;
    }
    if (!canAccessClass(cls, authUser)) {
      res.status(403).json({ error: 'Ushbu sinfni o‘chirishga ruxsat yo‘q.' });
      return;
    }

    db.classes = db.classes.filter((c) => c.id !== cls.id);
    for (const t of db.tests) {
      if (t.class_id === cls.id) {
        t.class_id = null;
        t.class_name = null;
      }
    }
    writeDb(db);
    res.json({ deleted: true });
  });

  // Restore / sync tests, classes, and student results from local device vault or JSON backup
  app.post('/api/sync/restore', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const incomingClasses = Array.isArray(req.body?.classes) ? req.body.classes.slice(0, 500) : [];
    const incomingTests = Array.isArray(req.body?.tests) ? req.body.tests.slice(0, 500) : [];
    const incomingResults = Array.isArray(req.body?.results) ? req.body.results.slice(0, 5000) : [];

    const db = readDb();
    const ownedImagePaths = new Set<string>();
    for (const r of db.results) {
      const ownerTest = db.tests.find((t) => t.id === r.test_id);
      if (ownerTest && canAccessTest(ownerTest, authUser)) {
        if (r.image_url) ownedImagePaths.add(r.image_url);
        if (r.identity_crop_url) ownedImagePaths.add(r.identity_crop_url);
        if (Array.isArray(r.image_urls)) {
          for (const u of r.image_urls) ownedImagePaths.add(u);
        }
      }
    }
    const existingClassMap = new Map(db.classes.map((c) => [c.id, c]));
    let restoredClasses = 0;

    for (const rawCls of incomingClasses) {
      if (!rawCls || typeof rawCls !== 'object') continue;
      const cId =
        typeof rawCls.id === 'string' && rawCls.id.trim().length >= 4 && rawCls.id.trim().length <= 100
          ? rawCls.id.trim()
          : crypto.randomUUID();
      if (existingClassMap.has(cId)) continue;
      const cName = typeof rawCls.name === 'string' ? rawCls.name.trim() : '';
      if (!cName) continue;
      const restoredClass: ClassGroup = {
        id: cId,
        name: cName.slice(0, 60),
        students: sanitizeClassStudents(rawCls.students),
        created_at:
          typeof rawCls.created_at === 'string' && !Number.isNaN(Date.parse(rawCls.created_at))
            ? rawCls.created_at
            : new Date().toISOString(),
        owner_id: authUser.id,
        owner_name:
          typeof rawCls.owner_name === 'string' && rawCls.owner_name.trim()
            ? rawCls.owner_name.trim().slice(0, 80)
            : authUser.full_name,
      };
      db.classes.push(restoredClass);
      existingClassMap.set(cId, restoredClass);
      restoredClasses++;
    }

    const existingTestMap = new Map(db.tests.map((t) => [t.id, t]));
    const existingResultIds = new Set(db.results.map((r) => r.id));
    const affectedTestIds = new Set<string>();
    let restoredTests = 0;
    let restoredResults = 0;

    for (const rawTest of incomingTests) {
      if (!rawTest || typeof rawTest !== 'object') continue;
      const tId =
        typeof rawTest.id === 'string' && rawTest.id.trim().length >= 4 && rawTest.id.trim().length <= 100
          ? rawTest.id.trim()
          : crypto.randomUUID();
      if (existingTestMap.has(tId)) continue;

      const title = typeof rawTest.title === 'string' ? rawTest.title.trim().slice(0, 160) : '';
      const numQ = Number(rawTest.number_of_questions);
      const rawKey = Array.isArray(rawTest.answer_key) ? rawTest.answer_key : [];
      if (!title || !Number.isInteger(numQ) || numQ < 1 || numQ > 150) continue;

      const requestedFormat: TestFormat | undefined =
        rawTest.test_format === 'standard' || rawTest.test_format === 'milliy_45'
          ? rawTest.test_format
          : undefined;
      const useMilliy45 =
        numQ === 45 &&
        requestedFormat !== 'standard' &&
        (requestedFormat === 'milliy_45' || rawKey.length === 35 || rawKey.length === 55);

      const normalizedKey: AnswerValue[] = [];
      let keyValid = true;
      if (useMilliy45) {
        if (rawKey.length !== 35 && rawKey.length !== 55) {
          keyValid = false;
        } else {
          for (let i = 0; i < 35; i++) {
            const norm = normalizeMcLetter(rawKey[i], i >= 32, i >= 32);
            if (!norm) {
              keyValid = false;
              break;
            }
            normalizedKey.push(norm);
          }
          for (let i = 0; i < 20; i++) normalizedKey.push('1');
        }
      } else {
        if (rawKey.length !== numQ) {
          keyValid = false;
        } else {
          for (let i = 0; i < numQ; i++) {
            const norm = normalizeMcLetter(rawKey[i], false, false);
            if (!norm) {
              keyValid = false;
              break;
            }
            normalizedKey.push(norm);
          }
        }
      }

      if (!keyValid) continue;

      const createdDate =
        typeof rawTest.created_date === 'string' && !Number.isNaN(Date.parse(rawTest.created_date))
          ? rawTest.created_date
          : new Date().toISOString();

      const rawClassId = typeof rawTest.class_id === 'string' ? rawTest.class_id.trim() : null;
      const matchedClass = rawClassId ? existingClassMap.get(rawClassId) : undefined;
      const classId = matchedClass && canAccessClass(matchedClass, authUser) ? matchedClass.id : null;
      const className =
        classId && matchedClass
          ? matchedClass.name
          : typeof rawTest.class_name === 'string' && rawTest.class_name.trim()
          ? rawTest.class_name.trim().slice(0, 60)
          : null;

      const rawPointsInput = Array.isArray(rawTest.question_points) ? rawTest.question_points : null;
      const sanitizedPoints = hasCustomQuestionPoints(normalizedKey, rawPointsInput as number[] | null)
        ? getNormalizedQuestionPoints(normalizedKey, rawPointsInput as number[] | null)
        : undefined;

      const restoredTest: TestItem = {
        id: tId,
        title,
        number_of_questions: numQ as QuestionCount,
        test_format: useMilliy45 ? 'milliy_45' : 'standard',
        class_id: classId,
        class_name: className,
        answer_key: normalizedKey,
        question_points: sanitizedPoints,
        created_date: createdDate,
        owner_id: authUser.id,
        owner_name:
          typeof rawTest.owner_name === 'string' && rawTest.owner_name.trim()
            ? rawTest.owner_name.trim().slice(0, 80)
            : authUser.full_name,
      };
      db.tests.push(restoredTest);
      existingTestMap.set(tId, restoredTest);
      affectedTestIds.add(tId);
      restoredTests++;
    }

    for (const rawRes of incomingResults) {
      if (!rawRes || typeof rawRes !== 'object') continue;
      const rId =
        typeof rawRes.id === 'string' && rawRes.id.trim().length >= 4 && rawRes.id.trim().length <= 100
          ? rawRes.id.trim()
          : crypto.randomUUID();
      if (existingResultIds.has(rId)) continue;

      const testId = typeof rawRes.test_id === 'string' ? rawRes.test_id.trim() : '';
      const test = existingTestMap.get(testId);
      if (!test || !canAccessTest(test, authUser)) continue;

      const totalScorable = test.answer_key.length;
      const rawAnswers = Array.isArray(rawRes.answers) ? rawRes.answers : [];
      const normalizedAnswers: Array<AnswerValue | null> = Array.from(
        { length: totalScorable },
        (_, idx) => normalizeStoredAnswer(rawAnswers[idx], test, idx)
      );

      const weighted = calculateWeightedScore(
        normalizedAnswers,
        test.answer_key,
        test.question_points
      );

      const lastName =
        typeof rawRes.student_last_name === 'string' ? rawRes.student_last_name.trim().slice(0, 60) : '';
      const firstName =
        typeof rawRes.student_first_name === 'string' ? rawRes.student_first_name.trim().slice(0, 60) : '';
      const rawName = typeof rawRes.student_name === 'string' ? rawRes.student_name.trim().slice(0, 120) : '';
      const studentName = [lastName, firstName].filter(Boolean).join(' ') || rawName || 'Nomsiz o‘quvchi';
      const studentId = typeof rawRes.student_id === 'string' ? rawRes.student_id.trim().slice(0, 32) : '';
      const uncertainQuestions = Array.isArray(rawRes.uncertain_questions)
        ? rawRes.uncertain_questions
            .map((n: unknown) => Number(n))
            .filter((n: number) => Number.isInteger(n) && n >= 1 && n <= totalScorable)
        : [];
      const createdAt =
        typeof rawRes.created_at === 'string' && !Number.isNaN(Date.parse(rawRes.created_at))
          ? rawRes.created_at
          : new Date().toISOString();

      let syncedIdentityUrl: string | null = null;
      if (typeof rawRes.identity_crop_url === 'string' && rawRes.identity_crop_url.trim()) {
        const rawCrop = rawRes.identity_crop_url.trim();
        const parsedImg = parseSafeImageDataUrl(rawCrop, 900_000, 'image/jpeg');
        if (rawCrop.startsWith('data:') && parsedImg) {
          try {
            const filename = `id-${crypto.randomUUID()}.${parsedImg.ext}`;
            persistImageFile(filename, Buffer.from(parsedImg.base64, 'base64'), parsedImg.mimeType);
            syncedIdentityUrl = `/api/images/${filename}`;
            ownedImagePaths.add(syncedIdentityUrl);
          } catch {
            // ignore crop write error
          }
        } else {
          syncedIdentityUrl = normalizeSafeOwnedImagePath(rawCrop, ownedImagePaths);
        }
      }

      const safeImageUrl = normalizeSafeOwnedImagePath(rawRes.image_url, ownedImagePaths);
      const safeImageUrls = Array.isArray(rawRes.image_urls)
        ? rawRes.image_urls
            .map((u: unknown) => normalizeSafeOwnedImagePath(u, ownedImagePaths))
            .filter((u: string | null): u is string => Boolean(u))
        : undefined;

      const restoredResult: StudentResult = {
        id: rId,
        test_id: test.id,
        student_name: studentName,
        student_last_name: lastName || undefined,
        student_first_name: firstName || undefined,
        student_id: studentId,
        answers: normalizedAnswers,
        correct_count: weighted.correctCount,
        points_earned: weighted.pointsEarned,
        max_points: weighted.maxPoints,
        score_percent: weighted.scorePercent,
        theta: null,
        theta_se: null,
        needs_review: Boolean(rawRes.needs_review),
        uncertain_questions: uncertainQuestions,
        image_url: safeImageUrl,
        image_urls: safeImageUrls && safeImageUrls.length > 0 ? safeImageUrls : undefined,
        identity_crop_url: syncedIdentityUrl,
        created_at: createdAt,
      };

      db.results.push(restoredResult);
      existingResultIds.add(rId);
      affectedTestIds.add(test.id);
      restoredResults++;
    }

    if (affectedTestIds.size > 0) {
      for (const testId of affectedTestIds) {
        recomputeTestRaschAndPersist(db, testId);
      }
    }

    const visibleTests = db.tests.filter((t) => canAccessTest(t, authUser));
    const summaries: TestSummary[] = visibleTests
      .map((test) => {
        const testResults = db.results.filter((r) => r.test_id === test.id);
        const avg =
          testResults.length > 0
            ? Math.round(
                (testResults.reduce((sum, r) => sum + r.score_percent, 0) / testResults.length) *
                  10
              ) / 10
            : null;
        return {
          ...test,
          student_count: testResults.length,
          average_score_percent: avg,
        };
      })
      .sort((a, b) => new Date(b.created_date).getTime() - new Date(a.created_date).getTime());

    const visibleClasses = db.classes
      .filter((c) => canAccessClass(c, authUser))
      .sort((a, b) => a.name.localeCompare(b.name, 'uz'));

    res.json({ restoredClasses, restoredTests, restoredResults, tests: summaries, classes: visibleClasses });
  });

  // Export all tests, classes, and results accessible to the signed-in user as JSON
  app.get('/api/backup/export', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const db = readDb();
    const visibleTests = db.tests.filter((t) => canAccessTest(t, authUser));
    const visibleIds = new Set(visibleTests.map((t) => t.id));
    const visibleResults = db.results.filter((r) => visibleIds.has(r.test_id));
    const visibleClasses = db.classes.filter((c) => canAccessClass(c, authUser));
    const userSettings = db.user_settings[authUser.id] ?? db.settings;

    res.json({
      version: 1,
      exported_at: new Date().toISOString(),
      user_code: authUser.code,
      tests: visibleTests,
      results: visibleResults,
      classes: visibleClasses,
      settings: userSettings,
    });
  });

  // Create a new test
  app.post('/api/tests', requireAuth, requireActiveSubscription, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 160) : '';
    const numQ = Number(req.body?.number_of_questions);
    const rawKey = Array.isArray(req.body?.answer_key) ? req.body.answer_key : [];
    const requestedFormat: TestFormat | undefined =
      req.body?.test_format === 'standard' || req.body?.test_format === 'milliy_45'
        ? req.body.test_format
        : undefined;
    const requestedClassId =
      typeof req.body?.class_id === 'string' && req.body.class_id.trim()
        ? req.body.class_id.trim()
        : null;

    if (!title) {
      res.status(400).json({ error: 'Test nomini kiriting.' });
      return;
    }

    if (!Number.isInteger(numQ) || numQ < 1 || numQ > 150) {
      res.status(400).json({ error: 'Savollar soni 1 dan 150 gacha butun son bo‘lishi kerak.' });
      return;
    }

    const useMilliy45 =
      numQ === 45 &&
      requestedFormat !== 'standard' &&
      (requestedFormat === 'milliy_45' || rawKey.length === 35 || rawKey.length === 55);

    const answerKey: AnswerValue[] = [];
    if (useMilliy45) {
      if (rawKey.length !== 35 && rawKey.length !== 55) {
        res.status(400).json({ error: '1–35 savollar uchun javob kalitini to‘liq belgilang.' });
        return;
      }
      for (let i = 0; i < 35; i++) {
        const normalized = normalizeMcLetter(rawKey[i], i >= 32, i >= 32);
        if (!normalized) {
          res.status(400).json({ error: `${i + 1}-savol uchun javob kaliti tanlanmagan.` });
          return;
        }
        answerKey.push(normalized);
      }
      // 36a..45b: 20 teacher-graded binary items where '1' (✓) is the correct answer
      for (let i = 0; i < 20; i++) {
        answerKey.push('1');
      }
    } else {
      if (rawKey.length !== numQ) {
        res.status(400).json({ error: `Barcha ${numQ} ta savol uchun javob kalitini belgilang.` });
        return;
      }
      for (let i = 0; i < numQ; i++) {
        const normalized = normalizeMcLetter(rawKey[i], false, false);
        if (!normalized) {
          res.status(400).json({ error: `${i + 1}-savol uchun javob kaliti tanlanmagan.` });
          return;
        }
        answerKey.push(normalized);
      }
    }

    const db = readDb();
    let linkedClassId: string | null = null;
    let linkedClassName: string | null = null;
    if (requestedClassId) {
      const cls = db.classes.find((c) => c.id === requestedClassId);
      if (cls && canAccessClass(cls, authUser)) {
        linkedClassId = cls.id;
        linkedClassName = cls.name;
      }
    }

    const rawPointsInput = Array.isArray(req.body?.question_points) ? req.body.question_points : null;
    const sanitizedPoints = hasCustomQuestionPoints(answerKey, rawPointsInput as number[] | null)
      ? getNormalizedQuestionPoints(answerKey, rawPointsInput as number[] | null)
      : undefined;

    const newTest: TestItem = {
      id: crypto.randomUUID(),
      title,
      number_of_questions: numQ as QuestionCount,
      test_format: useMilliy45 ? 'milliy_45' : 'standard',
      class_id: linkedClassId,
      class_name: linkedClassName,
      answer_key: answerKey,
      question_points: sanitizedPoints,
      created_date: new Date().toISOString(),
      owner_id: authUser.id,
      owner_name: authUser.full_name,
    };

    db.tests.push(newTest);
    writeDb(db);

    res.status(201).json({ test: newTest });
  });

  // Get single test with results and Rasch analysis
  app.get('/api/tests/:id', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const db = readDb();
    const test = db.tests.find((t) => t.id === req.params.id);
    if (!test) {
      res.status(404).json({ error: 'Test topilmadi.' });
      return;
    }
    if (!canAccessTest(test, authUser)) {
      res.status(403).json({ error: 'Ushbu testga ruxsat yo‘q.' });
      return;
    }
    const payload = recomputeTestRaschAndPersist(db, req.params.id);
    res.json(payload);
  });

  // Update test metadata, answer key, or question points and recompute stored scores + Rasch
  app.patch('/api/tests/:id', requireAuth, requireActiveSubscription, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const db = readDb();
    const testIndex = db.tests.findIndex((t) => t.id === req.params.id);
    if (testIndex === -1) {
      res.status(404).json({ error: 'Test topilmadi.' });
      return;
    }

    const existing = db.tests[testIndex];
    if (!canAccessTest(existing, authUser)) {
      res.status(403).json({ error: 'Ushbu testni tahrirlashga ruxsat yo‘q.' });
      return;
    }

    const nextTitle =
      typeof req.body?.title === 'string' && req.body.title.trim()
        ? req.body.title.trim()
        : existing.title;

    let nextClassId = existing.class_id ?? null;
    let nextClassName = existing.class_name ?? null;
    if (req.body?.class_id !== undefined) {
      if (typeof req.body.class_id === 'string' && req.body.class_id.trim()) {
        const cls = db.classes.find((c) => c.id === req.body.class_id.trim());
        if (cls && canAccessClass(cls, authUser)) {
          nextClassId = cls.id;
          nextClassName = cls.name;
        }
      } else {
        nextClassId = null;
        nextClassName = null;
      }
    }

    const isMilliy45 =
      existing.number_of_questions === 45 && existing.test_format === 'milliy_45';

    let nextAnswerKey: AnswerValue[] = existing.answer_key;
    if (Array.isArray(req.body?.answer_key)) {
      const rawKey = req.body.answer_key;
      if (isMilliy45) {
        if (rawKey.length !== 35 && rawKey.length !== 55) {
          res.status(400).json({ error: '1–35 savollar uchun javob kalitini to‘liq belgilang.' });
          return;
        }
        const parsedKey: AnswerValue[] = [];
        for (let i = 0; i < 35; i++) {
          const normalized = normalizeMcLetter(rawKey[i], i >= 32, i >= 32);
          if (!normalized) {
            res.status(400).json({ error: `${i + 1}-savol uchun javob kaliti tanlanmagan.` });
            return;
          }
          parsedKey.push(normalized);
        }
        for (let i = 0; i < 20; i++) {
          parsedKey.push('1');
        }
        nextAnswerKey = parsedKey;
      } else {
        if (rawKey.length !== existing.number_of_questions) {
          res.status(400).json({
            error: `Barcha ${existing.number_of_questions} ta savol uchun javob kalitini belgilang.`,
          });
          return;
        }
        const parsedKey: AnswerValue[] = [];
        for (let i = 0; i < existing.number_of_questions; i++) {
          const normalized = normalizeMcLetter(rawKey[i], false, false);
          if (!normalized) {
            res.status(400).json({ error: `${i + 1}-savol uchun javob kaliti tanlanmagan.` });
            return;
          }
          parsedKey.push(normalized);
        }
        nextAnswerKey = parsedKey;
      }
    }

    let nextPoints = existing.question_points;
    if (req.body?.question_points !== undefined) {
      const rawPointsInput = Array.isArray(req.body.question_points)
        ? req.body.question_points
        : null;
      nextPoints =
        rawPointsInput && hasCustomQuestionPoints(nextAnswerKey, rawPointsInput as number[])
          ? getNormalizedQuestionPoints(nextAnswerKey, rawPointsInput as number[])
          : undefined;
    } else if (nextPoints) {
      nextPoints = hasCustomQuestionPoints(nextAnswerKey, nextPoints)
        ? getNormalizedQuestionPoints(nextAnswerKey, nextPoints)
        : undefined;
    }

    const updatedTest: TestItem = {
      ...existing,
      title: nextTitle,
      class_id: nextClassId,
      class_name: nextClassName,
      answer_key: nextAnswerKey,
      question_points: nextPoints,
    };
    db.tests[testIndex] = updatedTest;

    // Recompute all stored results' scores against the updated answer key & points
    db.results = db.results.map((r) => {
      if (r.test_id !== updatedTest.id) return r;
      const weighted = calculateWeightedScore(r.answers, updatedTest.answer_key, updatedTest.question_points);
      return {
        ...r,
        correct_count: weighted.correctCount,
        points_earned: weighted.pointsEarned,
        max_points: weighted.maxPoints,
        score_percent: weighted.scorePercent,
      };
    });

    const payload = recomputeTestRaschAndPersist(db, updatedTest.id);
    res.json(payload);
  });

  // Delete a test and its results
  app.delete('/api/tests/:id', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const db = readDb();
    const test = db.tests.find((t) => t.id === req.params.id);
    if (!test) {
      res.status(404).json({ error: 'Test topilmadi.' });
      return;
    }
    if (!canAccessTest(test, authUser)) {
      res.status(403).json({ error: 'Ushbu testni o‘chirishga ruxsat yo‘q.' });
      return;
    }
    db.tests = db.tests.filter((t) => t.id !== req.params.id);
    db.results = db.results.filter((r) => r.test_id !== req.params.id);
    writeDb(db);
    res.json({ deleted: true });
  });

  async function executeScanExtraction(req: express.Request): Promise<ScanExtractionResult> {
    const numberOfQuestions = Number(req.body?.numberOfQuestions);
    const isMilliy45 =
      req.body?.isMilliy45 !== undefined
        ? Boolean(req.body.isMilliy45) && numberOfQuestions === 45
        : numberOfQuestions === 45;
    if (!Number.isInteger(numberOfQuestions) || numberOfQuestions < 1 || numberOfQuestions > 150) {
      throw Object.assign(new Error('Savollar soni noto‘g‘ri (1–150).'), { statusCode: 400 });
    }

    const rawImages: string[] = [];
    if (Array.isArray(req.body?.images)) {
      for (const item of req.body.images.slice(0, 2)) {
        if (typeof item === 'string' && item.trim()) {
          rawImages.push(item);
        }
      }
    } else if (typeof req.body?.imageBase64 === 'string' && req.body.imageBase64.trim()) {
      rawImages.push(req.body.imageBase64);
    }

    if (rawImages.length === 0) {
      throw Object.assign(new Error('Rasm yuborilmadi.'), { statusCode: 400 });
    }

    const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType.toLowerCase() : 'image/jpeg';
    const fallbackMime = rawMime === 'image/png' ? 'image/png' : 'image/jpeg';

    const parsedImages: ImageInputPart[] = [];
    for (const raw of rawImages) {
      const parsed = parseSafeImageDataUrl(raw, 12_000_000, fallbackMime);
      if (!parsed) {
        throw Object.assign(new Error('Rasm formati faqat PNG, JPG yoki WebP bo‘lishi kerak.'), {
          statusCode: 400,
        });
      }
      parsedImages.push({ mimeType: parsed.mimeType, base64: parsed.base64 });
    }

    return isMilliy45
      ? await scanMilliy45SheetWithRetry(parsedImages)
      : await scanStandardSheetWithRetry(parsedImages, numberOfQuestions);
  }

  async function executeReadNameExtraction(
    req: express.Request
  ): Promise<{ familiya: string; ism: string }> {
    const raw = typeof req.body?.imageDataUrl === 'string' ? req.body.imageDataUrl.trim() : '';
    const parsedImg = parseSafeImageDataUrl(raw, 600_000, 'image/jpeg');
    if (!parsedImg) {
      throw Object.assign(new Error('Ism-familiya rasmi noto‘g‘ri.'), { statusCode: 400 });
    }
    const { mimeType, base64 } = parsedImg;

    const ai = getGeminiClient();
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [
          { inlineData: { mimeType, data: base64 } },
          {
            text:
              'This small cropped header strip from a student answer sheet has "Familiya:" on the top row and "Ism:" on the bottom row. ' +
              'Read the handwritten Latin/Uzbek surname into familiya and first name into ism. Return empty string if blank or unreadable.',
          },
        ],
      },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            familiya: { type: Type.STRING },
            ism: { type: Type.STRING },
          },
          required: ['familiya', 'ism'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      familiya?: unknown;
      ism?: unknown;
    };
    const familiya = typeof parsed.familiya === 'string' ? parsed.familiya.trim().slice(0, 60) : '';
    const ism = typeof parsed.ism === 'string' ? parsed.ism.trim().slice(0, 60) : '';
    return { familiya, ism };
  }

  // Guest trial consumption tracking + bounded AI scan endpoints (max 20 free trial scans)
  app.post('/api/guest/trial-consume', (req, res) => {
    if (!isValidCsrfForCookieMutation(req)) {
      res.status(403).json({ error: 'So‘rov manbasi tasdiqlanmadi.' });
      return;
    }
    const ip = req.ip || 'unknown';
    const trial = readGuestTrial(req);
    const ipUsage = recordGuestIpTrialUsage(ip, 1, 0);
    const nextUsed = Math.min(GUEST_TRIAL_MAX_SCANS, Math.max(trial.used + 1, ipUsage.used));
    writeGuestTrialCookie(req, res, { ...trial, used: nextUsed });
    res.json({
      used: nextUsed,
      remaining: Math.max(0, GUEST_TRIAL_MAX_SCANS - nextUsed),
      limit: GUEST_TRIAL_MAX_SCANS,
    });
  });

  app.post('/api/guest/scan', async (req, res) => {
    if (!isValidCsrfForCookieMutation(req)) {
      res.status(403).json({ error: 'So‘rov manbasi tasdiqlanmadi.' });
      return;
    }
    const ip = req.ip || 'unknown';
    if (!checkGuestAiRateLimit(ip)) {
      res.status(429).json({ error: 'Sinov skaneri vaqtinchalik cheklandi. Birozdan so‘ng urining.' });
      return;
    }
    const trial = readGuestTrial(req);
    const ipUsage = getGuestIpTrialUsage(ip);
    if (
      trial.used >= GUEST_TRIAL_MAX_SCANS ||
      trial.aiCalls >= GUEST_TRIAL_MAX_AI_CALLS ||
      ipUsage.used >= GUEST_TRIAL_MAX_SCANS ||
      ipUsage.aiCalls >= GUEST_TRIAL_MAX_AI_CALLS
    ) {
      res.status(403).json({
        error:
          '20 ta bepul sinov skaneri tugadi. Davom etish uchun admin bergan login, parol va promokodni kiriting.',
        code: 'TRIAL_LIMIT_REACHED',
      });
      return;
    }

    try {
      const extraction = await executeScanExtraction(req);
      const nextIpUsage = recordGuestIpTrialUsage(ip, 0, 1);
      writeGuestTrialCookie(req, res, {
        ...trial,
        used: Math.max(trial.used, nextIpUsage.used),
        aiCalls: Math.max(trial.aiCalls + 1, nextIpUsage.aiCalls),
      });
      res.json(extraction);
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode || 502;
      const message = err instanceof Error ? err.message : 'Skanerlashda xatolik yuz berdi.';
      if (status >= 500) console.error('Guest scan error:', err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/guest/read-name', async (req, res) => {
    if (!isValidCsrfForCookieMutation(req)) {
      res.status(403).json({ error: 'So‘rov manbasi tasdiqlanmadi.' });
      return;
    }
    const ip = req.ip || 'unknown';
    if (!checkGuestAiRateLimit(ip)) {
      res.status(429).json({ error: 'Sinov cheklovi tugadi.' });
      return;
    }
    const trial = readGuestTrial(req);
    const ipUsage = getGuestIpTrialUsage(ip);
    if (
      trial.used >= GUEST_TRIAL_MAX_SCANS ||
      trial.aiCalls >= GUEST_TRIAL_MAX_AI_CALLS ||
      ipUsage.used >= GUEST_TRIAL_MAX_SCANS ||
      ipUsage.aiCalls >= GUEST_TRIAL_MAX_AI_CALLS
    ) {
      res.status(403).json({ error: 'Sinov limiti tugadi.', code: 'TRIAL_LIMIT_REACHED' });
      return;
    }

    try {
      const result = await executeReadNameExtraction(req);
      const nextIpUsage = recordGuestIpTrialUsage(ip, 0, 1);
      writeGuestTrialCookie(req, res, {
        ...trial,
        used: Math.max(trial.used, nextIpUsage.used),
        aiCalls: Math.max(trial.aiCalls + 1, nextIpUsage.aiCalls),
      });
      res.json(result);
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode || 502;
      const message = err instanceof Error ? err.message : 'Ism-familiyani o‘qib bo‘lmadi.';
      if (status >= 500) console.error('Guest read-name error:', err);
      res.status(status).json({ error: message });
    }
  });

  // Scan student answer sheet via Gemini Vision (supports single image or multi-page array)
  app.post('/api/scan', requireAuth, requireActiveSubscription, async (req, res) => {
    try {
      const extraction = await executeScanExtraction(req);
      res.json(extraction);
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode || 502;
      const message = err instanceof Error ? err.message : 'Skanerlashda xatolik yuz berdi.';
      if (status >= 500) console.error('Scan error:', err);
      res.status(status).json({ error: message });
    }
  });

  // Fast lightweight OCR for ONLY the de-skewed Familiya/Ism crop strip after instant local OMR
  app.post('/api/read-name', requireAuth, requireActiveSubscription, async (req, res) => {
    try {
      const result = await executeReadNameExtraction(req);
      res.json(result);
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode || 502;
      const message = err instanceof Error ? err.message : 'Ism-familiyani o‘qib bo‘lmadi.';
      if (status >= 500) console.error('Read-name error:', err);
      res.status(status).json({ error: message });
    }
  });

  // Confirm & save student result, then recompute Rasch JMLE for this test
  app.post('/api/tests/:id/results', requireAuth, requireActiveSubscription, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const db = readDb();
    const test = db.tests.find((t) => t.id === req.params.id);
    if (!test) {
      res.status(404).json({ error: 'Test topilmadi.' });
      return;
    }
    if (!canAccessTest(test, authUser)) {
      res.status(403).json({ error: 'Ushbu testga natija qo‘shishga ruxsat yo‘q.' });
      return;
    }

    const totalScorable = test.answer_key.length;
    const rawLastName =
      typeof req.body?.student_last_name === 'string'
        ? req.body.student_last_name.trim().slice(0, 60)
        : '';
    const rawFirstName =
      typeof req.body?.student_first_name === 'string'
        ? req.body.student_first_name.trim().slice(0, 60)
        : '';
    const combinedInput =
      typeof req.body?.student_name === 'string' ? req.body.student_name.trim().slice(0, 120) : '';
    const studentName =
      [rawLastName, rawFirstName].filter(Boolean).join(' ') ||
      combinedInput ||
      'Nomsiz o‘quvchi';
    const studentId =
      typeof req.body?.student_id === 'string' ? req.body.student_id.trim().slice(0, 32) : '';
    const rawAnswers = Array.isArray(req.body?.answers) ? req.body.answers : [];
    const uncertainQuestions = Array.isArray(req.body?.uncertain_questions)
      ? req.body.uncertain_questions
          .map((n: unknown) => Number(n))
          .filter((n: number) => Number.isInteger(n) && n >= 1 && n <= totalScorable)
      : [];
    const needsReview = Boolean(req.body?.needs_review);
    const saveImage = Boolean(req.body?.save_image);

    const normalizedAnswers: Array<AnswerValue | null> = Array.from(
      { length: totalScorable },
      (_, idx) => normalizeStoredAnswer(rawAnswers[idx], test, idx)
    );

    const weighted = calculateWeightedScore(
      normalizedAnswers,
      test.answer_key,
      test.question_points
    );

    const savedImageUrls: string[] = [];
    if (saveImage) {
      const incomingImages: string[] = [];
      if (Array.isArray(req.body?.image_base64_list)) {
        for (const item of req.body.image_base64_list.slice(0, 4)) {
          if (typeof item === 'string' && item) incomingImages.push(item);
        }
      } else if (typeof req.body?.image_base64 === 'string' && req.body.image_base64) {
        incomingImages.push(req.body.image_base64);
      }

      for (const imgStr of incomingImages) {
        try {
          const parsedImg = parseSafeImageDataUrl(imgStr, 8_000_000, 'image/jpeg');
          if (!parsedImg) continue;
          const filename = `${crypto.randomUUID()}.${parsedImg.ext}`;
          persistImageFile(filename, Buffer.from(parsedImg.base64, 'base64'), parsedImg.mimeType);
          savedImageUrls.push(`/api/images/${filename}`);
        } catch (err) {
          console.error('Image save error:', err);
        }
      }
    }

    let identityCropUrl: string | null = null;
    if (
      typeof req.body?.identity_crop_base64 === 'string' &&
      req.body.identity_crop_base64.trim()
    ) {
      try {
        const parsedCrop = parseSafeImageDataUrl(req.body.identity_crop_base64, 900_000, 'image/jpeg');
        if (parsedCrop) {
          const filename = `id-${crypto.randomUUID()}.${parsedCrop.ext}`;
          persistImageFile(filename, Buffer.from(parsedCrop.base64, 'base64'), parsedCrop.mimeType);
          identityCropUrl = `/api/images/${filename}`;
        }
      } catch (err) {
        console.error('Identity crop save error:', err);
      }
    }

    const newResult: StudentResult = {
      id: crypto.randomUUID(),
      test_id: test.id,
      student_name: studentName,
      student_last_name: rawLastName || undefined,
      student_first_name: rawFirstName || undefined,
      student_id: studentId,
      answers: normalizedAnswers,
      correct_count: weighted.correctCount,
      points_earned: weighted.pointsEarned,
      max_points: weighted.maxPoints,
      score_percent: weighted.scorePercent,
      theta: null,
      theta_se: null,
      needs_review: needsReview,
      uncertain_questions: uncertainQuestions,
      image_url: savedImageUrls[0] ?? null,
      image_urls: savedImageUrls.length > 0 ? savedImageUrls : undefined,
      identity_crop_url: identityCropUrl,
      created_at: new Date().toISOString(),
    };

    db.results.push(newResult);
    const updated = recomputeTestRaschAndPersist(db, test.id);
    const saved = updated?.results.find((r) => r.id === newResult.id) ?? newResult;

    res.status(201).json({
      result: saved,
      detail: updated,
    });
  });

  // Update student Familiya / Ism / ID on an existing result
  app.patch('/api/tests/:testId/results/:resultId', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const db = readDb();
    const test = db.tests.find((t) => t.id === req.params.testId);
    if (!test) {
      res.status(404).json({ error: 'Test topilmadi.' });
      return;
    }
    if (!canAccessTest(test, authUser)) {
      res.status(403).json({ error: 'Ushbu natijani tahrirlashga ruxsat yo‘q.' });
      return;
    }

    const target = db.results.find(
      (r) => r.id === req.params.resultId && r.test_id === req.params.testId
    );
    if (!target) {
      res.status(404).json({ error: 'Natija topilmadi.' });
      return;
    }

    const lastName =
      typeof req.body?.student_last_name === 'string'
        ? req.body.student_last_name.trim().slice(0, 60)
        : target.student_last_name ?? '';
    const firstName =
      typeof req.body?.student_first_name === 'string'
        ? req.body.student_first_name.trim().slice(0, 60)
        : target.student_first_name ?? '';
    const studentId =
      typeof req.body?.student_id === 'string'
        ? req.body.student_id.trim().slice(0, 32)
        : target.student_id;

    target.student_last_name = lastName || undefined;
    target.student_first_name = firstName || undefined;
    target.student_name = [lastName, firstName].filter(Boolean).join(' ') || 'Nomsiz o‘quvchi';
    target.student_id = studentId;

    const updated = recomputeTestRaschAndPersist(db, req.params.testId);
    res.json(updated);
  });

  // Delete a student result and recompute Rasch JMLE
  app.delete('/api/tests/:testId/results/:resultId', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const db = readDb();
    const test = db.tests.find((t) => t.id === req.params.testId);
    if (!test) {
      res.status(404).json({ error: 'Test topilmadi.' });
      return;
    }
    if (!canAccessTest(test, authUser)) {
      res.status(403).json({ error: 'Ushbu natijani o‘chirishga ruxsat yo‘q.' });
      return;
    }

    const target = db.results.find(
      (r) => r.id === req.params.resultId && r.test_id === req.params.testId
    );
    if (!target) {
      res.status(404).json({ error: 'Natija topilmadi.' });
      return;
    }

    const toDelete = new Set<string>();
    if (target.image_url) toDelete.add(target.image_url);
    if (target.identity_crop_url) toDelete.add(target.identity_crop_url);
    if (Array.isArray(target.image_urls)) {
      for (const u of target.image_urls) toDelete.add(u);
    }

    for (const url of toDelete) {
      const filename = path.basename(url);
      deleteImageFile(filename);
    }

    db.results = db.results.filter((r) => r.id !== req.params.resultId);
    const updated = recomputeTestRaschAndPersist(db, req.params.testId);
    res.json(updated);
  });

  const httpServer = http.createServer(app);

  // Vite integration in dev vs static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: { server: httpServer },
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`TestScan server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
