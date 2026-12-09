import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import writeXlsxFile, { type Row as ExcelRow } from 'write-excel-file/browser';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import type {
  AnswerValue,
  AppSettings,
  CenterBranding,
  PublicUser,
  QuestionCount,
  RaschAnalysis,
  StudentResult,
  TestItem,
} from './types.ts';

export type CertificateGrade = 'A+' | 'A' | 'B+' | 'B' | 'C+' | 'C' | '—';

export interface MilliyScoreBreakdown {
  ball: number | null;
  zScore: number | null;
  daraja: CertificateGrade;
  foizKorsatkich: number | null;
  javoblarSoni: number | null;
  blok1Ball: number | null;
  blok2Ball: number | null;
  majburiyBall: number | null;
}

export interface RaschScaleContext {
  meanTheta?: number | null;
  sdTheta?: number | null;
}

export interface WeightedScoreResult {
  correctCount: number;
  totalItems: number;
  pointsEarned: number;
  maxPoints: number;
  scorePercent: number;
  hasCustomPoints: boolean;
}

export function splitStudentName(
  r: Pick<StudentResult, 'student_name' | 'student_last_name' | 'student_first_name'>
): { familiya: string; ism: string } {
  const last = r.student_last_name?.trim() ?? '';
  const first = r.student_first_name?.trim() ?? '';
  if (last || first) {
    return { familiya: last, ism: first };
  }
  const full = (r.student_name || '').trim();
  if (!full || full === 'Nomsiz o‘quvchi') {
    return { familiya: full, ism: '' };
  }
  const parts = full.split(/\s+/);
  if (parts.length === 1) {
    return { familiya: parts[0], ism: '' };
  }
  return {
    familiya: parts[0],
    ism: parts.slice(1).join(' '),
  };
}

export function isMilliy45Test(
  questionCount: QuestionCount,
  keyLenOrFormat?: number | boolean | 'standard' | 'milliy_45'
): boolean {
  if (questionCount !== 45) return false;
  if (typeof keyLenOrFormat === 'boolean') return keyLenOrFormat;
  if (keyLenOrFormat === 'standard') return false;
  if (keyLenOrFormat === 'milliy_45') return true;
  if (typeof keyLenOrFormat === 'number') return keyLenOrFormat === 55;
  return true;
}

export function getTotalScorableItems(
  questionCount: QuestionCount,
  isMilliy45?: boolean
): number {
  const milliy = isMilliy45 ?? questionCount === 45;
  return questionCount === 45 && milliy ? 55 : questionCount;
}

export function getMcKeyCount(questionCount: QuestionCount, isMilliy45?: boolean): number {
  const milliy = isMilliy45 ?? questionCount === 45;
  return questionCount === 45 && milliy ? 35 : questionCount;
}

