import {
  ANSWER_LETTERS,
  MILLIY_4_LETTERS,
  MILLIY_6_LETTERS,
  type AnswerValue,
  type QuestionCount,
} from './types.ts';

export interface OmrBubble {
  value: AnswerValue;
  label: string;
  cx: number;
  cy: number;
  r: number;
}

export interface OmrQuestionSpec {
  itemIndex: number; // 0-based scorable index (0..N-1, or 0..54 for 45q)
  displayNum: string; // "1".."35" or "36a".."45b"
  kind: 'mc' | 'open_ab';
  bubbles: OmrBubble[];
  paperRef?: { cx: number; cy: number };
}

export interface OmrIdBubble {
  value: string;
  cx: number;
  cy: number;
  r: number;
}

export interface OmrIdColumn {
  colIndex: number;
  x: number;
  y: number;
  w: number;
  h: number;
  bubbles: OmrIdBubble[];
}

export interface OmrOpenBoxRow {
  qNum: number;
  x: number;
  y: number;
  w: number;
  h: number;
  boxA: { x: number; y: number; w: number; h: number };
  boxB: { x: number; y: number; w: number; h: number };
  itemIndexA: number;
  itemIndexB: number;
}

export interface OmrRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OmrSheetTemplate {
  questionCount: QuestionCount;
  width: number; // always 1000
  height: number; // always 1360 (A4 Portrait)
  aspectRatio: number; // width / height
  codeBits: number[]; // sheet code identifier bars
  markers: {
    size: number;
    tl: { cx: number; cy: number };
    tr: { cx: number; cy: number };
    bl: { cx: number; cy: number };
    br: { cx: number; cy: number };
    midLeft?: { cx: number; cy: number };
    midRight?: { cx: number; cy: number };
  };
  nameCropRect: OmrRect;
  classBoxRect: OmrRect;
  idBoxRect: OmrRect;
  idColumns: OmrIdColumn[];
  mcColumnBoxes: Array<{
    x: number;
    y: number;
    w: number;
    h: number;
    headerY: number;
    headers: Array<{ label: string; cx: number }>;
    rows: Array<{ qNum: number; labelX: number; cy: number; bubbles: OmrBubble[] }>;
  }>;
  openBoxes: OmrOpenBoxRow[];
  openSectionRects: Array<{ x: number; y: number; w: number; h: number; headerY: number }>;
  questions: OmrQuestionSpec[];
}

const SHEET_CODE_MAP: Record<number, number[]> = {
  15: [1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1],
  20: [1, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1],
  25: [1, 0, 1, 1, 1, 0, 1, 0, 0, 1, 1],
  30: [1, 1, 0, 0, 1, 1, 0, 1, 0, 1, 1],
  45: [1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1],
  50: [1, 1, 1, 0, 1, 0, 1, 0, 1, 1, 0],
  100: [1, 1, 1, 1, 0, 1, 0, 1, 1, 0, 1],
};

function encodeSheetBits(questionCount: number, isMilliy45: boolean): number[] {
  if (questionCount === 45 && isMilliy45) {
    return SHEET_CODE_MAP[45];
  }
  if (questionCount !== 45 && SHEET_CODE_MAP[questionCount]) {
    return SHEET_CODE_MAP[questionCount];
  }
  const bits = Array.from({ length: 8 }, (_, idx) => (questionCount >> (7 - idx)) & 1);
  return [1, ...bits, 1, 1];
}

