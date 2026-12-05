import { useState } from 'react';
import { FileDown, FileSpreadsheet, FileText, Image as ImageIcon, Printer, X } from 'lucide-react';
import type { CenterBranding, RaschAnalysis, StudentResult, TestItem } from '../types.ts';
import {
  computeMilliyBallMetrics,
  exportTestResultsExcel,
  exportTestResultsImage,
  exportTestResultsPdf,
  exportTestResultsWord,
  formatUzDate,
  getGradeBadgeStyle,
  getResultPointsDisplay,
  getTotalScorableItems,
  hasCustomQuestionPoints,
  isMilliy45Test,
  type CertificateGrade,
} from '../utils.ts';

interface ResultsPdfModalProps {
  isOpen: boolean;
  test: TestItem;
  results: StudentResult[];
  rasch?: RaschAnalysis | null;
  branding?: CenterBranding;
  onClose: () => void;
}

const REFERENCE_SCALE = [
  { daraja: 'A+' as CertificateGrade, ball: '70 – 75', foiz: '100', javob: '30', b1: '93', b2: '63', maj: '11' },
  { daraja: 'A' as CertificateGrade, ball: '65 – 69.9', foiz: '100', javob: '30', b1: '93', b2: '63', maj: '11' },
  { daraja: 'B+' as CertificateGrade, ball: '60 – 64.9', foiz: '92.31 – 98.46', javob: '27.69 – 29.54', b1: '85.85 – 91.57', b2: '58.15 – 62.03', maj: '11' },
  { daraja: 'B' as CertificateGrade, ball: '55 – 59.9', foiz: '84.62 – 90.77', javob: '25.38 – 27.23', b1: '78.69 – 84.42', b2: '53.31 – 57.18', maj: '11' },
  { daraja: 'C+' as CertificateGrade, ball: '50 – 54.9', foiz: '76.92 – 83.08', javob: '23.08 – 24.92', b1: '71.54 – 77.26', b2: '48.46 – 52.34', maj: '11' },
  { daraja: 'C' as CertificateGrade, ball: '46 – 49.9', foiz: '70.77 – 76.77', javob: '21.23 – 23.03', b1: '65.82 – 71.40', b2: '44.58 – 48.36', maj: '11' },
];