export function getItemLabel(
  questionCount: QuestionCount,
  zeroBasedIndex: number,
  isMilliy45?: boolean
): string {
  const milliy = isMilliy45 ?? questionCount === 45;
  if (!(questionCount === 45 && milliy) || zeroBasedIndex < 35) {
    return String(zeroBasedIndex + 1);
  }
  const offset = zeroBasedIndex - 35;
  const qNum = 36 + Math.floor(offset / 2);
  const part = offset % 2 === 0 ? 'a' : 'b';
  return `${qNum}${part}`;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function getNormalizedQuestionPoints(
  answerKey: AnswerValue[],
  questionPoints?: number[] | null
): number[] {
  return answerKey.map((_, idx) => {
    const raw = Array.isArray(questionPoints) ? Number(questionPoints[idx]) : NaN;
    if (!Number.isFinite(raw) || raw <= 0) return 1;
    return Math.round(raw * 100) / 100;
  });
}

export function hasCustomQuestionPoints(
  answerKey: AnswerValue[],
  questionPoints?: number[] | null
): boolean {
  if (!Array.isArray(questionPoints) || questionPoints.length === 0) return false;
  return answerKey.some((_, idx) => {
    const raw = Number(questionPoints[idx]);
    return Number.isFinite(raw) && raw > 0 && Math.abs(raw - 1) > 1e-6;
  });
}

export function calculateWeightedScore(
  answers: Array<AnswerValue | null>,
  answerKey: AnswerValue[],
  questionPoints?: number[] | null
): WeightedScoreResult {
  const normalizedPoints = getNormalizedQuestionPoints(answerKey, questionPoints);
  const custom = hasCustomQuestionPoints(answerKey, questionPoints);
  let correctCount = 0;
  let pointsEarned = 0;
  let maxPoints = 0;

  for (let i = 0; i < answerKey.length; i++) {
    const pts = normalizedPoints[i];
    maxPoints += pts;
    if (answers[i] === answerKey[i]) {
      correctCount++;
      pointsEarned += pts;
    }
  }

  const roundedEarned = round2(pointsEarned);
  const roundedMax = round2(maxPoints);
  const totalItems = answerKey.length;
  const scorePercent = custom
    ? roundedMax > 0
      ? round2((roundedEarned / roundedMax) * 100)
      : 0
    : totalItems > 0
      ? Math.round((correctCount / totalItems) * 100)
      : 0;

  return {
    correctCount,
    totalItems,
    pointsEarned: roundedEarned,
    maxPoints: roundedMax,
    scorePercent,
    hasCustomPoints: custom,
  };
}

export function getResultPointsDisplay(
  result: Pick<StudentResult, 'correct_count' | 'points_earned' | 'max_points'>,
  test: Pick<TestItem, 'answer_key' | 'question_points'>,
  totalItems: number
): { earned: number; max: number; isCustom: boolean } {
  const isCustom = hasCustomQuestionPoints(test.answer_key, test.question_points);
  if (
    typeof result.points_earned === 'number' &&
    typeof result.max_points === 'number' &&
    result.max_points > 0
  ) {
    return {
      earned: round2(result.points_earned),
      max: round2(result.max_points),
      isCustom: isCustom || Math.abs(result.max_points - totalItems) > 1e-6,
    };
  }
  const normalized = getNormalizedQuestionPoints(test.answer_key, test.question_points);
  const max = round2(normalized.reduce((acc, v) => acc + v, 0));
  return {
    earned: result.correct_count,
    max: max || totalItems,
    isCustom,
  };
}

/**
 * Converts a 24-point written work score into the 75-point scale (Official PDF Pages 3-4).
 */
export function convertWritten24To75(rawScore: number): number {
  const clamped = clamp(Math.round(rawScore * 2) / 2, 0, 24);
  if (clamped <= 0) return 0;
  return Math.min(75, Math.round(27 + clamped * 2));
}

/**
 * Standardizes Rasch ability (theta) using cohort mean (μ) and standard deviation (σ):
 * Z = (θ - μ) / σ, then T = 50 + 10Z (clamped to [0, 75]).
 * Computes official Certificate Grade (C starts at 46) and proportional DTM block points.
 */
export function computeMilliyBallMetrics(
  theta: number | null,
  scorePercent: number,
  raschStats?: RaschScaleContext | null
): MilliyScoreBreakdown {
  let ball: number | null = null;
  let zScore: number | null = null;

  if (theta !== null) {
    const mean =
      raschStats?.meanTheta !== undefined && raschStats?.meanTheta !== null
        ? raschStats.meanTheta
        : 0;
    const sd =
      raschStats?.sdTheta !== undefined &&
      raschStats?.sdTheta !== null &&
      raschStats.sdTheta > 1e-6
        ? raschStats.sdTheta
        : null;

    zScore = round2(sd !== null ? (theta - mean) / sd : theta - mean);
    ball = clamp(round2(50 + 10 * zScore), 0, 75);
  } else if (scorePercent >= 100) {
    zScore = 2.5;
    ball = 75;
  } else if (scorePercent <= 0) {
    zScore = -5;
    ball = 0;
  }

  if (ball === null) {
    return {
      ball: null,
      zScore: null,
      daraja: '—',
      foizKorsatkich: null,
      javoblarSoni: null,
      blok1Ball: null,
      blok2Ball: null,
      majburiyBall: null,
    };
  }

  let daraja: CertificateGrade = '—';
  if (ball >= 70) daraja = 'A+';
  else if (ball >= 65) daraja = 'A';
  else if (ball >= 60) daraja = 'B+';
  else if (ball >= 55) daraja = 'B';
  else if (ball >= 50) daraja = 'C+';
  else if (ball >= 46) daraja = 'C';

  return {
    ball,
    zScore,
    daraja,
    foizKorsatkich: ball >= 65 ? 100 : round2((ball * 100) / 65),
    javoblarSoni: ball >= 65 ? 30 : round2((ball * 30) / 65),
    blok1Ball: ball >= 65 ? 93 : round2((ball * 93) / 65),
    blok2Ball: ball >= 65 ? 63 : round2((ball * 63) / 65),
    majburiyBall: ball >= 46 ? 11 : 0,
  };
}

export function getGradeBadgeStyle(daraja: CertificateGrade): string {
  switch (daraja) {
    case 'A+':
      return 'bg-emerald-100 text-emerald-900 border-emerald-300';
    case 'A':
      return 'bg-sky-100 text-sky-900 border-sky-300';
    case 'B+':
      return 'bg-purple-100 text-purple-900 border-purple-300';
    case 'B':
      return 'bg-rose-100 text-rose-900 border-rose-300';
    case 'C+':
      return 'bg-orange-100 text-orange-900 border-orange-300';
    case 'C':
      return 'bg-amber-100 text-amber-900 border-amber-300';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

export function formatUzDate(isoString: string): string {
  try {
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return isoString;
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${day}.${month}.${year}`;
  } catch {
    return isoString;
  }
}

export async function compressImageToDataUrl(
  source: File | Blob | HTMLVideoElement | HTMLCanvasElement,
  maxDimension = 1600,
  quality = 0.86
): Promise<string> {
  if (source instanceof HTMLVideoElement || source instanceof HTMLCanvasElement) {
    const vw =
      source instanceof HTMLVideoElement
        ? source.videoWidth || 1280
        : source.width || 1280;
    const vh =
      source instanceof HTMLVideoElement
        ? source.videoHeight || 720
        : source.height || 720;
    const scale = Math.min(1, maxDimension / Math.max(vw, vh));
    const width = Math.round(vw * scale);
    const height = Math.round(vh * scale);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas kontekstini yaratib bo‘lmadi.');
    ctx.drawImage(source, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', quality);
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(source);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Canvas kontekstini yaratib bo‘lmadi.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        URL.revokeObjectURL(objectUrl);
        resolve(dataUrl);
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Rasmni o‘qib bo‘lmadi.'));
    };
    img.src = objectUrl;
  });
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportTestResultsCsv(
  test: TestItem,
  results: StudentResult[],
  raschStats?: RaschScaleContext | null
): void {
  const isMilliy = isMilliy45Test(test.number_of_questions, test.test_format ?? test.answer_key.length);
  const totalItems = getTotalScorableItems(test.number_of_questions, isMilliy);
  const customPts = hasCustomQuestionPoints(test.answer_key, test.question_points);
  const questionHeaders = Array.from(
    { length: totalItems },
    (_, i) => `S${getItemLabel(test.number_of_questions, i, isMilliy)}`
  );
  const headers = [
    'Oquvchi ID',
    'Familiya',
    'Ism',
    'Familiya va Ism',
    'Togri javoblar',
    'Jami qismlar',
    ...(customPts ? ['Olingan ball', 'Maksimal ball'] : []),
    'Natija (%)',
    'Qobiliyat (theta)',
    'Z ball',
    'Rasch Ball (0-75)',
    'Daraja',
    'Foiz korsatkichi (%)',
    '30 talik javoblar',
    '1-blokda ball (93)',
    '2-blokda ball (63)',
    'Majburiyda ball (11)',
    'Tekshirish kerak',
    'Skanerlangan vaqt',
    ...questionHeaders,
  ];

  const rows = results.map((r) => {
    const m = computeMilliyBallMetrics(r.theta, r.score_percent, raschStats);
    const { familiya, ism } = splitStudentName(r);
    const pts = getResultPointsDisplay(r, test, totalItems);
    const answerCells = Array.from({ length: totalItems }, (_, i) => {
      const val = r.answers[i];
      if (val === '1') return 'Togri';
      if (val === '0') return 'Xato';
      return val ?? '';
    });
    return [
      r.student_id,
      familiya,
      ism,
      r.student_name,
      r.correct_count,
      totalItems,
      ...(customPts ? [pts.earned, pts.max] : []),
      r.score_percent,
      r.theta !== null ? r.theta : '',
      m.zScore !== null ? m.zScore.toFixed(2) : '',
      m.ball !== null ? m.ball.toFixed(2) : '',
      m.daraja,
      m.foizKorsatkich !== null ? m.foizKorsatkich.toFixed(2) : '',
      m.javoblarSoni !== null ? m.javoblarSoni.toFixed(2) : '',
      m.blok1Ball !== null ? m.blok1Ball.toFixed(2) : '',
      m.blok2Ball !== null ? m.blok2Ball.toFixed(2) : '',
      m.majburiyBall !== null ? m.majburiyBall : '',
      r.needs_review ? 'Ha' : 'Yoq',
      formatUzDate(r.created_at),
      ...answerCells,
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  const csvContent = '\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, `${safeFileSlug(test.title)}_natijalar.csv`);
}

function safeFileSlug(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/gi, '_')
      .replace(/^_+|_+$/g, '') || 'test_natijalari'
  );
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function asciiUz(text: string): string {
  return text.replace(/[\u2018\u2019\u02BB\u02BC`]/g, "'").replace(/—/g, '-');
}

function getPdfGradeRgb(daraja: CertificateGrade): [number, number, number] {
  switch (daraja) {
    case 'A+':
      return [167, 243, 208];
    case 'A':
      return [186, 230, 253];
    case 'B+':
      return [233, 213, 255];
    case 'B':
      return [254, 205, 211];
    case 'C+':
      return [254, 215, 170];
    case 'C':
      return [254, 240, 138];
    default:
      return [241, 245, 249];
  }
}

export function canUseCenterBranding(user: PublicUser | null | undefined): boolean {
  if (!user) return false;
  return user.role === 'admin' || Boolean(user.branding_enabled);
}

export function resolveEffectiveBranding(
  user: PublicUser | null | undefined,
  settings: AppSettings | null | undefined
): CenterBranding | undefined {
  if (!canUseCenterBranding(user) || !settings) return undefined;
  const centerName = (settings.center_name ?? '').trim();
  const centerPhone = (settings.center_phone ?? '').trim();
  const centerLogoDataUrl = settings.center_logo_data_url ?? null;
  if (!centerName && !centerPhone && !centerLogoDataUrl) return undefined;
  return {
    centerName,
    centerPhone,
    centerLogoDataUrl,
  };
}

export async function compressCenterLogoDataUrl(file: File, maxDimension = 256): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Logotip rasmini o‘qib bo‘lmadi.'));
      image.src = objectUrl;
    });

    const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas kontekstini yaratib bo‘lmadi.');

    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    // Keep PNG for transparency if input is PNG/WebP, otherwise compact JPEG
    const keepPng = file.type === 'image/png' || file.type === 'image/webp';
    let dataUrl = keepPng
      ? canvas.toDataURL('image/png')
      : canvas.toDataURL('image/jpeg', 0.88);

    if (dataUrl.length > 320_000) {
      // Fallback to JPEG on white background if PNG is still heavy
      const jpgCanvas = document.createElement('canvas');
      jpgCanvas.width = width;
      jpgCanvas.height = height;
      const jCtx = jpgCanvas.getContext('2d');
      if (jCtx) {
        jCtx.fillStyle = '#ffffff';
        jCtx.fillRect(0, 0, width, height);
        jCtx.drawImage(canvas, 0, 0);
        dataUrl = jpgCanvas.toDataURL('image/jpeg', 0.85);
      }
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function exportTestResultsPdf(
  test: TestItem,
  results: StudentResult[],
  branding?: CenterBranding,
  raschStats?: RaschScaleContext | null
): void {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const isMilliy = isMilliy45Test(test.number_of_questions, test.test_format ?? test.answer_key.length);
  const totalItems = getTotalScorableItems(test.number_of_questions, isMilliy);
  const customPts = hasCustomQuestionPoints(test.answer_key, test.question_points);

  const sorted = [...results]
    .map((r) => ({
      result: r,
      metrics: computeMilliyBallMetrics(r.theta, r.score_percent, raschStats),
      pts: getResultPointsDisplay(r, test, totalItems),
    }))
    .sort((a, b) => {
      const ba = a.metrics.ball ?? -1;
      const bb = b.metrics.ball ?? -1;
      if (bb !== ba) return bb - ba;
      return b.result.score_percent - a.result.score_percent;
    });

  const counts: Record<CertificateGrade, number> = {
    'A+': 0,
    A: 0,
    'B+': 0,
    B: 0,
    'C+': 0,
    C: 0,
    '—': 0,
  };
  for (const row of sorted) {
    counts[row.metrics.daraja]++;
  }

  doc.setFillColor(15, 41, 74);
  doc.rect(12, 10, 273, 18, 'F');

  let textStartX = 17;
  if (branding?.centerLogoDataUrl) {
    try {
      const isPng = branding.centerLogoDataUrl.startsWith('data:image/png');
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(14.5, 11.5, 15, 15, 1.5, 1.5, 'F');
      doc.addImage(
        branding.centerLogoDataUrl,
        isPng ? 'PNG' : 'JPEG',
        15,
        12,
        14,
        14,
        undefined,
        'FAST'
      );
      textStartX = 33;
    } catch {
      // Ignore invalid logo format in PDF export
    }
  }

  const brandPrefix = branding?.centerName?.trim() || 'TestScan';
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(asciiUz(`${brandPrefix} - ${test.title}`), textStartX, 18);

  const contactSuffix = branding?.centerPhone?.trim()
    ? `  |  ${branding.centerPhone.trim()}`
    : '';
  const cohortSuffix =
    raschStats?.meanTheta !== undefined && raschStats?.meanTheta !== null
      ? `  |  mu=${raschStats.meanTheta.toFixed(2)}, sigma=${(raschStats.sdTheta ?? 0).toFixed(2)}`
      : '';
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(
    asciiUz(
      `Sana: ${formatUzDate(test.created_date)}  |  O'quvchilar: ${results.length} ta  |  Savollar: ${totalItems} ta${cohortSuffix}${contactSuffix}`
    ),
    textStartX,
    24
  );

  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(
    asciiUz(
      `Darajalar:   A+: ${counts['A+']}   |   A: ${counts.A}   |   B+: ${counts['B+']}   |   B: ${counts.B}   |   C+: ${counts['C+']}   |   C: ${counts.C}   |   C dan quyi (<46): ${counts['—']}`
    ),
    12,
    34
  );

  const tableRows = sorted.map(({ result, metrics, pts }, idx) => {
    const base = [
      String(idx + 1),
      asciiUz(result.student_name),
      asciiUz(result.student_id || '-'),
      `${result.correct_count}/${totalItems}`,
    ];
    if (customPts) {
      base.push(`${pts.earned}/${pts.max}`);
    }
    base.push(
      `${result.score_percent}%`,
      result.theta !== null
        ? result.theta > 0
          ? `+${result.theta.toFixed(2)}`
          : result.theta.toFixed(2)
        : '-',
      metrics.ball !== null ? metrics.ball.toFixed(2) : '-',
      asciiUz(metrics.daraja),
      metrics.foizKorsatkich !== null ? `${metrics.foizKorsatkich.toFixed(2)}%` : '-',
      metrics.javoblarSoni !== null ? metrics.javoblarSoni.toFixed(2) : '-',
      metrics.blok1Ball !== null ? metrics.blok1Ball.toFixed(2) : '-',
      metrics.blok2Ball !== null ? metrics.blok2Ball.toFixed(2) : '-',
      metrics.majburiyBall !== null ? String(metrics.majburiyBall) : '-'
    );
    return base;
  });

  const headRow = [
    '#',
    'Familiya, Ism',
    'ID',
    "To'g'ri",
    ...(customPts ? ['Ball (ochko)'] : []),
    'Foiz %',
    'Theta',
    'Rasch (0-75)',
    'Daraja',
    'Sert %',
    '30 talik',
    '1-blok (93)',
    '2-blok (63)',
    'Majburiy (11)',
  ];

  const darajaColIdx = customPts ? 8 : 7;

  autoTable(doc, {
    startY: 38,
    margin: { left: 12, right: 12 },
    head: [headRow],
    body: tableRows,
    styles: {
      font: 'helvetica',
      fontSize: 8.2,
      cellPadding: 2.1,
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
      textColor: [15, 23, 42],
    },
    headStyles: {
      fillColor: [15, 41, 74],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      halign: 'center',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === darajaColIdx) {
        const grade = String(data.cell.raw) as CertificateGrade;
        data.cell.styles.fillColor = getPdfGradeRgb(grade);
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.halign = 'center';
      }
    },
    didDrawPage: () => {
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(
        asciiUz(
          "Izoh: Rasch (JMLE) modeli: Z = (theta - mu) / sigma, T = 50 + 10*Z. C daraja chegarasi: 46 ball."
        ),
        12,
        202
      );
    },
  });

  doc.save(`${safeFileSlug(test.title)}_natijalar.pdf`);
}

