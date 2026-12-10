import { useCallback, useEffect, useRef, useState } from 'react';
import {
  LogOut,
  LogIn,
  Users,
  Shield,
  Ticket,
  Clock,
  Camera,
  ClipboardCheck,
  Printer,
  Settings,
} from 'lucide-react';
import { HomeView, type HomeTab } from './components/HomeView.tsx';
import { CreateTestView } from './components/CreateTestView.tsx';
import { TestDetailView } from './components/TestDetailView.tsx';
import { ScannerCameraView } from './components/ScannerCameraView.tsx';
import { ReviewScanView } from './components/ReviewScanView.tsx';
import { PrintableSheetModal } from './components/PrintableSheetModal.tsx';
import { ResultsPdfModal } from './components/ResultsPdfModal.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { LoginView, type AuthPromptReason } from './components/LoginView.tsx';
import { AdminUsersModal } from './components/AdminUsersModal.tsx';
import { SubscriptionModal } from './components/SubscriptionModal.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { authFetch, setAuthToken, setOnUnauthorized } from './authStore.ts';
import {
  addLocalStudentResult,
  buildLocalExportPayload,
  clearPendingUploads,
  createLocalClass,
  createLocalTest,
  getGuestRaschTestId,
  getGuestTrialUsed,
  getLastSessionUser,
  getLocalClassesFallback,
  getLocalResultImages,
  getLocalSettings,
  getLocalStorageStats,
  getLocalTestDetailFallback,
  getLocalTestsFallback,
  getMissingLocalBackupForServer,
  getPendingMutations,
  importLocalBackupToVault,
  markLocalClassDeleted,
  markLocalResultDeleted,
  markLocalTestDeleted,
  migrateGuestVaultToUser,
  removePendingMutation,
  renameLocalVaultCode,
  requestPersistentPhoneStorage,
  saveLastSessionUser,
  saveLocalClassesSnapshot,
  saveLocalResultImages,
  saveLocalSettings,
  saveLocalTestDetail,
  saveLocalTestsSnapshot,
  setGuestRaschTestId,
  setGuestTrialUsed,
  updateLocalClass,
  updateLocalStudentResult,
  updateLocalTest,
  type LocalStorageStats,
} from './localBackupStore.ts';
import {
  GUEST_TRIAL_LIMIT,
  GUEST_USER_CODE,
  type AnswerValue,
  type AppSettings,
  type AuthStatusResponse,
  type ClassGroup,
  type ClassStudent,
  type OptionLetter,
  type PublicUser,
  type QuestionCount,
  type ScanExtractionResult,
  type StudentResult,
  type TestDetailPayload,
  type TestFormat,
  type TestItem,
  type TestSummary,
} from './types.ts';
import {
  formatSubscriptionRemaining,
  isClientSubscriptionActive,
  isMilliy45Test,
  resolveEffectiveBranding,
} from './utils.ts';

type Screen = 'home' | 'create' | 'detail' | 'camera' | 'review';

interface PendingScan {
  extraction: ScanExtractionResult;
  imageDataUrls: string[];
}

const GUEST_VAULT_USER: PublicUser = {
  id: 'guest',
  code: GUEST_USER_CODE,
  full_name: 'Mehmon',
  role: 'user',
  active: true,
  branding_enabled: false,
  created_at: new Date(0).toISOString(),
  last_login_at: null,
};

function isNetworkUnavailableError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (err instanceof TypeError) return true;
  if (err instanceof Error && /network|fetch|offline|abort|failed/i.test(err.message)) {
    return true;
  }
  return false;
}

