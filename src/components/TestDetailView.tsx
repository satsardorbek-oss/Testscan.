import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Camera,
  Download,
  FileDown,
  FileSpreadsheet,
  FileText,
  Printer,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Image as ImageIcon,
  Pencil,
  Check,
  X,
  BarChart2,
  Loader2,
} from 'lucide-react';
import {
  ANSWER_LETTERS,
  MILLIY_4_LETTERS,
  MILLIY_6_LETTERS,
  type AnswerValue,
  type CenterBranding,
  type ClassGroup,
  type OptionLetter,
  type StudentResult,
  type TestDetailPayload,
} from '../types.ts';
import {
  computeMilliyBallMetrics,
  exportTestResultsCsv,
  exportTestResultsExcel,
  exportTestResultsImage,
  exportTestResultsPdf,
  exportTestResultsWord,
  getGradeBadgeStyle,
  getMcKeyCount,
  getNormalizedQuestionPoints,
  getResultPointsDisplay,
  getTotalScorableItems,
  hasCustomQuestionPoints,
  isMilliy45Test,
  splitStudentName,
  type CertificateGrade,
} from '../utils.ts';
import { RaschChart } from './RaschChart.tsx';
import { authFetch } from '../authStore.ts';

interface TestDetailViewProps {
  detail: TestDetailPayload;
  classes?: ClassGroup[];
  branding?: CenterBranding;
  guestTrialRemaining?: number | null;
  guestRaschLocked?: boolean;
  onUnlockGuestFeature?: () => void;
  onBack: () => void;
  onStartScan: () => void;
  onDeleteResult: (resultId: string) => Promise<void>;
  onUpdateStudentInfo?: (
    resultId: string,
    payload: { student_last_name: string; student_first_name: string; student_id: string }
  ) => Promise<void>;
  onUpdateTest?: (payload: {
    title?: string;
    class_id?: string | null;
    class_name?: string | null;
    answer_key?: AnswerValue[];
    question_points?: number[];
  }) => Promise<void>;
  onDeleteTest: () => Promise<void>;
  onOpenPrintableSheet: () => void;
  onOpenResultsReport: () => void;
  onLoadFallbackImages?: (resultId: string) => Promise<string[]>;
}

type SubView = 'menu' | 'key' | 'papers' | 'analysis';
type MenuTab = 'info' | 'stats';
type AnalysisMode = 'items' | 'rasch';

function parsePointInput(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.');
  if (!normalized) return null;
  const num = Number(normalized);
  if (!Number.isFinite(num) || num <= 0 || num > 100) return null;
  return Math.round(num * 100) / 100;
}

function AuthIdentityThumb({
  url,
  studentName,
  compact = false,
  onZoom,
}: {
  url?: string | null;
  studentName: string;
  compact?: boolean;
  onZoom: (resolvedSrc: string, name: string) => void;
}) {
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(() =>
    url && url.startsWith('data:') ? url : null
  );

  useEffect(() => {
    if (!url || url.startsWith('local://')) {
      setResolvedSrc(null);
      return;
    }
    if (url.startsWith('data:')) {
      setResolvedSrc(url);
      return;
    }
    let cancelled = false;
    let objUrl: string | null = null;
    (async () => {
      try {
        const res = await authFetch(url);
        if (!res.ok) return;
        const blob = await res.blob();
        objUrl = URL.createObjectURL(blob);
        if (!cancelled) {
          setResolvedSrc(objUrl);
        } else {
          URL.revokeObjectURL(objUrl);
        }
      } catch {
        // ignore crop fetch errors
      }
    })();
    return () => {
      cancelled = true;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [url]);

  if (!resolvedSrc) return null;

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onZoom(resolvedSrc, studentName);
      }}
      className={`block border border-slate-300 bg-white overflow-hidden hover:border-[#0F294A] transition-colors cursor-zoom-in ${
        compact ? 'w-28 h-9 mt-1' : 'w-44 h-14'
      }`}
      title="O‘quvchining qo‘lda yozgan Familiya, Ism va ID skreenshotini kattalashtirish"
    >
      <img
        src={resolvedSrc}
        alt={`${studentName} — qo‘lyozma familiya, ism va ID`}
        referrerPolicy="no-referrer"
        className="w-full h-full object-contain bg-white"
      />
    </button>
  );
}