function sanitizeExcelText(val: string): string {
  return /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
}

function toWriteExcelRows(rows: Array<Array<string | number>>, headerRowIdx: number): ExcelRow[] {
  return rows.map((row, rIdx) => {
    const isHeader = rIdx === headerRowIdx;
    return row.map((cell) => {
      if (typeof cell === 'number' && Number.isFinite(cell)) {
        return {
          type: Number,
          value: cell,
          fontWeight: isHeader ? ('bold' as const) : undefined,
        };
      }
      const text = sanitizeExcelText(String(cell ?? ''));
      return {
        type: String,
        value: text,
        fontWeight: isHeader ? ('bold' as const) : undefined,
      };
    });
  });
}

export async function exportTestResultsExcel(
  test: TestItem,
  results: StudentResult[],
  raschAnalysis?: RaschAnalysis | null
): Promise<void> {
  const isMilliy = isMilliy45Test(test.number_of_questions, test.test_format ?? test.answer_key.length);
  const totalItems = getTotalScorableItems(test.number_of_questions, isMilliy);
  const customPts = hasCustomQuestionPoints(test.answer_key, test.question_points);
  const raschStats: RaschScaleContext = {
    meanTheta: raschAnalysis?.mean_theta ?? null,
    sdTheta: raschAnalysis?.sd_theta ?? null,
  };

  const sorted = [...results]
    .map((r) => ({
      result: r,
      metrics: computeMilliyBallMetrics(r.theta, r.score_percent, raschStats),
      pts: getResultPointsDisplay(r, test, totalItems),
    }))
    .sort((a, b) => {
      const ba = a.metrics.ball ?? -1;
      const bb = b.metrics.ball ?? -1;
      if (bb !== ba) return bb - ba;
      return b.result.score_percent - a.result.score_percent;
    });

  const qHeaders = Array.from(
    { length: totalItems },
    (_, i) => `S${getItemLabel(test.number_of_questions, i, isMilliy)}`
  );

  const summaryRows: Array<Array<string | number>> = [
    ['Test nomi', test.title],
    ['Sana', formatUzDate(test.created_date)],
    ['O‘quvchilar soni', results.length],
    ['Savollar soni', totalItems],
    [
      'Rasch parametrlari',
      `μ = ${raschStats.meanTheta !== null && raschStats.meanTheta !== undefined ? raschStats.meanTheta.toFixed(3) : '—'}, σ = ${raschStats.sdTheta !== null && raschStats.sdTheta !== undefined ? raschStats.sdTheta.toFixed(3) : '—'}, T = 50 + 10Z`,
    ],
    [],
    [
      '№',
      'O‘quvchi ID',
      'Familiya',
      'Ism',
      'To‘g‘ri javoblar',
      'Jami savollar',
      ...(customPts ? ['Olingan ball', 'Maksimal ball'] : []),
      'Natija (%)',
      'Qobiliyat (θ)',
      'Z ball',
      'Rasch Ball (0-75)',
      'Daraja',
      'Foiz ko‘rsatkichi (%)',
      '30 talik javob',
      '1-blok (93)',
      '2-blok (63)',
      'Majburiy (11)',
      ...qHeaders,
    ],
  ];

  for (let idx = 0; idx < sorted.length; idx++) {
    const { result, metrics, pts } = sorted[idx];
    const { familiya, ism } = splitStudentName(result);
    const ansCells = Array.from({ length: totalItems }, (_, i) => {
      const val = result.answers[i];
      if (val === '1') return 'To‘g‘ri';
      if (val === '0') return 'Xato';
      return val ?? '';
    });
    summaryRows.push([
      idx + 1,
      result.student_id || '',
      familiya,
      ism,
      result.correct_count,
      totalItems,
      ...(customPts ? [pts.earned, pts.max] : []),
      result.score_percent,
      result.theta !== null ? result.theta : '',
      metrics.zScore !== null ? metrics.zScore : '',
      metrics.ball !== null ? metrics.ball : '',
      metrics.daraja,
      metrics.foizKorsatkich !== null ? metrics.foizKorsatkich : '',
      metrics.javoblarSoni !== null ? metrics.javoblarSoni : '',
      metrics.blok1Ball !== null ? metrics.blok1Ball : '',
      metrics.blok2Ball !== null ? metrics.blok2Ball : '',
      metrics.majburiyBall !== null ? metrics.majburiyBall : '',
      ...ansCells,
    ]);
  }

  const resultColWidths = [
    { width: 5 },
    { width: 12 },
    { width: 18 },
    { width: 16 },
    { width: 13 },
    { width: 13 },
    ...(customPts ? [{ width: 12 }, { width: 13 }] : []),
    { width: 11 },
    { width: 14 },
    { width: 10 },
    { width: 16 },
    { width: 9 },
    { width: 16 },
    { width: 14 },
    { width: 12 },
    { width: 12 },
    { width: 12 },
  ];

  const sheets: Array<{
    sheet: string;
    data: ExcelRow[];
    columns?: Array<{ width?: number }>;
  }> = [
    {
      sheet: 'Natijalar',
      data: toWriteExcelRows(summaryRows, 6),
      columns: resultColWidths,
    },
  ];

  if (raschAnalysis && raschAnalysis.items.length > 0) {
    const itemRows: Array<Array<string | number>> = [
      ['Savol', 'To‘g‘ri javob', 'To‘g‘ri soni', 'Jami', 'To‘g‘ri %', 'Qiyinlik (b)', 'SE', 'Holat'],
      ...raschAnalysis.items.map((item) => [
        item.item_label,
        item.correct_answer,
        item.correct_count,
        item.total_students,
        item.correct_percent,
        item.difficulty !== null ? item.difficulty : '',
        item.se !== null ? item.se : '',
        item.excluded_reason === 'all_correct'
          ? 'Barchasi to‘g‘ri'
          : item.excluded_reason === 'all_wrong'
            ? 'Barchasi xato'
            : item.excluded_reason === 'insufficient_data'
              ? 'Ma’lumot kam'
              : 'Baholangan',
      ]),
    ];
    sheets.push({
      sheet: 'Rasch tahlili',
      data: toWriteExcelRows(itemRows, 0),
    });
  }

  const blob = await writeXlsxFile(sheets).toBlob();
  triggerBlobDownload(blob, `${safeFileSlug(test.title)}_natijalar.xlsx`);
}

