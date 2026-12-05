import 'dotenv/config';
import express from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import { computeRaschJMLE } from './src/rasch.ts';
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
const TUTORIAL_AUDIO_DIR = path.resolve(DATA_DIR, 'tutorial-audio');
const PROMO_VIDEO_PATH = path.resolve(__dirname, 'promo-media', 'testscan-reklama.mp4');
const DB_FILE = path.join(DATA_DIR, 'db.json');

const ADMIN_PROMO_SHARE_TEXT = `📊 Qog‘ozda yuzlab testlarni tekshirishdan, CHSB/Olimpiada ballarini qo‘lda qo‘shishdan va Rasch hisoblay olmay vaqt yo‘qotishdan charchadingizmi?

Tanishing — TestScan (testscan.ai.studio) 🔥
O‘qituvchilar, repetitorlar va o‘quv markazlari uchun yaratilgan tezkor test tekshirish hamda Rasch tahlili ilovasi:

✅ Telefon kamerasi bilan 1 soniyada (hatto internetsiz!) javoblarni o‘qiydi
✅ Oddiy test (1–150), 45 talik Milliy sertifikat hamda har bir savolga alohida BALL berish (CHSB va Olimpiada)
✅ Har bir o‘quvchining ism-familiyasi va ID skrinshotini avtomatik saqlab boradi
✅ Rasmiy Rasch Z/T modeli: Z = (θ − μ)/σ, T = 50 + 10Z, 0–75 ball va A+ dan C (46+) gacha darajalar
✅ Natijalarni PNG, JPG, PDF, Word va Excel formatlaridan xohlaganingizda yuklab oling

🎁 Mehmonlar uchun: 20 ta varaqni skanerlash + 1 ta test (20 ta varaq) Rasch tahlili MUTLAQO BEPUL!

🌐 Hoziroq loginsiz sinab ko‘ring va telefonga yuklab oling:
👉 https://testscan.ai.studio`;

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
const ENV_ADMIN_CODE = normalizeUserCode(process.env.ADMIN_CODE || 'ADMIN') || 'ADMIN';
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
  const xrw = req.headers['x-requested-with'];
  if (typeof xrw === 'string' && xrw.toLowerCase() === 'xmlhttprequest') {
    return true;
  }
  const origin = req.headers.origin;
  const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;
  if (typeof origin === 'string' && typeof hostHeader === 'string' && hostHeader) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const expectedHost = hostHeader.split(',')[0].trim().toLowerCase();
      return originHost === expectedHost;
    } catch {
      return false;
    }
  }
  return false;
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

// Simple in-memory rate limit for guest AI OCR calls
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

function ensureStorage(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(IMAGES_DIR)) {
    fs.mkdirSync(IMAGES_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    const initialDb: DatabaseState = {
      tests: [],
      results: [],
      classes: [],
      settings: {
        save_scanned_images: false,
      },
      users: [],
      user_settings: {},
      sessions: [],
      promo_codes: [],
      telegram_contact: '',
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(initialDb, null, 2), 'utf-8');
  }
}

function readDb(): DatabaseState {
  ensureStorage();
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<DatabaseState>;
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
  } catch {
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
}

