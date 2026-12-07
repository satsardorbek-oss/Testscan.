import { useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Check,
  AlertCircle,
  Info,
  Download,
  FileImage,
  Printer,
  FileText,
  Plus,
  Loader2,
  Users,
} from 'lucide-react';
import {
  ANSWER_LETTERS,
  MAX_QUESTION_COUNT,
  MILLIY_4_LETTERS,
  MILLIY_6_LETTERS,
  MIN_QUESTION_COUNT,
  QUESTION_COUNTS,
  type CenterBranding,
  type ClassGroup,
  type OptionLetter,
  type QuestionCount,
  type TestFormat,
} from '../types.ts';
import { getMcKeyCount } from '../utils.ts';
import {
  OmrPrintablePage,
  SHEETS_PER_PAGE_OPTIONS,
  downloadOmrSheetPdf,
  downloadOmrSheetPng,
  type SheetsPerPage,
} from './OmrSheetCanvas.tsx';

interface CreateTestViewProps {
  classes: ClassGroup[];
  initialClassId?: string | null;
  branding?: CenterBranding;
  onCreateClass: (name: string) => Promise<ClassGroup>;
  onBack: () => void;
  onCreateTest: (payload: {
    title: string;
    number_of_questions: QuestionCount;
    test_format: TestFormat;
    class_id: string | null;
    class_name: string | null;
    answer_key: OptionLetter[];
    question_points?: number[];
  }) => Promise<string>;
}

function parsePointInput(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.');
  if (!normalized) return null;
  const num = Number(normalized);
  if (!Number.isFinite(num) || num <= 0 || num > 100) return null;
  return Math.round(num * 100) / 100;
}