export function ResultsPdfModal({
  isOpen,
  test,
  results,
  rasch = null,
  branding,
  onClose,
}: ResultsPdfModalProps) {
  const [showScaleRef, setShowScaleRef] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);

  if (!isOpen) return null;

  const isMilliy = isMilliy45Test(
    test.number_of_questions,
    test.test_format ?? test.answer_key.length
  );
  const totalItems = getTotalScorableItems(test.number_of_questions, isMilliy);
  const customPts = hasCustomQuestionPoints(test.answer_key, test.question_points);
  const raschScale = {
    meanTheta: rasch?.mean_theta ?? null,
    sdTheta: rasch?.sd_theta ?? null,
  };

  const enriched = [...results]
    .map((r) => ({
      result: r,
      metrics: computeMilliyBallMetrics(r.theta, r.score_percent, raschScale),
      pts: getResultPointsDisplay(r, test, totalItems),
    }))
    .sort((a, b) => {
      const ba = a.metrics.ball ?? -1;
      const bb = b.metrics.ball ?? -1;
      if (bb !== ba) return bb - ba;
      return b.result.score_percent - a.result.score_percent;
    });

  const handleRunExport = async (fmt: string, fn: () => void | Promise<void>) => {
    setExportingFormat(fmt);
    try {
      await fn();
    } finally {
      setExportingFormat(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs overflow-y-auto p-2 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pdf-report-title"
    >
      {/* Top Toolbar (hidden on print) */}
      <div className="no-print max-w-6xl mx-auto mb-4 bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
        <div>
          <h2 id="pdf-report-title" className="text-base font-semibold text-slate-900 font-display">
            Natijalar hisoboti (PDF, Word, Excel, PNG, JPG)
          </h2>
          <p className="text-xs text-slate-500">
            Milliy sertifikat shkalasi: Z = (θ − μ)/σ, T = 50 + 10Z (C daraja 46 dan)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowScaleRef((s) => !s)}
            className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 whitespace-nowrap"
          >
            {showScaleRef ? 'Jadvalni yopish' : 'Baholash jadvali'}
          </button>
          <button
            type="button"
            disabled={exportingFormat !== null}
            onClick={() =>
              handleRunExport('pdf', () => exportTestResultsPdf(test, results, branding, raschScale))
            }
            className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#173B6B] inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileDown className="w-4 h-4" />
            <span>PDF</span>
          </button>
          <button
            type="button"
            disabled={exportingFormat !== null}
            onClick={() => handleRunExport('xlsx', () => exportTestResultsExcel(test, results, rasch))}
            className="min-h-[40px] px-3.5 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 text-xs font-semibold hover:bg-emerald-100 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            disabled={exportingFormat !== null}
            onClick={() =>
              handleRunExport('docx', () => exportTestResultsWord(test, results, branding, raschScale))
            }
            className="min-h-[40px] px-3.5 py-1.5 rounded-xl border border-[#0F294A]/25 bg-[#0F294A]/5 text-[#0F294A] text-xs font-semibold hover:bg-[#0F294A]/10 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileText className="w-4 h-4" />
            <span>{exportingFormat === 'docx' ? '...' : 'Word'}</span>
          </button>
          <button
            type="button"
            disabled={exportingFormat !== null}
            onClick={() =>
              handleRunExport('png', () =>
                exportTestResultsImage(test, results, 'png', branding, raschScale)
              )
            }
            className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <ImageIcon className="w-4 h-4" />
            <span>PNG</span>
          </button>
          <button
            type="button"
            disabled={exportingFormat !== null}
            onClick={() =>
              handleRunExport('jpg', () =>
                exportTestResultsImage(test, results, 'jpg', branding, raschScale)
              )
            }
            className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <ImageIcon className="w-4 h-4" />
            <span>JPG</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Printer className="w-4 h-4" />
            <span className="hidden sm:inline">Chop etish</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100"
            aria-label="Yopish"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Reference Scale Card */}
      {showScaleRef && (
        <div className="no-print max-w-6xl mx-auto mb-4 bg-white rounded-2xl border border-slate-200 p-4 overflow-x-auto">
          <p className="text-xs font-semibold text-slate-900 mb-2.5">
            Milliy sertifikat natijalarini hisoblash shkalasi (T = 50 + 10Z, C chegara: 46 ball)
          </p>
          <table className="w-full text-xs text-center border-collapse">
            <thead>
              <tr className="bg-slate-100 text-slate-700 border border-slate-200">
                <th className="py-2 px-3">Daraja</th>
                <th className="py-2 px-3">Ball (0–75)</th>
                <th className="py-2 px-3">Foiz ko‘rsatkichi</th>
                <th className="py-2 px-3">Javoblar soni (30)</th>
                <th className="py-2 px-3">1-blokda ball</th>
                <th className="py-2 px-3">2-blokda ball</th>
                <th className="py-2 px-3">Majburiyda ball</th>
              </tr>
            </thead>
            <tbody>
              {REFERENCE_SCALE.map((row) => (
                <tr key={row.daraja} className="border border-slate-200 font-mono tabular-nums">
                  <td className="py-2 px-3">
                    <span
                      className={`inline-block px-2.5 py-0.5 rounded-md border font-bold ${getGradeBadgeStyle(
                        row.daraja
                      )}`}
                    >
                      {row.daraja}
                    </span>
                  </td>
                  <td className="py-2 px-3 font-semibold">{row.ball}</td>
                  <td className="py-2 px-3">{row.foiz}%</td>
                  <td className="py-2 px-3">{row.javob}</td>
                  <td className="py-2 px-3">{row.b1}</td>
                  <td className="py-2 px-3">{row.b2}</td>
                  <td className="py-2 px-3">{row.maj}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Printable Report Sheet */}
      <div className="print-only-sheet max-w-6xl mx-auto bg-white rounded-2xl border border-slate-200 p-5 sm:p-7 shadow-lg">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
          <div className="flex items-center gap-3.5">
            {branding?.centerLogoDataUrl && (
              <div className="w-14 h-14 rounded-xl border border-slate-200 bg-white flex items-center justify-center overflow-hidden shrink-0">
                <img
                  src={branding.centerLogoDataUrl}
                  alt={branding.centerName || 'Markaz logosi'}
                  className="w-full h-full object-contain p-1"
                />
              </div>
            )}
            <div>
              <p className="text-xs font-semibold text-[#0F294A] uppercase tracking-wider">
                {branding?.centerName?.trim()
                  ? `${branding.centerName.trim()} · Rasch & Milliy sertifikat hisoboti`
                  : 'TestScan · Rasch & Milliy sertifikat hisoboti'}
              </p>
              <h3 className="text-xl font-bold text-slate-900 font-display mt-0.5">
                {test.title}
              </h3>
            </div>
          </div>
          <div className="text-right text-xs text-slate-600 font-mono tabular-nums space-y-0.5">
            <p>Sana: {formatUzDate(test.created_date)}</p>
            <p>
              O‘quvchilar: {results.length} ta · Qismlar: {totalItems} ta
            </p>
            {raschScale.meanTheta !== null && (
              <p>
                μ = {raschScale.meanTheta.toFixed(3)} · σ = {(raschScale.sdTheta ?? 0).toFixed(3)}
              </p>
            )}
            {branding?.centerPhone?.trim() && (
              <p className="font-sans font-semibold text-slate-700">
                {branding.centerPhone.trim()}
              </p>
            )}
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-[#0F294A] text-white text-xs">
                <th className="py-2.5 px-2.5 text-center">#</th>
                <th className="py-2.5 px-3">Familiya, Ism</th>
                <th className="py-2.5 px-2.5">ID</th>
                <th className="py-2.5 px-2.5 text-right">To‘g‘ri</th>
                {customPts && <th className="py-2.5 px-2.5 text-right">Ball (ochko)</th>}
                <th className="py-2.5 px-2.5 text-right">θ</th>
                <th className="py-2.5 px-2.5 text-right">T (0–75)</th>
                <th className="py-2.5 px-2.5 text-center">Daraja</th>
                <th className="py-2.5 px-2.5 text-right">Foiz %</th>
                <th className="py-2.5 px-2.5 text-right">30 talik</th>
                <th className="py-2.5 px-2.5 text-right">1-blok</th>
                <th className="py-2.5 px-2.5 text-right">2-blok</th>
                <th className="py-2.5 px-2.5 text-center">Majburiy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {enriched.map(({ result, metrics, pts }, idx) => (
                <tr key={result.id} className="hover:bg-slate-50">
                  <td className="py-2.5 px-2.5 text-center font-mono tabular-nums text-slate-500">
                    {idx + 1}
                  </td>
                  <td className="py-2.5 px-3 font-semibold text-slate-900">
                    {result.student_name}
                  </td>
                  <td className="py-2.5 px-2.5 font-mono tabular-nums text-slate-600">
                    {result.student_id || '—'}
                  </td>
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-700">
                    {result.correct_count}/{totalItems}
                  </td>
                  {customPts && (
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-semibold text-emerald-800">
                      {pts.earned}/{pts.max}
                    </td>
                  )}
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-600">
                    {result.theta !== null
                      ? result.theta > 0
                        ? `+${result.theta.toFixed(2)}`
                        : result.theta.toFixed(2)
                      : '—'}
                  </td>
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-bold text-slate-900">
                    {metrics.ball !== null ? metrics.ball.toFixed(2) : '—'}
                  </td>
                  <td className="py-2.5 px-2.5 text-center">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-md border text-xs font-mono font-bold ${getGradeBadgeStyle(
                        metrics.daraja
                      )}`}
                    >
                      {metrics.daraja}
                    </span>
                  </td>
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-800">
                    {metrics.foizKorsatkich !== null
                      ? `${metrics.foizKorsatkich.toFixed(2)}%`
                      : '—'}
                  </td>
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-800">
                    {metrics.javoblarSoni !== null ? metrics.javoblarSoni.toFixed(2) : '—'}
                  </td>
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-medium text-slate-900">
                    {metrics.blok1Ball !== null ? metrics.blok1Ball.toFixed(2) : '—'}
                  </td>
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-medium text-slate-900">
                    {metrics.blok2Ball !== null ? metrics.blok2Ball.toFixed(2) : '—'}
                  </td>
                  <td className="py-2.5 px-2.5 text-center font-mono tabular-nums text-slate-800">
                    {metrics.majburiyBall !== null ? metrics.majburiyBall : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="mt-4 pt-3 border-t border-slate-100 text-[11px] text-slate-500">
          Izoh: Rasch (JMLE) standartlashtirish: Z = (θ − μ)/σ, T = 50 + 10Z (0–75). C daraja minimal chegarasi: 46 ball.
        </p>
      </div>
    </div>
  );
}
