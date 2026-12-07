import { useEffect, useRef, useState } from 'react';
import { Download, FileImage, Loader2, Printer, X } from 'lucide-react';
import {
  MAX_QUESTION_COUNT,
  MIN_QUESTION_COUNT,
  QUESTION_COUNTS,
  type CenterBranding,
  type QuestionCount,
} from '../types.ts';
import {
  OmrPrintablePage,
  SHEETS_PER_PAGE_OPTIONS,
  downloadOmrSheetPdf,
  downloadOmrSheetPng,
  type SheetsPerPage,
} from './OmrSheetCanvas.tsx';

interface PrintableSheetModalProps {
  isOpen: boolean;
  defaultTitle?: string;
  defaultCount?: QuestionCount;
  defaultIsMilliy45?: boolean;
  defaultClassName?: string;
  branding?: CenterBranding;
  onClose: () => void;
}

export function PrintableSheetModal({
  isOpen,
  defaultTitle = '',
  defaultCount = 30,
  defaultIsMilliy45,
  defaultClassName = '',
  branding,
  onClose,
}: PrintableSheetModalProps) {
  const [rawCount, setRawCount] = useState<string>(String(defaultCount));
  const [isMilliy45, setIsMilliy45] = useState<boolean>(
    defaultIsMilliy45 ?? defaultCount === 45
  );
  const [sheetTitle, setSheetTitle] = useState<string>(defaultTitle);
  const [classNameLabel, setClassNameLabel] = useState<string>(defaultClassName);
  const [sheetsPerPage, setSheetsPerPage] = useState<SheetsPerPage>(1);
  const [downloadingFormat, setDownloadingFormat] = useState<'pdf' | 'png' | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setRawCount(String(defaultCount));
      setIsMilliy45(defaultIsMilliy45 ?? defaultCount === 45);
      setSheetTitle(defaultTitle);
      setClassNameLabel(defaultClassName);
    }
  }, [isOpen, defaultCount, defaultIsMilliy45, defaultTitle, defaultClassName]);

  if (!isOpen) return null;

  const parsedNum = Number.parseInt(rawCount, 10);
  const validCount =
    Number.isInteger(parsedNum) &&
    parsedNum >= MIN_QUESTION_COUNT &&
    parsedNum <= MAX_QUESTION_COUNT
      ? parsedNum
      : 30;

  const handleDownloadPdf = async () => {
    setDownloadingFormat('pdf');
    try {
      await downloadOmrSheetPdf(svgRef.current, sheetTitle, validCount, sheetsPerPage);
    } finally {
      setDownloadingFormat(null);
    }
  };

  const handleDownloadPng = async () => {
    setDownloadingFormat('png');
    try {
      await downloadOmrSheetPng(svgRef.current, sheetTitle, validCount, sheetsPerPage);
    } finally {
      setDownloadingFormat(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs overflow-y-auto p-2 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="printable-sheet-title"
    >
      {/* Controls bar - hidden on print */}
      <div className="no-print max-w-4xl mx-auto mb-4 bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
        <div className="bg-[#0F294A] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2
              id="printable-sheet-title"
              className="text-base font-semibold font-display"
            >
              Titul javob varag‘i ({sheetsPerPage === 2 ? 'A4 Albomniy · 2 ta' : 'A4 Knijniy'})
            </h2>
            <p className="text-xs text-white/80 mt-0.5">
              Savol sonini (1–150) va sahifa joylashuvini tanlab PNG yoki PDF yuklab oling.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-white/25 text-white hover:bg-white/10 transition-colors"
            aria-label="Yopish"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadPng}
              disabled={downloadingFormat !== null}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-[#0F294A] text-white text-sm font-semibold hover:bg-[#173B6B] disabled:opacity-60 inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              {downloadingFormat === 'png' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileImage className="w-4 h-4" />
              )}
              <span>PNG yuklab olish</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={downloadingFormat !== null}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-[#0F294A] text-white text-sm font-semibold hover:bg-[#173B6B] disabled:opacity-60 inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              {downloadingFormat === 'pdf' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              <span>PDF yuklab olish</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-[#0F294A] text-sm font-semibold hover:bg-slate-50 inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              <Printer className="w-4 h-4" />
              <span>Chop etish</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Savollar soni (1–150)
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={3}
                value={rawCount}
                onChange={(e) => {
                  const digits = e.target.value.replace(/[^0-9]/g, '').slice(0, 3);
                  setRawCount(digits);
                  if (digits === '45') {
                    setIsMilliy45(true);
                  }
                }}
                placeholder="Masalan: 30"
                className="w-full min-h-[40px] px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F294A]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Test nomi
              </label>
              <input
                type="text"
                value={sheetTitle}
                onChange={(e) => setSheetTitle(e.target.value)}
                placeholder="Test nomi (ixtiyoriy)"
                className="w-full min-h-[40px] px-3 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F294A]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Sinf (ixtiyoriy)
              </label>
              <input
                type="text"
                value={classNameLabel}
                onChange={(e) => setClassNameLabel(e.target.value)}
                placeholder="Masalan: 10-A"
                className="w-full min-h-[40px] px-3 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F294A]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {QUESTION_COUNTS.map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => {
                    setRawCount(String(cnt));
                    if (cnt === 45) setIsMilliy45(true);
                  }}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    validCount === cnt
                      ? 'bg-[#0F294A] border-[#0F294A] text-white'
                      : 'bg-white border-slate-300 text-slate-700 hover:border-[#0F294A]'
                  }`}
                >
                  {cnt === 45 ? '45 (Milliy)' : `${cnt} ta`}
                </button>
              ))}
            </div>

            {validCount === 45 && (
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isMilliy45}
                  onChange={(e) => setIsMilliy45(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-[#0F294A] focus:ring-[#0F294A]"
                />
                <span>Milliy sertifikat formatida (36–45 yozma)</span>
              </label>
            )}
          </div>

          {/* Multi-Per-Page Selector (2 ta = Landscape Albomniy, 1/4/6 ta = Portrait Knijniy) */}
          <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700">
              1 ta A4 sahifada nechta titul sig‘sin:
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {SHEETS_PER_PAGE_OPTIONS.map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => setSheetsPerPage(cnt)}
                  className={`min-h-[34px] px-3 py-1 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    sheetsPerPage === cnt
                      ? 'bg-[#0F294A] border-[#0F294A] text-white'
                      : 'bg-white border-slate-300 text-slate-700 hover:border-[#0F294A]'
                  }`}
                >
                  {cnt === 2 ? '2 ta (Albomniy)' : `${cnt} ta / sahifa`}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Vector-Exact Printable OMR Sheet(s) */}
      <div
        className={`print-only-sheet ${
          sheetsPerPage === 2 ? 'print-landscape max-w-[297mm]' : 'max-w-[210mm]'
        } mx-auto bg-white text-black p-3 sm:p-5 rounded-xl border border-slate-300 shadow-lg`}
      >
        <OmrPrintablePage
          sheetsPerPage={sheetsPerPage}
          primarySvgRef={svgRef}
          questionCount={validCount}
          isMilliy45={validCount === 45 && isMilliy45}
          title={sheetTitle}
          classNameLabel={classNameLabel}
          branding={branding}
        />
      </div>
    </div>
  );
}
