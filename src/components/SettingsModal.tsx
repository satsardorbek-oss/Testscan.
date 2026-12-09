import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  X,
  Camera,
  Image as ImageIcon,
  Download,
  Upload,
  HardDrive,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Ticket,
  Building2,
  Lock,
  Trash2,
  Send,
} from 'lucide-react';
import type { AppSettings, PublicUser } from '../types.ts';
import type { LocalStorageStats } from '../localBackupStore.ts';
import { useOnlineStatus } from '../hooks/usePWAInstall.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import {
  canUseCenterBranding,
  compressCenterLogoDataUrl,
  formatDateTimeUz,
  formatSubscriptionRemaining,
  isClientSubscriptionActive,
  telegramHandleToUrl,
} from '../utils.ts';

interface SettingsModalProps {
  isOpen: boolean;
  user?: PublicUser | null;
  guestTrialRemaining?: number | null;
  telegramContact?: string;
  nowMs?: number;
  settings: AppSettings;
  storageStats?: LocalStorageStats | null;
  syncing?: boolean;
  onSyncNow?: () => Promise<void>;
  onOpenSubscription?: () => void;
  onToggleSaveImages: (nextVal: boolean) => void;
  onUpdateBranding?: (branding: {
    center_name: string;
    center_phone: string;
    center_logo_data_url: string | null;
  }) => Promise<void>;
  onExportBackup?: () => Promise<void>;
  onImportBackup?: (file: File) => Promise<{ restoredTests: number; restoredResults: number }>;
  onClose: () => void;
}