function getWordGradeHex(daraja: CertificateGrade): string {
  switch (daraja) {
    case 'A+':
      return 'D1FAE5';
    case 'A':
      return 'E0F2FE';
    case 'B+':
      return 'F3E8FF';
    case 'B':
      return 'FFE4E6';
    case 'C+':
      return 'FFEDD5';
    case 'C':
      return 'FEF9C3';
    default:
      return 'F1F5F9';
  }
}

export async function exportTestResultsWord(
  test: TestItem,
  results: StudentResult[],
  branding?: CenterBranding,
  raschStats?: RaschScaleContext | null
): Promise<void> {
  const isMilliy = isMilliy45Test(test.number_of_questions, test.test_format ?? test.answer_key.length);
  const totalItems = getTotalScorableItems(test.number_of_questions, isMilliy);
  const customPts = hasCustomQuestionPoints(test.answer_key, test.question_points);

  const sorted = [...results]
    .map((r) => ({
      result: r,
      metrics: computeMilliyBallMetrics(r.theta, r.score_percent, raschStats),
      pts: getResultPointsDisplay(r, test, totalItems),
    }))
    .sort((a, b) => {
      const ba = a.metrics.ball ?? -1;
      const bb = b.metrics.ball ?? -1;
      if (bb !== ba) return bb - ba;
      return b.result.score_percent - a.result.score_percent;
    });

  const headerLabels = [
    '#',
    'Familiya, Ism',
    'ID',
    'To‘g‘ri',
    ...(customPts ? ['Ball'] : []),
    'Foiz %',
    'θ',
    'T (0–75)',
    'Daraja',
    '1-blok',
    '2-blok',
    'Majburiy',
  ];

  const borderStyle = {
    style: BorderStyle.SINGLE,
    size: 4,
    color: 'CBD5E1',
  };

  const headerRow = new TableRow({
    tableHeader: true,
    children: headerLabels.map(
      (label) =>
        new TableCell({
          shading: { type: ShadingType.CLEAR, fill: '0F294A' },
          borders: {
            top: borderStyle,
            bottom: borderStyle,
            left: borderStyle,
            right: borderStyle,
          },
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [
                new TextRun({
                  text: label,
                  bold: true,
                  color: 'FFFFFF',
                  size: 18,
                }),
              ],
            }),
          ],
        })
    ),
  });

  const dataRows = sorted.map(({ result, metrics, pts }, idx) => {
    const zebraFill = idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF';
    const cells: Array<{ text: string; align?: (typeof AlignmentType)[keyof typeof AlignmentType]; fill?: string; bold?: boolean }> = [
      { text: String(idx + 1), align: AlignmentType.CENTER },
      { text: result.student_name || 'Nomsiz', align: AlignmentType.LEFT, bold: true },
      { text: result.student_id || '—', align: AlignmentType.CENTER },
      { text: `${result.correct_count}/${totalItems}`, align: AlignmentType.CENTER },
      ...(customPts
        ? [{ text: `${pts.earned}/${pts.max}`, align: AlignmentType.CENTER }]
        : []),
      { text: `${result.score_percent}%`, align: AlignmentType.RIGHT },
      {
        text:
          result.theta !== null
            ? `${result.theta > 0 ? '+' : ''}${result.theta.toFixed(2)}`
            : '—',
        align: AlignmentType.RIGHT,
      },
      {
        text: metrics.ball !== null ? metrics.ball.toFixed(2) : '—',
        align: AlignmentType.RIGHT,
        bold: true,
      },
      {
        text: metrics.daraja,
        align: AlignmentType.CENTER,
        fill: getWordGradeHex(metrics.daraja),
        bold: true,
      },
      {
        text: metrics.blok1Ball !== null ? metrics.blok1Ball.toFixed(2) : '—',
        align: AlignmentType.RIGHT,
      },
      {
        text: metrics.blok2Ball !== null ? metrics.blok2Ball.toFixed(2) : '—',
        align: AlignmentType.RIGHT,
      },
      {
        text: metrics.majburiyBall !== null ? String(metrics.majburiyBall) : '—',
        align: AlignmentType.CENTER,
      },
    ];

    return new TableRow({
      children: cells.map(
        (c) =>
          new TableCell({
            shading: { type: ShadingType.CLEAR, fill: c.fill ?? zebraFill },
            borders: {
              top: borderStyle,
              bottom: borderStyle,
              left: borderStyle,
              right: borderStyle,
            },
            children: [
              new Paragraph({
                alignment: c.align ?? AlignmentType.LEFT,
                children: [
                  new TextRun({
                    text: c.text,
                    bold: c.bold,
                    size: 18,
                    color: '0F172A',
                  }),
                ],
              }),
            ],
          })
      ),
    });
  });

  const brandPrefix = branding?.centerName?.trim() || 'TestScan';
  const cohortText =
    raschStats?.meanTheta !== undefined && raschStats?.meanTheta !== null
      ? `  |  μ = ${raschStats.meanTheta.toFixed(3)}, σ = ${(raschStats.sdTheta ?? 0).toFixed(3)}`
      : '';

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: { orientation: PageOrientation.LANDSCAPE },
            margin: { top: 720, bottom: 720, left: 720, right: 720 },
          },
        },
        children: [
          new Paragraph({
            spacing: { after: 100 },
            children: [
              new TextRun({
                text: `${brandPrefix} — ${test.title}`,
                bold: true,
                size: 32,
                color: '0F294A',
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 220 },
            children: [
              new TextRun({
                text: `Sana: ${formatUzDate(test.created_date)}  |  O‘quvchilar: ${results.length} ta  |  Savollar: ${totalItems} ta${cohortText}${branding?.centerPhone ? `  |  ${branding.centerPhone}` : ''}`,
                size: 20,
                color: '475569',
              }),
            ],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [headerRow, ...dataRows],
          }),
          new Paragraph({
            spacing: { before: 180 },
            children: [
              new TextRun({
                text: 'Izoh: Rasch (JMLE) standartlashtirish formulasi: Z = (θ − μ)/σ, T = 50 + 10Z. C daraja chegarasi: 46 ball.',
                italics: true,
                size: 17,
                color: '64748B',
              }),
            ],
          }),
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  triggerBlobDownload(blob, `${safeFileSlug(test.title)}_natijalar.docx`);
}

function getCanvasGradeColors(daraja: CertificateGrade): { bg: string; text: string } {
  switch (daraja) {
    case 'A+':
      return { bg: '#D1FAE5', text: '#065F46' };
    case 'A':
      return { bg: '#E0F2FE', text: '#075985' };
    case 'B+':
      return { bg: '#F3E8FF', text: '#6B21A8' };
    case 'B':
      return { bg: '#FFE4E6', text: '#9F1239' };
    case 'C+':
      return { bg: '#FFEDD5', text: '#9A3412' };
    case 'C':
      return { bg: '#FEF9C3', text: '#854D0E' };
    default:
      return { bg: '#F1F5F9', text: '#475569' };
  }
}

export async function exportTestResultsImage(
  test: TestItem,
  results: StudentResult[],
  format: 'png' | 'jpg',
  branding?: CenterBranding,
  raschStats?: RaschScaleContext | null
): Promise<void> {
  const isMilliy = isMilliy45Test(test.number_of_questions, test.test_format ?? test.answer_key.length);
  const totalItems = getTotalScorableItems(test.number_of_questions, isMilliy);
  const customPts = hasCustomQuestionPoints(test.answer_key, test.question_points);

  const sorted = [...results]
    .map((r) => ({
      result: r,
      metrics: computeMilliyBallMetrics(r.theta, r.score_percent, raschStats),
      pts: getResultPointsDisplay(r, test, totalItems),
    }))
    .sort((a, b) => {
      const ba = a.metrics.ball ?? -1;
      const bb = b.metrics.ball ?? -1;
      if (bb !== ba) return bb - ba;
      return b.result.score_percent - a.result.score_percent;
    });

  const counts: Record<CertificateGrade, number> = {
    'A+': 0,
    A: 0,
    'B+': 0,
    B: 0,
    'C+': 0,
    C: 0,
    '—': 0,
  };
  for (const row of sorted) {
    counts[row.metrics.daraja]++;
  }

  const width = 1600;
  const headerH = 128;
  const summaryH = 68;
  const tableHeadH = 46;
  const rowH = 44;
  const footerH = 56;
  const padX = 40;
  const visibleRows = sorted.slice(0, 140);
  const height = headerH + summaryH + tableHeadH + Math.max(1, visibleRows.length) * rowH + footerH + 36;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Rasm eksport qilish uchun canvas yaratib bo‘lmadi.');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  // Header Banner
  ctx.fillStyle = '#0F294A';
  ctx.fillRect(0, 0, width, headerH);

  let textX = padX;
  if (branding?.centerLogoDataUrl) {
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = reject;
        im.src = branding.centerLogoDataUrl!;
      });
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(padX, 24, 80, 80);
      ctx.drawImage(img, padX + 4, 28, 72, 72);
      textX = padX + 98;
    } catch {
      // Ignore logo render failure
    }
  }

  const brandPrefix = branding?.centerName?.trim() || 'TestScan';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${brandPrefix} — ${test.title}`, textX, 46, width - textX - padX);

  const cohortNote =
    raschStats?.meanTheta !== undefined && raschStats?.meanTheta !== null
      ? `  •  μ = ${raschStats.meanTheta.toFixed(2)}, σ = ${(raschStats.sdTheta ?? 0).toFixed(2)}`
      : '';
  ctx.fillStyle = '#BFDBFE';
  ctx.font = '500 20px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `Sana: ${formatUzDate(test.created_date)}  •  O‘quvchilar: ${results.length} ta  •  Savollar: ${totalItems} ta${cohortNote}${branding?.centerPhone ? `  •  ${branding.centerPhone}` : ''}`,
    textX,
    88,
    width - textX - padX
  );

  // Grade Distribution Row
  const sy = headerH + 34;
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(padX, headerH + 12, width - padX * 2, 46);
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.strokeRect(padX, headerH + 12, width - padX * 2, 46);

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 19px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `Darajalar:   A+: ${counts['A+']}   |   A: ${counts.A}   |   B+: ${counts['B+']}   |   B: ${counts.B}   |   C+: ${counts['C+']}   |   C: ${counts.C}   |   C dan quyi (<46): ${counts['—']}`,
    padX + 18,
    sy + 2
  );

  // Table columns
  const cols = [
    { label: '#', w: 54, align: 'center' as const },
    { label: 'Familiya, Ism', w: 340, align: 'left' as const },
    { label: 'ID', w: 120, align: 'center' as const },
    { label: 'To‘g‘ri', w: 105, align: 'center' as const },
    ...(customPts ? [{ label: 'Ball', w: 120, align: 'center' as const }] : []),
    { label: 'Foiz', w: 96, align: 'right' as const },
    { label: 'θ (Theta)', w: 104, align: 'right' as const },
    { label: 'Rasch (0-75)', w: 138, align: 'right' as const },
    { label: 'Daraja', w: 96, align: 'center' as const },
    { label: '1-blok (93)', w: 118, align: 'right' as const },
    { label: '2-blok (63)', w: 118, align: 'right' as const },
    { label: 'Majburiy', w: 111, align: 'center' as const },
  ];
  // Scale columns nicely to exact tableWidth
  const tableWidth = width - padX * 2;
  const rawW = cols.reduce((s, c) => s + c.w, 0);
  const scaleW = tableWidth / rawW;
  const scaledCols = cols.map((c) => ({ ...c, w: c.w * scaleW }));

  const tableTop = headerH + summaryH;
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(padX, tableTop, tableWidth, tableHeadH);

  let cx = padX;
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 17px system-ui, -apple-system, sans-serif';
  for (const col of scaledCols) {
    ctx.textAlign = col.align === 'left' ? 'left' : col.align === 'right' ? 'right' : 'center';
    const tx =
      col.align === 'left' ? cx + 12 : col.align === 'right' ? cx + col.w - 12 : cx + col.w / 2;
    ctx.fillText(col.label, tx, tableTop + tableHeadH / 2);
    cx += col.w;
  }

  for (let i = 0; i < visibleRows.length; i++) {
    const { result, metrics, pts } = visibleRows[i];
    const ry = tableTop + tableHeadH + i * rowH;
    ctx.fillStyle = i % 2 === 1 ? '#F8FAFC' : '#FFFFFF';
    ctx.fillRect(padX, ry, tableWidth, rowH);
    ctx.strokeStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.moveTo(padX, ry + rowH);
    ctx.lineTo(padX + tableWidth, ry + rowH);
    ctx.stroke();

    const vals = [
      String(i + 1),
      result.student_name || 'Nomsiz',
      result.student_id || '—',
      `${result.correct_count}/${totalItems}`,
      ...(customPts ? [`${pts.earned}/${pts.max}`] : []),
      `${result.score_percent}%`,
      result.theta !== null
        ? `${result.theta > 0 ? '+' : ''}${result.theta.toFixed(2)}`
        : '—',
      metrics.ball !== null ? metrics.ball.toFixed(2) : '—',
      metrics.daraja,
      metrics.blok1Ball !== null ? metrics.blok1Ball.toFixed(2) : '—',
      metrics.blok2Ball !== null ? metrics.blok2Ball.toFixed(2) : '—',
      metrics.majburiyBall !== null ? String(metrics.majburiyBall) : '—',
    ];

    const gradeIndex = customPts ? 8 : 7;
    const ballIndex = customPts ? 7 : 6;
    let cellX = padX;
    for (let cIdx = 0; cIdx < scaledCols.length; cIdx++) {
      const col = scaledCols[cIdx];
      if (cIdx === gradeIndex) {
        const gCol = getCanvasGradeColors(metrics.daraja);
        ctx.fillStyle = gCol.bg;
        ctx.fillRect(cellX + 8, ry + 7, col.w - 16, rowH - 14);
        ctx.fillStyle = gCol.text;
        ctx.font = 'bold 17px system-ui, -apple-system, sans-serif';
      } else if (cIdx === ballIndex || cIdx === 1) {
        ctx.fillStyle = '#0F172A';
        ctx.font = 'bold 17px system-ui, -apple-system, sans-serif';
      } else {
        ctx.fillStyle = '#334155';
        ctx.font = '500 17px system-ui, -apple-system, sans-serif';
      }

      ctx.textAlign = col.align === 'left' ? 'left' : col.align === 'right' ? 'right' : 'center';
      const tx =
        col.align === 'left'
          ? cellX + 12
          : col.align === 'right'
            ? cellX + col.w - 12
            : cellX + col.w / 2;
      ctx.fillText(vals[cIdx], tx, ry + rowH / 2, col.w - 18);
      cellX += col.w;
    }
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748B';
  ctx.font = '500 16px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `Rasch JMLE: Z = (θ − μ)/σ, T = 50 + 10Z  •  C daraja minimal chegarasi: 46 ball.${sorted.length > visibleRows.length ? `  •  Birinchi ${visibleRows.length} ta o‘quvchi ko‘rsatildi.` : ''}`,
    padX,
    height - 24
  );

  const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, 0.94));
  if (!blob) throw new Error('Rasm faylini yaratib bo‘lmadi.');
  triggerBlobDownload(blob, `${safeFileSlug(test.title)}_natijalar.${format}`);
}

export function isClientSubscriptionActive(
  user: PublicUser | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (!user.subscription_expires_at) return false;
  const expMs = Date.parse(user.subscription_expires_at);
  if (Number.isNaN(expMs)) return false;
  return nowMs < expMs;
}

export function formatSubscriptionRemaining(
  expiresAtIso: string | null | undefined,
  nowMs = Date.now()
): string {
  if (!expiresAtIso) return 'Faollashtirilmagan';
  const expMs = Date.parse(expiresAtIso);
  if (Number.isNaN(expMs)) return 'Faollashtirilmagan';
  const diffMs = expMs - nowMs;
  if (diffMs <= 0) return 'Muddati tugagan';

  const totalMinutes = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;

  if (days >= 1) {
    return hours > 0 ? `${days} kun ${hours} soat` : `${days} kun`;
  }
  if (hours >= 1) {
    return mins > 0 ? `${hours} soat ${mins} daq` : `${hours} soat`;
  }
  return `${Math.max(1, mins)} daqiqa`;
}

export function formatDateTimeUz(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}.${yyyy} ${hh}:${min}`;
}

export function telegramHandleToUrl(handle: string | null | undefined): string | null {
  if (!handle) return null;
  const trimmed = handle.trim();
  const match = trimmed.match(/^@?([a-zA-Z0-9_]{3,32})$/);
  if (!match) return null;
  return `https://t.me/${match[1]}`;
}