function buildMilliy45Template(): OmrSheetTemplate {
  const width = 1000;
  const height = 1360;
  const markerSize = 42;
  const margin = 48;

  // Sharp-cornered top boxes matching ZipGrade reference
  const nameCropRect: OmrRect = { x: 146, y: 68, w: 698, h: 62 };
  const classBoxRect: OmrRect = { x: 146, y: 162, w: 338, h: 56 };
  const idBoxRect: OmrRect = { x: 506, y: 162, w: 338, h: 56 };

  const questions: OmrQuestionSpec[] = [];
  const mcColumnBoxes: OmrSheetTemplate['mcColumnBoxes'] = [];

  const colConfigs = [
    { start: 1, end: 12, x: 146, w: 222 },
    { start: 13, end: 24, x: 382, w: 222 },
    { start: 25, end: 35, x: 618, w: 258 },
  ];

  const colBoxY = 238;
  const colBoxH = 388;
  const headerY = colBoxY + 14;
  const firstRowY = colBoxY + 34;
  const rowPitch = 31;

  colConfigs.forEach((cfg, colIdx) => {
    const isLastCol = colIdx === 2;
    const lettersForHeader = isLastCol ? MILLIY_6_LETTERS : MILLIY_4_LETTERS;
    const labelAreaW = 34;
    const bubbleAreaLeft = cfg.x + labelAreaW + 8;
    const bubbleAreaW = cfg.w - labelAreaW - 8;
    const stepX = bubbleAreaW / lettersForHeader.length;

    const headers = lettersForHeader.map((l, idx) => ({
      label: l,
      cx: bubbleAreaLeft + idx * stepX + stepX / 2,
    }));

    const rows: OmrSheetTemplate['mcColumnBoxes'][number]['rows'] = [];
    for (let qNum = cfg.start; qNum <= cfg.end; qNum++) {
      const rOffset = qNum - cfg.start;
      const cy = firstRowY + rOffset * rowPitch;
      const qLetters = qNum >= 33 ? MILLIY_6_LETTERS : MILLIY_4_LETTERS;
      const rowStep = isLastCol && qNum < 33 ? bubbleAreaW / 6 : stepX;

      const bubbles: OmrBubble[] = qLetters.map((letter, idx) => ({
        value: letter,
        label: letter,
        cx: bubbleAreaLeft + idx * rowStep + rowStep / 2,
        cy,
        r: qNum >= 33 ? 11.2 : 12.2,
      }));

      questions.push({
        itemIndex: qNum - 1,
        displayNum: String(qNum),
        kind: 'mc',
        bubbles,
      });

      rows.push({
        qNum,
        labelX: cfg.x + 28,
        cy,
        bubbles,
      });
    }

    mcColumnBoxes.push({
      x: cfg.x,
      y: colBoxY,
      w: cfg.w,
      h: colBoxH,
      headerY,
      headers: isLastCol
        ? MILLIY_6_LETTERS.map((l, idx) => ({
            label: l,
            cx: bubbleAreaLeft + idx * (bubbleAreaW / 6) + bubbleAreaW / 12,
          }))
        : headers,
      rows,
    });
  });

  const openBoxes: OmrOpenBoxRow[] = [];
  const openSectionRects: OmrSheetTemplate['openSectionRects'] = [];
  const openTopY = 682;
  const openHeaderH = 30;
  const openRowH = 108;
  const openTotalH = openHeaderH + 5 * openRowH;

  const openCols = [
    { start: 36, end: 40, x: 112, w: 382 },
    { start: 41, end: 45, x: 514, w: 382 },
  ];

  openCols.forEach((col) => {
    openSectionRects.push({
      x: col.x,
      y: openTopY,
      w: col.w,
      h: openTotalH,
      headerY: openTopY + 20,
    });

    for (let i = 0; i < 5; i++) {
      const qNum = col.start + i;
      const rowY = openTopY + openHeaderH + i * openRowH;
      const qOffset = qNum - 36;
      const itemIndexA = 35 + qOffset * 2;
      const itemIndexB = itemIndexA + 1;

      const boxX = col.x + 56;
      const boxW = 190;
      const cyA = rowY + 30;
      const cyB = rowY + 78;

      const checkX = col.x + 312;
      const crossX = col.x + 356;
      const paperRefX = col.x + 286;
      const bubbleR = 12;

      const bubblesA: OmrBubble[] = [
        { value: '1', label: '✓', cx: checkX, cy: cyA, r: bubbleR },
        { value: '0', label: '✗', cx: crossX, cy: cyA, r: bubbleR },
      ];
      const bubblesB: OmrBubble[] = [
        { value: '1', label: '✓', cx: checkX, cy: cyB, r: bubbleR },
        { value: '0', label: '✗', cx: crossX, cy: cyB, r: bubbleR },
      ];

      questions.push({
        itemIndex: itemIndexA,
        displayNum: `${qNum}a`,
        kind: 'open_ab',
        bubbles: bubblesA,
        paperRef: { cx: paperRefX, cy: rowY + 54 },
      });
      questions.push({
        itemIndex: itemIndexB,
        displayNum: `${qNum}b`,
        kind: 'open_ab',
        bubbles: bubblesB,
        paperRef: { cx: paperRefX, cy: rowY + 54 },
      });

      openBoxes.push({
        qNum,
        x: col.x,
        y: rowY,
        w: col.w,
        h: openRowH,
        boxA: { x: boxX, y: rowY + 10, w: boxW, h: 40 },
        boxB: { x: boxX, y: rowY + 58, w: boxW, h: 40 },
        itemIndexA,
        itemIndexB,
      });
    }
  });

  questions.sort((a, b) => a.itemIndex - b.itemIndex);

  return {
    questionCount: 45,
    width,
    height,
    aspectRatio: width / height,
    codeBits: SHEET_CODE_MAP[45],
    markers: {
      size: markerSize,
      tl: { cx: margin, cy: margin },
      tr: { cx: width - margin, cy: margin },
      bl: { cx: margin, cy: height - margin },
      br: { cx: width - margin, cy: height - margin },
      midLeft: { cx: margin, cy: 654 },
      midRight: { cx: width - margin, cy: 654 },
    },
    nameCropRect,
    classBoxRect,
    idBoxRect,
    idColumns: [],
    mcColumnBoxes,
    openBoxes,
    openSectionRects,
    questions,
  };
}