export function SettingsModal({
  isOpen,
  user,
  guestTrialRemaining = null,
  telegramContact = '',
  nowMs = Date.now(),
  settings,
  storageStats,
  syncing = false,
  onSyncNow,
  onOpenSubscription,
  onToggleSaveImages,
  onUpdateBranding,
  onExportBackup,
  onImportBackup,
  onClose,
}: SettingsModalProps) {
  const isOnline = useOnlineStatus();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupStatus, setBackupStatus] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const [centerName, setCenterName] = useState(settings.center_name ?? '');
  const [centerPhone, setCenterPhone] = useState(settings.center_phone ?? '');
  const [centerLogo, setCenterLogo] = useState<string | null>(
    settings.center_logo_data_url ?? null
  );
  const [brandingBusy, setBrandingBusy] = useState(false);
  const [brandingStatus, setBrandingStatus] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setCenterName(settings.center_name ?? '');
      setCenterPhone(settings.center_phone ?? '');
      setCenterLogo(settings.center_logo_data_url ?? null);
      setBrandingStatus(null);
    }
  }, [isOpen, settings.center_name, settings.center_phone, settings.center_logo_data_url]);

  if (!isOpen) return null;

  const brandingAllowed = canUseCenterBranding(user);
  const tgUrl = telegramHandleToUrl(telegramContact);
  const isBrandingDirty =
    centerName.trim() !== (settings.center_name ?? '').trim() ||
    centerPhone.trim() !== (settings.center_phone ?? '').trim() ||
    centerLogo !== (settings.center_logo_data_url ?? null);

  const handleLogoFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBrandingStatus(null);
    if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
      setBrandingStatus({
        type: 'err',
        text: 'Faqat PNG, JPG yoki WebP rasm yuklang.',
      });
      return;
    }
    try {
      const dataUrl = await compressCenterLogoDataUrl(file, 256);
      setCenterLogo(dataUrl);
    } catch (err) {
      setBrandingStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'Logotipni yuklab bo‘lmadi.',
      });
    }
  };

  const handleSaveBranding = async (): Promise<boolean> => {
    if (!onUpdateBranding || !brandingAllowed) return true;
    setBrandingBusy(true);
    setBrandingStatus(null);
    try {
      await onUpdateBranding({
        center_name: centerName.trim(),
        center_phone: centerPhone.trim(),
        center_logo_data_url: centerLogo,
      });
      setBrandingStatus({
        type: 'ok',
        text: 'Markaz brendi saqlandi — titul varaqalar va PDF hisobotlarda ko‘rinadi.',
      });
      return true;
    } catch (err) {
      setBrandingStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'Brendni saqlab bo‘lmadi.',
      });
      return false;
    } finally {
      setBrandingBusy(false);
    }
  };

  const handleSaveAndClose = async () => {
    if (brandingAllowed && isBrandingDirty && onUpdateBranding) {
      const ok = await handleSaveBranding();
      if (!ok) return;
    }
    onClose();
  };

  const handleExport = async () => {
    if (!onExportBackup) return;
    setBackupBusy(true);
    setBackupStatus(null);
    try {
      await onExportBackup();
      setBackupStatus({
        type: 'ok',
        text: 'Zaxira nusxa (.json) yuklab olindi.',
      });
    } catch (err) {
      setBackupStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'Zaxira nusxa olib bo‘lmadi.',
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onImportBackup) return;

    setBackupBusy(true);
    setBackupStatus(null);
    try {
      const { restoredTests, restoredResults } = await onImportBackup(file);
      setBackupStatus({
        type: 'ok',
        text: `Tiklandi: ${restoredTests} ta test va ${restoredResults} ta natija qo‘shildi.`,
      });
    } catch (err) {
      setBackupStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'Faylni o‘qib bo‘lmadi.',
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleManualSync = async () => {
    if (!onSyncNow) return;
    setBackupBusy(true);
    setBackupStatus(null);
    try {
      await onSyncNow();
      setBackupStatus({
        type: 'ok',
        text: 'Telefon xotirasidagi barcha ma’lumotlar bulut bilan sinxronlandi.',
      });
    } catch {
      setBackupStatus({
        type: 'err',
        text: 'Sinxronlash uchun internet aloqasi kerak.',
      });
    } finally {
      setBackupBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
    >
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 shrink-0">
          <h2 id="settings-title" className="text-lg font-semibold text-slate-900 font-display">
            Sozlamalar
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
            aria-label="Yopish"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto">
          {user ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs text-slate-500">Obuna holati</p>
                {user.role === 'admin' ? (
                  <p className="text-sm font-semibold text-[#0F294A] mt-0.5">
                    Cheksiz (Admin)
                  </p>
                ) : isClientSubscriptionActive(user, nowMs) ? (
                  <>
                    <p className="text-sm font-semibold text-emerald-700 mt-0.5">
                      Faol · {formatSubscriptionRemaining(user.subscription_expires_at, nowMs)}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Tugash: {formatDateTimeUz(user.subscription_expires_at)}
                    </p>
                  </>
                ) : (
                  <p className="text-sm font-semibold text-amber-700 mt-0.5">
                    {user.subscription_expires_at ? 'Muddati tugagan' : 'Faollashtirilmagan'}
                  </p>
                )}
              </div>
              {user.role !== 'admin' && onOpenSubscription && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSubscription();
                  }}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#173B6B] inline-flex items-center gap-1.5 shrink-0"
                >
                  <Ticket className="w-3.5 h-3.5" />
                  <span>Promokod</span>
                </button>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs text-slate-500">Mehmon rejimi</p>
                <p className="text-sm font-semibold text-slate-900 mt-0.5 tabular-nums">
                  {guestTrialRemaining !== null && guestTrialRemaining > 0
                    ? `${guestTrialRemaining} ta bepul skanerlash qoldi`
                    : 'Sinov skanerlari tugagan'}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  20 ta varaq skanerlash va 1 ta test (20 ta varaq) Rasch bepul. Cheksiz ochish uchun login, parol va promokod kiriting
                </p>
              </div>
              {onOpenSubscription && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSubscription();
                  }}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#173B6B] inline-flex items-center gap-1.5 shrink-0"
                >
                  <Ticket className="w-3.5 h-3.5" />
                  <span>Faollashtirish</span>
                </button>
              )}
            </div>
          )}

          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 p-2 rounded-xl bg-slate-100 text-slate-700">
                <ImageIcon className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Varaq rasmlarini saqlash
                </p>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Yoqilgan bo‘lsa, har bir o‘quvchining skanerlangan varaq rasmi natija bilan birga telefon xotirasida saqlanadi.
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.save_scanned_images}
              onClick={() => onToggleSaveImages(!settings.save_scanned_images)}
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F294A] ${
                settings.save_scanned_images ? 'bg-[#0F294A]' : 'bg-slate-300'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm transition-transform ${
                  settings.save_scanned_images ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Learning Center Branding (Admin-approved) */}
          {brandingAllowed ? (
            <div className="rounded-xl border border-[#0F294A]/20 bg-[#0F294A]/5 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-[#0F294A]" />
                  <p className="text-sm font-semibold text-slate-900">
                    Markaz logosi va brendi
                  </p>
                </div>
                <span className="px-2 py-0.5 rounded-md bg-[#0F294A]/10 text-[#0F294A] text-[11px] font-semibold">
                  Ruxsat berilgan
                </span>
              </div>

              <div className="flex items-center gap-3">
                <div className="w-16 h-16 rounded-xl border border-slate-200 bg-white flex items-center justify-center overflow-hidden shrink-0">
                  {centerLogo ? (
                    <img
                      src={centerLogo}
                      alt="Markaz logosi"
                      className="w-full h-full object-contain p-1"
                    />
                  ) : (
                    <Building2 className="w-6 h-6 text-slate-300" />
                  )}
                </div>
                <div className="flex-1 min-w-0 space-y-1.5">
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleLogoFileChange}
                    className="hidden"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => logoInputRef.current?.click()}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 inline-flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{centerLogo ? 'Logoni almashtirish' : 'Logo yuklash'}</span>
                    </button>
                    {centerLogo && (
                      <button
                        type="button"
                        onClick={() => {
                          setCenterLogo(null);
                          setBrandingStatus(null);
                        }}
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white text-xs font-semibold text-rose-600 hover:bg-rose-50 inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>O‘chirish</span>
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    PNG (shaffof fon) yoki JPG. Titul varaq va PDF hisobotlarda chiqadi.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    O‘quv markazi nomi
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={centerName}
                    onChange={(e) => {
                      setCenterName(e.target.value);
                      setBrandingStatus(null);
                    }}
                    placeholder="Masalan: Alpha Academy"
                    className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm text-slate-900 focus:outline-none focus:border-[#0F294A]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Telefon / Telegram (ixtiyoriy)
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={centerPhone}
                    onChange={(e) => {
                      setCenterPhone(e.target.value);
                      setBrandingStatus(null);
                    }}
                    placeholder="+998 90 123 45 67"
                    className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm text-slate-900 focus:outline-none focus:border-[#0F294A]"
                  />
                </div>
              </div>

              {onUpdateBranding && (
                <button
                  type="button"
                  disabled={brandingBusy || !isBrandingDirty}
                  onClick={handleSaveBranding}
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#173B6B] disabled:opacity-45 transition-colors"
                >
                  {brandingBusy ? 'Saqlanmoqda...' : 'Markaz brendini saqlash'}
                </button>
              )}

              {brandingStatus && (
                <div
                  className={`rounded-lg px-3 py-2 text-xs font-medium flex items-center gap-2 ${
                    brandingStatus.type === 'ok'
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-rose-50 text-rose-800 border border-rose-200'
                  }`}
                >
                  {brandingStatus.type === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                  )}
                  <span>{brandingStatus.text}</span>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex items-start gap-3">
              <div className="mt-0.5 p-2 rounded-xl bg-slate-200/70 text-slate-600 shrink-0">
                <Lock className="w-4 h-4" />
              </div>
              <div className="space-y-1.5">
                <p className="text-sm font-semibold text-slate-900">
                  Markaz logosi va brendi
                </p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Admin ruxsat berganda titul javob varaqalari hamda PDF hisobotlarga o‘z o‘quv markazingiz logotipi va nomini qo‘sha olasiz.
                </p>
                {tgUrl && (
                  <a
                    href={tgUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F294A] hover:text-[#173B6B]"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Admin bilan Telegramda bog‘lanish ({telegramContact})</span>
                  </a>
                )}
              </div>
            </div>
          )}

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <HardDrive className="w-4 h-4 text-emerald-600" />
                <span>Telefon xotirasi (Oflayn baza)</span>
              </div>
              <span
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                  isOnline
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {isOnline ? 'Onlayn' : 'Oflayn'}
              </span>
            </div>

            {storageStats && (
              <div className="grid grid-cols-4 gap-2 rounded-lg bg-white border border-slate-200 p-2.5 text-center">
                <div>
                  <p className="text-[11px] text-slate-500">Testlar</p>
                  <p className="text-sm font-bold font-mono tabular-nums text-slate-900">
                    {storageStats.testCount}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500">Sinflar</p>
                  <p className="text-sm font-bold font-mono tabular-nums text-slate-900">
                    {storageStats.classCount}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500">Natijalar</p>
                  <p className="text-sm font-bold font-mono tabular-nums text-slate-900">
                    {storageStats.resultCount}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500">Navbatda</p>
                  <p className="text-sm font-bold font-mono tabular-nums text-slate-900">
                    {storageStats.pendingCount}
                  </p>
                </div>
              </div>
            )}

            <p className="text-xs text-slate-600 leading-relaxed">
              Testlar, javoblar va tekshirilgan natijalar internetsiz ham telefoningiz xotirasida to‘liq saqlanadi. Internet ulanganda o‘zgarishlar avtomatik sinxronlanadi.
            </p>

            {onSyncNow && isOnline && (storageStats?.pendingCount ?? 0) > 0 && (
              <button
                type="button"
                disabled={backupBusy || syncing}
                onClick={handleManualSync}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#173B6B] disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>Bulut bilan hozir sinxronlash ({storageStats?.pendingCount})</span>
              </button>
            )}

            {(onExportBackup || onImportBackup) && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                {onExportBackup && (
                  <button
                    type="button"
                    disabled={backupBusy}
                    onClick={handleExport}
                    className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-100 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Zaxira yuklash</span>
                  </button>
                )}
                {onImportBackup && (
                  <>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".json,application/json"
                      onChange={handleFileChange}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={backupBusy}
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-100 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Fayldan tiklash</span>
                    </button>
                  </>
                )}
              </div>
            )}
            {backupStatus && (
              <div
                className={`rounded-lg px-3 py-2 text-xs font-medium flex items-center gap-2 ${
                  backupStatus.type === 'ok'
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : 'bg-rose-50 text-rose-800 border border-rose-200'
                }`}
              >
                {backupStatus.type === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                )}
                <span>{backupStatus.text}</span>
              </div>
            )}
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 mb-1.5">
              <Camera className="w-4 h-4 text-[#0F294A]" />
              <span>Aniq skanerlash bo‘yicha tavsiyalar</span>
            </div>
            <ul className="text-xs text-slate-600 space-y-1.5 leading-relaxed">
              <li>1. Varaqni tekis stol ustiga qo‘ying va yorug‘lik yetarli ekaniga ishonch hosil qiling.</li>
              <li>2. Varaqning to‘rtala burchagi kamera ramkasi ichida to‘liq ko‘rinishi kerak.</li>
              <li>3. Doirachalarni qora yoki ko‘k ruchka bilan to‘liq bo‘yang.</li>
            </ul>
          </div>

          <PWAInstallButton variant="card" />
        </div>

        <div className="px-5 py-4 border-t border-slate-100 bg-slate-50 shrink-0">
          <button
            type="button"
            disabled={brandingBusy}
            onClick={handleSaveAndClose}
            className="w-full min-h-[44px] rounded-xl bg-[#0F294A] text-white text-sm font-semibold hover:bg-[#173B6B] disabled:opacity-50 transition-colors"
          >
            Saqlash va yopish
          </button>
        </div>
      </div>
    </div>
  );
}