export default function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [currentUser, setCurrentUser] = useState<PublicUser | null>(null);

  const [screen, setScreen] = useState<Screen>('home');
  const [homeTab, setHomeTab] = useState<HomeTab>('tests');
  const [tests, setTests] = useState<TestSummary[]>([]);
  const [classes, setClasses] = useState<ClassGroup[]>([]);
  const [createInitialClassId, setCreateInitialClassId] = useState<string | null>(null);
  const [testsLoading, setTestsLoading] = useState(false);
  const [testsError, setTestsError] = useState<string | null>(null);

  const [activeDetail, setActiveDetail] = useState<TestDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [pendingScan, setPendingScan] = useState<PendingScan | null>(null);

  const [settings, setSettings] = useState<AppSettings>({ save_scanned_images: false });
  const [storageStats, setStorageStats] = useState<LocalStorageStats | null>(null);
  const [syncing, setSyncing] = useState(false);

  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showPrintableModal, setShowPrintableModal] = useState(false);
  const [showResultsPdfModal, setShowResultsPdfModal] = useState(false);
  const [showAdminUsersModal, setShowAdminUsersModal] = useState(false);
  const [showSubscriptionModal, setShowSubscriptionModal] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [hasDatabase, setHasDatabase] = useState(true);
  const [authModalReason, setAuthModalReason] = useState<AuthPromptReason>('manual_login');
  const [guestTrialUsed, setGuestTrialUsedState] = useState(0);
  const [guestTrialLimit, setGuestTrialLimit] = useState(GUEST_TRIAL_LIMIT);
  const [guestRaschTestId, setGuestRaschTestIdState] = useState<string | null>(null);
  const [telegramContact, setTelegramContact] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const syncInFlightRef = useRef(false);
  const resumeScanAfterAuthRef = useRef(false);

  const activeVaultCode = currentUser ? currentUser.code : GUEST_USER_CODE;

  const refreshStorageStats = useCallback(async (userCode: string) => {
    const stats = await getLocalStorageStats(userCode);
    setStorageStats(stats);
  }, []);

  const handleLogout = useCallback(() => {
    setAuthToken(null);
    saveLastSessionUser(null).catch(() => {});
    resumeScanAfterAuthRef.current = false;
    setCurrentUser(null);
    setTests([]);
    setClasses([]);
    setCreateInitialClassId(null);
    setActiveDetail(null);
    setPendingScan(null);
    setStorageStats(null);
    setShowAdminUsersModal(false);
    setShowSettingsModal(false);
    setShowPrintableModal(false);
    setShowResultsPdfModal(false);
    setShowSubscriptionModal(false);
    setShowAuthModal(false);
    setScreen('home');
    fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    }).catch(() => {});
  }, []);

  useEffect(() => {
    setOnUnauthorized(() => {
      saveLastSessionUser(null).catch(() => {});
      setCurrentUser(null);
      setTests([]);
      setClasses([]);
      setActiveDetail(null);
      setPendingScan(null);
      setStorageStats(null);
      setScreen('home');
    });
    return () => setOnUnauthorized(null);
  }, []);

  const checkAuthStatus = useCallback(async () => {
    const [localTrialUsed, savedRaschTestId] = await Promise.all([
      getGuestTrialUsed(),
      getGuestRaschTestId(),
    ]);
    setGuestTrialUsedState(localTrialUsed);
    setGuestRaschTestIdState(savedRaschTestId);

    try {
      const res = await authFetch('/api/auth/status');
      if (res.ok) {
        const data = (await res.json()) as AuthStatusResponse;
        setNeedsAdminSetup(Boolean(data.needsAdminSetup));
        if (typeof data.hasDatabase === 'boolean') {
          setHasDatabase(data.hasDatabase);
        }
        if (typeof data.telegramContact === 'string') {
          setTelegramContact(data.telegramContact);
        }
        const limit =
          typeof data.guestTrialLimit === 'number' && data.guestTrialLimit > 0
            ? data.guestTrialLimit
            : GUEST_TRIAL_LIMIT;
        setGuestTrialLimit(limit);
        const serverUsed =
          typeof data.guestTrialUsed === 'number' && data.guestTrialUsed >= 0
            ? data.guestTrialUsed
            : 0;
        const mergedUsed = Math.min(limit, Math.max(localTrialUsed, serverUsed));
        setGuestTrialUsedState(mergedUsed);
        if (mergedUsed !== localTrialUsed) {
          setGuestTrialUsed(mergedUsed).catch(() => {});
        }

        if (data.authenticated && data.user) {
          setCurrentUser(data.user);
          setNowMs(Date.now());
          await saveLastSessionUser(data.user);
          requestPersistentPhoneStorage().catch(() => {});
        } else {
          setCurrentUser(null);
          await saveLastSessionUser(null);
          requestPersistentPhoneStorage().catch(() => {});
        }
        return;
      }
      // Server/proxy unreachable error (502/503/504) -> fall back to cached session if present
      if (res.status >= 500) {
        const cachedUser = await getLastSessionUser();
        if (cachedUser) {
          setCurrentUser(cachedUser);
        }
      }
    } catch {
      // Offline launch: restore last signed-in user from phone storage (or stay in Guest mode)
      const cachedUser = await getLastSessionUser();
      if (cachedUser) {
        setCurrentUser(cachedUser);
      }
    } finally {
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => {
    checkAuthStatus();
  }, [checkAuthStatus]);

  const flushPendingMutations = useCallback(async (userCode: string): Promise<boolean> => {
    const mutations = await getPendingMutations(userCode);
    for (const m of mutations) {
      try {
        if (m.type === 'delete_test') {
          const res = await authFetch(`/api/tests/${m.testId}`, { method: 'DELETE' });
          if (res.ok || res.status === 404) {
            await removePendingMutation(userCode, m.id);
          } else if (res.status >= 500) {
            return false;
          }
        } else if (m.type === 'delete_result') {
          const res = await authFetch(`/api/tests/${m.testId}/results/${m.resultId}`, {
            method: 'DELETE',
          });
          if (res.ok || res.status === 404) {
            await removePendingMutation(userCode, m.id);
          } else if (res.status >= 500) {
            return false;
          }
        } else if (m.type === 'update_result') {
          const res = await authFetch(`/api/tests/${m.testId}/results/${m.resultId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(m.payload),
          });
          if (res.ok || res.status === 404) {
            await removePendingMutation(userCode, m.id);
          } else if (res.status >= 500) {
            return false;
          }
        } else if (m.type === 'upsert_settings') {
          const res = await authFetch('/api/settings', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(m.settings),
          });
          if (res.ok || res.status === 400 || res.status === 403) {
            await removePendingMutation(userCode, m.id);
          } else if (res.status >= 500) {
            return false;
          }
        } else if (m.type === 'update_class') {
          const res = await authFetch(`/api/classes/${m.classId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(m.payload),
          });
          if (res.ok || res.status === 404) {
            await removePendingMutation(userCode, m.id);
          } else if (res.status >= 500) {
            return false;
          }
        } else if (m.type === 'delete_class') {
          const res = await authFetch(`/api/classes/${m.classId}`, {
            method: 'DELETE',
          });
          if (res.ok || res.status === 404) {
            await removePendingMutation(userCode, m.id);
          } else if (res.status >= 500) {
            return false;
          }
        } else if (m.type === 'update_test') {
          const res = await authFetch(`/api/tests/${m.testId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(m.payload),
          });
          if (res.ok || res.status === 404) {
            await removePendingMutation(userCode, m.id);
          } else if (res.status >= 500) {
            return false;
          }
        }
      } catch {
        return false;
      }
    }
    return true;
  }, []);

  const fetchTests = useCallback(async () => {
    if (!authChecked) return;
    if (!currentUser) {
      setTestsLoading(true);
      setTestsError(null);
      try {
        const [cachedTests, cachedClasses] = await Promise.all([
          getLocalTestsFallback(GUEST_USER_CODE),
          getLocalClassesFallback(GUEST_USER_CODE),
        ]);
        setTests(cachedTests);
        setClasses(cachedClasses);
        await refreshStorageStats(GUEST_USER_CODE);
      } finally {
        setTestsLoading(false);
      }
      return;
    }

    setTestsLoading(true);
    setTestsError(null);

    try {
      // Load local phone cache immediately so screen never appears empty while syncing
      const [cachedTests, cachedClasses] = await Promise.all([
        getLocalTestsFallback(currentUser.code),
        getLocalClassesFallback(currentUser.code),
      ]);
      if (cachedTests.length > 0) {
        setTests(cachedTests);
      }
      if (cachedClasses.length > 0) {
        setClasses(cachedClasses);
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        await refreshStorageStats(currentUser.code);
        return;
      }

      syncInFlightRef.current = true;
      setSyncing(true);

      await flushPendingMutations(currentUser.code);

      const [testsRes, classesRes] = await Promise.all([
        authFetch('/api/tests'),
        authFetch('/api/classes'),
      ]);
      const data = await testsRes.json();
      if (!testsRes.ok) throw new Error(data.error || 'Testlarni yuklab bo‘lmadi.');
      let list: TestSummary[] = data.tests ?? [];

      let classList: ClassGroup[] = cachedClasses;
      if (classesRes.ok) {
        const cData = await classesRes.json();
        if (Array.isArray(cData.classes)) {
          classList = cData.classes;
        }
      }

      // Sync any classes/tests/results created or scanned offline (or missing after server cold start)
      const missing = await getMissingLocalBackupForServer(currentUser.code, list, classList);
      if (
        missing.classes.length > 0 ||
        missing.tests.length > 0 ||
        missing.results.length > 0
      ) {
        try {
          const syncRes = await authFetch('/api/sync/restore', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(missing),
          });
          if (syncRes.ok) {
            const syncData = await syncRes.json();
            await clearPendingUploads(
              currentUser.code,
              missing.tests.map((t) => t.id),
              missing.results.map((r) => r.id),
              missing.classes.map((c) => c.id)
            );
            if (Array.isArray(syncData.tests)) {
              list = syncData.tests;
            }
            if (Array.isArray(syncData.classes)) {
              classList = syncData.classes;
            }
          }
        } catch {
          // ignore transient sync error; local tests & classes remain safe in IndexedDB
        }
      }

      setTests(list);
      await saveLocalTestsSnapshot(currentUser.code, list);
      const mergedClasses = await saveLocalClassesSnapshot(currentUser.code, classList);
      setClasses(mergedClasses);
      await refreshStorageStats(currentUser.code);
    } catch (err) {
      const [cachedTests, cachedClasses] = await Promise.all([
        getLocalTestsFallback(currentUser.code),
        getLocalClassesFallback(currentUser.code),
      ]);
      setClasses(cachedClasses);
      if (cachedTests.length > 0 || isNetworkUnavailableError(err)) {
        setTests(cachedTests);
        setTestsError(null);
      } else {
        setTestsError(
          err instanceof Error ? err.message : 'Server bilan aloqa o‘rnatib bo‘lmadi.'
        );
      }
      await refreshStorageStats(currentUser.code);
    } finally {
      syncInFlightRef.current = false;
      setSyncing(false);
      setTestsLoading(false);
    }
  }, [authChecked, currentUser, flushPendingMutations, refreshStorageStats]);

  const fetchSettings = useCallback(async () => {
    if (!authChecked) return;
    const localCached = await getLocalSettings(activeVaultCode);
    setSettings(localCached);

    if (!currentUser) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    try {
      const pending = await getPendingMutations(currentUser.code);
      if (pending.some((m) => m.type === 'upsert_settings')) return;

      const res = await authFetch('/api/settings');
      if (res.ok) {
        const data = (await res.json()) as AppSettings;
        setSettings(data);
        await saveLocalSettings(currentUser.code, data, false);
      }
    } catch {
      // Keep local settings when offline
    }
  }, [activeVaultCode, authChecked, currentUser]);

  useEffect(() => {
    if (authChecked) {
      fetchTests();
      fetchSettings();
      refreshStorageStats(activeVaultCode);
    }
  }, [activeVaultCode, authChecked, fetchTests, fetchSettings, refreshStorageStats]);

  // Automatic background sync when phone reconnects to the internet
  useEffect(() => {
    if (!currentUser) return;
    const onOnline = () => {
      if (!syncInFlightRef.current) {
        fetchTests();
      }
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [currentUser, fetchTests]);

  // Live exact-second auto-expiration watcher + countdown ticker
  useEffect(() => {
    if (!currentUser || currentUser.role === 'admin') return;
    setNowMs(Date.now());

    const intervalId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);

    let expiryTimeoutId: number | null = null;
    if (currentUser.subscription_expires_at) {
      const expMs = Date.parse(currentUser.subscription_expires_at);
      const msLeft = expMs - Date.now();
      if (msLeft > 0 && msLeft < 2_147_483_000) {
        expiryTimeoutId = window.setTimeout(() => {
          setNowMs(Date.now());
        }, msLeft + 250);
      }
    }

    return () => {
      window.clearInterval(intervalId);
      if (expiryTimeoutId !== null) window.clearTimeout(expiryTimeoutId);
    };
  }, [currentUser]);

  const subscriptionActive = isClientSubscriptionActive(currentUser, nowMs);
  const guestTrialRemaining = Math.max(0, guestTrialLimit - guestTrialUsed);

  // Assign the single free 20-sheet guest Rasch analysis to the first guest test that has scanned results
  useEffect(() => {
    if (currentUser || !activeDetail || activeDetail.results.length === 0) return;
    if (!guestRaschTestId) {
      setGuestRaschTestIdState(activeDetail.test.id);
      setGuestRaschTestId(activeDetail.test.id).catch(() => {});
    }
  }, [activeDetail, currentUser, guestRaschTestId]);

  // Immediately exit active camera/create flows the moment a logged-in user's subscription expires
  useEffect(() => {
    if (!currentUser || currentUser.role === 'admin') return;
    if (!subscriptionActive && (screen === 'camera' || screen === 'create' || screen === 'review')) {
      setPendingScan(null);
      setScreen(activeDetail ? 'detail' : 'home');
      setShowSubscriptionModal(true);
    }
  }, [currentUser, subscriptionActive, screen, activeDetail]);

  const requireActiveSubClient = useCallback((): boolean => {
    if (!currentUser) {
      return true;
    }
    if (isClientSubscriptionActive(currentUser, Date.now())) {
      return true;
    }
    setNowMs(Date.now());
    setShowSubscriptionModal(true);
    return false;
  }, [currentUser]);

  const openAuthModal = useCallback((reason: AuthPromptReason) => {
    setAuthModalReason(reason);
    setShowAuthModal(true);
    authFetch('/api/auth/status')
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as AuthStatusResponse;
        setNeedsAdminSetup(Boolean(data.needsAdminSetup));
        if (typeof data.hasDatabase === 'boolean') {
          setHasDatabase(data.hasDatabase);
        }
        if (typeof data.telegramContact === 'string') {
          setTelegramContact(data.telegramContact);
        }
      })
      .catch(() => {});
  }, []);

  const canStartScanClient = useCallback((): boolean => {
    if (currentUser) {
      return requireActiveSubClient();
    }
    if (guestTrialUsed < guestTrialLimit) {
      return true;
    }
    resumeScanAfterAuthRef.current = true;
    openAuthModal('trial_exhausted');
    return false;
  }, [currentUser, guestTrialLimit, guestTrialUsed, openAuthModal, requireActiveSubClient]);

  const handleUserSubscriptionUpdated = useCallback(
    (updatedUser: PublicUser, nextTelegramContact?: string) => {
      setCurrentUser(updatedUser);
      setNowMs(Date.now());
      if (typeof nextTelegramContact === 'string') {
        setTelegramContact(nextTelegramContact);
      }
      saveLastSessionUser(updatedUser).catch(() => {});
    },
    []
  );

  const handleAdminCredentialsUpdated = useCallback(
    async (token: string, updatedUser: PublicUser, previousCode: string) => {
      setAuthToken(token);
      if (previousCode && previousCode !== updatedUser.code) {
        await renameLocalVaultCode(previousCode, updatedUser.code).catch(() => {});
      }
      await saveLastSessionUser(updatedUser).catch(() => {});
      setCurrentUser(updatedUser);
      setNowMs(Date.now());
    },
    []
  );

  const handleAuthenticated = async (
    token: string,
    user: PublicUser,
    nextTelegramContact?: string
  ) => {
    setAuthToken(token);
    setNeedsAdminSetup(false);
    await saveLastSessionUser(user);
    await migrateGuestVaultToUser(user.code);
    requestPersistentPhoneStorage().catch(() => {});
    setShowAuthModal(false);
    if (typeof nextTelegramContact === 'string') {
      setTelegramContact(nextTelegramContact);
    }
    setNowMs(Date.now());
    setCurrentUser(user);

    const wantsResumeScan = resumeScanAfterAuthRef.current;
    resumeScanAfterAuthRef.current = false;

    if (wantsResumeScan && activeDetail && isClientSubscriptionActive(user)) {
      setScreen('camera');
    } else {
      setScreen('home');
      if (user.role !== 'admin' && !isClientSubscriptionActive(user)) {
        setShowSubscriptionModal(true);
      }
    }
  };

  const openTestDetail = async (testId: string) => {
    setDetailLoading(true);
    setDetailError(null);
    setScreen('detail');

    const localFirst = await getLocalTestDetailFallback(activeVaultCode, testId);
    if (localFirst) {
      setActiveDetail(localFirst);
    }

    if (!currentUser) {
      if (!localFirst) {
        setDetailError('Test ma’lumotlari telefon xotirasidan topilmadi.');
      }
      setDetailLoading(false);
      return;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      if (!localFirst) {
        setDetailError('Oflayn rejimda ushbu test telefon xotirasidan topilmadi.');
      }
      setDetailLoading(false);
      return;
    }

    try {
      const res = await authFetch(`/api/tests/${testId}`);
      const data = await res.json();
      if (!res.ok) {
        if (localFirst && res.status === 404) {
          // Test was created offline and hasn't finished syncing yet
          setDetailLoading(false);
          return;
        }
        throw new Error(data.error || 'Test ma’lumotlari topilmadi.');
      }
      const payload = data as TestDetailPayload;
      const merged = await saveLocalTestDetail(currentUser.code, payload);
      setActiveDetail(merged);
      await refreshStorageStats(currentUser.code);
    } catch (err) {
      if (localFirst) {
        setActiveDetail(localFirst);
        setDetailError(null);
        setDetailLoading(false);
        return;
      }
      setDetailError(err instanceof Error ? err.message : 'Yuklashda xatolik.');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleCreateClass = async (name: string): Promise<ClassGroup> => {
    if (!requireActiveSubClient()) {
      throw new Error('Obuna muddati tugagan. Promokod kiriting.');
    }

    const createOffline = async (): Promise<ClassGroup> => {
      const localCls = await createLocalClass(currentUser ?? GUEST_VAULT_USER, { name }, true);
      setClasses(await getLocalClassesFallback(activeVaultCode));
      await refreshStorageStats(activeVaultCode);
      return localCls;
    };

    if (!currentUser || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return createOffline();
    }

    try {
      const res = await authFetch('/api/classes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status >= 500) {
          return createOffline();
        }
        throw new Error(data.error || 'Sinf yaratib bo‘lmadi.');
      }
      const created = data.classGroup as ClassGroup;
      await createLocalClass(currentUser, created, false);
      setClasses(await getLocalClassesFallback(currentUser.code));
      await refreshStorageStats(currentUser.code);
      return created;
    } catch (err) {
      if (isNetworkUnavailableError(err)) {
        return createOffline();
      }
      throw err;
    }
  };

  const handleUpdateClass = async (
    classId: string,
    payload: { name?: string; students?: ClassStudent[] }
  ): Promise<ClassGroup | null> => {
    if (!requireActiveSubClient()) return null;

    const applyOffline = async (queueSync: boolean): Promise<ClassGroup | null> => {
      const updated = await updateLocalClass(activeVaultCode, classId, payload, queueSync);
      setClasses(await getLocalClassesFallback(activeVaultCode));
      setTests(await getLocalTestsFallback(activeVaultCode));
      await refreshStorageStats(activeVaultCode);
      return updated;
    };

    if (!currentUser || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return applyOffline(true);
    }

    try {
      const res = await authFetch(`/api/classes/${classId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.status === 404 || res.status >= 500) {
        return applyOffline(true);
      }
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Sinfni yangilab bo‘lmadi.');
      }
      const updated = data.classGroup as ClassGroup;
      await updateLocalClass(
        currentUser.code,
        classId,
        { name: updated.name, students: updated.students },
        false
      );
      setClasses(await getLocalClassesFallback(currentUser.code));
      setTests(await getLocalTestsFallback(currentUser.code));
      await refreshStorageStats(currentUser.code);
      return updated;
    } catch (err) {
      if (isNetworkUnavailableError(err)) {
        return applyOffline(true);
      }
      throw err;
    }
  };

  const handleDeleteClass = async (classId: string): Promise<void> => {
    const finalizeOffline = async (queueSync: boolean) => {
      await markLocalClassDeleted(activeVaultCode, classId, queueSync);
      setClasses(await getLocalClassesFallback(activeVaultCode));
      setTests(await getLocalTestsFallback(activeVaultCode));
      await refreshStorageStats(activeVaultCode);
    };

    if (!currentUser || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      await finalizeOffline(Boolean(currentUser));
      return;
    }

    try {
      const res = await authFetch(`/api/classes/${classId}`, { method: 'DELETE' });
      if (res.ok || res.status === 404) {
        await finalizeOffline(false);
        return;
      }
      if (res.status >= 500) {
        await finalizeOffline(true);
      }
    } catch (err) {
      if (isNetworkUnavailableError(err)) {
        await finalizeOffline(true);
      }
    }
  };

  const handleCreateTest = async (payload: {
    title: string;
    number_of_questions: QuestionCount;
    test_format: TestFormat;
    class_id: string | null;
    class_name: string | null;
    answer_key: OptionLetter[];
    question_points?: number[];
  }): Promise<string> => {
    if (!requireActiveSubClient()) {
      throw new Error('Obuna muddati tugagan. Promokod kiriting.');
    }

    const createLocally = async (): Promise<string> => {
      const localDetail = await createLocalTest(currentUser ?? GUEST_VAULT_USER, payload, true);
      setActiveDetail(localDetail);
      setTests(await getLocalTestsFallback(activeVaultCode));
      await refreshStorageStats(activeVaultCode);
      setScreen('detail');
      return localDetail.test.id;
    };

    if (!currentUser || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return createLocally();
    }

    try {
      const res = await authFetch('/api/tests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status >= 500) {
          return createLocally();
        }
        throw new Error(data.error || 'Testni saqlab bo‘lmadi.');
      }
      const createdTest = data.test as TestItem;
      await fetchTests();
      await openTestDetail(createdTest.id);
      return createdTest.id;
    } catch (err) {
      if (isNetworkUnavailableError(err)) {
        return createLocally();
      }
      throw err;
    }
  };

  const handleToggleSaveImages = async (nextVal: boolean) => {
    const nextSettings: AppSettings = {
      ...settings,
      save_scanned_images: nextVal,
    };
    setSettings(nextSettings);

    if (!currentUser) {
      await saveLocalSettings(GUEST_USER_CODE, nextSettings, false);
      await refreshStorageStats(GUEST_USER_CODE);
      return;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await saveLocalSettings(currentUser.code, nextSettings, true);
      await refreshStorageStats(currentUser.code);
      return;
    }

    await saveLocalSettings(currentUser.code, nextSettings, false);
    try {
      const res = await authFetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ save_scanned_images: nextVal }),
      });
      if (!res.ok) {
        await saveLocalSettings(currentUser.code, nextSettings, true);
      }
    } catch {
      await saveLocalSettings(currentUser.code, nextSettings, true);
    }
    await refreshStorageStats(currentUser.code);
  };

  const handleUpdateBranding = async (brandingPayload: {
    center_name: string;
    center_phone: string;
    center_logo_data_url: string | null;
  }) => {
    if (!currentUser) return;
    const nextSettings: AppSettings = {
      ...settings,
      ...brandingPayload,
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setSettings(nextSettings);
      await saveLocalSettings(currentUser.code, nextSettings, true);
      await refreshStorageStats(currentUser.code);
      return;
    }

    const res = await authFetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(nextSettings),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Markaz brendini saqlab bo‘lmadi.');
    }
    const saved = data as AppSettings;
    setSettings(saved);
    await saveLocalSettings(currentUser.code, saved, false);
    await refreshStorageStats(currentUser.code);
  };

  const handleDeleteTest = async () => {
    if (!activeDetail) return;
    const id = activeDetail.test.id;

    const finalizeLocalDelete = async (queueSync: boolean) => {
      await markLocalTestDeleted(activeVaultCode, id, queueSync);
      setActiveDetail(null);
      setScreen('home');
      setTests(await getLocalTestsFallback(activeVaultCode));
      await refreshStorageStats(activeVaultCode);
    };

    if (!currentUser || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      await finalizeLocalDelete(Boolean(currentUser));
      return;
    }

    try {
      const res = await authFetch(`/api/tests/${id}`, { method: 'DELETE' });
      if (res.ok || res.status === 404) {
        await finalizeLocalDelete(false);
        fetchTests();
        return;
      }
      if (res.status >= 500) {
        await finalizeLocalDelete(true);
      }
    } catch (err) {
      if (isNetworkUnavailableError(err)) {
        await finalizeLocalDelete(true);
      }
    }
  };

  const handleDeleteResult = async (resultId: string) => {
    if (!activeDetail) return;
    const testId = activeDetail.test.id;

    const finalizeLocalDelete = async (queueSync: boolean) => {
      const updatedLocal = await markLocalResultDeleted(
        activeVaultCode,
        testId,
        resultId,
        queueSync
      );
      if (updatedLocal) {
        setActiveDetail(updatedLocal);
      }
      setTests(await getLocalTestsFallback(activeVaultCode));
      await refreshStorageStats(activeVaultCode);
    };

    if (!currentUser || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      await finalizeLocalDelete(Boolean(currentUser));
      return;
    }

    try {
      const res = await authFetch(`/api/tests/${testId}/results/${resultId}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        const updated = (await res.json()) as TestDetailPayload;
        await markLocalResultDeleted(currentUser.code, testId, resultId, false);
        const merged = await saveLocalTestDetail(currentUser.code, updated);
        setActiveDetail(merged);
        await refreshStorageStats(currentUser.code);
        fetchTests();
        return;
      }
      if (res.status === 404) {
        await finalizeLocalDelete(false);
        return;
      }
      if (res.status >= 500) {
        await finalizeLocalDelete(true);
      }
    } catch (err) {
      if (isNetworkUnavailableError(err)) {
        await finalizeLocalDelete(true);
      }
    }
  };

  const handleUpdateTest = async (payload: {
    title?: string;
    class_id?: string | null;
    class_name?: string | null;
    answer_key?: AnswerValue[];
    question_points?: number[];
  }) => {
    if (!activeDetail) return;
    if (currentUser && !requireActiveSubClient()) {
      throw new Error('Obuna muddati tugagan. Promokod kiriting.');
    }
    const testId = activeDetail.test.id;

    const applyLocally = async (queueSync: boolean) => {
      const updated = await updateLocalTest(activeVaultCode, testId, payload, queueSync);
      if (updated) {
        setActiveDetail(updated);
      }
      setTests(await getLocalTestsFallback(activeVaultCode));
      await refreshStorageStats(activeVaultCode);
    };

    if (!currentUser || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      await applyLocally(Boolean(currentUser));
      return;
    }

    try {
      const res = await authFetch(`/api/tests/${testId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.status === 404 || res.status >= 500) {
        await applyLocally(true);
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Testni yangilab bo‘lmadi.');
      }
      const merged = await saveLocalTestDetail(currentUser.code, data as TestDetailPayload);
      setActiveDetail(merged);
      setTests(await getLocalTestsFallback(currentUser.code));
      await refreshStorageStats(currentUser.code);
      fetchTests();
    } catch (err) {
      if (isNetworkUnavailableError(err)) {
        await applyLocally(true);
        return;
      }
      throw err;
    }
  };

  const handleUpdateStudentInfo = async (
    resultId: string,
    payload: {
      student_last_name: string;
      student_first_name: string;
      student_id: string;
    }
  ) => {
    if (!activeDetail) return;
    const testId = activeDetail.test.id;

    const applyLocally = async (queueSync: boolean) => {
      const updated = await updateLocalStudentResult(
        activeVaultCode,
        testId,
        resultId,
        payload,
        queueSync
      );
      if (updated) {
        setActiveDetail(updated);
      }
      await refreshStorageStats(activeVaultCode);
    };

    if (!currentUser || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      await applyLocally(Boolean(currentUser));
      return;
    }

    try {
      const res = await authFetch(`/api/tests/${testId}/results/${resultId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.status === 404 || res.status >= 500) {
        await applyLocally(true);
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'O‘quvchi ma’lumotlarini saqlab bo‘lmadi.');
      }
      const merged = await saveLocalTestDetail(currentUser.code, data as TestDetailPayload);
      setActiveDetail(merged);
      await refreshStorageStats(currentUser.code);
    } catch (err) {
      if (isNetworkUnavailableError(err)) {
        await applyLocally(true);
        return;
      }
      throw err;
    }
  };

  const handleConfirmReview = async (payload: {
    student_name: string;
    student_last_name: string;
    student_first_name: string;
    student_id: string;
    answers: Array<AnswerValue | null>;
    uncertain_questions: number[];
    needs_review: boolean;
    continueScanning: boolean;
  }) => {
    if (!activeDetail || !pendingScan) return;
    if (currentUser && !requireActiveSubClient()) return;

    const imagesToSave = settings.save_scanned_images ? pendingScan.imageDataUrls : [];

    if (!currentUser) {
      if (guestTrialUsed >= guestTrialLimit) {
        setPendingScan(null);
        setScreen('detail');
        resumeScanAfterAuthRef.current = true;
        openAuthModal('trial_exhausted');
        return;
      }

      const { detail: updatedLocal } = await addLocalStudentResult(
        GUEST_USER_CODE,
        activeDetail.test.id,
        {
          student_name: payload.student_name,
          student_last_name: payload.student_last_name,
          student_first_name: payload.student_first_name,
          student_id: payload.student_id,
          answers: payload.answers,
          uncertain_questions: payload.uncertain_questions,
          needs_review: payload.needs_review,
          save_image: settings.save_scanned_images,
          image_base64_list: imagesToSave,
          identity_crop_data_url: pendingScan.extraction.identity_crop_data_url,
        },
        true
      );
      const nextUsed = Math.min(guestTrialLimit, guestTrialUsed + 1);
      setGuestTrialUsedState(nextUsed);
      await setGuestTrialUsed(nextUsed);
      if (typeof navigator === 'undefined' || navigator.onLine) {
        authFetch('/api/guest/trial-consume', { method: 'POST' })
          .then(async (res) => {
            if (!res.ok) return;
            const d = (await res.json()) as { used?: number };
            if (typeof d.used === 'number') {
              const syncedUsed = Math.min(guestTrialLimit, Math.max(nextUsed, d.used));
              setGuestTrialUsedState(syncedUsed);
              setGuestTrialUsed(syncedUsed).catch(() => {});
            }
          })
          .catch(() => {});
      }

      setActiveDetail(updatedLocal);
      setPendingScan(null);
      setTests(await getLocalTestsFallback(GUEST_USER_CODE));
      await refreshStorageStats(GUEST_USER_CODE);

      if (payload.continueScanning) {
        if (nextUsed < guestTrialLimit) {
          setScreen('camera');
        } else {
          setScreen('detail');
          resumeScanAfterAuthRef.current = true;
          openAuthModal('trial_exhausted');
        }
      } else {
        setScreen('detail');
      }
      return;
    }

    const saveOfflineToPhone = async () => {
      const { detail: updatedLocal } = await addLocalStudentResult(
        currentUser.code,
        activeDetail.test.id,
        {
          student_name: payload.student_name,
          student_last_name: payload.student_last_name,
          student_first_name: payload.student_first_name,
          student_id: payload.student_id,
          answers: payload.answers,
          uncertain_questions: payload.uncertain_questions,
          needs_review: payload.needs_review,
          save_image: settings.save_scanned_images,
          image_base64_list: imagesToSave,
          identity_crop_data_url: pendingScan.extraction.identity_crop_data_url,
        },
        true
      );
      setActiveDetail(updatedLocal);
      setPendingScan(null);
      setTests(await getLocalTestsFallback(currentUser.code));
      await refreshStorageStats(currentUser.code);

      if (payload.continueScanning) {
        setScreen('camera');
      } else {
        setScreen('detail');
      }
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await saveOfflineToPhone();
      return;
    }

    try {
      const res = await authFetch(`/api/tests/${activeDetail.test.id}/results`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          student_name: payload.student_name,
          student_last_name: payload.student_last_name,
          student_first_name: payload.student_first_name,
          student_id: payload.student_id,
          answers: payload.answers,
          uncertain_questions: payload.uncertain_questions,
          needs_review: payload.needs_review,
          save_image: settings.save_scanned_images,
          image_base64_list: imagesToSave,
          identity_crop_base64: pendingScan.extraction.identity_crop_data_url,
        }),
      });

      if (res.status === 404 || res.status >= 500) {
        await saveOfflineToPhone();
        return;
      }

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Natijani saqlab bo‘lmadi.');
      }

      const updatedDetail = data.detail as TestDetailPayload;
      const savedResult = data.result as StudentResult | undefined;
      const merged = await saveLocalTestDetail(currentUser.code, updatedDetail);
      if (savedResult?.id && imagesToSave.length > 0) {
        await saveLocalResultImages(currentUser.code, savedResult.id, imagesToSave);
      }

      setActiveDetail(merged);
      setPendingScan(null);
      await refreshStorageStats(currentUser.code);
      fetchTests();

      if (payload.continueScanning) {
        setScreen('camera');
      } else {
        setScreen('detail');
      }
    } catch (err) {
      if (isNetworkUnavailableError(err)) {
        await saveOfflineToPhone();
        return;
      }
      throw err;
    }
  };

  const handleExportBackup = async () => {
    let payload: unknown;
    try {
      if (!currentUser || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        payload = await buildLocalExportPayload(activeVaultCode);
      } else {
        const res = await authFetch('/api/backup/export');
        if (res.ok) {
          payload = await res.json();
        } else {
          payload = await buildLocalExportPayload(activeVaultCode);
        }
      }
    } catch {
      payload = await buildLocalExportPayload(activeVaultCode);
    }

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateSlug = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `testscan-zaxira-${activeVaultCode.toLowerCase()}-${dateSlug}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleImportBackup = async (
    file: File
  ): Promise<{ restoredTests: number; restoredResults: number }> => {
    const raw = await file.text();
    const parsed = JSON.parse(raw) as {
      tests?: TestItem[];
      results?: StudentResult[];
      classes?: ClassGroup[];
    };
    const testsList = Array.isArray(parsed.tests) ? parsed.tests : [];
    const resultsList = Array.isArray(parsed.results) ? parsed.results : [];
    const classesList = Array.isArray(parsed.classes) ? parsed.classes : [];
    if (testsList.length === 0 && resultsList.length === 0 && classesList.length === 0) {
      throw new Error('Zaxira faylida test, sinf yoki natijalar topilmadi.');
    }

    if (!currentUser) {
      const localRes = await importLocalBackupToVault(GUEST_USER_CODE, {
        classes: classesList,
        tests: testsList,
        results: resultsList,
      });
      await fetchTests();
      return localRes;
    }

    const res = await authFetch('/api/sync/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ classes: classesList, tests: testsList, results: resultsList }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Zaxirani tiklab bo‘lmadi.');
    }
    await fetchTests();
    return {
      restoredTests: Number(data.restoredTests ?? 0),
      restoredResults: Number(data.restoredResults ?? 0),
    };
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <p className="text-sm font-medium text-slate-600">TestScan yuklanmoqda...</p>
        <OfflineIndicator />
      </div>
    );
  }

  const effectiveBranding = resolveEffectiveBranding(currentUser, settings);

  return (
    <div className="min-h-screen bg-white sm:bg-slate-50 text-slate-900">
      <div
        className={
          showPrintableModal ||
          showResultsPdfModal ||
          showAdminUsersModal ||
          showSubscriptionModal ||
          showAuthModal
            ? 'no-print'
            : ''
        }
      >
        {/* Deep Navy Blue Header (hidden on camera & detail sub-screens which render their own ZipGrade header) */}
        {screen !== 'camera' && screen !== 'detail' && (
          <header className="sticky top-0 z-20 bg-[#0F294A] text-white border-b border-[#0A1E38]">
            <div className="max-w-6xl mx-auto h-[52px] px-4 sm:px-6 flex items-center justify-between gap-4">
              {/* Zone 1: Wordmark */}
              <button
                type="button"
                onClick={() => {
                  setHomeTab('tests');
                  setScreen('home');
                  fetchTests();
                }}
                className="text-lg font-bold tracking-wider uppercase text-white font-display whitespace-nowrap shrink-0 hover:text-blue-200 transition-colors"
              >
                TESTSCAN
              </button>

              {/* Zone 2: Install + Auth / Subscription + Logout */}
              <div className="flex items-center gap-2 shrink-0">
                <PWAInstallButton variant="header" />

                {currentUser ? (
                  <>
                    {currentUser.role !== 'admin' && (
                      <button
                        type="button"
                        onClick={() => setShowSubscriptionModal(true)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          subscriptionActive
                            ? 'bg-blue-950/70 text-blue-100 hover:bg-blue-950'
                            : 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                        }`}
                        title="Obuna va promokod"
                      >
                        <Ticket className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">
                          {subscriptionActive
                            ? formatSubscriptionRemaining(currentUser.subscription_expires_at, nowMs)
                            : 'Promokod'}
                        </span>
                      </button>
                    )}

                    <span
                      className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/15 text-xs font-mono text-white whitespace-nowrap shrink-0"
                      title={`${currentUser.full_name} (${currentUser.code})`}
                    >
                      {currentUser.role === 'admin' && (
                        <Shield className="w-3.5 h-3.5 text-amber-300" />
                      )}
                      <span>{currentUser.code}</span>
                    </span>

                    <button
                      type="button"
                      onClick={handleLogout}
                      className="p-2 rounded-lg text-white/85 hover:text-white hover:bg-white/15 transition-colors"
                      title="Tizimdan chiqish"
                      aria-label="Tizimdan chiqish"
                    >
                      <LogOut className="w-4 h-4" />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      resumeScanAfterAuthRef.current = false;
                      openAuthModal('manual_login');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Kirish</span>
                  </button>
                )}
              </div>
            </div>
          </header>
        )}

        {/* Main Content Container */}
        <main
          className={
            screen === 'detail'
              ? 'max-w-6xl mx-auto px-0 sm:px-6 pt-0 sm:pt-5 pb-24'
              : 'max-w-6xl mx-auto px-3 sm:px-6 pt-3 sm:pt-5 pb-24'
          }
        >
          {!currentUser && screen !== 'camera' && (
            <div
              className={`mb-4 rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                screen === 'detail' ? 'mx-3 mt-3 sm:mx-0 sm:mt-0 ' : ''
              }${
                guestTrialRemaining > 0
                  ? 'border-slate-200 bg-white'
                  : 'border-amber-300 bg-amber-50'
              }`}
            >
              <div className="flex items-start gap-3">
                <Camera
                  className={`w-5 h-5 shrink-0 mt-0.5 ${
                    guestTrialRemaining > 0 ? 'text-[#0F294A]' : 'text-amber-700'
                  }`}
                />
                <div>
                  <p className="text-sm font-semibold text-slate-900 tabular-nums">
                    {guestTrialRemaining > 0
                      ? `Mehmon rejimi · ${guestTrialRemaining} ta bepul skanerlash qoldi`
                      : `${guestTrialLimit} ta bepul sinov skaneri tugadi`}
                  </p>
                  <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                    {guestTrialRemaining > 0
                      ? '20 ta varaq skanerlash va 1 ta test (20 ta varaq) uchun Rasch tahlili bepul. Cheksiz ishlash uchun Telegramdan promokod oling.'
                      : 'Davom etish va testlaringizni saqlab cheksiz skanerlash hamda Rasch tahlili uchun admin bergan login, parol va promokodni kiriting.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  resumeScanAfterAuthRef.current = false;
                  openAuthModal(guestTrialRemaining > 0 ? 'manual_login' : 'trial_exhausted');
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#173B6B] transition-colors inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <Ticket className="w-4 h-4" />
                <span>Promokod bilan ochish</span>
              </button>
            </div>
          )}

          {currentUser && currentUser.role !== 'admin' && !subscriptionActive && screen !== 'camera' && (
            <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <Clock className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-amber-950">
                    {currentUser.subscription_expires_at
                      ? 'Obuna muddati tugadi'
                      : 'Obuna hali faollashtirilmagan'}
                  </p>
                  <p className="text-xs text-amber-900 mt-0.5 leading-relaxed">
                    Yangi test yaratish, sinf qo‘shish va skanerlash uchun Telegram orqali bog‘lanib 1 oylik yoki 1 yillik promokod oling.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSubscriptionModal(true)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-900 text-white text-xs font-semibold hover:bg-amber-800 transition-colors inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <Ticket className="w-4 h-4" />
                <span>Promokod kiritish</span>
              </button>
            </div>
          )}

          {screen === 'home' && (
            <HomeView
              activeTab={homeTab}
              onTabChange={(tab) => setHomeTab(tab)}
              tests={tests}
              classes={classes}
              loading={testsLoading}
              error={testsError}
              onSelectTest={openTestDetail}
              onNewTest={(preselectedClassId) => {
                if (!requireActiveSubClient()) return;
                setCreateInitialClassId(preselectedClassId ?? null);
                setScreen('create');
              }}
              onCreateClass={handleCreateClass}
              onUpdateClass={handleUpdateClass}
              onDeleteClass={handleDeleteClass}
              onRetry={fetchTests}
            />
          )}

          {screen === 'create' && (
            <CreateTestView
              classes={classes}
              initialClassId={createInitialClassId}
              branding={effectiveBranding}
              onCreateClass={handleCreateClass}
              onBack={() => setScreen('home')}
              onCreateTest={handleCreateTest}
            />
          )}

          {screen === 'detail' && (
            <>
              {detailLoading && !activeDetail && (
                <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
                  Test ma’lumotlari yuklanmoqda...
                </div>
              )}
              {detailError && !detailLoading && !activeDetail && (
                <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center space-y-3">
                  <p className="text-sm text-rose-800">{detailError}</p>
                  <button
                    type="button"
                    onClick={() => setScreen('home')}
                    className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold"
                  >
                    Bosh sahifaga qaytish
                  </button>
                </div>
              )}
              {activeDetail && (
                <TestDetailView
                  detail={activeDetail}
                  classes={classes}
                  branding={effectiveBranding}
                  guestTrialRemaining={!currentUser ? guestTrialRemaining : null}
                  guestRaschLocked={
                    !currentUser &&
                    activeDetail.results.length > 0 &&
                    Boolean(guestRaschTestId) &&
                    activeDetail.test.id !== guestRaschTestId
                  }
                  onUnlockGuestFeature={() => {
                    resumeScanAfterAuthRef.current = false;
                    openAuthModal('manual_login');
                  }}
                  onBack={() => {
                    setScreen('home');
                    fetchTests();
                  }}
                  onStartScan={() => {
                    if (!canStartScanClient()) return;
                    setScreen('camera');
                  }}
                  onDeleteResult={handleDeleteResult}
                  onUpdateStudentInfo={handleUpdateStudentInfo}
                  onUpdateTest={handleUpdateTest}
                  onDeleteTest={handleDeleteTest}
                  onOpenPrintableSheet={() => setShowPrintableModal(true)}
                  onOpenResultsReport={() => setShowResultsPdfModal(true)}
                  onLoadFallbackImages={(resultId) =>
                    getLocalResultImages(activeVaultCode, resultId)
                  }
                />
              )}
            </>
          )}

          {screen === 'review' && activeDetail && pendingScan && (
            <ReviewScanView
              test={activeDetail.test}
              classStudents={
                activeDetail.test.class_id
                  ? classes.find((c) => c.id === activeDetail.test.class_id)?.students ?? []
                  : []
              }
              scannedCount={activeDetail.results.length}
              extraction={pendingScan.extraction}
              imageDataUrls={pendingScan.imageDataUrls}
              saveScannedImages={settings.save_scanned_images}
              isGuestMode={!currentUser}
              onConfirm={handleConfirmReview}
              onRetake={() => {
                setPendingScan(null);
                setScreen('camera');
              }}
            />
          )}
        </main>
      </div>

      {/* Full-Screen Camera Scanner */}
      {screen === 'camera' && activeDetail && (
        <ScannerCameraView
          testTitle={activeDetail.test.title}
          numberOfQuestions={activeDetail.test.number_of_questions}
          isMilliy45={isMilliy45Test(
            activeDetail.test.number_of_questions,
            activeDetail.test.test_format ?? activeDetail.test.answer_key.length
          )}
          scannedCount={activeDetail.results.length}
          saveScannedImages={settings.save_scanned_images}
          isGuestMode={!currentUser}
          onTrialLimitReached={() => {
            setGuestTrialUsedState(guestTrialLimit);
            setGuestTrialUsed(guestTrialLimit).catch(() => {});
            setScreen('detail');
            resumeScanAfterAuthRef.current = true;
            openAuthModal('trial_exhausted');
          }}
          onToggleSaveImages={handleToggleSaveImages}
          onScanComplete={(extraction, imageDataUrls) => {
            setPendingScan({ extraction, imageDataUrls });
            setScreen('review');
          }}
          onClose={() => setScreen('detail')}
        />
      )}

      {/* Printable OMR Sheet Generator Modal */}
      <PrintableSheetModal
        isOpen={showPrintableModal}
        defaultTitle={activeDetail?.test.title ?? ''}
        defaultCount={activeDetail?.test.number_of_questions ?? 30}
        defaultIsMilliy45={
          activeDetail
            ? isMilliy45Test(
                activeDetail.test.number_of_questions,
                activeDetail.test.test_format ?? activeDetail.test.answer_key.length
              )
            : false
        }
        defaultClassName={activeDetail?.test.class_name ?? ''}
        branding={effectiveBranding}
        onClose={() => setShowPrintableModal(false)}
      />

      {/* Results PDF & Multi-Format Report Modal */}
      {activeDetail && (
        <ResultsPdfModal
          isOpen={showResultsPdfModal}
          test={activeDetail.test}
          results={activeDetail.results}
          rasch={activeDetail.rasch}
          branding={effectiveBranding}
          onClose={() => setShowResultsPdfModal(false)}
        />
      )}

      {/* Settings Modal */}
      <SettingsModal
        isOpen={showSettingsModal}
        user={currentUser}
        guestTrialRemaining={!currentUser ? guestTrialRemaining : null}
        telegramContact={telegramContact}
        nowMs={nowMs}
        settings={settings}
        storageStats={storageStats}
        syncing={syncing}
        onSyncNow={currentUser ? fetchTests : undefined}
        onOpenSubscription={() => {
          if (currentUser) {
            setShowSubscriptionModal(true);
          } else {
            resumeScanAfterAuthRef.current = false;
            openAuthModal('manual_login');
          }
        }}
        onToggleSaveImages={handleToggleSaveImages}
        onUpdateBranding={currentUser ? handleUpdateBranding : undefined}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
        onClose={() => setShowSettingsModal(false)}
      />

      {/* Subscription & Promo Code Modal (for already logged-in users) */}
      {currentUser && (
        <SubscriptionModal
          isOpen={showSubscriptionModal}
          user={currentUser}
          telegramContact={telegramContact}
          nowMs={nowMs}
          onUserUpdated={handleUserSubscriptionUpdated}
          onClose={() => setShowSubscriptionModal(false)}
        />
      )}

      {/* Guest Unlock / Login + Promo Code Modal */}
      {showAuthModal && !currentUser && (
        <LoginView
          needsAdminSetup={needsAdminSetup}
          hasDatabase={hasDatabase}
          isModal={true}
          reason={authModalReason}
          telegramContact={telegramContact}
          guestTrialLimit={guestTrialLimit}
          onAdminAlreadyExists={() => setNeedsAdminSetup(false)}
          onClose={() => {
            resumeScanAfterAuthRef.current = false;
            setShowAuthModal(false);
          }}
          onAuthenticated={handleAuthenticated}
        />
      )}

      {/* Admin Users & Promo Management Modal */}
      {currentUser?.role === 'admin' && (
        <AdminUsersModal
          isOpen={showAdminUsersModal}
          currentUser={currentUser}
          telegramContact={telegramContact}
          onTelegramContactUpdated={(next) => setTelegramContact(next)}
          onAdminCredentialsUpdated={handleAdminCredentialsUpdated}
          onClose={() => setShowAdminUsersModal(false)}
        />
      )}

      {/* Fixed Bottom Navigation Bar (ZipGrade Navy & White Style) */}
      {screen !== 'camera' && screen !== 'create' && screen !== 'review' && (
        <nav
          aria-label="Asosiy navigatsiya"
          className="no-print fixed bottom-0 left-0 right-0 z-30 bg-white border-t border-slate-200"
        >
          <div
            className={`max-w-6xl mx-auto h-14 grid ${
              currentUser?.role === 'admin' ? 'grid-cols-5' : 'grid-cols-4'
            } items-center`}
          >
            <button
              type="button"
              onClick={() => {
                setHomeTab('tests');
                setScreen('home');
                fetchTests();
              }}
              className={`h-full flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold border-t-2 transition-colors ${
                screen === 'home' && homeTab === 'tests'
                  ? 'border-[#0F294A] text-[#0F294A]'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              <ClipboardCheck className="w-5 h-5" />
              <span className="whitespace-nowrap">Testlar</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setHomeTab('classes');
                setScreen('home');
              }}
              className={`h-full flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold border-t-2 transition-colors ${
                screen === 'home' && homeTab === 'classes'
                  ? 'border-[#0F294A] text-[#0F294A]'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              <Users className="w-5 h-5" />
              <span className="whitespace-nowrap">Sinflar</span>
            </button>

            <button
              type="button"
              onClick={() => setShowPrintableModal(true)}
              className={`h-full flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold border-t-2 transition-colors ${
                showPrintableModal
                  ? 'border-[#0F294A] text-[#0F294A]'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              <Printer className="w-5 h-5" />
              <span className="whitespace-nowrap">Titul varaq</span>
            </button>

            <button
              type="button"
              onClick={() => {
                refreshStorageStats(activeVaultCode);
                setShowSettingsModal(true);
              }}
              className={`h-full flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold border-t-2 transition-colors ${
                showSettingsModal
                  ? 'border-[#0F294A] text-[#0F294A]'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              <Settings className="w-5 h-5" />
              <span className="whitespace-nowrap">Sozlamalar</span>
            </button>

            {currentUser?.role === 'admin' && (
              <button
                type="button"
                onClick={() => setShowAdminUsersModal(true)}
                className={`h-full flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold border-t-2 transition-colors ${
                  showAdminUsersModal
                    ? 'border-[#0F294A] text-[#0F294A]'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                <Shield className="w-5 h-5" />
                <span className="whitespace-nowrap">Admin</span>
              </button>
            )}
          </div>
        </nav>
      )}

      <OfflineIndicator
        pendingSyncCount={currentUser ? storageStats?.pendingCount ?? 0 : 0}
        syncing={syncing}
        onSyncNow={currentUser ? fetchTests : () => {}}
      />
    </div>
  );
}