function buildStandardTemplate(questionCount: number): OmrSheetTemplate {
  const safeCount = Math.max(1, Math.min(150, Math.round(questionCount)));
  const width = 1000;
  const height = 1360;
  const markerSize = 42;
  const margin = 48;

  // Sharp ZipGrade-style top identity boxes (labels sit cleanly above each box)
  const nameCropRect: OmrRect = { x: 152, y: 74, w: 696, h: 74 };
  const classBoxRect: OmrRect = { x: 152, y: 186, w: 336, h: 68 };
  const idBoxRect: OmrRect = { x: 512, y: 186, w: 336, h: 68 };

  const columnCount =
    safeCount <= 10
      ? 1
      : safeCount <= 60
      ? 2
      : safeCount <= 90
      ? 3
      : safeCount <= 120
      ? 4
      : 5;

  const rowsPerColumn =
    safeCount > 10 && safeCount <= 20
      ? Math.max(10, Math.ceil(safeCount / 2))
      : Math.ceil(safeCount / columnCount);

  const areaTop = 294;
  const areaBottom = 1266;
  const bodyH = areaBottom - areaTop;
  const availRowsH = bodyH;

  const maxPitchForCols =
    columnCount === 1
      ? 72
      : columnCount === 2
      ? safeCount <= 20
        ? 64
        : 54
      : columnCount === 3
      ? 34
      : columnCount === 4
      ? 33
      : 32.5;

  const rowPitch = Math.max(
    31.5,
    Math.min(maxPitchForCols, Math.floor((availRowsH / Math.max(1, rowsPerColumn)) * 10) / 10)
  );

  const bubbleR =
    columnCount === 1
      ? 17.5
      : columnCount === 2
      ? safeCount <= 20
        ? 17
        : rowsPerColumn <= 20
        ? 14.5
        : 12.6
      : columnCount === 3
      ? 11.4
      : columnCount === 4
      ? 9.8
      : 8.6;

  // Center columns nicely inside x: 146..870 so left code strip & right title never collide
  const areaLeft = columnCount >= 4 ? 124 : 152;
  const areaRight =
    columnCount === 1
      ? 472
      : columnCount === 2 && safeCount <= 20
      ? 764
      : columnCount >= 4
      ? 878
      : 856;

  const colGap =
    columnCount >= 5 ? 12 : columnCount === 4 ? 14 : columnCount === 3 ? 20 : 28;
  const colW = (areaRight - areaLeft - colGap * (columnCount - 1)) / columnCount;

  const questions: OmrQuestionSpec[] = [];
  const mcColumnBoxes: OmrSheetTemplate['mcColumnBoxes'] = [];

  for (let c = 0; c < columnCount; c++) {
    const startQ = c * rowsPerColumn + 1;
    const endQ = Math.min(safeCount, (c + 1) * rowsPerColumn);
    if (startQ > safeCount) break;

    const colX = areaLeft + c * (colW + colGap);
    const labelW = columnCount >= 5 ? 28 : columnCount === 4 ? 32 : 42;
    const bLeft = colX + labelW + 8;
    const bW = colW - labelW - 10;
    const stepX = bW / ANSWER_LETTERS.length;

    const headers = ANSWER_LETTERS.map((l, idx) => ({
      label: l,
      cx: bLeft + idx * stepX + stepX / 2,
    }));

    const rows: OmrSheetTemplate['mcColumnBoxes'][number]['rows'] = [];
    for (let qNum = startQ; qNum <= endQ; qNum++) {
      const rIdx = qNum - startQ;
      const cy = areaTop + rIdx * rowPitch + rowPitch / 2;
      const bubbles: OmrBubble[] = ANSWER_LETTERS.map((letter, idx) => ({
        value: letter,
        label: letter,
        cx: bLeft + idx * stepX + stepX / 2,
        cy,
        r: bubbleR,
      }));

      questions.push({
        itemIndex: qNum - 1,
        displayNum: String(qNum),
        kind: 'mc',
        bubbles,
      });

      rows.push({
        qNum,
        labelX: colX + labelW - 2,
        cy,
        bubbles,
      });
    }

    mcColumnBoxes.push({
      x: colX,
      y: areaTop,
      w: colW,
      h: bodyH,
      headerY: areaTop - 10,
      headers,
      rows,
    });
  }

  return {
    questionCount: safeCount,
    width,
    height,
    aspectRatio: width / height,
    codeBits: encodeSheetBits(safeCount, false),
    markers: {
      size: markerSize,
      tl: { cx: margin, cy: margin },
      tr: { cx: width - margin, cy: margin },
      bl: { cx: margin, cy: height - margin },
      br: { cx: width - margin, cy: height - margin },
    },
    nameCropRect,
    classBoxRect,
    idBoxRect,
    idColumns: [],
    mcColumnBoxes,
    openBoxes: [],
    openSectionRects: [],
    questions,
  };
}

const TEMPLATE_CACHE = new Map<string, OmrSheetTemplate>();

export function getOmrTemplate(
  questionCount: QuestionCount,
  isMilliy45 = questionCount === 45
): OmrSheetTemplate {
  const safeCount = Math.max(1, Math.min(150, Math.round(questionCount)));
  const useMilliy = safeCount === 45 && isMilliy45;
  const cacheKey = `${safeCount}:${useMilliy ? 'm45' : 'std'}`;
  const cached = TEMPLATE_CACHE.get(cacheKey);
  if (cached) return cached;
  const tpl = useMilliy ? buildMilliy45Template() : buildStandardTemplate(safeCount);
  TEMPLATE_CACHE.set(cacheKey, tpl);
  return tpl;
}