function writeDb(state: DatabaseState): void {
  ensureStorage();
  fs.writeFileSync(DB_FILE, JSON.stringify(state, null, 2), 'utf-8');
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

// speechMetadata and speechConfig require v1beta (SDK 3.0+ defaults to v1).
const ttsAi = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

const TUTORIAL_CHAPTER_SCRIPTS: readonly string[] = [
  "Qog‘ozda test tekshirib, Rasch qilolmay, o‘quvchilaringizning aniq darajasini aniqlashdan charchadingizmi? Unda bizning TestScan ilovamiz aynan siz uchun! Saytga kirishingiz bilan login va parolsiz darhol ishlaysiz, brauzerdan telefonga ilova qilib o‘rnatib olishingiz ham mumkin.",
  "Birinchi qadam — bosh sahifadagi Sinflar bo‘limini oching. Sinf yoki guruh nomini yozib, Yangi sinf yarating. Ichiga kirib har bir o‘quvchining familiyasi, ismi va besh xonali ID raqamini kiriting. Shu ID raqam orqali dastur oflayn holatda ham o‘quvchini avtomatik taniydi.",
  "Ikkinchi qadam — Yangi test tugmasini bosing. Test nomini yozing, kerakli sinfni biriktiring va savollar sonini tanlang: birdan bir yuz elliktagacha oddiy test yoki qirq besh talik Milliy sertifikat formati. So‘ng A, B, C, D doirachalariga to‘g‘ri javob kalitlarini belgilab, saqlang.",
  "Test yaratilishi bilan yonida A to‘rt formatdagi tayyor Titul varaqasi paydo bo‘ladi. Uni PDF qilib yuklab olib, istalgan printerda chop etasiz. Agar admin ruxsat bergan bo‘lsa, Sozlamalar orqali o‘quv markazingiz logotipi, nomi va telefon raqamini ham varaqaga qo‘shishingiz mumkin.",
  "Uchinchi qadam — test tugagach, Skanerlash tugmasini bosing. Telefoningiz kamerasini javob varaqasining to‘rt burchagidagi qora kvadratlarga to‘g‘rilang. Dastur bir soniyada, hatto internetsiz ham javoblarni o‘qiydi. Mehmonlarga yigirmata varaq skanerlash mutlaqo bepul!",
  "Suratga olingandan so‘ng darhol Tekshirish oynasi ochiladi. Bu yerda o‘quvchining ismi, ID raqami va har bir savolga belgilagan javobi ko‘rinadi. Agar o‘quvchi ikkita doirachani belgilagan yoki chala bo‘yagan bo‘lsa, dastur uni alohida ko‘rsatadi va siz bir bosishda tuzatishingiz mumkin.",
  "Natijalar saqlanishi bilan tahlil oynasi yangilanadi. Siz bitta testdagi yigirmata varaqning barchasini Rasch modeli bo‘yicha bepul tahlil qilishingiz mumkin: savollar qiyinligi, noldan yetmish beshgacha Milliy sertifikat ballari hamda A plyusdan C gacha darajalar avtomatik hisoblanadi.",
  "Tayyor natijalarni bir tugma bilan chiroyli PDF hisobot yoki Excel jadvali ko‘rinishida yuklab olishingiz mumkin. Sozlamalar bo‘limida esa skanerlangan varaqalar rasmini telefon xotirasida saqlash va barcha testlarni zaxira fayl qilib eksport yoki tiklash imkoniyati mavjud.",
  "Yigirmata bepul skanerdan keyin cheksiz ishlash uchun ilova ichidagi Telegram havolasi orqali adminga yozing — sizga Login, Parol va bir oylik yoki bir yillik promokod beriladi. Eski testlaringiz yo‘qolmaydi. Bizning ilovadan foydalaning, hoziroq yuklab oling!",
];

const tutorialAudioInFlight = new Map<number, Promise<Buffer | null>>();

async function getOrGenerateTutorialAudio(chapterIndex: number): Promise<Buffer | null> {
  if (
    !Number.isInteger(chapterIndex) ||
    chapterIndex < 0 ||
    chapterIndex >= TUTORIAL_CHAPTER_SCRIPTS.length
  ) {
    return null;
  }

  if (!fs.existsSync(TUTORIAL_AUDIO_DIR)) {
    fs.mkdirSync(TUTORIAL_AUDIO_DIR, { recursive: true });
  }

  const filePath = path.join(TUTORIAL_AUDIO_DIR, `uz2-ch-${chapterIndex}-v2.wav`);
  if (fs.existsSync(filePath)) {
    try {
      const existing = fs.readFileSync(filePath);
      if (existing.length > 44) {
        return existing;
      }
    } catch {
      // regenerate below
    }
  }

  const existingPromise = tutorialAudioInFlight.get(chapterIndex);
  if (existingPromise) {
    return existingPromise;
  }

  const job = (async (): Promise<Buffer | null> => {
    if (!ttsAi) return null;
    try {
      const scriptText = TUTORIAL_CHAPTER_SCRIPTS[chapterIndex];
      const response = await ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: scriptText,
                speechMetadata: {
                  style: 'Warm, articulate, confident Uzbek male educator speaking clearly in standard Uzbek at a calm instructional pace',
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Puck' },
            },
          },
        },
      });

      const base64Audio =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) return null;

      const wavBuffer = Buffer.from(base64Audio, 'base64');
      if (wavBuffer.length <= 44) return null;

      const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
      fs.writeFileSync(tmpPath, wavBuffer);
      fs.renameSync(tmpPath, filePath);
      return wavBuffer;
    } catch (err) {
      console.error(`Tutorial TTS error (chapter ${chapterIndex}):`, err);
      return null;
    } finally {
      tutorialAudioInFlight.delete(chapterIndex);
    }
  })();

  tutorialAudioInFlight.set(chapterIndex, job);
  return job;
}

