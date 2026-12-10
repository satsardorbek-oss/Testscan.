import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Lock,
  KeyRound,
  Eye,
  EyeOff,
  ShieldCheck,
  AlertCircle,
  Loader2,
  UserCheck,
  Ticket,
  Send,
  ExternalLink,
  X,
  Camera,
} from 'lucide-react';
import type { PublicUser } from '../types.ts';
import { telegramHandleToUrl } from '../utils.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

export type AuthPromptReason = 'trial_exhausted' | 'manual_login' | 'promo_required';

interface LoginViewProps {
  needsAdminSetup: boolean;
  hasDatabase?: boolean;
  isModal?: boolean;
  reason?: AuthPromptReason;
  telegramContact?: string;
  guestTrialLimit?: number;
  onClose?: () => void;
  onAdminAlreadyExists?: () => void;
  onAuthenticated: (token: string, user: PublicUser, telegramContact?: string) => void;
}

export function LoginView({
  needsAdminSetup,
  hasDatabase = true,
  isModal = false,
  reason = 'manual_login',
  telegramContact = '',
  guestTrialLimit = 3,
  onClose,
  onAdminAlreadyExists,
  onAuthenticated,
}: LoginViewProps) {
  const [code, setCode] = useState(needsAdminSetup ? 'ADMIN01' : '');
  const [fullName, setFullName] = useState(needsAdminSetup ? 'Bosh Admin' : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [promoRequiredHighlight, setPromoRequiredHighlight] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const promoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (needsAdminSetup) {
      setCode((prev) => (prev.trim() ? prev : 'ADMIN01'));
      setFullName((prev) => (prev.trim() ? prev : 'Bosh Admin'));
    }
  }, [needsAdminSetup]);

  const telegramUrl = telegramHandleToUrl(telegramContact);
  const showPromoSection = !needsAdminSetup;
  const isTrialBlocked = reason === 'trial_exhausted';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setPromoRequiredHighlight(false);

    const normalizedCode = code.trim().toUpperCase();
    if (!normalizedCode) {
      setError('Kirish kodini kiriting.');
      return;
    }
    if (!password) {
      setError('Parolni kiriting.');
      return;
    }

    if (needsAdminSetup) {
      if (!fullName.trim() || fullName.trim().length < 2) {
        setError('Admin ism-familiyasini kiriting.');
        return;
      }
      if (password.length < 6) {
        setError('Parol kamida 6 ta belgidan iborat bo‘lishi kerak.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Parollar bir-biriga mos kelmadi.');
        return;
      }
    }

    const cleanedPromo = promoCode.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');

    setSubmitting(true);
    try {
      const endpoint = needsAdminSetup ? '/api/auth/setup-admin' : '/api/auth/login';
      const body = needsAdminSetup
        ? { code: normalizedCode, full_name: fullName.trim(), password }
        : {
            code: normalizedCode,
            password,
            ...(cleanedPromo ? { promo_code: cleanedPromo } : {}),
          };

      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        if (needsAdminSetup && res.status === 409) {
          onAdminAlreadyExists?.();
        }
        if (data?.code === 'PROMO_REQUIRED' || data?.field === 'promo') {
          setPromoRequiredHighlight(true);
          promoInputRef.current?.focus();
        }
        throw new Error(data.error || 'Kirishda xatolik yuz berdi.');
      }
      onAuthenticated(
        data.token as string,
        data.user as PublicUser,
        typeof data.telegramContact === 'string' ? data.telegramContact : ''
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Server bilan bog‘lanib bo‘lmadi.');
    } finally {
      setSubmitting(false);
    }
  };

  const formContent = (
    <form onSubmit={handleSubmit} className="space-y-4">
      {needsAdminSetup && (
        <div className="space-y-2">
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 text-xs text-emerald-900 leading-relaxed">
            Tizimda hali admin yaratilmagan. O‘zingiz uchun admin kodi va parol o‘rnating — keyinchalik boshqa foydalanuvchilarga login, parol va promokodni faqat siz bera olasiz.
          </div>
          {hasDatabase === false && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-[11px] text-amber-900 leading-relaxed">
              <strong>Muhim eslatma:</strong> Serverga <code>DATABASE_URL</code> (PostgreSQL) yoki{' '}
              <code>ADMIN_PASSCODE</code> ulanmagan ko‘rinadi. Render uxlab qayta uyg‘onganda admin hisobi o‘chib ketmasligi uchun Render Environment bo‘limiga <code>DATABASE_URL</code> (Neon) va <code>ADMIN_PASSCODE</code> kiriting.
            </div>
          )}
        </div>
      )}

      {showPromoSection && (
        <div
          className={`rounded-2xl border p-4 space-y-2.5 ${
            isTrialBlocked
              ? 'border-amber-200 bg-amber-50/80'
              : 'border-slate-200 bg-slate-50'
          }`}
        >
          <div className="flex items-start gap-2.5">
            <div
              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                isTrialBlocked
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-[#0F294A]/10 text-[#0F294A]'
              }`}
            >
              {isTrialBlocked ? <Camera className="w-4 h-4" /> : <Send className="w-4 h-4" />}
            </div>
            <div className="space-y-1">
              <p className="text-xs font-semibold text-slate-900">
                {isTrialBlocked
                  ? `${guestTrialLimit} ta bepul sinov skaneri tugadi`
                  : 'Login, parol va promokod olish'}
              </p>
              <p className="text-xs text-slate-600 leading-relaxed">
                Cheksiz skanerlashni ochish uchun Telegram orqali bog‘laning. Sizga{' '}
                <strong>Login kodi, Parol</strong> va <strong>1 oylik yoki 1 yillik promokod</strong>{' '}
                beriladi.
              </p>
            </div>
          </div>

          {telegramUrl ? (
            <a
              href={telegramUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#0F294A] text-white text-xs sm:text-sm font-semibold hover:bg-[#173B6B] transition-colors inline-flex items-center justify-center gap-2"
            >
              <Send className="w-4 h-4" />
              <span>Telegramdan yozish ({telegramContact})</span>
              <ExternalLink className="w-3.5 h-3.5 opacity-80" />
            </a>
          ) : (
            <p className="text-[11px] text-slate-600 bg-white border border-slate-200 rounded-xl px-3 py-2 text-center">
              Login, parol va promokodni admin orqali oling.
            </p>
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800 flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <div className="space-y-1.5">
        <label htmlFor="auth-code" className="block text-xs font-semibold text-slate-700">
          {needsAdminSetup ? 'Admin kirish kodi' : 'Kirish kodi (Login)'}
        </label>
        <div className="relative">
          <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            id="auth-code"
            type="text"
            autoComplete="username"
            autoCapitalize="characters"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/\s+/g, ''))}
            placeholder="Masalan: USTOZ01 yoki ADMIN01"
            className="w-full min-h-[46px] pl-10 pr-3.5 rounded-xl border border-slate-300 text-sm font-mono uppercase text-slate-900 placeholder:normal-case placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20 focus:border-[#0F294A]"
          />
        </div>
      </div>

      {needsAdminSetup && (
        <div className="space-y-1.5">
          <label htmlFor="auth-name" className="block text-xs font-semibold text-slate-700">
            Ism-familiya
          </label>
          <div className="relative">
            <UserCheck className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              id="auth-name"
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Masalan: Bosh Admin"
              className="w-full min-h-[46px] pl-10 pr-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20 focus:border-[#0F294A]"
            />
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        <label htmlFor="auth-password" className="block text-xs font-semibold text-slate-700">
          Parol
        </label>
        <div className="relative">
          <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            id="auth-password"
            type={showPassword ? 'text' : 'password'}
            autoComplete={needsAdminSetup ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={needsAdminSetup ? 'Kamida 6 ta belgi' : 'Admin bergan parol'}
            className="w-full min-h-[46px] pl-10 pr-11 rounded-xl border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20 focus:border-[#0F294A]"
          />
          <button
            type="button"
            onClick={() => setShowPassword((prev) => !prev)}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700"
            aria-label={showPassword ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
          >
            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {showPromoSection && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="auth-promo" className="block text-xs font-semibold text-slate-700">
              Promokod (1 oylik yoki 1 yillik)
            </label>
            <span className="text-[11px] text-slate-500">Yangi faollashtirish uchun shart</span>
          </div>
          <div className="relative">
            <Ticket className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              ref={promoInputRef}
              id="auth-promo"
              type="text"
              autoCapitalize="characters"
              value={promoCode}
              onChange={(e) => {
                setPromoCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''));
                setPromoRequiredHighlight(false);
              }}
              placeholder="Masalan: TS-1M-XXXX-XXXX"
              className={`w-full min-h-[46px] pl-10 pr-3.5 rounded-xl border text-sm font-mono uppercase text-slate-900 placeholder:normal-case placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                promoRequiredHighlight
                  ? 'border-amber-500 bg-amber-50/40 focus:ring-amber-500/30 focus:border-amber-600'
                  : 'border-slate-300 focus:ring-[#0F294A]/20 focus:border-[#0F294A]'
              }`}
            />
          </div>
          <p className="text-[11px] text-slate-500 leading-relaxed">
            Birinchi kirishda promokod kiritishingiz kerak. Faol obunasi bor foydalanuvchi yoki admin promokodsiz kirishi mumkin.
          </p>
        </div>
      )}

      {needsAdminSetup && (
        <div className="space-y-1.5">
          <label htmlFor="auth-confirm" className="block text-xs font-semibold text-slate-700">
            Parolni tasdiqlang
          </label>
          <input
            id="auth-confirm"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Parolni qayta kiriting"
            className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20 focus:border-[#0F294A]"
          />
        </div>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="w-full min-h-[48px] rounded-xl bg-[#0F294A] text-white text-sm font-semibold hover:bg-[#173B6B] disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
      >
        {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
        <span>
          {needsAdminSetup
            ? 'Admin hisobini yaratish va kirish'
            : promoCode.trim()
            ? 'Kirish va skanerlashni yoqish'
            : 'Tizimga kirish'}
        </span>
      </button>
    </form>
  );

  if (isModal) {
    return (
      <div
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/55 backdrop-blur-xs p-0 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        onClick={onClose}
      >
        <div
          className="w-full sm:max-w-md max-h-[92vh] bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#0F294A] text-white flex items-center justify-center">
                {needsAdminSetup ? (
                  <ShieldCheck className="w-5 h-5 text-emerald-400" />
                ) : (
                  <Lock className="w-4 h-4 text-white" />
                )}
              </div>
              <div>
                <h2
                  id="auth-modal-title"
                  className="text-base sm:text-lg font-semibold text-slate-900 font-display"
                >
                  {isTrialBlocked
                    ? 'Skanerlashni faollashtirish'
                    : 'Kirish va faollashtirish'}
                </h2>
                <p className="text-xs text-slate-500">
                  Admin bergan login, parol va promokod
                </p>
              </div>
            </div>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                aria-label="Yopish"
              >
                <X className="w-5 h-5" />
              </button>
            )}
          </div>

          <div className="p-5 overflow-y-auto">{formContent}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center px-4 py-8">
      <div className="w-full max-w-md space-y-5">
        <div className="text-center space-y-2">
          <div className="mx-auto w-14 h-14 rounded-2xl bg-[#0F294A] text-white flex items-center justify-center shadow-md">
            {needsAdminSetup ? (
              <ShieldCheck className="w-7 h-7 text-emerald-400" />
            ) : (
              <Lock className="w-6 h-6 text-white" />
            )}
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 font-display">
            TestScan
          </h1>
          <p className="text-sm text-slate-600">
            {needsAdminSetup
              ? 'Birinchi ishga tushirish: Bosh admin hisobini yarating'
              : 'Admin bergan login, parol va promokod orqali kirish'}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
          {formContent}
        </div>

        <PWAInstallButton variant="card" />
      </div>
    </div>
  );
}
