import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  RotateCcw,
  ArrowDown,
  ChevronDown,
  ChevronUp,
  Loader2,
  X,
} from 'lucide-react';
import { authFetch } from '../authStore.ts';
import {
  ANSWER_LETTERS,
  MILLIY_4_LETTERS,
  MILLIY_6_LETTERS,
  type AnswerValue,
  type ClassStudent,
  type ScanExtractionResult,
  type TestItem,
} from '../types.ts';
import {
  calculateWeightedScore,
  getItemLabel,
  getTotalScorableItems,
  isMilliy45Test,
  splitStudentName,
} from '../utils.ts';

interface ReviewScanViewProps {
  test: TestItem;
  classStudents?: ClassStudent[];
  scannedCount: number;
  extraction: ScanExtractionResult;
  imageDataUrls: string[];
  saveScannedImages: boolean;
  isGuestMode?: boolean;
  onConfirm: (payload: {
    student_name: string;
    student_last_name: string;
    student_first_name: string;
    student_id: string;
    answers: Array<AnswerValue | null>;
    uncertain_questions: number[];
    needs_review: boolean;
    continueScanning: boolean;
  }) => Promise<void>;
  onRetake: () => void;
}

export function ReviewScanView({
  test,
  classStudents = [],
  scannedCount,
  extraction,
  imageDataUrls,
  saveScannedImages,
  isGuestMode = false,
  onConfirm,
  onRetake,
}: ReviewScanViewProps) {
  const isMilliy45 = isMilliy45Test(
    test.number_of_questions,
    test.test_format ?? test.answer_key.length
  );
  const totalItems = getTotalScorableItems(test.number_of_questions, isMilliy45);

  const initialName = splitStudentName({
    student_name: extraction.student_name,
    student_last_name: extraction.student_last_name,
    student_first_name: extraction.student_first_name,
  });

  const matchedRosterStudent =
    extraction.student_id.trim().length > 0
      ? classStudents.find(
          (s) =>
            s.student_id.trim().toLowerCase() === extraction.student_id.trim().toLowerCase()
        )
      : undefined;

  const [studentLastName, setStudentLastName] = useState(
    initialName.familiya || matchedRosterStudent?.last_name || ''
  );
  const [studentFirstName, setStudentFirstName] = useState(
    initialName.ism || matchedRosterStudent?.first_name || ''
  );
  const [studentId, setStudentId] = useState(extraction.student_id);
  const [readingName, setReadingName] = useState(false);
  const lastNameEditedRef = useRef(false);
  const firstNameEditedRef = useRef(false);
  const [answers, setAnswers] = useState<Array<AnswerValue | null>>(
    Array.from({ length: totalItems }, (_, idx) => extraction.answers[idx] ?? null)
  );
  const [uncertainSet, setUncertainSet] = useState<Set<number>>(
    new Set(extraction.uncertain_questions)
  );
  const [showPhoto, setShowPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const cropUrl = extraction.name_crop_data_url;
    if (!cropUrl || extraction.omr_mode !== 'instant') return;
    if (initialName.familiya || initialName.ism || matchedRosterStudent) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    const controller = new AbortController();
    setReadingName(true);

    authFetch(isGuestMode ? '/api/guest/read-name' : '/api/read-name', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageDataUrl: cropUrl }),
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as { familiya?: string; ism?: string };
        if (!lastNameEditedRef.current && data.familiya) {
          setStudentLastName(data.familiya);
        }
        if (!firstNameEditedRef.current && data.ism) {
          setStudentFirstName(data.ism);
        }
      })
      .catch(() => {
        // Ignore background name OCR errors or aborts; teacher can always type manually
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setReadingName(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [extraction.name_crop_data_url, extraction.omr_mode, initialName.familiya, initialName.ism, isGuestMode]);

  const uncertainList = Array.from(uncertainSet).sort((a, b) => a - b);

  const weightedPreview = calculateWeightedScore(
    answers,
    test.answer_key,
    test.question_points
  );
  const correctPreview = weightedPreview.correctCount;
  const scorePercentPreview = weightedPreview.scorePercent;

  const handleSetAnswer = (qIndex: number, value: AnswerValue | null) => {
    setAnswers((prev) => {
      const next = [...prev];
      next[qIndex] = value;
      return next;
    });
    if (value !== null) {
      setUncertainSet((prev) => {
        const next = new Set(prev);
        next.delete(qIndex + 1);
        return next;
      });
    }
  };

  const jumpToFirstUncertain = () => {
    if (uncertainList.length === 0) return;
    const el = document.getElementById(`review-row-${uncertainList[0]}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleSubmit = async (continueScanning: boolean) => {
    setSaving(true);
    setError(null);
    try {
      const last = studentLastName.trim();
      const first = studentFirstName.trim();
      const combined = [last, first].filter(Boolean).join(' ') || 'Nomsiz o‘quvchi';
      await onConfirm({
        student_name: combined,
        student_last_name: last,
        student_first_name: first,
        student_id: studentId.trim(),
        answers,
        uncertain_questions: uncertainList,
        needs_review: uncertainList.length > 0,
        continueScanning,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Natijani saqlashda xatolik.');
      setSaving(false);
    }
  };

  const uncertainLabels = uncertainList.map((idx) =>
    getItemLabel(test.number_of_questions, idx - 1, isMilliy45)
  );

  return (
    <div className="space-y-5 pb-32 sm:pb-10">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 font-display">
            Natijani tekshirish
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
            {test.title} · Hozirgacha {scannedCount} ta o‘quvchi skanerlandi
          </p>
        </div>

        <button
          type="button"
          onClick={onRetake}
          disabled={saving}
          className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 inline-flex items-center gap-2 transition-colors"
        >
          <RotateCcw className="w-4 h-4" />
          <span>Qayta skanerlash</span>
        </button>
      </div>

      {/* Uncertain Questions Warning Banner */}
      {uncertainList.length > 0 ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-sm text-amber-900">
              <p className="font-semibold">
                {uncertainList.length} ta qism shubhali (sariq rangda)
              </p>
              <p className="text-xs text-amber-800 mt-0.5">
                Savollar: {uncertainLabels.join(', ')}. Belgini qo‘lda tanlang yoki bo‘sh qoldiring.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={jumpToFirstUncertain}
            className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 inline-flex items-center gap-1.5 shrink-0"
          >
            <ArrowDown className="w-3.5 h-3.5" />
            <span>Tekshirishga o‘tish</span>
          </button>
        </div>
      ) : (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 flex items-center gap-2.5 text-sm text-emerald-900">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <span>
            {extraction.omr_mode === 'ai'
              ? 'AI orqali o‘qildi — barcha javoblar aniqlandi. Saqlashdan oldin tekshirib chiqing.'
              : 'Barcha javoblar va ustoz belgilari aniq o‘qildi. Tasdiqlashdan oldin tekshirib chiqing.'}
          </span>
        </div>
      )}

      {/* Student Identity + Live Score Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        {classStudents.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <span className="text-xs font-medium text-slate-600">
              {test.class_name ? `${test.class_name} sinfidan tezkor tanlash:` : 'Sinf o‘quvchisini tanlash:'}
            </span>
            <select
              value=""
              onChange={(e) => {
                const picked = classStudents.find((s) => s.id === e.target.value);
                if (!picked) return;
                lastNameEditedRef.current = true;
                firstNameEditedRef.current = true;
                setStudentLastName(picked.last_name);
                setStudentFirstName(picked.first_name);
                if (picked.student_id) {
                  setStudentId(picked.student_id);
                }
              }}
              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-800 focus:outline-none focus:border-[#0F294A]"
            >
              <option value="">Ro‘yxatdan tanlang...</option>
              {classStudents.map((st) => (
                <option key={st.id} value={st.id}>
                  {[st.last_name, st.first_name].filter(Boolean).join(' ')}
                  {st.student_id ? ` (${st.student_id})` : ''}
                </option>
              ))}
            </select>
          </div>
        )}
        {extraction.identity_crop_data_url && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
            <p className="text-[11px] font-semibold text-slate-600 mb-1.5">
              Varaqdagi qo‘lda yozilgan Familiya, Ism va ID skreenshoti (saqlanadi):
            </p>
            <img
              src={extraction.identity_crop_data_url}
              alt="O‘quvchining qo‘lda yozgan familiya, ism va ID qismi"
              referrerPolicy="no-referrer"
              className="max-h-24 w-full rounded-lg border border-slate-200 bg-white object-contain"
            />
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-end">
          <div className="sm:col-span-3">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Familiya
            </label>
            <input
              type="text"
              value={studentLastName}
              onChange={(e) => {
                lastNameEditedRef.current = true;
                setStudentLastName(e.target.value);
              }}
              placeholder={readingName ? 'O‘qilmoqda...' : 'Familiya'}
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-[#0F294A]"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="flex items-center justify-between text-xs font-semibold text-slate-700 mb-1">
              <span>Ism</span>
              {readingName && (
                <span className="inline-flex items-center gap-1 text-[11px] font-normal text-[#0F294A]">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>O‘qilmoqda</span>
                </span>
              )}
            </label>
            <input
              type="text"
              value={studentFirstName}
              onChange={(e) => {
                firstNameEditedRef.current = true;
                setStudentFirstName(e.target.value);
              }}
              placeholder={readingName ? 'O‘qilmoqda...' : 'Ism'}
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-[#0F294A]"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              ID raqam
            </label>
            <input
              type="text"
              value={studentId}
              onChange={(e) => setStudentId(e.target.value)}
              placeholder="Masalan: 10001"
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono text-slate-900 focus:outline-none focus:border-[#0F294A]"
            />
          </div>
          <div className="sm:col-span-3 rounded-xl bg-slate-50 border border-slate-200 px-4 py-2.5 flex sm:flex-col items-center sm:items-end justify-between">
            <span className="text-xs text-slate-500">Taxminiy natija</span>
            <span className="text-lg font-bold font-mono tabular-nums text-slate-900">
              {weightedPreview.hasCustomPoints
                ? `${weightedPreview.pointsEarned}/${weightedPreview.maxPoints} ball (${scorePercentPreview}%)`
                : `${correctPreview}/${totalItems} (${scorePercentPreview}%)`}
            </span>
          </div>
        </div>

        {/* Collapsible Scanned Photo Preview */}
        {imageDataUrls.length > 0 && (
          <div className="pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setShowPhoto((p) => !p)}
              className="text-xs font-semibold text-[#0F294A] hover:text-[#173B6B] inline-flex items-center gap-1.5 py-1"
            >
              {showPhoto ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              <span>
                {showPhoto
                  ? 'Varaq rasmlarini yashirish'
                  : `Skanerlangan varaq rasmlarini ko‘rish (${imageDataUrls.length})`}
              </span>
              {saveScannedImages && (
                <span className="text-slate-400 font-normal">· Saqlanadi</span>
              )}
            </button>

            {showPhoto && (
              <div className="mt-3 rounded-xl bg-slate-100 p-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                {imageDataUrls.map((url, idx) => (
                  <img
                    key={idx}
                    src={url}
                    alt={`${idx + 1}-varaq`}
                    referrerPolicy="no-referrer"
                    className="max-h-80 w-full rounded-lg object-contain bg-white"
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          {error}
        </div>
      )}

      {/* Part 1: Multiple-Choice Answers (1-35 for Milliy 55, or 1-N for standard) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2 mb-4 pb-3 border-b border-slate-100">
          <h2 className="text-base font-semibold text-slate-900">
            {isMilliy45 ? '1–35 savollar (Test javoblari)' : 'Aniqlangan javoblar'}
          </h2>
          <span className="text-xs text-slate-500">
            Kalit bilan solishtirish ko‘rsatilgan
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-2.5">
          {answers.slice(0, isMilliy45 ? 35 : totalItems).map((ans, idx) => {
            const qNum = idx + 1;
            const keyLetter = test.answer_key[idx];
            const isUncertain = uncertainSet.has(qNum);
            const isCorrect = ans !== null && ans === keyLetter;
            const letters = isMilliy45
              ? qNum <= 32
                ? MILLIY_4_LETTERS
                : MILLIY_6_LETTERS
              : ANSWER_LETTERS;

            return (
              <div
                key={qNum}
                id={`review-row-${qNum}`}
                className={`flex items-center justify-between gap-2 py-2.5 px-3 rounded-xl border transition-colors ${
                  isUncertain
                    ? 'bg-amber-50 border-amber-400'
                    : 'bg-slate-50/60 border-slate-200'
                }`}
              >
                <div className="min-w-[82px]">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-mono tabular-nums font-bold text-slate-900 w-7">
                      {qNum}.
                    </span>
                    <span className="text-[11px] font-mono text-slate-500">
                      ({keyLetter})
                    </span>
                  </div>
                  {isUncertain ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 mt-0.5">
                      <AlertTriangle className="w-3 h-3" />
                      Tekshirish kerak
                    </span>
                  ) : ans === null ? (
                    <span className="text-[11px] text-slate-500">Bo‘sh</span>
                  ) : isCorrect ? (
                    <span className="text-[11px] font-medium text-emerald-700">To‘g‘ri</span>
                  ) : (
                    <span className="text-[11px] font-medium text-rose-700">Xato</span>
                  )}
                </div>

                <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap justify-end">
                  {letters.map((letter) => {
                    const selected = ans === letter;
                    return (
                      <button
                        key={letter}
                        type="button"
                        onClick={() => handleSetAnswer(idx, letter)}
                        className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full text-xs sm:text-sm font-mono font-semibold border transition-all flex items-center justify-center ${
                          selected
                            ? letter === keyLetter
                              ? 'bg-emerald-600 border-emerald-600 text-white'
                              : 'bg-[#0F294A] border-[#0F294A] text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:border-[#0F294A]'
                        }`}
                        aria-label={`${qNum}-savol: ${letter}`}
                        aria-pressed={selected}
                      >
                        {letter}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => handleSetAnswer(idx, null)}
                    className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full text-xs font-mono font-semibold border transition-all flex items-center justify-center ${
                      ans === null
                        ? 'bg-slate-700 border-slate-700 text-white'
                        : 'bg-white border-slate-300 text-slate-500 hover:bg-slate-100'
                    }`}
                    title="Bo‘sh qoldirish"
                    aria-label={`${qNum}-savolni bo‘sh qoldirish`}
                  >
                    —
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Part 2: 36-45 Teacher-Graded Bubbles (a and b) for Milliy 45 */}
      {isMilliy45 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 mb-4 pb-3 border-b border-slate-100">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                36–45 savollar (Ustoz belgilagan a/b doirachalari)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                ✓ — to‘g‘ri deb bo‘yalgan, bo‘sh qoldirilgani (yoki ✗) avtomatik xato hisoblanadi
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {Array.from({ length: 10 }, (_, qOffset) => {
              const qNum = 36 + qOffset;
              const idxA = 35 + qOffset * 2;
              const idxB = idxA + 1;
              const valA = answers[idxA];
              const valB = answers[idxB];
              const uncA = uncertainSet.has(idxA + 1);
              const uncB = uncertainSet.has(idxB + 1);

              return (
                <div
                  key={qNum}
                  id={`review-row-${idxA + 1}`}
                  className={`rounded-xl border p-3 space-y-2.5 ${
                    uncA || uncB
                      ? 'bg-amber-50 border-amber-400'
                      : 'bg-slate-50/60 border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-mono tabular-nums font-bold text-slate-900">
                      {qNum}-savol
                    </span>
                    {(uncA || uncB) && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800">
                        <AlertTriangle className="w-3 h-3" />
                        Tekshirish kerak
                      </span>
                    )}
                  </div>

                  {/* Sub-part a) */}
                  <div
                    id={`review-row-${idxA + 1}-a`}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="text-sm font-mono font-semibold text-slate-700 w-10">
                      {qNum}a:
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleSetAnswer(idxA, '1')}
                        className={`min-h-[42px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                          valA === '1'
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:border-emerald-400'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>To‘g‘ri</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetAnswer(idxA, '0')}
                        className={`min-h-[42px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                          valA === '0'
                            ? 'bg-rose-600 border-rose-600 text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:border-rose-400'
                        }`}
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Xato</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetAnswer(idxA, null)}
                        className={`min-h-[42px] w-10 rounded-xl border text-xs font-mono font-semibold flex items-center justify-center ${
                          valA === null
                            ? 'bg-slate-700 border-slate-700 text-white'
                            : 'bg-white border-slate-300 text-slate-500'
                        }`}
                        aria-label={`${qNum}a bo‘sh`}
                      >
                        —
                      </button>
                    </div>
                  </div>

                  {/* Sub-part b) */}
                  <div
                    id={`review-row-${idxB + 1}`}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="text-sm font-mono font-semibold text-slate-700 w-10">
                      {qNum}b:
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleSetAnswer(idxB, '1')}
                        className={`min-h-[42px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                          valB === '1'
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:border-emerald-400'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>To‘g‘ri</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetAnswer(idxB, '0')}
                        className={`min-h-[42px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                          valB === '0'
                            ? 'bg-rose-600 border-rose-600 text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:border-rose-400'
                        }`}
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Xato</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetAnswer(idxB, null)}
                        className={`min-h-[42px] w-10 rounded-xl border text-xs font-mono font-semibold flex items-center justify-center ${
                          valB === null
                            ? 'bg-slate-700 border-slate-700 text-white'
                            : 'bg-white border-slate-300 text-slate-500'
                        }`}
                        aria-label={`${qNum}b bo‘sh`}
                      >
                        —
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Sticky Confirm Action Bar */}
      <div className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 p-3">
        <div className="max-w-4xl mx-auto flex items-center gap-2.5">
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSubmit(false)}
            className="min-h-[48px] px-4 py-3 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs sm:text-sm font-semibold hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            Saqlash va tugatish
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSubmit(true)}
            className="flex-1 min-h-[48px] px-5 py-3 rounded-xl bg-[#0F294A] text-white text-sm font-semibold hover:bg-[#173B6B] disabled:opacity-50 inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
          >
            <Check className="w-4 h-4" />
            <span>{saving ? 'Saqlanmoqda...' : 'Tasdiqlash va keyingisi'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
