import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  X,
  UserPlus,
  Users,
  Shield,
  Ban,
  CheckCircle2,
  KeyRound,
  Trash2,
  Copy,
  Check,
  RefreshCw,
  Eye,
  EyeOff,
  Loader2,
  AlertCircle,
  Ticket,
  Send,
  Clock,
  Building2,
  Film,
} from 'lucide-react';
import type { PromoCodeItem, PromoDuration, PublicUser } from '../types.ts';
import { authFetch } from '../authStore.ts';
import { AdminPromoVideoStudio } from './AdminPromoVideoStudio.tsx';
import {
  formatDateTimeUz,
  formatSubscriptionRemaining,
  isClientSubscriptionActive,
} from '../utils.ts';

interface AdminUsersModalProps {
  isOpen: boolean;
  currentUser: PublicUser;
  telegramContact: string;
  onTelegramContactUpdated: (nextContact: string) => void;
  onAdminCredentialsUpdated?: (
    token: string,
    updatedUser: PublicUser,
    previousCode: string
  ) => void | Promise<void>;
  onClose: () => void;
}

function generateStrongPassword(length = 8): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const arr = new Uint32Array(length);
  crypto.getRandomValues(arr);
  return Array.from(arr, (v) => chars[v % chars.length]).join('');
}

export function AdminUsersModal({
  isOpen,
  currentUser,
  telegramContact,
  onTelegramContactUpdated,
  onAdminCredentialsUpdated,
  onClose,
}: AdminUsersModalProps) {
  const [activeTab, setActiveTab] = useState<'users' | 'promos' | 'video'>('users');

  const [users, setUsers] = useState<PublicUser[]>([]);
  const [envPasscodeConfigured, setEnvPasscodeConfigured] = useState(false);
  const [hasDatabase, setHasDatabase] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Admin own login & password change state
  const [adminCredsOpen, setAdminCredsOpen] = useState(false);
  const [adminCodeInput, setAdminCodeInput] = useState(currentUser.code);
  const [adminNameInput, setAdminNameInput] = useState(currentUser.full_name);
  const [adminCurrentPassword, setAdminCurrentPassword] = useState('');
  const [adminNewPassword, setAdminNewPassword] = useState('');
  const [adminConfirmPassword, setAdminConfirmPassword] = useState('');
  const [showAdminCurrentPass, setShowAdminCurrentPass] = useState(false);
  const [showAdminNewPass, setShowAdminNewPass] = useState(false);
  const [savingAdminCreds, setSavingAdminCreds] = useState(false);
  const [adminCredsSuccess, setAdminCredsSuccess] = useState<string | null>(null);

  // Create form state
  const [code, setCode] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [brandingEnabled, setBrandingEnabled] = useState(false);
  const [showPass, setShowPass] = useState(true);
  const [creating, setCreating] = useState(false);

  // Recently issued credentials banner for one-click copy
  const [issuedCreds, setIssuedCreds] = useState<{
    fullName: string;
    code: string;
    password: string;
  } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Inline password/login reset & delete confirm state
  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [resetCodeVal, setResetCodeVal] = useState('');
  const [resetPasswordVal, setResetPasswordVal] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  // Promo codes & Telegram contact state
  const [promos, setPromos] = useState<PromoCodeItem[]>([]);
  const [promosLoading, setPromosLoading] = useState(false);
  const [promoDuration, setPromoDuration] = useState<PromoDuration>('1_month');
  const [promoBatchCount, setPromoBatchCount] = useState<number>(1);
  const [creatingPromo, setCreatingPromo] = useState(false);
  const [newlyGeneratedPromos, setNewlyGeneratedPromos] = useState<PromoCodeItem[]>([]);
  const [promoFilter, setPromoFilter] = useState<'all' | 'unused' | 'used'>('all');
  const [busyPromoId, setBusyPromoId] = useState<string | null>(null);

  const [tgInput, setTgInput] = useState(telegramContact);
  const [savingTg, setSavingTg] = useState(false);
  const [tgSavedOk, setTgSavedOk] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/admin/users');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Foydalanuvchilarni yuklab bo‘lmadi.');
      setUsers(data.users ?? []);
      setEnvPasscodeConfigured(Boolean(data.envPasscodeConfigured));
      if (typeof data.hasDatabase === 'boolean') {
        setHasDatabase(data.hasDatabase);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadPromos = useCallback(async () => {
    setPromosLoading(true);
    try {
      const res = await authFetch('/api/admin/promos');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Promokodlarni yuklab bo‘lmadi.');
      setPromos(data.promos ?? []);
      if (typeof data.telegramContact === 'string') {
        setTgInput(data.telegramContact);
        onTelegramContactUpdated(data.telegramContact);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Promokodlarni yuklashda xatolik.');
    } finally {
      setPromosLoading(false);
    }
  }, [onTelegramContactUpdated]);

  useEffect(() => {
    if (isOpen) {
      setTgInput(telegramContact);
      setTgSavedOk(false);
      setAdminCodeInput(currentUser.code);
      setAdminNameInput(currentUser.full_name);
      setAdminCurrentPassword('');
      setAdminNewPassword('');
      setAdminConfirmPassword('');
      setAdminCredsSuccess(null);
      loadUsers();
      loadPromos();
      setError(null);
    }
  }, [isOpen, currentUser.code, currentUser.full_name, telegramContact, loadUsers, loadPromos]);

  if (!isOpen) return null;

  const handleSaveAdminCredentials = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setAdminCredsSuccess(null);

    const cleanCode = adminCodeInput.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (cleanCode.length < 2 || cleanCode.length > 24) {
      setError('Admin login kodi 2–24 ta harf yoki raqamdan iborat bo‘lsin.');
      return;
    }
    if (!adminCurrentPassword) {
      setError('Tasdiqlash uchun joriy parolingizni kiriting.');
      return;
    }
    if (adminNewPassword.length > 0 && adminNewPassword.length < 6) {
      setError('Yangi parol kamida 6 ta belgidan iborat bo‘lishi kerak.');
      return;
    }
    if (adminNewPassword !== adminConfirmPassword) {
      setError('Yangi parol va tasdiqlash paroli mos kelmadi.');
      return;
    }

    setSavingAdminCreds(true);
    try {
      const previousCode = currentUser.code;
      const res = await authFetch('/api/admin/credentials', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          current_password: adminCurrentPassword,
          new_code: cleanCode,
          new_password: adminNewPassword,
          full_name: adminNameInput.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Admin ma’lumotlarini yangilab bo‘lmadi.');

      const updatedUser = data.user as PublicUser;
      const nextToken = data.token as string;
      if (typeof data.envPasscodeConfigured === 'boolean') {
        setEnvPasscodeConfigured(data.envPasscodeConfigured);
      }
      if (typeof data.hasDatabase === 'boolean') {
        setHasDatabase(data.hasDatabase);
      }
      await onAdminCredentialsUpdated?.(nextToken, updatedUser, previousCode);

      setIssuedCreds({
        fullName: updatedUser.full_name,
        code: updatedUser.code,
        password: adminNewPassword || adminCurrentPassword,
      });
      setAdminCurrentPassword('');
      setAdminNewPassword('');
      setAdminConfirmPassword('');
      setAdminCredsSuccess(
        `Saqlandi! Yangi login: ${updatedUser.code}${adminNewPassword ? ' va yangi parol o‘rnatildi' : ''}.`
      );
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin ma’lumotlarini saqlashda xatolik.');
    } finally {
      setSavingAdminCreds(false);
    }
  };

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanCode = code.trim().toUpperCase();
    if (cleanCode.length < 2) {
      setError('Kirish kodi kamida 2 ta harf/raqamdan iborat bo‘lsin.');
      return;
    }
    if (fullName.trim().length < 2) {
      setError('Foydalanuvchi ism-familiyasini kiriting.');
      return;
    }
    if (password.length < 6) {
      setError('Parol kamida 6 ta belgidan iborat bo‘lishi kerak.');
      return;
    }

    setCreating(true);
    try {
      const res = await authFetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: cleanCode,
          full_name: fullName.trim(),
          password,
          branding_enabled: brandingEnabled,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Foydalanuvchi yaratib bo‘lmadi.');

      setIssuedCreds({
        fullName: fullName.trim(),
        code: cleanCode,
        password,
      });
      setCode('');
      setFullName('');
      setPassword('');
      setBrandingEnabled(false);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Yaratishda xatolik.');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleBranding = async (user: PublicUser) => {
    setBusyUserId(user.id);
    setError(null);
    try {
      const res = await authFetch(`/api/admin/users/${user.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branding_enabled: !user.branding_enabled }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Logo ruxsatini o‘zgartirib bo‘lmadi.');
      setUsers((prev) => prev.map((u) => (u.id === user.id ? (data.user as PublicUser) : u)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleToggleActive = async (user: PublicUser) => {
    setBusyUserId(user.id);
    setError(null);
    try {
      const res = await authFetch(`/api/admin/users/${user.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: !user.active }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Holatni o‘zgartirib bo‘lmadi.');
      setUsers((prev) => prev.map((u) => (u.id === user.id ? (data.user as PublicUser) : u)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleSaveResetPassword = async (user: PublicUser) => {
    const cleanNextCode = resetCodeVal.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (cleanNextCode.length < 2 || cleanNextCode.length > 24) {
      setError('Kirish kodi 2–24 ta harf yoki raqamdan iborat bo‘lsin.');
      return;
    }
    if (resetPasswordVal.length > 0 && resetPasswordVal.length < 6) {
      setError('Yangi parol kamida 6 ta belgidan iborat bo‘lsin.');
      return;
    }
    if (!resetPasswordVal && cleanNextCode === user.code) {
      setError('Yangi login kodi yoki yangi parolni kiriting.');
      return;
    }
    setBusyUserId(user.id);
    setError(null);
    try {
      const payload: { code?: string; password?: string } = {};
      if (cleanNextCode !== user.code) payload.code = cleanNextCode;
      if (resetPasswordVal.length > 0) payload.password = resetPasswordVal;

      const res = await authFetch(`/api/admin/users/${user.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ma’lumotlarni yangilab bo‘lmadi.');

      const updated = data.user as PublicUser;
      setUsers((prev) => prev.map((u) => (u.id === user.id ? updated : u)));
      if (resetPasswordVal) {
        setIssuedCreds({
          fullName: updated.full_name,
          code: updated.code,
          password: resetPasswordVal,
        });
      }
      setResetUserId(null);
      setResetCodeVal('');
      setResetPasswordVal('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleDeleteUser = async (userId: string) => {
    setBusyUserId(userId);
    setError(null);
    try {
      const res = await authFetch(`/api/admin/users/${userId}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'O‘chirib bo‘lmadi.');
      setUsers((prev) => prev.filter((u) => u.id !== userId));
      setConfirmDeleteId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleCopyCredentials = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // clipboard blocked fallback ignored
    }
  };

  const handleSaveTelegramContact = async (e: FormEvent) => {
    e.preventDefault();
    setSavingTg(true);
    setTgSavedOk(false);
    setError(null);
    try {
      const res = await authFetch('/api/admin/subscription-contact', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ telegramContact: tgInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Saqlab bo‘lmadi.');
      const next = (data.telegramContact as string) || '';
      setTgInput(next);
      onTelegramContactUpdated(next);
      setTgSavedOk(true);
      setTimeout(() => setTgSavedOk(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Telegram manzilini saqlashda xatolik.');
    } finally {
      setSavingTg(false);
    }
  };

  const handleGeneratePromos = async () => {
    setCreatingPromo(true);
    setError(null);
    try {
      const res = await authFetch('/api/admin/promos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          duration: promoDuration,
          count: promoBatchCount,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Promokod yaratib bo‘lmadi.');
      const created = (data.promos ?? []) as PromoCodeItem[];
      setNewlyGeneratedPromos(created);
      await loadPromos();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Promokod yaratishda xatolik.');
    } finally {
      setCreatingPromo(false);
    }
  };

  const handleDeletePromo = async (promoId: string) => {
    setBusyPromoId(promoId);
    setError(null);
    try {
      const res = await authFetch(`/api/admin/promos/${promoId}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Promokodni o‘chirib bo‘lmadi.');
      setPromos((prev) => prev.filter((p) => p.id !== promoId));
      setNewlyGeneratedPromos((prev) => prev.filter((p) => p.id !== promoId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik.');
    } finally {
      setBusyPromoId(null);
    }
  };

  const unusedPromosCount = promos.filter((p) => !p.redeemed_at).length;
  const filteredPromos = promos.filter((p) => {
    if (promoFilter === 'unused') return !p.redeemed_at;
    if (promoFilter === 'used') return Boolean(p.redeemed_at);
    return true;
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-users-title"
      onClick={onClose}
    >
      <div
        className={`w-full ${
          activeTab === 'video' ? 'sm:max-w-4xl' : 'sm:max-w-2xl'
        } max-h-[92vh] bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden transition-all`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#0F294A] text-white flex items-center justify-center">
              {activeTab === 'promos' ? (
                <Ticket className="w-5 h-5" />
              ) : activeTab === 'video' ? (
                <Film className="w-5 h-5" />
              ) : (
                <Users className="w-5 h-5" />
              )}
            </div>
            <div>
              <h2 id="admin-users-title" className="text-lg font-semibold text-slate-900 font-display">
                Admin boshqaruvi
              </h2>
              <p className="text-xs text-slate-500">
                {activeTab === 'video'
                  ? 'Faqat admin uchun maxsus 9:16 TestScan promo video studiyasi'
                  : 'Foydalanuvchilar, Telegram to‘lov aloqasi va bir martalik promokodlar'}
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

        {/* Segmented Tab Switcher */}
        <div className="px-5 pt-3 pb-2 border-b border-slate-100 bg-slate-50/70 shrink-0 overflow-x-auto">
          <div className="inline-flex rounded-xl bg-slate-200/70 p-1 gap-1 min-w-full sm:min-w-0">
            <button
              type="button"
              onClick={() => setActiveTab('users')}
              className={`flex-1 sm:flex-none min-h-[38px] px-3.5 rounded-lg text-xs font-semibold transition-all inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${
                activeTab === 'users'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5 shrink-0" />
              <span>Foydalanuvchilar ({users.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('promos')}
              className={`flex-1 sm:flex-none min-h-[38px] px-3.5 rounded-lg text-xs font-semibold transition-all inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${
                activeTab === 'promos'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Ticket className="w-3.5 h-3.5 shrink-0" />
              <span>Promokodlar ({unusedPromosCount} bo‘sh)</span>
            </button>
            {currentUser.role === 'admin' && (
              <button
                type="button"
                onClick={() => setActiveTab('video')}
                className={`flex-1 sm:flex-none min-h-[38px] px-3.5 rounded-lg text-xs font-semibold transition-all inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  activeTab === 'video'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Film className="w-3.5 h-3.5 shrink-0 text-[#FA234C]" />
                <span>Promo video</span>
              </button>
            )}
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5">
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {activeTab === 'users' && (
            <>
              {/* Admin Self-Service Login & Password Card */}
              <div className="rounded-2xl border border-[#0F294A]/20 bg-[#0F294A]/[0.03] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setAdminCredsOpen((prev) => !prev)}
                  className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#0F294A]/[0.04] transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-[#0F294A] text-white flex items-center justify-center shrink-0">
                      <KeyRound className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900">
                        Admin login va parolini o‘zgartirish
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        Hozirgi login: <strong className="font-mono text-slate-800">{currentUser.code}</strong>
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-[#0F294A] shrink-0 px-2.5 py-1 rounded-lg bg-white border border-slate-200">
                    {adminCredsOpen ? 'Yopish' : 'O‘zgartirish'}
                  </span>
                </button>

                {adminCredsOpen && (
                  <form
                    onSubmit={handleSaveAdminCredentials}
                    className="px-4 pb-4 pt-2 border-t border-slate-200/80 space-y-3 bg-white/70"
                  >
                    {(!hasDatabase || envPasscodeConfigured) && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 leading-relaxed">
                        {!hasDatabase && (
                          <p>
                            Serverda PostgreSQL (<code>DATABASE_URL</code>) ulanmagan: Render qayta
                            yuklanganda disk tozalanishi mumkin. Doimiy saqlash uchun Render Environment
                            bo‘limiga <code>DATABASE_URL</code> yoki <code>ADMIN_CODE</code> /{' '}
                            <code>ADMIN_PASSCODE</code> kiriting.
                          </p>
                        )}
                        {envPasscodeConfigured && (
                          <p className={!hasDatabase ? 'mt-1' : ''}>
                            Server muhitida <code>ADMIN_PASSCODE</code> yoqilgan: bu yerdagi yangi login
                            va parol darhol ishlaydi, lekin Render Environment‘dagi{' '}
                            <code>ADMIN_PASSCODE</code> ham zaxira sifatida faol qoladi.
                          </p>
                        )}
                      </div>
                    )}

                    {adminCredsSuccess && (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                        {adminCredsSuccess}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          Yangi admin login kodi
                        </label>
                        <input
                          type="text"
                          value={adminCodeInput}
                          onChange={(e) =>
                            setAdminCodeInput(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))
                          }
                          placeholder="ADMIN01"
                          className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 bg-white text-sm font-mono uppercase text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]/25 focus:border-[#0F294A]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          Admin ism-familiyasi
                        </label>
                        <input
                          type="text"
                          value={adminNameInput}
                          onChange={(e) => setAdminNameInput(e.target.value)}
                          placeholder="Bosh Admin"
                          className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]/25 focus:border-[#0F294A]"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Joriy parol (tasdiqlash uchun majburiy)
                      </label>
                      <div className="relative">
                        <input
                          type={showAdminCurrentPass ? 'text' : 'password'}
                          autoComplete="current-password"
                          value={adminCurrentPassword}
                          onChange={(e) => setAdminCurrentPassword(e.target.value)}
                          placeholder="Hozirgi admin parolingiz"
                          className="w-full min-h-[42px] pl-3 pr-10 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]/25 focus:border-[#0F294A]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowAdminCurrentPass((p) => !p)}
                          className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700"
                          aria-label="Parolni ko‘rsatish"
                        >
                          {showAdminCurrentPass ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          Yangi parol (ixtiyoriy, kamida 6 belgi)
                        </label>
                        <div className="relative">
                          <input
                            type={showAdminNewPass ? 'text' : 'password'}
                            autoComplete="new-password"
                            value={adminNewPassword}
                            onChange={(e) => setAdminNewPassword(e.target.value)}
                            placeholder="O‘zgartirmasangiz bo‘sh qoldiring"
                            className="w-full min-h-[42px] pl-3 pr-10 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]/25 focus:border-[#0F294A]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowAdminNewPass((p) => !p)}
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700"
                            aria-label="Parolni ko‘rsatish"
                          >
                            {showAdminNewPass ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          Yangi parolni tasdiqlang
                        </label>
                        <input
                          type={showAdminNewPass ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={adminConfirmPassword}
                          onChange={(e) => setAdminConfirmPassword(e.target.value)}
                          placeholder="Yangi parolni qayta tering"
                          className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]/25 focus:border-[#0F294A]"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={savingAdminCreds}
                      className="w-full min-h-[42px] rounded-xl bg-[#0F294A] text-white text-xs sm:text-sm font-semibold hover:bg-[#173B6B] disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
                    >
                      {savingAdminCreds && <Loader2 className="w-4 h-4 animate-spin" />}
                      <span>Admin login va parolini saqlash</span>
                    </button>
                  </form>
                )}
              </div>

          {issuedCreds && (
            <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-emerald-900">
                  Tayyor kirish ma’lumotlari ({issuedCreds.fullName})
                </p>
                <button
                  type="button"
                  onClick={() =>
                    handleCopyCredentials(
                      `TestScan kirish ma’lumotlari\nKod: ${issuedCreds.code}\nParol: ${issuedCreds.password}`,
                      'issued'
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition-colors"
                >
                  {copiedId === 'issued' ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Nusxalandi</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Nusxalash</span>
                    </>
                  )}
                </button>
              </div>
              <p className="text-xs font-mono text-emerald-950 bg-white/80 rounded-lg px-3 py-2 border border-emerald-200">
                Kod: <strong>{issuedCreds.code}</strong> &nbsp;|&nbsp; Parol:{' '}
                <strong>{issuedCreds.password}</strong>
              </p>
            </div>
          )}

          {/* Create New User Form */}
          <form
            onSubmit={handleCreateUser}
            className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3"
          >
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#0F294A]" />
              <span>Yangi foydalanuvchi yaratish</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Kirish kodi (masalan: USTOZ01)
                </label>
                <input
                  type="text"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))}
                  placeholder="USTOZ01"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 bg-white text-sm font-mono uppercase text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]/25 focus:border-[#0F294A]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Ism-familiya
                </label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Ism familiya"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]/25 focus:border-[#0F294A]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Parol (kamida 6 belgi)
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <input
                    type={showPass ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Parol kiriting yoki yarating"
                    className="w-full min-h-[42px] pl-3 pr-10 rounded-xl border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]/25 focus:border-[#0F294A]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((p) => !p)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700"
                    aria-label="Parolni ko‘rsatish"
                  >
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setPassword(generateStrongPassword(8))}
                  className="min-h-[42px] px-3 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1.5 shrink-0"
                  title="Avtomatik parol yaratish"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Avto parol</span>
                </button>
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 cursor-pointer select-none pt-0.5">
              <input
                type="checkbox"
                checked={brandingEnabled}
                onChange={(e) => setBrandingEnabled(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-[#0F294A] focus:ring-[#0F294A]"
              />
              <span>Markaz logosi va brendini qo‘yishga ruxsat berish</span>
            </label>

            <button
              type="submit"
              disabled={creating}
              className="w-full min-h-[44px] rounded-xl bg-[#0F294A] text-white text-sm font-semibold hover:bg-[#173B6B] disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
            >
              {creating && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Foydalanuvchi qo‘shish</span>
            </button>
          </form>

          {/* Existing Users List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Ro‘yxatdagi hisoblar ({users.length})
              </h3>
              <button
                type="button"
                onClick={loadUsers}
                className="text-xs font-medium text-[#0F294A] hover:text-[#173B6B] inline-flex items-center gap-1"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Yangilash</span>
              </button>
            </div>

            {loading && users.length === 0 ? (
              <div className="rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-500">
                Yuklanmoqda...
              </div>
            ) : users.length === 0 ? (
              <div className="rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-500">
                Hozircha foydalanuvchilar yo‘q. Yuqoridagi forma orqali qo‘shing.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 overflow-hidden">
                {users.map((u) => {
                  const isSelf = u.id === currentUser.id;
                  const isBusy = busyUserId === u.id;
                  const subActive = isClientSubscriptionActive(u);
                  return (
                    <div key={u.id} className="p-3.5 bg-white space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-semibold text-slate-900 truncate">
                              {u.full_name}
                            </p>
                            {u.role === 'admin' && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F294A] bg-[#0F294A]/10 px-2 py-0.5 rounded-md">
                                <Shield className="w-3 h-3" />
                                Admin
                              </span>
                            )}
                            {u.role !== 'admin' && (
                              <span
                                className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                                  subActive
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : u.subscription_expires_at
                                    ? 'bg-amber-50 text-amber-800'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                <Clock className="w-3 h-3" />
                                {subActive
                                  ? `Faol · ${formatSubscriptionRemaining(u.subscription_expires_at)}`
                                  : u.subscription_expires_at
                                  ? 'Obuna tugagan'
                                  : 'Promokod kutilmoqda'}
                              </span>
                            )}
                            {u.role !== 'admin' && u.branding_enabled && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F294A] bg-[#0F294A]/10 px-2 py-0.5 rounded-md">
                                <Building2 className="w-3 h-3" />
                                Logo ruxsati
                              </span>
                            )}
                            {!u.active && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-md">
                                <Ban className="w-3 h-3" />
                                Bloklangan
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-mono text-slate-600 mt-0.5">
                            Kod: <strong>{u.code}</strong>
                            {u.subscription_expires_at && u.role !== 'admin' && (
                              <span className="font-sans text-slate-500">
                                {' '}
                                · Obuna: {formatDateTimeUz(u.subscription_expires_at)} gacha
                              </span>
                            )}
                            {u.last_login_at && (
                              <span className="font-sans text-slate-400">
                                {' '}
                                · Oxirgi kirish:{' '}
                                {new Date(u.last_login_at).toLocaleDateString('uz-UZ')}
                              </span>
                            )}
                          </p>
                        </div>

                        {!isSelf && u.role !== 'admin' && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleToggleBranding(u)}
                                className={`p-2 rounded-lg transition-colors ${
                                  u.branding_enabled
                                    ? 'text-[#0F294A] bg-[#0F294A]/10 hover:bg-[#0F294A]/15'
                                    : 'text-slate-400 hover:text-[#0F294A] hover:bg-[#0F294A]/10'
                                }`}
                                title={
                                  u.branding_enabled
                                    ? 'Markaz logosi ruxsatini olib tashlash'
                                    : 'Markaz logosiga ruxsat berish'
                                }
                              >
                                <Building2 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  if (resetUserId === u.id) {
                                    setResetUserId(null);
                                  } else {
                                    setResetUserId(u.id);
                                    setResetCodeVal(u.code);
                                    setResetPasswordVal('');
                                  }
                                }}
                                className="p-2 rounded-lg text-slate-500 hover:text-[#0F294A] hover:bg-[#0F294A]/10 transition-colors"
                              title="Login yoki parolni yangilash"
                            >
                              <KeyRound className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleToggleActive(u)}
                              className={`p-2 rounded-lg transition-colors ${
                                u.active
                                  ? 'text-slate-500 hover:text-amber-600 hover:bg-amber-50'
                                  : 'text-emerald-600 hover:bg-emerald-50'
                              }`}
                              title={u.active ? 'Bloklash' : 'Faollashtirish'}
                            >
                              {u.active ? (
                                <Ban className="w-4 h-4" />
                              ) : (
                                <CheckCircle2 className="w-4 h-4" />
                              )}
                            </button>
                            {confirmDeleteId === u.id ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleDeleteUser(u.id)}
                                  className="px-2 py-1 rounded-md bg-rose-600 text-white text-xs font-semibold"
                                >
                                  O‘chirish
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-1 rounded-md border border-slate-200 text-xs text-slate-600"
                                >
                                  Bekor
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmDeleteId(u.id)}
                                className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                                title="Foydalanuvchini o‘chirish"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {resetUserId === u.id && (
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                          <input
                            type="text"
                            value={resetCodeVal}
                            onChange={(e) =>
                              setResetCodeVal(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))
                            }
                            placeholder="Login kodi"
                            className="w-32 min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs font-mono uppercase"
                          />
                          <input
                            type="text"
                            value={resetPasswordVal}
                            onChange={(e) => setResetPasswordVal(e.target.value)}
                            placeholder="Yangi parol (ixtiyoriy, >=6 belgi)"
                            className="flex-1 min-w-[160px] min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs font-mono"
                          />
                          <button
                            type="button"
                            onClick={() => setResetPasswordVal(generateStrongPassword(8))}
                            className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
                            title="Tasodifiy parol yaratish"
                          >
                            Avto
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleSaveResetPassword(u)}
                            className="min-h-[38px] px-3 rounded-lg bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#173B6B]"
                          >
                            Saqlash
                          </button>
                          <button
                            type="button"
                            onClick={() => setResetUserId(null)}
                            className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 text-xs text-slate-600"
                          >
                            Bekor
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
            </>
          )}

          {activeTab === 'promos' && (
            <div className="space-y-5">
              {/* Telegram Payment Contact Setting */}
              <form
                onSubmit={handleSaveTelegramContact}
                className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-2.5"
              >
                <div className="flex items-center gap-2">
                  <Send className="w-4 h-4 text-[#0F294A]" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    To‘lov uchun Telegram manzilingiz
                  </h3>
                </div>
                <p className="text-xs text-slate-600">
                  Foydalanuvchilar to‘lov qilib promokod olish uchun sizga aynan shu Telegram orqali yozishadi.
                </p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={tgInput}
                    onChange={(e) => setTgInput(e.target.value)}
                    placeholder="Masalan: @admin_username"
                    className="flex-1 min-h-[42px] px-3 rounded-xl border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]/25 focus:border-[#0F294A]"
                  />
                  <button
                    type="submit"
                    disabled={savingTg}
                    className="min-h-[42px] px-4 rounded-xl bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#173B6B] disabled:opacity-50 shrink-0"
                  >
                    {savingTg ? 'Saqlanmoqda...' : tgSavedOk ? 'Saqlandi ✓' : 'Saqlash'}
                  </button>
                </div>
              </form>

              {/* Newly Generated Promo Codes Banner */}
              {newlyGeneratedPromos.length > 0 && (
                <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-emerald-950">
                      Yangi bir martalik{' '}
                      {newlyGeneratedPromos[0].duration === '1_year' ? '1 yillik' : '1 oylik'} promokod (
                      {newlyGeneratedPromos.length} ta)
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        const durText =
                          newlyGeneratedPromos[0].duration === '1_year' ? '1 yillik' : '1 oylik';
                        const lines = newlyGeneratedPromos.map((p) => p.code).join('\n');
                        handleCopyCredentials(
                          `TestScan (${durText} bir martalik promokod):\n${lines}\n\nFaollashtirilgan kundan boshlab ${durText} amal qiladi.`,
                          'promo-batch'
                        );
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
                    >
                      {copiedId === 'promo-batch' ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Nusxalandi</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Telegramga nusxalash</span>
                        </>
                      )}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {newlyGeneratedPromos.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleCopyCredentials(p.code, p.id)}
                        className="px-3 py-1.5 rounded-lg bg-white border border-emerald-200 font-mono text-xs font-bold text-emerald-950 hover:bg-emerald-100/60 inline-flex items-center gap-1.5"
                      >
                        <span>{p.code}</span>
                        {copiedId === p.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5 text-slate-400" />
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Promo Code Generator */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3.5">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Bir martalik promokod yaratish
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Muddat foydalanuvchi kodni faollashtirgan paytdan boshlab hisoblanadi va tugashi bilan avtomatik to‘xtaydi.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setPromoDuration('1_month')}
                    className={`min-h-[54px] px-3 py-2.5 rounded-xl border text-left transition-all ${
                      promoDuration === '1_month'
                        ? 'border-[#0F294A] bg-[#0F294A]/5 text-[#0F294A] ring-2 ring-[#0F294A]/15'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-white'
                    }`}
                  >
                    <p className="text-sm font-bold">1 Oylik</p>
                    <p className="text-[11px] opacity-80">TS-1M-... · 1 oy amal qiladi</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPromoDuration('1_year')}
                    className={`min-h-[54px] px-3 py-2.5 rounded-xl border text-left transition-all ${
                      promoDuration === '1_year'
                        ? 'border-[#0F294A] bg-[#0F294A]/5 text-[#0F294A] ring-2 ring-[#0F294A]/15'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-white'
                    }`}
                  >
                    <p className="text-sm font-bold">1 Yillik</p>
                    <p className="text-[11px] opacity-80">TS-1Y-... · 1 yil amal qiladi</p>
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-medium text-slate-600 mr-1">Soni:</span>
                    {[1, 3, 5, 10].map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => setPromoBatchCount(cnt)}
                        className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold border transition-colors ${
                          promoBatchCount === cnt
                            ? 'bg-[#0F294A] border-[#0F294A] text-white'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {cnt} ta
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    disabled={creatingPromo}
                    onClick={handleGeneratePromos}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#173B6B] disabled:opacity-50 inline-flex items-center gap-2"
                  >
                    {creatingPromo ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Ticket className="w-4 h-4" />
                    )}
                    <span>Promokod yaratish</span>
                  </button>
                </div>
              </div>

              {/* Promo List */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                    {(
                      [
                        { id: 'all', label: `Hammasi (${promos.length})` },
                        { id: 'unused', label: `Bo‘sh (${unusedPromosCount})` },
                        { id: 'used', label: `Ishlatilgan (${promos.length - unusedPromosCount})` },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setPromoFilter(f.id)}
                        className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                          promoFilter === f.id
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={loadPromos}
                    className="text-xs font-medium text-[#0F294A] hover:text-[#173B6B] inline-flex items-center gap-1"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${promosLoading ? 'animate-spin' : ''}`} />
                    <span>Yangilash</span>
                  </button>
                </div>

                {filteredPromos.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-500">
                    Hozircha promokodlar yo‘q. Yuqoridan 1 oylik yoki 1 yillik kod yarating.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 overflow-hidden">
                    {filteredPromos.map((p) => {
                      const isUsed = Boolean(p.redeemed_at);
                      const isBusy = busyPromoId === p.id;
                      return (
                        <div key={p.id} className="p-3 bg-white flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono text-xs sm:text-sm font-bold text-slate-900">
                                {p.code}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                                  p.duration === '1_year'
                                    ? 'bg-[#0F294A] text-white'
                                    : 'bg-[#0F294A]/10 text-[#0F294A]'
                                }`}
                              >
                                {p.duration === '1_year' ? '1 yillik' : '1 oylik'}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                                  isUsed
                                    ? 'bg-slate-100 text-slate-600'
                                    : 'bg-emerald-50 text-emerald-700'
                                }`}
                              >
                                {isUsed ? 'Ishlatilgan' : 'Ishlatilmagan'}
                              </span>
                            </div>

                            {isUsed ? (
                              <p className="text-[11px] text-slate-600 leading-relaxed">
                                Kim: <strong>{p.redeemed_by_name}</strong> ({p.redeemed_by_code}) ·
                                Faollashdi: {formatDateTimeUz(p.redeemed_at)} · Tugaydi:{' '}
                                <span className="font-mono font-semibold text-slate-800">
                                  {formatDateTimeUz(p.expires_at_after_redeem)}
                                </span>
                              </p>
                            ) : (
                              <p className="text-[11px] text-slate-400">
                                Yaratildi: {formatDateTimeUz(p.created_at)} · Bir martalik
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {!isUsed && (
                              <button
                                type="button"
                                onClick={() => handleCopyCredentials(p.code, p.id)}
                                className="p-2 rounded-lg text-slate-500 hover:text-[#0F294A] hover:bg-[#0F294A]/10 transition-colors"
                                title="Promokodni nusxalash"
                              >
                                {copiedId === p.id ? (
                                  <Check className="w-4 h-4 text-emerald-600" />
                                ) : (
                                  <Copy className="w-4 h-4" />
                                )}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleDeletePromo(p.id)}
                              className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                              title="O‘chirish"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'video' && currentUser.role === 'admin' && <AdminPromoVideoStudio />}
        </div>
      </div>
    </div>
  );
}