interface ImageInputPart {
  mimeType: string;
  base64: string;
}

async function scanStandardSheetWithRetry(
  images: ImageInputPart[],
  numberOfQuestions: number
): Promise<ScanExtractionResult> {
  const ai = getGeminiClient();

  const promptText =
    `This is a filled 4-option (A, B, C, D) multiple-choice answer sheet. Read the student's written Familiya (last name), Ism (first name), and student_id (from the ID grid/bubbles), plus the marked bubble for each question. ` +
    `If a question has no mark or multiple marks, return null and add it to uncertain_questions. ` +
    `There are exactly ${numberOfQuestions} questions numbered 1 to ${numberOfQuestions}. ` +
    `Return an answers array of length ${numberOfQuestions} where index 0 is question 1 and each item is "A", "B", "C", "D", or null. ` +
    `In uncertain_questions, list 1-based question numbers that are blank, have multiple marks, or are smudged/unclear.`;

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
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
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
    `This is a filled 45-question Milliy Sertifikat answer sheet (on one compact A4 page, or across 1 to 2 pages). ` +
    `Read the handwritten Familiya (last name) into familiya, the handwritten Ism (first name) into ism, combined full name into student_name, and ID raqam (digits + optional letter) into student_id. ` +
    `Part 1 (mc_answers, length 35): For questions 1-32, read the marked bubble (A, B, C, or D). For questions 33-35, read the marked bubble (A, B, C, D, E, or F). If no mark or multiple marks, return null. ` +
    `Part 2 (open_grades, length 20): Questions 36 to 45 (arranged in two columns 36-40 and 41-45) each have two handwritten student answer boxes labeled a) and b), and next to them a teacher grading column ("Ustoz (✓ / ✗)") with two pairs of fillable bubbles: one pair for a: ✓ / ✗ and one pair for b: ✓ / ✗. ` +
    `Do NOT grade the student handwriting yourself — read ONLY the teacher-filled bubbles (✓ vs ✗) for 36a, 36b, 37a, 37b, ..., 45a, 45b (in exact order, 20 entries). ` +
    `Teachers only need to fill ✓ for correct answers and usually leave wrong answers completely blank (or optionally fill ✗). ` +
    `For each sub-part, return "1" if the ✓ (correct/left) bubble is filled, "0" if the ✗ (wrong/right) bubble is filled OR if neither bubble is filled (blank means wrong), and return null ONLY if BOTH ✓ and ✗ are filled or smudged/ambiguous. ` +
    `In uncertain_labels, list any 1–35 MC questions that are blank/multi-marked/unclear, and ONLY list 36a..45b labels if BOTH ✓ and ✗ are filled or smudged (do NOT list blank 36a..45b items as uncertain).`;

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
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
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
  ensureStorage();

  const app = express();
  app.set('trust proxy', 1);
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
  app.get('/api/auth/status', (req, res) => {
    const db = readDb();
    const { user } = resolveAuthContext(req, db);
    const trial = readGuestTrial(req);
    res.json({
      authenticated: Boolean(user),
      user,
      needsAdminSetup: !hasAdminAccount(db),
      telegramContact: db.telegram_contact,
      guestTrialUsed: trial.used,
      guestTrialLimit: GUEST_TRIAL_MAX_SCANS,
    });
  });

  // One-time first-run admin account setup (locked once claimed or when ADMIN_PASSCODE is set)
  app.post('/api/auth/setup-admin', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkAuthRateLimit(ip)) {
      res.status(429).json({ error: 'Juda ko‘p urinish. Biroz kutib qayta urining.' });
      return;
    }

    const db = readDb();
    if (hasAdminAccount(db)) {
      res.status(409).json({ error: 'Admin hisobi allaqachon yaratilgan.' });
      return;
    }

    const code = normalizeUserCode(req.body?.code || 'ADMIN');
    const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (code.length < 2 || code.length > 24) {
      res.status(400).json({ error: 'Admin kodi 2–24 ta harf/raqamdan iborat bo‘lishi kerak.' });
      return;
    }
    if (!fullName || fullName.length < 2) {
      res.status(400).json({ error: 'Admin ism-familiyasini kiriting.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Parol kamida 6 ta belgidan iborat bo‘lishi kerak.' });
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

    res.status(201).json({
      token,
      user: toPublicUser(adminUser),
    });
  });

  // Login strictly with assigned Code + Password (with atomic Promo Code activation when required)
  app.post('/api/auth/login', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkAuthRateLimit(ip)) {
      res.status(429).json({ error: 'Juda ko‘p noto‘g‘ri urinish. Biroz kutib qayta urining.' });
      return;
    }

    const code = normalizeUserCode(req.body?.code);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const rawPromo = typeof req.body?.promo_code === 'string' ? req.body.promo_code : '';
    const cleanPromo = rawPromo.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');

    if (!code || !password) {
      res.status(400).json({ error: 'Kod va parolni kiriting.' });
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
  app.get('/api/admin/users', requireAuth, requireAdmin, (_req, res) => {
    const db = readDb();
    const users = [...db.users]
      .sort((a, b) => {
        if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      })
      .map(toPublicUser);
    res.json({ users });
  });

  app.post('/api/admin/users', requireAuth, requireAdmin, (req, res) => {
    const code = normalizeUserCode(req.body?.code);
    const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (code.length < 2 || code.length > 24) {
      res.status(400).json({ error: 'Kirish kodi 2–24 ta harf yoki raqamdan iborat bo‘lishi kerak.' });
      return;
    }
    if (!fullName || fullName.length < 2) {
      res.status(400).json({ error: 'Foydalanuvchi ism-familiyasini kiriting.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Parol kamida 6 ta belgidan iborat bo‘lishi kerak.' });
      return;
    }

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

    res.status(201).json({ user: toPublicUser(newUser) });
  });

  app.patch('/api/admin/users/:id', requireAuth, requireAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const db = readDb();
    const target = db.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
      return;
    }

    if (typeof req.body?.full_name === 'string' && req.body.full_name.trim().length >= 2) {
      target.full_name = req.body.full_name.trim();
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
      if (req.body.password.length < 6) {
        res.status(400).json({ error: 'Yangi parol kamida 6 ta belgidan iborat bo‘lishi kerak.' });
        return;
      }
      target.password_hash = hashPassword(req.body.password);
      target.token_version += 1;
      db.sessions = db.sessions.filter((s) => s.uid !== target.id);
    }

    writeDb(db);
    res.json({ user: toPublicUser(target) });
  });

  app.delete('/api/admin/users/:id', requireAuth, requireAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    if (req.params.id === authUser.id) {
      res.status(400).json({ error: 'O‘z admin hisobingizni o‘chira olmaysiz.' });
      return;
    }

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

  app.get('/api/admin/promo-video/download', requireAuth, requireAdmin, (_req, res) => {
    if (!fs.existsSync(PROMO_VIDEO_PATH)) {
      res.status(404).json({ error: 'Reklama videosi topilmadi.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.download(PROMO_VIDEO_PATH, 'TestScan-Reklama-testscan.ai.studio.mp4', (err) => {
      if (err && !res.headersSent) {
        res.status(500).json({ error: 'Videoni yuklab olishda xatolik yuz berdi.' });
      }
    });
  });

  app.get('/api/admin/promo-text', requireAuth, requireAdmin, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ text: ADMIN_PROMO_SHARE_TEXT });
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

  // Serve saved scanned sheet images safely (authenticated + ownership + path confinement)
  app.get('/api/images/:filename', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: PublicUser }).authUser;
    const safeName = path.basename(req.params.filename);
    const fullPath = path.resolve(IMAGES_DIR, safeName);
    if (!fullPath.startsWith(IMAGES_DIR + path.sep)) {
      res.status(400).json({ error: 'Noto‘g‘ri fayl yo‘li.' });
      return;
    }
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Rasm topilmadi.' });
      return;
    }

    if (authUser.role !== 'admin') {
      const db = readDb();
      const imagePath = `/api/images/${safeName}`;
      const matchingResult = db.results.find(
        (r) =>
          r.image_url === imagePath ||
          r.image_urls?.includes(imagePath) ||
          r.identity_crop_url === imagePath
      );
      const ownerTest = matchingResult
        ? db.tests.find((t) => t.id === matchingResult.test_id)
        : null;
      if (!ownerTest || !canAccessTest(ownerTest, authUser)) {
        res.status(403).json({ error: 'Ruxsat yo‘q.' });
        return;
      }
    }

    res.sendFile(fullPath);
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
    const incomingClasses = Array.isArray(req.body?.classes) ? req.body.classes : [];
    const incomingTests = Array.isArray(req.body?.tests) ? req.body.tests : [];
    const incomingResults = Array.isArray(req.body?.results) ? req.body.results : [];

    const db = readDb();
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
            ? rawCls.owner_name.trim()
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

      const title = typeof rawTest.title === 'string' ? rawTest.title.trim() : '';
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
          ? rawTest.class_name.trim()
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
            ? rawTest.owner_name.trim()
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
        typeof rawRes.student_last_name === 'string' ? rawRes.student_last_name.trim() : '';
      const firstName =
        typeof rawRes.student_first_name === 'string' ? rawRes.student_first_name.trim() : '';
      const rawName = typeof rawRes.student_name === 'string' ? rawRes.student_name.trim() : '';
      const studentName = [lastName, firstName].filter(Boolean).join(' ') || rawName || 'Nomsiz o‘quvchi';
      const studentId = typeof rawRes.student_id === 'string' ? rawRes.student_id.trim() : '';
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
        const match = rawCrop.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (match && rawCrop.length <= 900_000) {
          try {
            const ext = match[1].includes('png') ? 'png' : 'jpg';
            const filename = `id-${crypto.randomUUID()}.${ext}`;
            const targetPath = path.resolve(IMAGES_DIR, filename);
            if (targetPath.startsWith(IMAGES_DIR + path.sep)) {
              fs.writeFileSync(targetPath, Buffer.from(match[2], 'base64'));
              syncedIdentityUrl = `/api/images/${filename}`;
            }
          } catch {
            // ignore crop write error
          }
        } else if (rawCrop.startsWith('/api/images/')) {
          syncedIdentityUrl = rawCrop;
        }
      }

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
        image_url: typeof rawRes.image_url === 'string' ? rawRes.image_url : null,
        image_urls: Array.isArray(rawRes.image_urls)
          ? rawRes.image_urls.filter((u: unknown): u is string => typeof u === 'string')
          : undefined,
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
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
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
      for (const item of req.body.images) {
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

    const defaultMime =
      typeof req.body?.mimeType === 'string' ? req.body.mimeType : 'image/jpeg';

    const parsedImages: ImageInputPart[] = rawImages.map((raw) => {
      const dataUrlMatch = raw.match(/^data:([^;]+);base64,(.+)$/);
      if (dataUrlMatch) {
        return { mimeType: dataUrlMatch[1], base64: dataUrlMatch[2] };
      }
      return { mimeType: defaultMime, base64: raw };
    });

    return isMilliy45
      ? await scanMilliy45SheetWithRetry(parsedImages)
      : await scanStandardSheetWithRetry(parsedImages, numberOfQuestions);
  }

  async function executeReadNameExtraction(
    req: express.Request
  ): Promise<{ familiya: string; ism: string }> {
    const raw = typeof req.body?.imageDataUrl === 'string' ? req.body.imageDataUrl.trim() : '';
    if (!raw || raw.length > 600_000) {
      throw Object.assign(new Error('Ism-familiya rasmi noto‘g‘ri.'), { statusCode: 400 });
    }

    const match = raw.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    const mimeType = match ? match[1] : 'image/jpeg';
    const base64 = match ? match[2] : raw;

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
    const familiya = typeof parsed.familiya === 'string' ? parsed.familiya.trim() : '';
    const ism = typeof parsed.ism === 'string' ? parsed.ism.trim() : '';
    return { familiya, ism };
  }

  // Guest trial consumption tracking + bounded AI scan endpoints (max 20 free trial scans)
  app.post('/api/guest/trial-consume', (req, res) => {
    if (!isValidCsrfForCookieMutation(req)) {
      res.status(403).json({ error: 'So‘rov manbasi tasdiqlanmadi.' });
      return;
    }
    const trial = readGuestTrial(req);
    const nextUsed = Math.min(GUEST_TRIAL_MAX_SCANS, trial.used + 1);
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
    if (!checkGuestAiRateLimit(req.ip || 'unknown')) {
      res.status(429).json({ error: 'Sinov skaneri vaqtinchalik cheklandi. Birozdan so‘ng urining.' });
      return;
    }
    const trial = readGuestTrial(req);
    if (trial.used >= GUEST_TRIAL_MAX_SCANS || trial.aiCalls >= GUEST_TRIAL_MAX_AI_CALLS) {
      res.status(403).json({
        error:
          '20 ta bepul sinov skaneri tugadi. Davom etish uchun admin bergan login, parol va promokodni kiriting.',
        code: 'TRIAL_LIMIT_REACHED',
      });
      return;
    }

    try {
      const extraction = await executeScanExtraction(req);
      writeGuestTrialCookie(req, res, { ...trial, aiCalls: trial.aiCalls + 1 });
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
    if (!checkGuestAiRateLimit(req.ip || 'unknown')) {
      res.status(429).json({ error: 'Sinov cheklovi tugadi.' });
      return;
    }
    const trial = readGuestTrial(req);
    if (trial.used >= GUEST_TRIAL_MAX_SCANS || trial.aiCalls >= GUEST_TRIAL_MAX_AI_CALLS) {
      res.status(403).json({ error: 'Sinov limiti tugadi.', code: 'TRIAL_LIMIT_REACHED' });
      return;
    }

    try {
      const result = await executeReadNameExtraction(req);
      writeGuestTrialCookie(req, res, { ...trial, aiCalls: trial.aiCalls + 1 });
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
      typeof req.body?.student_last_name === 'string' ? req.body.student_last_name.trim() : '';
    const rawFirstName =
      typeof req.body?.student_first_name === 'string' ? req.body.student_first_name.trim() : '';
    const combinedInput =
      typeof req.body?.student_name === 'string' ? req.body.student_name.trim() : '';
    const studentName =
      [rawLastName, rawFirstName].filter(Boolean).join(' ') ||
      combinedInput ||
      'Nomsiz o‘quvchi';
    const studentId = typeof req.body?.student_id === 'string' ? req.body.student_id.trim() : '';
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
        for (const item of req.body.image_base64_list) {
          if (typeof item === 'string' && item) incomingImages.push(item);
        }
      } else if (typeof req.body?.image_base64 === 'string' && req.body.image_base64) {
        incomingImages.push(req.body.image_base64);
      }

      for (const imgStr of incomingImages) {
        try {
          const match = imgStr.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
          const ext = match?.[1]?.includes('png') ? 'png' : 'jpg';
          const rawData = match ? match[2] : imgStr;
          const filename = `${crypto.randomUUID()}.${ext}`;
          const targetPath = path.resolve(IMAGES_DIR, filename);
          if (targetPath.startsWith(IMAGES_DIR + path.sep)) {
            fs.writeFileSync(targetPath, Buffer.from(rawData, 'base64'));
            savedImageUrls.push(`/api/images/${filename}`);
          }
        } catch (err) {
          console.error('Image save error:', err);
        }
      }
    }

    let identityCropUrl: string | null = null;
    if (
      typeof req.body?.identity_crop_base64 === 'string' &&
      req.body.identity_crop_base64.trim() &&
      req.body.identity_crop_base64.length <= 900_000
    ) {
      try {
        const cropStr = req.body.identity_crop_base64.trim();
        const match = cropStr.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        const ext = match?.[1]?.includes('png') ? 'png' : 'jpg';
        const rawData = match ? match[2] : cropStr;
        const filename = `id-${crypto.randomUUID()}.${ext}`;
        const targetPath = path.resolve(IMAGES_DIR, filename);
        if (targetPath.startsWith(IMAGES_DIR + path.sep)) {
          fs.writeFileSync(targetPath, Buffer.from(rawData, 'base64'));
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
        ? req.body.student_last_name.trim()
        : target.student_last_name ?? '';
    const firstName =
      typeof req.body?.student_first_name === 'string'
        ? req.body.student_first_name.trim()
        : target.student_first_name ?? '';
    const studentId =
      typeof req.body?.student_id === 'string'
        ? req.body.student_id.trim()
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
      const imgPath = path.resolve(IMAGES_DIR, filename);
      if (imgPath.startsWith(IMAGES_DIR + path.sep) && fs.existsSync(imgPath)) {
        try {
          fs.unlinkSync(imgPath);
        } catch {
          // ignore cleanup failure
        }
      }
    }

    db.results = db.results.filter((r) => r.id !== req.params.resultId);
    const updated = recomputeTestRaschAndPersist(db, req.params.testId);
    res.json(updated);
  });

  // Serve cached Uzbek spoken narration audio for the 6-chapter onboarding tutorial video
  app.get('/api/tutorial/audio/:chapter', async (req, res) => {
    const chapterIndex = Number.parseInt(req.params.chapter, 10);
    if (
      !Number.isInteger(chapterIndex) ||
      chapterIndex < 0 ||
      chapterIndex >= TUTORIAL_CHAPTER_SCRIPTS.length
    ) {
      res.status(404).json({ error: 'Bo‘lim topilmadi.' });
      return;
    }

    const wavBuffer = await getOrGenerateTutorialAudio(chapterIndex);
    if (!wavBuffer) {
      res.status(503).json({ error: 'Ovozli tushuntirish hozircha mavjud emas.' });
      return;
    }

    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Content-Length', String(wavBuffer.length));
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(wavBuffer);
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
