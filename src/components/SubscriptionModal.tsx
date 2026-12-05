import { useState, type FormEvent } from 'react';
import {
  X,
  Ticket,
  Send,
  CheckCircle2,
  AlertCircle,
  Clock,
  ShieldCheck,
  Loader2,
  WifiOff,
  ExternalLink,
} from 'lucide-react';
import type { PublicUser } from '../types.ts';
import { authFetch } from '../authStore.ts';
import { useOnlineStatus } from '../hooks/usePWAInstall.ts';
import {
  formatDateTimeUz,
  formatSubscriptionRemaining,
  isClientSubscriptionActive,
  telegramHandleToUrl,
} from '../utils.ts';

interface SubscriptionModalProps {
  isOpen: boolean;
  user: PublicUser;
  telegramContact: string;
  nowMs: number;
  onUserUpdated: (user: PublicUser, telegramContact?: string) => void;
  onClose: () => void;
}

export function SubscriptionModal({
  isOpen,
  user,
  telegramContact,
  nowMs,
  onUserUpdated,
  onClose,
}: SubscriptionModalProps) {
  const isOnline = useOnlineStatus();
  const [promoInput, setPromoInput] = useState('');
  const [redeeming, setRedeeming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successText, setSuccessText] = useState<string | null>(null);

  if (!isOpen) return null;

  const isAdmin = user.role === 'admin';
  const active = isClientSubscriptionActive(user, nowMs);
  const hasExpiredOnce = !isAdmin && Boolean(user.subscription_expires_at) && !active;
  const remainingLabel = formatSubscriptionRemaining(user.subscription_expires_at, nowMs);
  const expiresFormatted = formatDateTimeUz(user.subscription_expires_at);
  const telegramUrl = telegramHandleToUrl(telegramContact);

  const handleRedeem = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessText(null);

    const cleaned = promoInput.trim().toUpperCase();
    if (cleaned.length < 6) {
      setError('Promokodni to‘liq kiriting.');
      return;
    }

    if (!isOnline) {
      setError('Promokodni faollashtirish uchun internet aloqasi kerak.');
      return;
    }

    setRedeeming(true);
    try {
      const res = await authFetch('/api/subscription/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: cleaned }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Promokodni faollashtirib bo‘lmadi.');
      }

      const updatedUser = data.user as PublicUser;
      onUserUpdated(updatedUser, typeof data.telegramContact === 'string' ? data.telegramContact : undefined);
      setPromoInput('');
      const planLabel = data.duration === '1_year' ? '1 yillik' : '1 oylik';
      setSuccessText(
        `${planLabel} obuna faollashtirildi! Tugash vaqti: ${formatDateTimeUz(data.expiresAt)}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setRedeeming(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="subscription-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[92vh] bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#0F294A] text-white flex items-center justify-center">
              <Ticket className="w-5 h-5" />
            </div>
            <div>
              <h2
                id="subscription-modal-title"
                className="text-lg font-semibold text-slate-900 font-display"
              >
                Obuna va Promokod
              </h2>
              <p className="text-xs text-slate-500">
                1 oylik va 1 yillik bir martalik promokodlar
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
            aria-label="Yopish"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {/* Current Status Card */}
          {isAdmin ? (
            <div className="rounded-2xl border border-[#0F294A]/20 bg-[#0F294A]/5 p-4 flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-[#0F294A] shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-[#0F294A]">
                  Admin hisobi — cheksiz ruxsat
                </p>
                <p className="text-xs text-slate-700 mt-1 leading-relaxed">
                  Siz admin sifatida barcha imkoniyatlardan muddatsiz va cheklovsiz foydalanasiz.
                </p>
              </div>
            </div>
          ) : (
            <div
              className={`rounded-2xl border p-4 space-y-2 ${
                active
                  ? 'border-emerald-200 bg-emerald-50/70'
                  : 'border-amber-200 bg-amber-50'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {active ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                  ) : (
                    <Clock className="w-5 h-5 text-amber-600 shrink-0" />
                  )}
                  <span
                    className={`text-sm font-semibold ${
                      active ? 'text-emerald-950' : 'text-amber-950'
                    }`}
                  >
                    {active
                      ? `Obuna faol (${
                          user.subscription_plan === '1_year' ? '1 yillik' : '1 oylik'
                        })`
                      : hasExpiredOnce
                      ? 'Obuna muddati tugagan'
                      : 'Obuna faollashtirilmagan'}
                  </span>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-md text-xs font-mono font-semibold ${
                    active
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {remainingLabel}
                </span>
              </div>

              {user.subscription_expires_at ? (
                <div className="text-xs space-y-1 text-slate-700">
                  {user.subscription_activated_at && (
                    <p>
                      Faollashtirilgan:{' '}
                      <span className="font-mono font-medium">
                        {formatDateTimeUz(user.subscription_activated_at)}
                      </span>
                    </p>
                  )}
                  <p>
                    Tugash vaqti:{' '}
                    <span className="font-mono font-semibold text-slate-900">
                      {expiresFormatted}
                    </span>{' '}
                    <span className="text-slate-500">(vaqti kelishi bilan avtomatik tugaydi)</span>
                  </p>
                </div>
              ) : (
                <p className="text-xs text-amber-900 leading-relaxed">
                  Yangi test yaratish, sinf qo‘shish va skanerlash uchun 1 oylik yoki 1 yillik promokod kiriting. Eski testlaringiz va natijalarni ko‘rish hamda zaxira yuklab olish doimo ochiq.
                </p>
              )}
            </div>
          )}

          {/* Telegram Contact Box */}
          {!isAdmin && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#0F294A]/10 text-[#0F294A] flex items-center justify-center shrink-0">
                  <Send className="w-4 h-4" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-slate-900">
                    To‘lov va promokod olish (Telegram)
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Obuna to‘lovini amalga oshirish uchun biz bilan Telegram orqali bog‘laning. To‘lovdan so‘ng sizga <strong>1 oylik</strong> yoki <strong>1 yillik</strong> bir martalik promokod beriladi.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-center">
                <div className="rounded-xl bg-white border border-slate-200 px-3 py-2">
                  <p className="text-xs font-semibold text-slate-900">1 Oylik</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Faollashgan kundan 1 oy
                  </p>
                </div>
                <div className="rounded-xl bg-white border border-slate-200 px-3 py-2">
                  <p className="text-xs font-semibold text-slate-900">1 Yillik</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Faollashgan kundan 1 yil
                  </p>
                </div>
              </div>

              {telegramUrl ? (
                <a
                  href={telegramUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0F294A] text-white text-sm font-semibold hover:bg-[#173B6B] transition-colors inline-flex items-center justify-center gap-2"
                >
                  <Send className="w-4 h-4" />
                  <span>Telegramdan yozish ({telegramContact})</span>
                  <ExternalLink className="w-3.5 h-3.5 opacity-80" />
                </a>
              ) : (
                <p className="text-xs text-slate-500 bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-center">
                  Admin bilan Telegram orqali bog‘lanib promokod oling.
                </p>
              )}
            </div>
          )}

          {/* Promo Code Redemption Form */}
          {!isAdmin && (
            <form onSubmit={handleRedeem} className="space-y-3">
              <div>
                <label
                  htmlFor="promo-code-input"
                  className="block text-sm font-semibold text-slate-900 mb-1.5"
                >
                  Promokodni kiritish
                </label>
                <p className="text-xs text-slate-500 mb-2">
                  Har bir promokod faqat bir marta ishlatiladi; faollashtirilgan soniyadan boshlab 1 oy yoki 1 yil amal qiladi.
                </p>
                <div className="flex gap-2">
                  <input
                    id="promo-code-input"
                    type="text"
                    value={promoInput}
                    onChange={(e) => {
                      setPromoInput(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''));
                      setError(null);
                    }}
                    placeholder="Masalan: TS-1M-XXXX-XXXX"
                    className="flex-1 min-h-[46px] px-3.5 rounded-xl border border-slate-300 bg-white text-sm font-mono uppercase text-slate-900 placeholder:normal-case placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20 focus:border-[#0F294A]"
                  />
                  <button
                    type="submit"
                    disabled={redeeming || promoInput.trim().length < 6}
                    className="min-h-[46px] px-5 rounded-xl bg-[#0F294A] text-white text-sm font-semibold hover:bg-[#173B6B] disabled:opacity-50 inline-flex items-center justify-center gap-2 shrink-0"
                  >
                    {redeeming && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>Faollashtirish</span>
                  </button>
                </div>
              </div>

              {!isOnline && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-center gap-2">
                  <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>Promokodni tekshirish uchun internet aloqasi kerak.</span>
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

              {successText && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>{successText}</span>
                </div>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