export function CreateTestView({
  classes,
  initialClassId = null,
  branding,
  onCreateClass,
  onBack,
  onCreateTest,
}: CreateTestViewProps) {
  const [title, setTitle] = useState('');
  const [rawCount, setRawCount] = useState('');
  const [isMilliy45, setIsMilliy45] = useState(true);
  const [selectedClassId, setSelectedClassId] = useState<string>(initialClassId ?? '');
  const [showNewClassInput, setShowNewClassInput] = useState(false);
  const [newClassName, setNewClassName] = useState('');
  const [creatingClass, setCreatingClass] = useState(false);

  const [answerKey, setAnswerKey] = useState<Array<OptionLetter | null>>([]);
  const [questionPointsRaw, setQuestionPointsRaw] = useState<string[]>([]);
  const [sheetsPerPage, setSheetsPerPage] = useState<SheetsPerPage>(1);
  const [submitting, setSubmitting] = useState(false);
  const [downloadingFormat, setDownloadingFormat] = useState<'pdf' | 'png' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showMissingHighlight, setShowMissingHighlight] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const parsedCount = Number.parseInt(rawCount, 10);
  const hasValidCount =
    rawCount.trim().length > 0 &&
    Number.isInteger(parsedCount) &&
    parsedCount >= MIN_QUESTION_COUNT &&
    parsedCount <= MAX_QUESTION_COUNT;

  const hasValidTitle = title.trim().length > 0;
  const isSheetReady = hasValidTitle && hasValidCount;

  const effectiveCount = hasValidCount ? parsedCount : 0;
  const effectiveMilliy45 = effectiveCount === 45 && isMilliy45;
  const mcKeyCount = hasValidCount ? getMcKeyCount(effectiveCount, effectiveMilliy45) : 0;
  const selectedClass = classes.find((c) => c.id === selectedClassId) ?? null;

  const syncAnswerKeyLength = (nextCount: number, nextMilliy45: boolean) => {
    const nextKeyLen = getMcKeyCount(nextCount, nextCount === 45 && nextMilliy45);
    setAnswerKey((prev) =>
      Array.from({ length: nextKeyLen }, (_, idx) => {
        const val = prev[idx] ?? null;
        if (!(nextCount === 45 && nextMilliy45) && (val === 'E' || val === 'F')) {
          return null;
        }
        if (nextCount === 45 && nextMilliy45 && idx < 32 && (val === 'E' || val === 'F')) {
          return null;
        }
        return val;
      })
    );
    setQuestionPointsRaw((prev) => Array.from({ length: nextKeyLen }, (_, idx) => prev[idx] ?? ''));
  };

  const handleRawCountChange = (val: string) => {
    const digits = val.replace(/[^0-9]/g, '').slice(0, 3);
    setRawCount(digits);
    setShowMissingHighlight(false);
    setError(null);

    const num = Number.parseInt(digits, 10);
    if (digits && Number.isInteger(num) && num >= MIN_QUESTION_COUNT && num <= MAX_QUESTION_COUNT) {
      const nextMilliy = num === 45 ? isMilliy45 : false;
      syncAnswerKeyLength(num, nextMilliy);
    } else {
      setAnswerKey([]);
      setQuestionPointsRaw([]);
    }
  };

  const handlePresetClick = (cnt: number) => {
    setRawCount(String(cnt));
    setShowMissingHighlight(false);
    setError(null);
    const nextMilliy = cnt === 45 ? true : false;
    if (cnt === 45) setIsMilliy45(true);
    syncAnswerKeyLength(cnt, nextMilliy);
  };

  const handleToggleMilliy45 = (checked: boolean) => {
    setIsMilliy45(checked);
    setShowMissingHighlight(false);
    if (effectiveCount === 45) {
      syncAnswerKeyLength(45, checked);
    }
  };

  const handleQuickCreateClass = async () => {
    const trimmed = newClassName.trim();
    if (!trimmed || creatingClass) return;
    setCreatingClass(true);
    setError(null);
    try {
      const created = await onCreateClass(trimmed);
      setSelectedClassId(created.id);
      setNewClassName('');
      setShowNewClassInput(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sinf yaratib bo‘lmadi.');
    } finally {
      setCreatingClass(false);
    }
  };

  const handleSelectAnswer = (index: number, letter: OptionLetter) => {
    setError(null);
    setAnswerKey((prev) => {
      const next = [...prev];
      next[index] = letter;
      return next;
    });
  };

  const handlePointChange = (index: number, raw: string) => {
    const sanitized = raw.replace(/[^0-9.,]/g, '').slice(0, 5);
    setError(null);
    setQuestionPointsRaw((prev) => {
      const next = [...prev];
      next[index] = sanitized;
      return next;
    });
  };

  const handleDownloadTitulPdf = async () => {
    if (!isSheetReady) return;
    setDownloadingFormat('pdf');
    try {
      await downloadOmrSheetPdf(svgRef.current, title.trim(), effectiveCount, sheetsPerPage);
    } finally {
      setDownloadingFormat(null);
    }
  };

  const handleDownloadTitulPng = async () => {
    if (!isSheetReady) return;
    setDownloadingFormat('png');
    try {
      await downloadOmrSheetPng(svgRef.current, title.trim(), effectiveCount, sheetsPerPage);
    } finally {
      setDownloadingFormat(null);
    }
  };

  const filledCount = answerKey.filter((a) => a !== null).length;

  const hasAnyCustomPoint = questionPointsRaw.some((v) => {
    const parsed = parsePointInput(v);
    return parsed !== null && parsed !== 1;
  });

  const maxPointsTotal = Math.round(
    (answerKey.reduce((acc, _val, idx) => {
      const pts = parsePointInput(questionPointsRaw[idx] ?? '');
      return acc + (pts ?? 1);
    }, 0) +
      (effectiveMilliy45 ? 20 : 0)) *
      100
  ) / 100;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!hasValidTitle) {
      setError('Iltimos, test nomini kiriting.');
      return;
    }

    if (!hasValidCount) {
      setError(
        `Iltimos, savollar sonini kiriting (${MIN_QUESTION_COUNT} dan ${MAX_QUESTION_COUNT} gacha).`
      );
      return;
    }

    const firstMissingIdx = answerKey.findIndex((a) => a === null);
    if (firstMissingIdx !== -1) {
      setShowMissingHighlight(true);
      setError(
        `Barcha savollar uchun javob kalitini belgilang (${firstMissingIdx + 1}-savol bo‘sh).`
      );
      const el = document.getElementById(`key-row-${firstMissingIdx + 1}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    const normalizedPoints = hasAnyCustomPoint
      ? answerKey.map((_, idx) => parsePointInput(questionPointsRaw[idx] ?? '') ?? 1)
      : undefined;

    setSubmitting(true);
    try {
      await onCreateTest({
        title: title.trim(),
        number_of_questions: effectiveCount,
        test_format: effectiveMilliy45 ? 'milliy_45' : 'standard',
        class_id: selectedClass?.id ?? null,
        class_name: selectedClass?.name ?? null,
        answer_key: answerKey as OptionLetter[],
        question_points: normalizedPoints,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6 pb-28 sm:pb-10">
      {/* Top Action Bar */}
      <div className="no-print sticky top-[52px] z-20 -mx-3 sm:-mx-6 px-3 sm:px-6 py-2.5 bg-white/95 sm:bg-slate-50/95 backdrop-blur-md border-b border-slate-200 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[42px] px-3 -ml-2 rounded-xl text-slate-700 hover:text-slate-900 hover:bg-slate-100 inline-flex items-center gap-2 text-sm font-medium transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Orqaga</span>
        </button>

        <div className="flex items-center gap-2.5">
          {isSheetReady && (
            <span className="hidden xs:inline text-xs font-mono tabular-nums text-slate-600">
              {filledCount} / {mcKeyCount}
            </span>
          )}
          <button
            type="submit"
            disabled={submitting || !isSheetReady}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#0F294A] text-white text-xs sm:text-sm font-semibold hover:bg-[#173B6B] disabled:opacity-45 inline-flex items-center gap-1.5 transition-colors shadow-xs whitespace-nowrap shrink-0"
          >
            <Check className="w-4 h-4" />
            <span>{submitting ? 'Saqlanmoqda...' : 'Testni saqlash'}</span>
          </button>
        </div>
      </div>

      <div className="no-print">
        <h1 className="text-2xl font-bold text-slate-900 font-display text-balance">
          Yangi test yaratish
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Test nomi va savollar sonini kiriting — shundan so‘ng titul varaqasi darhol paydo bo‘ladi.
        </p>
      </div>

      {/* Test Metadata Panel */}
      <div className="no-print rounded-2xl border border-slate-200 bg-white p-5 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-5">
            <label
              htmlFor="test-title-input"
              className="block text-sm font-semibold text-slate-900 mb-1.5"
            >
              Test nomi
            </label>
            <input
              id="test-title-input"
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setError(null);
              }}
              placeholder="Masalan: Matematika 1-chorak"
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:border-[#0F294A] focus:ring-2 focus:ring-[#0F294A]/15"
            />
          </div>

          <div className="md:col-span-3">
            <label
              htmlFor="test-count-input"
              className="block text-sm font-semibold text-slate-900 mb-1.5"
            >
              Savollar soni (1–150)
            </label>
            <input
              id="test-count-input"
              type="text"
              inputMode="numeric"
              maxLength={3}
              value={rawCount}
              onChange={(e) => handleRawCountChange(e.target.value)}
              placeholder="Masalan: 30"
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono tabular-nums text-sm font-semibold focus:outline-none focus:border-[#0F294A] focus:ring-2 focus:ring-[#0F294A]/15"
            />
          </div>

          <div className="md:col-span-4">
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="test-class-select"
                className="block text-sm font-semibold text-slate-900"
              >
                Sinf (ixtiyoriy)
              </label>
              <button
                type="button"
                onClick={() => setShowNewClassInput((v) => !v)}
                className="text-xs font-semibold text-[#0F294A] hover:text-[#173B6B] inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Yangi sinf</span>
              </button>
            </div>
            <div className="relative">
              <select
                id="test-class-select"
                value={selectedClassId}
                onChange={(e) => setSelectedClassId(e.target.value)}
                className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:border-[#0F294A] focus:ring-2 focus:ring-[#0F294A]/15"
              >
                <option value="">Sinfsiz (umumiy test)</option>
                {classes.map((cls) => (
                  <option key={cls.id} value={cls.id}>
                    {cls.name} ({cls.students.length} o‘quvchi)
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Inline Quick Class Creation */}
        {showNewClassInput && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-600 shrink-0">
              <Users className="w-4 h-4 text-slate-500" />
              <span>Yangi sinf nomi:</span>
            </div>
            <input
              type="text"
              value={newClassName}
              onChange={(e) => setNewClassName(e.target.value)}
              placeholder="Masalan: 10-A yoki Matematika-2"
              className="flex-1 min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#0F294A]"
            />
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleQuickCreateClass}
                disabled={creatingClass || !newClassName.trim()}
                className="min-h-[40px] px-4 py-1.5 rounded-lg bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#173B6B] disabled:opacity-50"
              >
                {creatingClass ? 'Qo‘shilmoqda...' : 'Qo‘shish'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowNewClassInput(false);
                  setNewClassName('');
                }}
                className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                Bekor
              </button>
            </div>
          </div>
        )}

        {/* Subtle Quick-Pick Suggestions + Milliy 45 switch */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-500 mr-1">Tez tanlash:</span>
            {QUESTION_COUNTS.map((cnt) => (
              <button
                key={cnt}
                type="button"
                onClick={() => handlePresetClick(cnt)}
                className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                  effectiveCount === cnt
                    ? 'bg-[#0F294A] border-[#0F294A] text-white'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900 hover:border-slate-300'
                }`}
              >
                {cnt === 45 ? '45 (Milliy)' : `${cnt}`}
              </button>
            ))}
          </div>

          {effectiveCount === 45 && (
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isMilliy45}
                onChange={(e) => handleToggleMilliy45(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-[#0F294A] focus:ring-[#0F294A]"
              />
              <span>Milliy sertifikat formatida (1–35 test + 36–45 yozma)</span>
            </label>
          )}
        </div>

        {rawCount.trim().length > 0 && !hasValidCount && (
          <p className="text-xs text-rose-600 font-medium">
            Savollar soni {MIN_QUESTION_COUNT} dan {MAX_QUESTION_COUNT} gacha bo‘lishi kerak.
          </p>
        )}
      </div>

      {/* Empty guide before both Test name and Question count are entered */}
      {!isSheetReady && (
        <div className="no-print rounded-2xl border border-dashed border-slate-300 bg-white/80 p-8 text-center space-y-2.5">
          <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
            <FileText className="w-5 h-5" />
          </div>
          <h2 className="text-base font-semibold text-slate-900">
            Titul varaqasi tayyorlanishini kutmoqda
          </h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
            Yuqorida <span className="font-semibold text-slate-800">Test nomi</span> va{' '}
            <span className="font-semibold text-slate-800">Savollar soni</span>ni kiriting — kiritishingiz bilan shu testga mos titul varaqasi va javoblar kaliti shu yerda paydo bo‘ladi.
          </p>
        </div>
      )}

      {/* Milliy 45 info */}
      {isSheetReady && effectiveMilliy45 && (
        <div className="no-print rounded-xl border border-[#0F294A]/20 bg-[#0F294A]/5 p-4 flex items-start gap-3 text-sm text-[#0F294A]">
          <Info className="w-5 h-5 text-[#0F294A] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">45 savolli Milliy sertifikat formati (55 ta qism)</p>
            <p className="text-xs text-slate-700 leading-relaxed">
              1–32 savollar (A–D) va 33–35 savollar (A–F) uchun kalit kiriting. 36–45 savollarda (a va b qismlari) ustoz varaqdagi faqat to‘g‘ri javobga ✓ doirachasini bo‘yaydi — bo‘sh qoldirilganlari avtomatik xato hisoblanadi.
            </p>
          </div>
        </div>
      )}

      {/* Error Message */}
      {error && (
        <div
          role="alert"
          className="no-print rounded-xl border border-rose-200 bg-rose-50 p-4 flex items-start gap-3 text-sm text-rose-800"
        >
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Live Titul Sheet + Answer Key Split once Title & Question Count are entered */}
      {isSheetReady && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Live Titul Varaqasi Card (shown right in front of the teacher!) */}
          <div className="xl:col-span-5 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
            <div className="no-print flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Titul varaqasi ({effectiveCount} ta savol · {sheetsPerPage === 2 ? 'A4 Albomniy' : 'A4 Knijniy'})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {selectedClass ? `${selectedClass.name} · ` : ''}Kamera uchun 4 burchak kodli
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleDownloadTitulPng}
                  disabled={downloadingFormat !== null}
                  className="min-h-[40px] px-3 py-2 rounded-lg bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#173B6B] disabled:opacity-60 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  {downloadingFormat === 'png' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <FileImage className="w-4 h-4" />
                  )}
                  <span>PNG</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadTitulPdf}
                  disabled={downloadingFormat !== null}
                  className="min-h-[40px] px-3 py-2 rounded-lg bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#173B6B] disabled:opacity-60 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  {downloadingFormat === 'pdf' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 bg-white text-[#0F294A] text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <Printer className="w-4 h-4" />
                  <span>Chop</span>
                </button>
              </div>
            </div>

            <div className="no-print flex flex-wrap items-center justify-between gap-2 pb-1">
              <span className="text-xs font-medium text-slate-600">
                Sahifada nechta titul:
              </span>
              <div className="flex flex-wrap items-center gap-1">
                {SHEETS_PER_PAGE_OPTIONS.map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => setSheetsPerPage(cnt)}
                    className={`min-h-[30px] px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                      sheetsPerPage === cnt
                        ? 'bg-[#0F294A] border-[#0F294A] text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {cnt === 2 ? '2 ta (Albomniy)' : `${cnt} ta`}
                  </button>
                ))}
              </div>
            </div>

            <div
              className={`print-only-sheet ${
                sheetsPerPage === 2 ? 'print-landscape' : ''
              } rounded-xl border border-slate-200 bg-white p-2 sm:p-3 overflow-hidden`}
            >
              <OmrPrintablePage
                sheetsPerPage={sheetsPerPage}
                primarySvgRef={svgRef}
                questionCount={effectiveCount}
                isMilliy45={effectiveMilliy45}
                title={title}
                classNameLabel={selectedClass?.name ?? ''}
                branding={branding}
              />
            </div>
          </div>

          {/* Answer Key Grid */}
          <div className="no-print xl:col-span-7 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4 pb-3 border-b border-slate-100">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {effectiveMilliy45
                    ? 'Javoblar kaliti va ballar (1–35 savollar)'
                    : `Javoblar kaliti va ballar (1–${effectiveCount})`}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {effectiveMilliy45
                    ? 'Har bir savol oldida ixtiyoriy ball kiriting (bo‘sh = 1 ball); 1–32 A–D, 33–35 A–F.'
                    : 'Har bir savol oldida ixtiyoriy ball kiriting (bo‘sh = 1 ball), so‘ng to‘g‘ri harfni tanlang.'}
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs font-mono tabular-nums font-semibold text-slate-700">
                <span>Jami: {maxPointsTotal} ball</span>
                <span aria-hidden="true">·</span>
                <span>
                  {filledCount}/{mcKeyCount} tayyor
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2">
              {answerKey.map((selected, idx) => {
                const qNum = idx + 1;
                const isMissing = showMissingHighlight && selected === null;
                const lettersForRow = effectiveMilliy45
                  ? qNum <= 32
                    ? MILLIY_4_LETTERS
                    : MILLIY_6_LETTERS
                  : ANSWER_LETTERS;

                return (
                  <div
                    key={qNum}
                    id={`key-row-${qNum}`}
                    className={`flex items-center justify-between gap-2 py-2 px-3 rounded-xl border transition-colors ${
                      isMissing
                        ? 'border-amber-400 bg-amber-50'
                        : 'border-slate-100 bg-slate-50/50'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-[42px]">
                      <span className="text-sm font-mono tabular-nums font-semibold text-slate-900 w-7 text-right">
                        {qNum}.
                      </span>
                      {isMissing && (
                        <span className="text-[11px] font-medium text-amber-800">
                          Bo‘sh
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap justify-end">
                      <div className="flex items-center gap-1 mr-1">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={questionPointsRaw[idx] ?? ''}
                          onChange={(e) => handlePointChange(idx, e.target.value)}
                          placeholder="1"
                          title={`${qNum}-savol bali (ixtiyoriy, bo‘sh qolsa 1 ball)`}
                          aria-label={`${qNum}-savol bali (ixtiyoriy)`}
                          className="w-12 h-9 px-1.5 rounded-lg border border-slate-300 bg-white text-center font-mono tabular-nums text-xs font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0F294A]"
                        />
                        <span className="text-[10px] text-slate-400 hidden sm:inline">b</span>
                      </div>

                      {lettersForRow.map((letter) => {
                        const active = selected === letter;
                        return (
                          <button
                            key={letter}
                            type="button"
                            onClick={() => handleSelectAnswer(idx, letter)}
                            className={`w-10 h-10 rounded-full text-xs sm:text-sm font-mono font-semibold transition-all flex items-center justify-center border ${
                              active
                                ? 'bg-[#0F294A] border-[#0F294A] text-white shadow-xs scale-[1.03]'
                                : 'bg-white border-slate-300 text-slate-700 hover:border-[#0F294A] hover:text-[#0F294A]'
                            }`}
                            aria-label={`${qNum}-savol uchun ${letter}`}
                            aria-pressed={active}
                          >
                            {letter}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Sticky Bottom Action Bar on Mobile / Clean Footer on Desktop */}
      <div className="no-print fixed bottom-0 left-0 right-0 z-40 sm:static bg-white/95 sm:bg-transparent backdrop-blur-md sm:backdrop-blur-none border-t sm:border-t-0 border-slate-200 p-3 sm:p-0">
        <div className="max-w-6xl mx-auto flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onBack}
            className="hidden sm:inline-flex min-h-[48px] px-5 py-3 rounded-xl border border-slate-200 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 transition-colors"
          >
            Bekor qilish
          </button>
          <button
            type="submit"
            disabled={submitting || !isSheetReady}
            className="w-full sm:w-auto min-h-[48px] px-8 py-3 rounded-xl bg-[#0F294A] text-white text-sm font-semibold hover:bg-[#173B6B] disabled:opacity-50 inline-flex items-center justify-center gap-2 transition-colors shadow-sm"
          >
            <Check className="w-4 h-4" />
            <span>{submitting ? 'Saqlanmoqda...' : 'Testni saqlash'}</span>
          </button>
        </div>
      </div>
    </form>
  );
}