export function TestDetailView({
  detail,
  classes = [],
  branding,
  guestTrialRemaining = null,
  guestRaschLocked = false,
  onUnlockGuestFeature,
  onBack,
  onStartScan,
  onDeleteResult,
  onUpdateStudentInfo,
  onUpdateTest,
  onDeleteTest,
  onOpenPrintableSheet,
  onOpenResultsReport,
  onLoadFallbackImages,
}: TestDetailViewProps) {
  const { test, results, rasch } = detail;

  const [subView, setSubView] = useState<SubView>('menu');
  const [menuTab, setMenuTab] = useState<MenuTab>('info');
  const [analysisMode, setAnalysisMode] = useState<AnalysisMode>('items');

  const [confirmDeleteTest, setConfirmDeleteTest] = useState(false);
  const [deletingTest, setDeletingTest] = useState(false);
  const [confirmDeleteResultId, setConfirmDeleteResultId] = useState<string | null>(null);
  const [previewTarget, setPreviewTarget] = useState<{
    resultId: string;
    urls: string[];
  } | null>(null);
  const [resolvedPreviewUrls, setResolvedPreviewUrls] = useState<string[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [zoomIdentity, setZoomIdentity] = useState<{ src: string; name: string } | null>(null);
  const [exportingFmt, setExportingFmt] = useState<string | null>(null);
  const [raschSortBy, setRaschSortBy] = useState<'ball' | 'name'>('ball');

  // Test metadata edit modal state
  const [showEditMetaModal, setShowEditMetaModal] = useState(false);
  const [metaTitle, setMetaTitle] = useState(test.title);
  const [metaClassId, setMetaClassId] = useState(test.class_id ?? '');
  const [savingMeta, setSavingMeta] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);

  // Answer Key live editor state
  const isMilliy = isMilliy45Test(
    test.number_of_questions,
    test.test_format ?? test.answer_key.length
  );
  const mcCount = getMcKeyCount(test.number_of_questions, isMilliy);
  const totalScorable = getTotalScorableItems(test.number_of_questions, isMilliy);
  const customPointsEnabled = hasCustomQuestionPoints(test.answer_key, test.question_points);
  const normalizedPoints = getNormalizedQuestionPoints(test.answer_key, test.question_points);

  const [draftKey, setDraftKey] = useState<OptionLetter[]>(() =>
    test.answer_key.slice(0, mcCount) as OptionLetter[]
  );
  const [draftPointsRaw, setDraftPointsRaw] = useState<string[]>(() =>
    Array.from({ length: mcCount }, (_, idx) => {
      const val = normalizedPoints[idx] ?? 1;
      return val === 1 ? '' : String(val);
    })
  );
  const [savingKey, setSavingKey] = useState(false);
  const [keyStatusMsg, setKeyStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    setMetaTitle(test.title);
    setMetaClassId(test.class_id ?? '');
    const pts = getNormalizedQuestionPoints(test.answer_key, test.question_points);
    setDraftKey(test.answer_key.slice(0, mcCount) as OptionLetter[]);
    setDraftPointsRaw(
      Array.from({ length: mcCount }, (_, idx) => {
        const v = pts[idx] ?? 1;
        return v === 1 ? '' : String(v);
      })
    );
  }, [test, mcCount]);

  // Edit student state
  const [editingResult, setEditingResult] = useState<StudentResult | null>(null);
  const [editLastName, setEditLastName] = useState('');
  const [editFirstName, setEditFirstName] = useState('');
  const [editStudentId, setEditStudentId] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const startEditStudent = (r: StudentResult) => {
    const { familiya, ism } = splitStudentName(r);
    setEditingResult(r);
    setEditLastName(familiya === 'Nomsiz o‘quvchi' ? '' : familiya);
    setEditFirstName(ism);
    setEditStudentId(r.student_id || '');
  };

  const handleSaveStudentEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingResult || !onUpdateStudentInfo) return;
    setSavingEdit(true);
    try {
      await onUpdateStudentInfo(editingResult.id, {
        student_last_name: editLastName.trim(),
        student_first_name: editFirstName.trim(),
        student_id: editStudentId.trim(),
      });
      setEditingResult(null);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSaveMetaEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!onUpdateTest) return;
    const trimmed = metaTitle.trim();
    if (!trimmed) {
      setMetaError('Test nomini kiriting.');
      return;
    }
    setSavingMeta(true);
    setMetaError(null);
    try {
      const cls = classes.find((c) => c.id === metaClassId) ?? null;
      await onUpdateTest({
        title: trimmed,
        class_id: cls ? cls.id : null,
        class_name: cls ? cls.name : null,
      });
      setShowEditMetaModal(false);
    } catch (err) {
      setMetaError(err instanceof Error ? err.message : 'Saqlashda xatolik.');
    } finally {
      setSavingMeta(false);
    }
  };

  const handleSaveKeyChanges = async () => {
    if (!onUpdateTest || savingKey) return;
    setSavingKey(true);
    setKeyStatusMsg(null);
    try {
      const hasCustom = draftPointsRaw.some((v) => {
        const parsed = parsePointInput(v);
        return parsed !== null && parsed !== 1;
      });
      const nextPoints = hasCustom
        ? draftKey.map((_, idx) => parsePointInput(draftPointsRaw[idx] ?? '') ?? 1)
        : Array.from({ length: mcCount }, () => 1);
      await onUpdateTest({
        answer_key: draftKey,
        question_points: hasCustom
          ? isMilliy
            ? [...nextPoints, ...Array.from({ length: 20 }, () => 1)]
            : nextPoints
          : [],
      });
      setKeyStatusMsg('Kalit saqlandi va natijalar qayta hisoblandi.');
      window.setTimeout(() => setKeyStatusMsg(null), 2600);
    } catch (err) {
      setKeyStatusMsg(err instanceof Error ? err.message : 'Saqlab bo‘lmadi.');
    } finally {
      setSavingKey(false);
    }
  };

  useEffect(() => {
    if (!previewTarget || previewTarget.urls.length === 0) {
      setResolvedPreviewUrls([]);
      setPreviewLoading(false);
      return;
    }

    let cancelled = false;
    const createdUrls: string[] = [];
    setPreviewLoading(true);

    (async () => {
      const nextUrls: string[] = [];
      for (const url of previewTarget.urls) {
        if (url.startsWith('local://')) {
          continue;
        }
        try {
          const res = await authFetch(url);
          if (res.ok) {
            const blob = await res.blob();
            const objUrl = URL.createObjectURL(blob);
            createdUrls.push(objUrl);
            nextUrls.push(objUrl);
          }
        } catch {
          // skip failed remote image load
        }
      }

      if (nextUrls.length === 0 && onLoadFallbackImages) {
        try {
          const localUrls = await onLoadFallbackImages(previewTarget.resultId);
          for (const dUrl of localUrls) {
            if (dUrl) nextUrls.push(dUrl);
          }
        } catch {
          // ignore local fallback error
        }
      }

      if (!cancelled) {
        setResolvedPreviewUrls(nextUrls);
        setPreviewLoading(false);
      } else {
        for (const u of createdUrls) URL.revokeObjectURL(u);
      }
    })();

    return () => {
      cancelled = true;
      for (const u of createdUrls) URL.revokeObjectURL(u);
    };
  }, [previewTarget, onLoadFallbackImages]);

  const raschScale = {
    meanTheta: rasch.mean_theta,
    sdTheta: rasch.sd_theta,
  };

  const enrichedResults = results.map((r) => ({
    result: r,
    metrics: computeMilliyBallMetrics(r.theta, r.score_percent, raschScale),
    pts: getResultPointsDisplay(r, test, totalScorable),
  }));

  const ballValues = enrichedResults
    .map((e) => e.metrics.ball)
    .filter((b): b is number => b !== null);
  const avgBall =
    ballValues.length > 0
      ? Math.round((ballValues.reduce((s, b) => s + b, 0) / ballValues.length) * 100) / 100
      : null;

  const avgScore =
    results.length > 0
      ? Math.round((results.reduce((s, r) => s + r.score_percent, 0) / results.length) * 10) / 10
      : null;

  const gradeCounts: Record<CertificateGrade, number> = {
    'A+': 0,
    A: 0,
    'B+': 0,
    B: 0,
    'C+': 0,
    C: 0,
    '—': 0,
  };
  for (const e of enrichedResults) {
    gradeCounts[e.metrics.daraja]++;
  }

  // Item analysis response distribution across A..D / A..F / ✓✗
  const itemAnalysisRows = useMemo(() => {
    return Array.from({ length: totalScorable }, (_, idx) => {
      const raschItem = rasch.items[idx];
      const isOpenAb = isMilliy && idx >= 35;
      const options: readonly AnswerValue[] = isOpenAb
        ? ['1', '0']
        : isMilliy && idx >= 32
        ? MILLIY_6_LETTERS
        : ANSWER_LETTERS;
      const correctVal = test.answer_key[idx];

      const counts: Record<string, number> = {};
      for (const o of options) counts[o] = 0;
      let blankCount = 0;
      let correctCount = 0;

      for (const r of results) {
        const ans = r.answers[idx];
        if (!ans) {
          blankCount++;
        } else {
          counts[ans] = (counts[ans] ?? 0) + 1;
          if (ans === correctVal) correctCount++;
        }
      }

      const total = results.length;
      const pct = total > 0 ? Math.round((correctCount / total) * 100) : 0;
      const label = raschItem?.item_label ?? String(idx + 1);

      return {
        idx,
        label,
        isOpenAb,
        options,
        correctVal,
        counts,
        blankCount,
        total,
        pct,
        difficulty: raschItem?.difficulty ?? null,
      };
    });
  }, [totalScorable, rasch.items, isMilliy, test.answer_key, results]);

  const handleConfirmDeleteTest = async () => {
    setDeletingTest(true);
    try {
      await onDeleteTest();
    } finally {
      setDeletingTest(false);
    }
  };

  const handleRunExport = async (fmt: string, fn: () => void | Promise<void>) => {
    setExportingFmt(fmt);
    try {
      await fn();
    } finally {
      setExportingFmt(null);
    }
  };

  const shortDate = (test.created_date || '').slice(0, 10);
  const maxPointsSum =
    Math.round(normalizedPoints.reduce((s, p) => s + p, 0) * 100) / 100;

  const isKeyDirty = useMemo(() => {
    for (let i = 0; i < mcCount; i++) {
      if (draftKey[i] !== test.answer_key[i]) return true;
      const draftPt = parsePointInput(draftPointsRaw[i] ?? '') ?? 1;
      const origPt = normalizedPoints[i] ?? 1;
      if (Math.abs(draftPt - origPt) > 0.001) return true;
    }
    return false;
  }, [draftKey, draftPointsRaw, mcCount, normalizedPoints, test.answer_key]);

  return (
    <div className="min-h-[calc(100vh-3.5rem)] bg-white sm:rounded-xl sm:border sm:border-slate-200 overflow-hidden pb-24 sm:pb-8">
      {/* ZIPGRADE TOP NAVY BAR */}
      <div className="sticky top-0 z-20 bg-[#0F294A] text-white h-[52px] px-3 sm:px-5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => {
              if (subView === 'menu') {
                onBack();
              } else {
                setSubView('menu');
              }
            }}
            className="min-h-[40px] min-w-[40px] -ml-1.5 rounded-lg text-white hover:bg-white/10 inline-flex items-center justify-center transition-colors shrink-0"
            aria-label={subView === 'menu' ? 'Testlarga qaytish' : 'Menyuga qaytish'}
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-base font-semibold tracking-wide truncate font-display">
            {subView === 'menu'
              ? 'Test menyusi'
              : subView === 'key'
              ? 'Kalitni tahrirlash'
              : subView === 'papers'
              ? 'Varaqlarni ko‘rish'
              : analysisMode === 'items'
              ? 'Savollar tahlili'
              : 'Rasch tahlili'}
          </h1>
        </div>

        {/* Right contextual actions */}
        <div className="flex items-center gap-1 shrink-0">
          {subView === 'menu' && (
            <>
              {onUpdateTest && (
                <button
                  type="button"
                  onClick={() => {
                    setMetaTitle(test.title);
                    setMetaClassId(test.class_id ?? '');
                    setMetaError(null);
                    setShowEditMetaModal(true);
                  }}
                  className="min-h-[40px] min-w-[40px] rounded-lg text-white/90 hover:text-white hover:bg-white/10 inline-flex items-center justify-center transition-colors"
                  title="Test nomi va sinfini tahrirlash"
                  aria-label="Test nomi va sinfini tahrirlash"
                >
                  <Pencil className="w-4 h-4" />
                </button>
              )}
              {!confirmDeleteTest ? (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteTest(true)}
                  className="min-h-[40px] min-w-[40px] rounded-lg text-white/90 hover:text-white hover:bg-white/10 inline-flex items-center justify-center transition-colors"
                  title="Testni o‘chirish"
                  aria-label="Testni o‘chirish"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              ) : (
                <div className="flex items-center gap-1.5 bg-white/15 px-2 py-1 rounded-lg">
                  <span className="text-[11px] font-medium">O‘chirilsinmi?</span>
                  <button
                    type="button"
                    disabled={deletingTest}
                    onClick={handleConfirmDeleteTest}
                    className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-semibold"
                  >
                    {deletingTest ? '...' : 'Ha'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteTest(false)}
                    className="px-2 py-0.5 rounded bg-white/20 text-white text-[11px] font-semibold"
                  >
                    Yo‘q
                  </button>
                </div>
              )}
            </>
          )}

          {subView === 'papers' && (
            <>
              <button
                type="button"
                onClick={onStartScan}
                className="min-h-[40px] px-2.5 rounded-lg text-white hover:bg-white/10 inline-flex items-center gap-1.5 text-xs font-semibold transition-colors"
                title="Yangi varaq skanerlash"
              >
                <Camera className="w-4 h-4" />
                <span className="hidden sm:inline">Skanerlash</span>
              </button>
              <button
                type="button"
                onClick={onOpenResultsReport}
                disabled={results.length === 0}
                className="min-h-[40px] min-w-[40px] rounded-lg text-white hover:bg-white/10 disabled:opacity-40 inline-flex items-center justify-center transition-colors"
                title="Natijalarni eksport qilish"
                aria-label="Natijalarni eksport qilish"
              >
                <FileDown className="w-4 h-4" />
              </button>
            </>
          )}

          {subView === 'analysis' && (
            <button
              type="button"
              onClick={onOpenResultsReport}
              disabled={results.length === 0}
              className="min-h-[40px] min-w-[40px] rounded-lg text-white hover:bg-white/10 disabled:opacity-40 inline-flex items-center justify-center transition-colors"
              title="Hisobot va eksport"
              aria-label="Hisobot va eksport"
            >
              <FileDown className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Sub-header Context Strip: Nomi + secondary meta */}
      <div className="border-b border-slate-200 bg-white px-4 sm:px-5 py-2.5">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
          <span className="text-xs text-slate-500">Test nomi:</span>
          <span className="font-semibold text-slate-900">{test.title}</span>
        </div>
        {subView === 'papers' && (
          <p className="text-xs text-slate-600 mt-0.5 font-mono tabular-nums">
            Tekshirilgan varaqlar: <span className="font-semibold text-slate-900">{results.length}</span>
          </p>
        )}
        {subView === 'analysis' && (
          <p className="text-xs text-slate-600 mt-0.5">
            Sinf: <span className="font-semibold text-slate-900">{test.class_name || 'Barcha sinflar'}</span>
          </p>
        )}
      </div>

      {/* ============================================================
          SUB-VIEW 1: QUIZ MENU (Screenshot 6)
         ============================================================ */}
      {subView === 'menu' && (
        <div>
          {/* Underlined 2-Tab Strip: MA'LUMOTLAR | STATISTIKA */}
          <div className="grid grid-cols-2 border-b border-slate-200 bg-white">
            <button
              type="button"
              onClick={() => setMenuTab('info')}
              className={`min-h-[44px] py-2.5 text-xs sm:text-sm font-semibold uppercase tracking-wide border-b-2 transition-colors whitespace-nowrap ${
                menuTab === 'info'
                  ? 'border-[#0F294A] text-[#0F294A]'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              Ma’lumotlar
            </button>
            <button
              type="button"
              onClick={() => setMenuTab('stats')}
              className={`min-h-[44px] py-2.5 text-xs sm:text-sm font-semibold uppercase tracking-wide border-b-2 transition-colors whitespace-nowrap ${
                menuTab === 'stats'
                  ? 'border-[#0F294A] text-[#0F294A]'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              Statistika
            </button>
          </div>

          {menuTab === 'info' && (
            <div className="p-4 sm:p-6 space-y-5 max-w-2xl mx-auto">
              {/* Outlined Metadata Box */}
              <div className="border border-slate-300 bg-white divide-y divide-slate-200 text-sm">
                <div className="px-4 py-2.5 flex items-center justify-between gap-4">
                  <span className="text-slate-500 text-xs sm:text-sm">Sinf</span>
                  <span className="font-medium text-slate-900 text-right">
                    {test.class_name || 'Sinfsiz'}
                  </span>
                </div>
                <div className="px-4 py-2 flex items-center justify-between gap-4">
                  <span className="text-slate-500 text-xs sm:text-sm">Titul varaq</span>
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-slate-900 font-mono tabular-nums">
                      {isMilliy
                        ? '45 savol (Milliy)'
                        : `${test.number_of_questions} ta savol`}
                    </span>
                    <button
                      type="button"
                      onClick={onOpenPrintableSheet}
                      className="min-h-[34px] px-2.5 py-1 rounded bg-[#0F294A] text-white hover:bg-[#173B6B] inline-flex items-center gap-1.5 text-xs font-semibold transition-colors"
                      title="Titul varag‘ini PNG / PDF yuklab olish"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Titul</span>
                    </button>
                  </div>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between gap-4">
                  <span className="text-slate-500 text-xs sm:text-sm">Sana</span>
                  <span className="font-medium text-slate-900 font-mono tabular-nums">
                    {shortDate}
                  </span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between gap-4">
                  <span className="text-slate-500 text-xs sm:text-sm">Varaqlar</span>
                  <span className="font-semibold text-slate-900 font-mono tabular-nums">
                    {results.length}
                  </span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between gap-4">
                  <span className="text-slate-500 text-xs sm:text-sm">Savollar / Ball</span>
                  <span className="font-medium text-slate-900 font-mono tabular-nums">
                    {totalScorable} ta
                    {customPointsEnabled ? ` · Max ${maxPointsSum} b` : ''}
                  </span>
                </div>
              </div>

              {/* Centered Stack of Navy Action Buttons (ZipGrade Quiz Menu Style) */}
              <div className="max-w-sm mx-auto space-y-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setSubView('key')}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded bg-[#0F294A] hover:bg-[#173B6B] active:scale-[0.99] text-white text-xs sm:text-sm font-semibold uppercase tracking-wide transition-all"
                >
                  Kalitni tahrirlash
                </button>
                <button
                  type="button"
                  onClick={onStartScan}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded bg-[#0F294A] hover:bg-[#173B6B] active:scale-[0.99] text-white text-xs sm:text-sm font-semibold uppercase tracking-wide transition-all inline-flex items-center justify-center gap-2"
                >
                  <Camera className="w-4 h-4" />
                  <span>
                    {guestTrialRemaining === null
                      ? 'Varaqlarni skanerlash'
                      : guestTrialRemaining > 0
                      ? `Varaqlarni skanerlash (${guestTrialRemaining})`
                      : 'Skanerlashni faollashtirish'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setSubView('papers')}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded bg-[#0F294A] hover:bg-[#173B6B] active:scale-[0.99] text-white text-xs sm:text-sm font-semibold uppercase tracking-wide transition-all"
                >
                  Varaqlarni ko‘rish ({results.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAnalysisMode('items');
                    setSubView('analysis');
                  }}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded bg-[#0F294A] hover:bg-[#173B6B] active:scale-[0.99] text-white text-xs sm:text-sm font-semibold uppercase tracking-wide transition-all"
                >
                  Savollar tahlili
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAnalysisMode('rasch');
                    setSubView('analysis');
                  }}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded bg-[#0F294A] hover:bg-[#173B6B] active:scale-[0.99] text-white text-xs sm:text-sm font-semibold uppercase tracking-wide transition-all inline-flex items-center justify-center gap-2"
                >
                  <BarChart2 className="w-4 h-4" />
                  <span>Rasch va hisobotlar</span>
                </button>
              </div>
            </div>
          )}

          {menuTab === 'stats' && (
            <div className="p-4 sm:p-6 space-y-5 max-w-3xl mx-auto">
              {/* Summary Metrics */}
              <div className="border border-slate-200 bg-white grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
                <div className="p-4">
                  <p className="text-xs text-slate-500">Skanerlangan</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {results.length}
                  </p>
                </div>
                <div className="p-4">
                  <p className="text-xs text-slate-500">O‘rtacha T ball (0–75)</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {avgBall !== null ? avgBall.toFixed(2) : '—'}
                  </p>
                </div>
                <div className="p-4">
                  <p className="text-xs text-slate-500">O‘rtacha natija (%)</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {avgScore !== null ? `${avgScore}%` : '—'}
                  </p>
                </div>
                <div className="p-4">
                  <p className="text-xs text-slate-500">Guruh qobiliyati (μ)</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {guestRaschLocked
                      ? 'Qulfda'
                      : rasch.mean_theta !== null
                      ? rasch.mean_theta > 0
                        ? `+${rasch.mean_theta.toFixed(2)}`
                        : rasch.mean_theta.toFixed(2)
                      : '—'}
                  </p>
                </div>
              </div>

              {/* Certificate Grades Summary */}
              <div className="border border-slate-200 bg-white p-4 space-y-2.5">
                <p className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                  Sertifikat darajalari taqsimoti
                </p>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {(['A+', 'A', 'B+', 'B', 'C+', 'C'] as CertificateGrade[]).map((g) => (
                    <span
                      key={g}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border font-mono tabular-nums font-semibold ${getGradeBadgeStyle(
                        g
                      )}`}
                    >
                      <span>{g}:</span>
                      <span>{gradeCounts[g]}</span>
                    </span>
                  ))}
                  {gradeCounts['—'] > 0 && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 bg-slate-50 text-slate-600 font-mono tabular-nums">
                      <span>&lt;46:</span>
                      <span>{gradeCounts['—']}</span>
                    </span>
                  )}
                </div>
              </div>

              {/* Exports Bar */}
              <div className="border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                    Natijalarni yuklab olish (5+ format)
                  </p>
                  <button
                    type="button"
                    disabled={results.length === 0}
                    onClick={onOpenResultsReport}
                    className="text-xs font-semibold text-[#0F294A] hover:underline disabled:opacity-40"
                  >
                    To‘liq hisobot oynasi →
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={results.length === 0 || exportingFmt !== null}
                    onClick={() =>
                      handleRunExport('pdf', () =>
                        exportTestResultsPdf(test, results, branding, raschScale)
                      )
                    }
                    className="min-h-[40px] px-3.5 py-1.5 rounded bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#173B6B] disabled:opacity-45 inline-flex items-center gap-1.5"
                  >
                    <FileDown className="w-3.5 h-3.5" />
                    <span>PDF</span>
                  </button>
                  <button
                    type="button"
                    disabled={results.length === 0 || exportingFmt !== null}
                    onClick={() =>
                      handleRunExport('xlsx', () => exportTestResultsExcel(test, results, rasch))
                    }
                    className="min-h-[40px] px-3.5 py-1.5 rounded border border-slate-300 bg-white text-[#0F294A] text-xs font-semibold hover:bg-slate-50 disabled:opacity-45 inline-flex items-center gap-1.5"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>Excel (.xlsx)</span>
                  </button>
                  <button
                    type="button"
                    disabled={results.length === 0 || exportingFmt !== null}
                    onClick={() =>
                      handleRunExport('docx', () =>
                        exportTestResultsWord(test, results, branding, raschScale)
                      )
                    }
                    className="min-h-[40px] px-3.5 py-1.5 rounded border border-slate-300 bg-white text-[#0F294A] text-xs font-semibold hover:bg-slate-50 disabled:opacity-45 inline-flex items-center gap-1.5"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>{exportingFmt === 'docx' ? '...' : 'Word (.docx)'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={results.length === 0 || exportingFmt !== null}
                    onClick={() =>
                      handleRunExport('png', () =>
                        exportTestResultsImage(test, results, 'png', branding, raschScale)
                      )
                    }
                    className="min-h-[40px] px-3.5 py-1.5 rounded border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-45 inline-flex items-center gap-1.5"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>PNG</span>
                  </button>
                  <button
                    type="button"
                    disabled={results.length === 0 || exportingFmt !== null}
                    onClick={() =>
                      handleRunExport('jpg', () =>
                        exportTestResultsImage(test, results, 'jpg', branding, raschScale)
                      )
                    }
                    className="min-h-[40px] px-3.5 py-1.5 rounded border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-45 inline-flex items-center gap-1.5"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>JPG</span>
                  </button>
                  <button
                    type="button"
                    disabled={results.length === 0}
                    onClick={() => exportTestResultsCsv(test, results, raschScale)}
                    className="min-h-[40px] px-3.5 py-1.5 rounded border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-45 inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>CSV</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ============================================================
          SUB-VIEW 2: QUIZ KEY EDITOR (Screenshot 4)
         ============================================================ */}
      {subView === 'key' && (
        <div>
          {/* Underlined Version Tab Strip */}
          <div className="border-b border-slate-200 bg-white px-4">
            <div className="inline-flex border-b-2 border-[#0F294A] py-2.5 px-3 text-xs font-semibold uppercase tracking-wide text-[#0F294A]">
              A: Asosiy kalit
            </div>
          </div>

          {/* 2-Button Action Strip matching ZipGrade Edit Key */}
          <div className="p-3 sm:px-5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2">
            <div className="grid grid-cols-2 gap-2.5 w-full sm:w-auto sm:min-w-[340px]">
              <button
                type="button"
                onClick={onOpenPrintableSheet}
                className="min-h-[42px] px-3 py-2 rounded bg-[#0F294A] hover:bg-[#173B6B] text-white text-xs font-semibold uppercase tracking-wide inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <Printer className="w-4 h-4" />
                <span>Titul varaq</span>
              </button>
              <button
                type="button"
                onClick={handleSaveKeyChanges}
                disabled={savingKey || !onUpdateTest || !isKeyDirty}
                className="min-h-[42px] px-3 py-2 rounded bg-[#0F294A] hover:bg-[#173B6B] disabled:opacity-45 text-white text-xs font-semibold uppercase tracking-wide inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                {savingKey ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                <span>{savingKey ? 'Saqlanmoqda...' : 'Saqlash'}</span>
              </button>
            </div>
            {keyStatusMsg && (
              <p className="text-xs font-semibold text-[#0F294A]">{keyStatusMsg}</p>
            )}
          </div>

          {/* Hairline-Divided Circular Bubbles Answer Key Rows */}
          <div className="divide-y divide-slate-200 bg-white max-w-3xl mx-auto">
            {draftKey.map((selected, idx) => {
              const qNum = idx + 1;
              const letters = isMilliy
                ? qNum <= 32
                  ? MILLIY_4_LETTERS
                  : MILLIY_6_LETTERS
                : ANSWER_LETTERS;
              return (
                <div
                  key={qNum}
                  className="px-4 sm:px-5 py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 sm:gap-5">
                    <span className="w-9 text-right font-mono tabular-nums text-sm font-semibold text-slate-900">
                      {qNum}:
                    </span>
                    <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
                      {letters.map((letter) => {
                        const active = selected === letter;
                        return (
                          <button
                            key={letter}
                            type="button"
                            onClick={() => {
                              setKeyStatusMsg(null);
                              setDraftKey((prev) => {
                                const next = [...prev];
                                next[idx] = letter;
                                return next;
                              });
                            }}
                            className={`w-10 h-10 rounded-full font-mono text-sm font-semibold border transition-colors flex items-center justify-center ${
                              active
                                ? 'bg-[#0F294A] border-[#0F294A] text-white'
                                : 'bg-white border-slate-400 text-slate-600 hover:border-[#0F294A] hover:text-[#0F294A]'
                            }`}
                            aria-label={`${qNum}-savol: ${letter}`}
                            aria-pressed={active}
                          >
                            {letter}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={draftPointsRaw[idx] ?? ''}
                      onChange={(e) => {
                        const val = e.target.value.replace(/[^0-9.,]/g, '').slice(0, 5);
                        setDraftPointsRaw((prev) => {
                          const next = [...prev];
                          next[idx] = val;
                          return next;
                        });
                      }}
                      placeholder="1"
                      aria-label={`${qNum}-savol bali`}
                      className="w-11 h-9 px-1 rounded border border-slate-300 bg-white text-center font-mono tabular-nums text-xs font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0F294A]"
                    />
                    <span className="text-xs text-slate-500 font-mono">b</span>
                  </div>
                </div>
              );
            })}
          </div>

          {isMilliy && (
            <p className="px-4 py-3 text-xs text-slate-600 border-t border-slate-200 max-w-3xl mx-auto">
              36–45 savollarning (a va b qismlari) natijasi varaqdagi ustoz bo‘yagan ✓ / ✗ doirachalaridan olinadi.
            </p>
          )}
        </div>
      )}

      {/* ============================================================
          SUB-VIEW 3: REVIEW PAPERS (Screenshot 1)
         ============================================================ */}
      {subView === 'papers' && (
        <div>
          {results.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-base font-semibold text-slate-900">
                Hali birorta varaq skanerlanmagan
              </p>
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                O‘quvchilarning javob varaqlarini kamera orqali ketma-ket tekshiring.
              </p>
              <button
                type="button"
                onClick={onStartScan}
                className="min-h-[46px] px-6 py-2.5 rounded bg-[#0F294A] text-white text-sm font-semibold hover:bg-[#173B6B] inline-flex items-center gap-2 transition-colors"
              >
                <Camera className="w-5 h-5" />
                <span>Varaqlarni skanerlash</span>
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 bg-white">
              {enrichedResults.map(({ result: r, metrics, pts }) => (
                <div
                  key={r.id}
                  className="px-4 sm:px-5 py-3 flex items-start justify-between gap-3 hover:bg-[#0F294A]/[0.02]"
                >
                  {/* Left: Identity Crop Thumbnail + Student Name/Meta + Actions */}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    {r.identity_crop_url ? (
                      <AuthIdentityThumb
                        url={r.identity_crop_url}
                        studentName={r.student_name}
                        onZoom={(src, name) => setZoomIdentity({ src, name })}
                      />
                    ) : null}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {r.student_name}
                      </p>
                      {r.student_id && (
                        <span className="text-xs font-mono tabular-nums text-slate-500">
                          ID: {r.student_id}
                        </span>
                      )}
                      {r.needs_review ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-800">
                          <AlertTriangle className="w-3 h-3 text-amber-600" />
                          Shubhali
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                          Tasdiqlangan
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 font-mono tabular-nums">
                      <span>
                        θ ={' '}
                        {r.theta !== null
                          ? r.theta > 0
                            ? `+${r.theta.toFixed(2)}`
                            : r.theta.toFixed(2)
                          : 'Chegaraviy'}
                      </span>
                      {metrics.blok1Ball !== null && (
                        <span>
                          · 1-b: {metrics.blok1Ball.toFixed(1)} · 2-b: {metrics.blok2Ball?.toFixed(1)}
                        </span>
                      )}
                      {customPointsEnabled && (
                        <span>
                          · {pts.earned}/{pts.max} b
                        </span>
                      )}
                    </div>

                    {/* Row Actions */}
                    <div className="flex items-center gap-1 pt-0.5">
                      {onUpdateStudentInfo && (
                        <button
                          type="button"
                          onClick={() => startEditStudent(r)}
                          className="min-h-[34px] px-2 rounded text-xs font-medium text-slate-600 hover:text-[#0F294A] hover:bg-slate-100 inline-flex items-center gap-1"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Tahrirlash</span>
                        </button>
                      )}
                      {(r.image_urls?.length || r.image_url) && (
                        <button
                          type="button"
                          onClick={() => {
                            const urls =
                              r.image_urls && r.image_urls.length > 0
                                ? r.image_urls
                                : r.image_url
                                ? [r.image_url]
                                : [];
                            if (urls.length > 0) {
                              setPreviewTarget({ resultId: r.id, urls });
                            }
                          }}
                          className="min-h-[34px] px-2 rounded text-xs font-medium text-slate-600 hover:text-[#0F294A] hover:bg-slate-100 inline-flex items-center gap-1"
                        >
                          <ImageIcon className="w-3.5 h-3.5" />
                          <span>Varaq rasmi</span>
                        </button>
                      )}
                      {confirmDeleteResultId === r.id ? (
                        <div className="inline-flex items-center gap-1 ml-1">
                          <button
                            type="button"
                            onClick={async () => {
                              await onDeleteResult(r.id);
                              setConfirmDeleteResultId(null);
                            }}
                            className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-semibold"
                          >
                            O‘chirish
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteResultId(null)}
                            className="px-2 py-1 rounded border border-slate-300 text-[11px] text-slate-600"
                          >
                            Yo‘q
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteResultId(r.id)}
                          className="min-h-[34px] px-2 rounded text-xs font-medium text-slate-500 hover:text-rose-600 hover:bg-rose-50 inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Right: ZipGrade Score Column */}
                  <div className="text-right shrink-0 font-mono tabular-nums">
                    <p className="text-xs text-slate-500">
                      {r.correct_count} / {totalScorable}
                    </p>
                    <p className="text-lg font-bold text-slate-900 leading-tight mt-0.5">
                      {metrics.ball !== null ? metrics.ball.toFixed(1) : `${r.score_percent}`}
                    </p>
                    <div className="mt-1 flex items-center justify-end gap-1.5">
                      <span className="text-[11px] text-slate-500">
                        {metrics.ball !== null ? `${r.score_percent}%` : '%'}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[11px] font-bold ${getGradeBadgeStyle(
                          metrics.daraja
                        )}`}
                      >
                        {metrics.daraja}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ============================================================
          SUB-VIEW 4: ITEM ANALYSIS & RASCH (Screenshot 3 + JMLE)
         ============================================================ */}
      {subView === 'analysis' && (
        <div>
          <div className="grid grid-cols-2 border-b border-slate-200 bg-white">
            <button
              type="button"
              onClick={() => setAnalysisMode('items')}
              className={`min-h-[44px] py-2.5 text-xs sm:text-sm font-semibold uppercase tracking-wide border-b-2 transition-colors whitespace-nowrap ${
                analysisMode === 'items'
                  ? 'border-[#0F294A] text-[#0F294A]'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              Savollar tahlili
            </button>
            <button
              type="button"
              onClick={() => setAnalysisMode('rasch')}
              className={`min-h-[44px] py-2.5 text-xs sm:text-sm font-semibold uppercase tracking-wide border-b-2 transition-colors whitespace-nowrap ${
                analysisMode === 'rasch'
                  ? 'border-[#0F294A] text-[#0F294A]'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              Rasch (JMLE)
            </button>
          </div>

          {analysisMode === 'items' && (
            <div className="bg-white">
              {results.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  Savollar tahlili uchun kamida 1 ta varaq skanerlang.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <th className="py-2.5 px-3 w-12">#</th>
                        <th className="py-2.5 px-3 text-right w-16">Foiz</th>
                        <th className="py-2.5 px-3">Javoblar taqsimoti</th>
                        <th className="py-2.5 px-3 text-right w-16">b</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-sm">
                      {itemAnalysisRows.map((row) => (
                        <tr key={row.idx} className="hover:bg-slate-50/60">
                          <td className="py-2.5 px-3 font-mono tabular-nums font-semibold text-slate-900">
                            {row.label}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-slate-800">
                            {row.pct}%
                          </td>
                          <td className="py-2 px-3">
                            <div className="flex items-end gap-2.5 sm:gap-3.5">
                              {row.options.map((opt) => {
                                const count = row.counts[opt] ?? 0;
                                const frac = row.total > 0 ? count / row.total : 0;
                                const barH = count > 0 ? Math.max(4, Math.round(frac * 32)) : 0;
                                const isCorrect = opt === row.correctVal;
                                const displayOpt =
                                  opt === '1' ? '✓' : opt === '0' ? '✗' : opt;
                                return (
                                  <div
                                    key={opt}
                                    className="flex flex-col items-center w-6 shrink-0"
                                  >
                                    <div className="h-8 w-full flex items-end justify-center border-b border-slate-200">
                                      {barH > 0 && (
                                        <div
                                          className={`w-4 rounded-t-[2px] ${
                                            isCorrect ? 'bg-[#0F294A]' : 'bg-rose-600'
                                          }`}
                                          style={{ height: `${barH}px` }}
                                        />
                                      )}
                                    </div>
                                    <span
                                      className={`text-[11px] font-mono font-bold mt-0.5 leading-none ${
                                        isCorrect ? 'text-[#0F294A]' : 'text-rose-700'
                                      }`}
                                    >
                                      {displayOpt}
                                    </span>
                                    <span className="text-[10px] font-mono tabular-nums text-slate-600 leading-tight">
                                      {count}
                                    </span>
                                  </div>
                                );
                              })}
                              {row.blankCount > 0 && (
                                <div className="flex flex-col items-center w-6 shrink-0">
                                  <div className="h-8 w-full flex items-end justify-center border-b border-slate-200">
                                    <div
                                      className="w-4 rounded-t-[2px] bg-slate-400"
                                      style={{
                                        height: `${Math.max(
                                          4,
                                          Math.round((row.blankCount / row.total) * 32)
                                        )}px`,
                                      }}
                                    />
                                  </div>
                                  <span className="text-[11px] font-mono font-bold text-slate-500 mt-0.5 leading-none">
                                    —
                                  </span>
                                  <span className="text-[10px] font-mono tabular-nums text-slate-500 leading-tight">
                                    {row.blankCount}
                                  </span>
                                </div>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-xs text-slate-700">
                            {row.difficulty !== null
                              ? row.difficulty > 0
                                ? `+${row.difficulty.toFixed(2)}`
                                : row.difficulty.toFixed(2)
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {analysisMode === 'rasch' && guestRaschLocked && (
            <div className="m-4 rounded-xl border border-amber-300 bg-amber-50 p-6 sm:p-8 text-center space-y-3">
              <p className="text-base font-bold text-amber-950 font-display">
                Mehmon rejimida 1 ta test uchun Rasch tahlili bepul
              </p>
              <p className="text-xs sm:text-sm text-amber-900 max-w-lg mx-auto leading-relaxed">
                Siz birinchi testingizda 20 tagacha varaqni bepul Rasch qildingiz. Barcha keyingi testlarda cheksiz Rasch tahlili va skanerlashni ochish uchun Telegram orqali login, parol va promokod oling.
              </p>
              {onUnlockGuestFeature && (
                <button
                  type="button"
                  onClick={onUnlockGuestFeature}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-amber-900 text-white text-xs sm:text-sm font-semibold hover:bg-amber-800 transition-colors inline-flex items-center gap-2"
                >
                  <span>Promokod bilan ochish</span>
                </button>
              )}
            </div>
          )}

          {analysisMode === 'rasch' && !guestRaschLocked && (
            <div className="p-4 sm:p-5 space-y-5">
              {rasch.low_sample_warning && (
                <div
                  role="status"
                  className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3"
                >
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div className="text-sm text-amber-900">
                    <p className="font-semibold">Ogohlantirish: natijalar beqaror bo‘lishi mumkin</p>
                    <p className="text-xs text-amber-800 mt-0.5">
                      30 tadan kam o‘quvchi skanerlangan (hozir: {rasch.total_students} ta). Ishonchli Rasch (JMLE) baholash uchun kamida 30 ta o‘quvchi tavsiya etiladi.
                    </p>
                  </div>
                </div>
              )}

              {/* JMLE Model Summary */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h3 className="text-base font-semibold text-slate-900 font-display">
                    JMLE (Joint Maximum Likelihood) model holati
                  </h3>
                  <span className="text-xs font-mono tabular-nums text-slate-600">
                    Z = (θ − μ)/σ · T = 50 + 10Z
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 text-sm">
                  <div>
                    <p className="text-xs text-slate-500">Baholangan o‘quvchilar</p>
                    <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {rasch.estimated_students} / {rasch.total_students}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Baholangan qismlar</p>
                    <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {rasch.estimated_items} / {totalScorable}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Guruh μ / σ</p>
                    <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {rasch.mean_theta !== null ? rasch.mean_theta.toFixed(2) : '—'} /{' '}
                      {rasch.sd_theta !== null ? rasch.sd_theta.toFixed(2) : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Chegaraviy</p>
                    <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {rasch.excluded_students} o‘q · {rasch.excluded_items} qism
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Iteratsiyalar</p>
                    <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {rasch.iterations > 0 ? `${rasch.iterations} qadam` : '—'}
                    </p>
                  </div>
                </div>
              </div>

              <RaschChart
                items={rasch.items}
                meanTheta={rasch.mean_theta}
                sdTheta={rasch.sd_theta}
                studentThetas={results.map((r) => ({
                  studentName: r.student_name,
                  theta: r.theta,
                  scorePercent: r.score_percent,
                }))}
              />

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                {/* Item Difficulty Table */}
                <div className="lg:col-span-6 rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="px-4 py-3.5 border-b border-slate-100">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Har bir savolning qiyinligi (b)
                    </h3>
                  </div>
                  <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                        <tr>
                          <th className="py-2.5 px-3.5">#</th>
                          <th className="py-2.5 px-3">Kalit</th>
                          <th className="py-2.5 px-3 text-right">To‘g‘ri %</th>
                          <th className="py-2.5 px-3 text-right">Qiyinlik (b)</th>
                          <th className="py-2.5 px-3 text-right">SE</th>
                          <th className="py-2.5 px-3.5">Holat</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {rasch.items.map((item) => (
                          <tr key={item.question_number} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-3.5 font-mono tabular-nums font-semibold text-slate-900">
                              {item.item_label}
                            </td>
                            <td className="py-2.5 px-3 font-mono font-semibold text-slate-700">
                              {item.correct_answer === '1' ? '✓' : item.correct_answer}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                              {item.total_students > 0 ? `${item.correct_percent}%` : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                              {item.difficulty !== null
                                ? item.difficulty > 0
                                  ? `+${item.difficulty.toFixed(2)}`
                                  : item.difficulty.toFixed(2)
                                : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">
                              {item.se !== null ? item.se.toFixed(2) : '—'}
                            </td>
                            <td className="py-2.5 px-3.5 text-xs">
                              {item.excluded_reason === 'all_correct' ? (
                                <span className="text-emerald-700">100% to‘g‘ri</span>
                              ) : item.excluded_reason === 'all_wrong' ? (
                                <span className="text-rose-700">0% to‘g‘ri</span>
                              ) : item.excluded_reason === 'insufficient_data' ? (
                                <span className="text-slate-400">Yetarli emas</span>
                              ) : (
                                <span className="text-slate-600">Baholandi</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Student Ability, Identity Crop & Milliy Ball Table */}
                <div className="lg:col-span-6 rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">
                      O‘quvchilar (skreenshot, θ va T Ball)
                    </h3>
                    <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 text-[11px] font-semibold">
                      <button
                        type="button"
                        onClick={() => setRaschSortBy('ball')}
                        className={`px-2 py-1 rounded-md transition-colors ${
                          raschSortBy === 'ball'
                            ? 'bg-white text-[#0F294A] shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Ball
                      </button>
                      <button
                        type="button"
                        onClick={() => setRaschSortBy('name')}
                        className={`px-2 py-1 rounded-md transition-colors ${
                          raschSortBy === 'name'
                            ? 'bg-white text-[#0F294A] shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Familiya A–Z
                      </button>
                    </div>
                  </div>
                  {results.length === 0 ? (
                    <div className="p-6 text-center text-sm text-slate-500">
                      Hali o‘quvchilar natijasi yo‘q.
                    </div>
                  ) : (
                    <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
                      <table className="w-full text-left border-collapse text-sm">
                        <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                          <tr>
                            <th className="py-2.5 px-2.5 text-center w-8">#</th>
                            <th className="py-2.5 px-3">Familiya, Ism va ID</th>
                            <th className="py-2.5 px-2.5 text-right">θ</th>
                            <th className="py-2.5 px-2.5 text-right">Ball</th>
                            <th className="py-2.5 px-3 text-center">Daraja</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {[...enrichedResults]
                            .sort((a, b) => {
                              if (raschSortBy === 'name') {
                                return a.result.student_name.localeCompare(
                                  b.result.student_name,
                                  'uz'
                                );
                              }
                              return (b.metrics.ball ?? -999) - (a.metrics.ball ?? -999);
                            })
                            .map(({ result: r, metrics }, idx) => (
                              <tr key={r.id} className="hover:bg-slate-50/70">
                                <td className="py-2.5 px-2.5 text-center font-mono tabular-nums text-xs text-slate-500">
                                  {idx + 1}
                                </td>
                                <td className="py-2.5 px-3">
                                  <p className="font-semibold text-slate-900 leading-snug">
                                    {r.student_name}
                                  </p>
                                  {r.student_id && (
                                    <p className="text-[11px] font-mono text-slate-500">
                                      ID: {r.student_id}
                                    </p>
                                  )}
                                  <AuthIdentityThumb
                                    url={r.identity_crop_url}
                                    studentName={r.student_name}
                                    compact={true}
                                    onZoom={(src, name) => setZoomIdentity({ src, name })}
                                  />
                                </td>
                                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-700">
                                  {r.theta !== null
                                    ? r.theta > 0
                                      ? `+${r.theta.toFixed(2)}`
                                      : r.theta.toFixed(2)
                                    : '—'}
                                </td>
                                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                                  {metrics.ball !== null ? metrics.ball.toFixed(2) : '—'}
                                </td>
                                <td className="py-2.5 px-3 text-center">
                                  <span
                                    className={`inline-block px-2 py-0.5 rounded border text-xs font-mono font-bold ${getGradeBadgeStyle(
                                      metrics.daraja
                                    )}`}
                                  >
                                    {metrics.daraja}
                                  </span>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Mobile Primary Scan Button above Bottom Nav when on Menu */}
      {subView === 'menu' && (
        <div className="sm:hidden fixed bottom-14 left-0 right-0 z-20 p-2.5 bg-white/95 border-t border-slate-200">
          <button
            type="button"
            onClick={onStartScan}
            className="w-full min-h-[46px] rounded bg-[#0F294A] text-white text-xs font-semibold uppercase tracking-wide flex items-center justify-center gap-2 active:scale-[0.98] transition-transform"
          >
            <Camera className="w-4 h-4" />
            <span>
              {guestTrialRemaining === null
                ? 'Varaqni skanerlash'
                : guestTrialRemaining > 0
                ? `Varaqni skanerlash (${guestTrialRemaining} sinov)`
                : 'Skanerlashni faollashtirish'}
            </span>
          </button>
        </div>
      )}

      {/* Edit Test Metadata Modal (Name & Class) */}
      {showEditMetaModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowEditMetaModal(false)}
        >
          <form
            onSubmit={handleSaveMetaEdit}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="bg-[#0F294A] text-white flex items-center justify-between px-5 py-3.5">
              <h3 className="text-base font-semibold font-display">Testni tahrirlash</h3>
              <button
                type="button"
                onClick={() => setShowEditMetaModal(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-white/85 hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3.5">
              {metaError && (
                <p className="text-xs text-rose-700 font-medium">{metaError}</p>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Test nomi
                </label>
                <input
                  type="text"
                  value={metaTitle}
                  onChange={(e) => setMetaTitle(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-[#0F294A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Sinf
                </label>
                <select
                  value={metaClassId}
                  onChange={(e) => setMetaClassId(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#0F294A]"
                >
                  <option value="">Sinfsiz (umumiy test)</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowEditMetaModal(false)}
                className="min-h-[40px] px-4 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700"
              >
                Bekor qilish
              </button>
              <button
                type="submit"
                disabled={savingMeta}
                className="min-h-[40px] px-5 rounded-lg bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#173B6B] disabled:opacity-60"
              >
                {savingMeta ? 'Saqlanmoqda...' : 'Saqlash'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Saved Image Preview Modal */}
      {previewTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewTarget(null)}
        >
          <div
            className="bg-white rounded-xl max-w-3xl w-full overflow-hidden border border-slate-200 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#0F294A] text-white flex items-center justify-between px-4 py-3">
              <span className="text-sm font-semibold">Skanerlangan javob varag‘i</span>
              <button
                type="button"
                onClick={() => setPreviewTarget(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-white/85 hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 bg-slate-100 flex flex-wrap justify-center gap-3 max-h-[75vh] overflow-auto">
              {previewLoading ? (
                <p className="text-xs text-slate-500 py-8">Rasm yuklanmoqda...</p>
              ) : resolvedPreviewUrls.length === 0 ? (
                <p className="text-xs text-slate-500 py-8">Rasmni yuklab bo‘lmadi.</p>
              ) : (
                resolvedPreviewUrls.map((url, idx) => (
                  <img
                    key={idx}
                    src={url}
                    alt={`Skanerlangan varaq ${idx + 1}`}
                    referrerPolicy="no-referrer"
                    className="max-h-[65vh] w-auto rounded-lg object-contain bg-white"
                  />
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Identity Crop Zoom Lightbox Modal */}
      {zoomIdentity && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setZoomIdentity(null)}
        >
          <div
            className="bg-white rounded-xl max-w-2xl w-full overflow-hidden border border-slate-200 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#0F294A] text-white flex items-center justify-between px-4 py-3">
              <span className="text-sm font-semibold truncate">
                {zoomIdentity.name} — varaqdagi familiya, ism va ID yozuvi
              </span>
              <button
                type="button"
                onClick={() => setZoomIdentity(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-white/85 hover:bg-white/10 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 bg-slate-50 flex items-center justify-center">
              <img
                src={zoomIdentity.src}
                alt={`${zoomIdentity.name} qo‘lyozma familiya, ism va ID`}
                referrerPolicy="no-referrer"
                className="w-full max-h-[60vh] object-contain rounded-lg border border-slate-200 bg-white"
              />
            </div>
          </div>
        </div>
      )}

      {/* Edit Student Familiya / Ism / ID Modal */}
      {editingResult && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setEditingResult(null)}
        >
          <form
            onSubmit={handleSaveStudentEdit}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="bg-[#0F294A] text-white flex items-center justify-between px-5 py-3.5">
              <h3 className="text-base font-semibold font-display">
                O‘quvchi ma’lumotlarini tahrirlash
              </h3>
              <button
                type="button"
                onClick={() => setEditingResult(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-white/85 hover:bg-white/10"
                aria-label="Yopish"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3.5">
              {editingResult.identity_crop_url && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <p className="text-[11px] font-medium text-slate-500 mb-1">
                    Varaqdagi yozuv:
                  </p>
                  <AuthIdentityThumb
                    url={editingResult.identity_crop_url}
                    studentName={editingResult.student_name}
                    onZoom={(src, name) => setZoomIdentity({ src, name })}
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Familiya</label>
                <input
                  type="text"
                  value={editLastName}
                  onChange={(e) => setEditLastName(e.target.value)}
                  placeholder="Familiya"
                  className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-[#0F294A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Ism</label>
                <input
                  type="text"
                  value={editFirstName}
                  onChange={(e) => setEditFirstName(e.target.value)}
                  placeholder="Ism"
                  className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-[#0F294A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">ID raqam</label>
                <input
                  type="text"
                  value={editStudentId}
                  onChange={(e) => setEditStudentId(e.target.value)}
                  placeholder="ID raqam"
                  className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm font-mono text-slate-900 focus:outline-none focus:border-[#0F294A]"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingResult(null)}
                className="min-h-[40px] px-4 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700"
              >
                Bekor qilish
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="min-h-[40px] px-5 rounded-lg bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#173B6B] disabled:opacity-60"
              >
                {savingEdit ? 'Saqlanmoqda...' : 'Saqlash'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
