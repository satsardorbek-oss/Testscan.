import type { RefObject } from 'react';
import { jsPDF } from 'jspdf';
import { getOmrTemplate } from '../omrTemplate.ts';
import type { CenterBranding, QuestionCount } from '../types.ts';

export type SheetsPerPage = 1 | 2 | 4 | 6;

export const SHEETS_PER_PAGE_OPTIONS: readonly SheetsPerPage[] = [1, 2, 4, 6];

export function getSheetGridDimensions(sheetsPerPage: SheetsPerPage): {
  cols: number;
  rows: number;
} {
  if (sheetsPerPage === 2) return { cols: 1, rows: 2 };
  if (sheetsPerPage === 4) return { cols: 2, rows: 2 };
  if (sheetsPerPage === 6) return { cols: 2, rows: 3 };
  return { cols: 1, rows: 1 };
}

interface OmrSheetCanvasProps {
  questionCount: QuestionCount;
  isMilliy45?: boolean;
  title?: string;
  classNameLabel?: string;
  branding?: CenterBranding;
  svgRef?: RefObject<SVGSVGElement | null>;
}

function FinderSquare({ cx, cy, size }: { cx: number; cy: number; size: number }) {
  const half = size / 2;
  const module = size / 7;
  const whiteSize = size - module * 2;
  const innerSize = module * 3;
  return (
    <g>
      <rect x={cx - half} y={cy - half} width={size} height={size} fill="#000000" />
      <rect
        x={cx - whiteSize / 2}
        y={cy - whiteSize / 2}
        width={whiteSize}
        height={whiteSize}
        fill="#ffffff"
      />
      <rect
        x={cx - innerSize / 2}
        y={cy - innerSize / 2}
        width={innerSize}
        height={innerSize}
        fill="#000000"
      />
    </g>
  );
}

function buildSafeFileBase(sheetTitle: string, questionCount: number, sheetsPerPage: SheetsPerPage): string {
  const safeName =
    sheetTitle
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/gi, '_')
      .replace(/^_+|_+$/g, '') || `titul_${questionCount}_savol`;
  const suffix = sheetsPerPage > 1 ? `_${sheetsPerPage}ta` : '';
  return `${safeName}${suffix}_titul`;
}

async function rasterizeSheetSvg(
  svgEl: SVGSVGElement,
  scale: number
): Promise<{ canvas: HTMLCanvasElement; vbW: number; vbH: number }> {
  const viewBox = svgEl.viewBox.baseVal;
  const vbW = viewBox?.width || 1000;
  const vbH = viewBox?.height || 1360;

  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(Math.round(vbW * scale)));
  clone.setAttribute('height', String(Math.round(vbH * scale)));

  const xml = new XMLSerializer().serializeToString(clone);
  const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Titul tasvirini tayyorlab bo‘lmadi.'));
      image.src = svgUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vbW * scale);
    canvas.height = Math.round(vbH * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas ochib bo‘lmadi.');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    return { canvas, vbW, vbH };
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

export async function downloadOmrSheetPdf(
  svgEl: SVGSVGElement | null,
  sheetTitle: string,
  questionCount: number,
  sheetsPerPage: SheetsPerPage = 1
): Promise<void> {
  if (!svgEl) return;

  const renderScale = sheetsPerPage === 1 ? 2 : 1.75;
  const { canvas, vbW, vbH } = await rasterizeSheetSvg(svgEl, renderScale);

  const imgData = canvas.toDataURL('image/png');
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 5;
  const gap = sheetsPerPage === 1 ? 0 : 4;
  const { cols, rows } = getSheetGridDimensions(sheetsPerPage);

  const cellW = (pageW - margin * 2 - gap * (cols - 1)) / cols;
  const cellH = (pageH - margin * 2 - gap * (rows - 1)) / rows;
  const ratio = Math.min(cellW / vbW, cellH / vbH);
  const drawW = vbW * ratio;
  const drawH = vbH * ratio;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cellX = margin + c * (cellW + gap);
      const cellY = margin + r * (cellH + gap);
      const offsetX = cellX + (cellW - drawW) / 2;
      const offsetY = cellY + (cellH - drawH) / 2;
      doc.addImage(imgData, 'PNG', offsetX, offsetY, drawW, drawH);
    }
  }

  if (sheetsPerPage > 1) {
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.25);
    doc.setLineDashPattern([2, 2], 0);
    for (let c = 1; c < cols; c++) {
      const lineX = margin + c * cellW + (c - 0.5) * gap;
      doc.line(lineX, margin, lineX, pageH - margin);
    }
    for (let r = 1; r < rows; r++) {
      const lineY = margin + r * cellH + (r - 0.5) * gap;
      doc.line(margin, lineY, pageW - margin, lineY);
    }
    doc.setLineDashPattern([], 0);
  }

  doc.save(`${buildSafeFileBase(sheetTitle, questionCount, sheetsPerPage)}.pdf`);
}

export async function downloadOmrSheetPng(
  svgEl: SVGSVGElement | null,
  sheetTitle: string,
  questionCount: number,
  sheetsPerPage: SheetsPerPage = 1
): Promise<void> {
  if (!svgEl) return;

  const renderScale = sheetsPerPage === 1 ? 2 : 1.75;
  const { canvas: singleCanvas, vbW, vbH } = await rasterizeSheetSvg(svgEl, renderScale);

  let outCanvas: HTMLCanvasElement;
  if (sheetsPerPage === 1) {
    outCanvas = singleCanvas;
  } else {
    // High-res A4 portrait sheet (200 DPI: 1654 x 2339) with tiled sheets & dashed cut lines
    const pageW = 1654;
    const pageH = 2339;
    const margin = 40;
    const gap = 30;
    const { cols, rows } = getSheetGridDimensions(sheetsPerPage);

    outCanvas = document.createElement('canvas');
    outCanvas.width = pageW;
    outCanvas.height = pageH;
    const ctx = outCanvas.getContext('2d');
    if (!ctx) throw new Error('PNG canvas ochib bo‘lmadi.');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pageW, pageH);

    const cellW = (pageW - margin * 2 - gap * (cols - 1)) / cols;
    const cellH = (pageH - margin * 2 - gap * (rows - 1)) / rows;
    const ratio = Math.min(cellW / vbW, cellH / vbH);
    const drawW = vbW * ratio;
    const drawH = vbH * ratio;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cellX = margin + c * (cellW + gap);
        const cellY = margin + r * (cellH + gap);
        const offsetX = cellX + (cellW - drawW) / 2;
        const offsetY = cellY + (cellH - drawH) / 2;
        ctx.drawImage(singleCanvas, offsetX, offsetY, drawW, drawH);
      }
    }

    ctx.save();
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2;
    ctx.setLineDash([12, 10]);
    for (let c = 1; c < cols; c++) {
      const lineX = margin + c * cellW + (c - 0.5) * gap;
      ctx.beginPath();
      ctx.moveTo(lineX, margin);
      ctx.lineTo(lineX, pageH - margin);
      ctx.stroke();
    }
    for (let r = 1; r < rows; r++) {
      const lineY = margin + r * cellH + (r - 0.5) * gap;
      ctx.beginPath();
      ctx.moveTo(margin, lineY);
      ctx.lineTo(pageW - margin, lineY);
      ctx.stroke();
    }
    ctx.restore();
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    outCanvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('PNG fayl yaratib bo‘lmadi.'));
    }, 'image/png');
  });

  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = `${buildSafeFileBase(sheetTitle, questionCount, sheetsPerPage)}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function OmrSheetCanvas({
  questionCount,
  isMilliy45 = questionCount === 45,
  title = '',
  classNameLabel = '',
  branding,
  svgRef,
}: OmrSheetCanvasProps) {
  const safeCount = Math.max(1, Math.min(150, Math.round(questionCount)));
  const useMilliy = safeCount === 45 && isMilliy45;
  const tpl = getOmrTemplate(safeCount, useMilliy);

  const brandName = branding?.centerName?.trim() ?? '';
  const leftEdgeBrand = brandName ? brandName.toUpperCase().slice(0, 26) : 'TESTSCAN';
  const shortTitle = title.trim() ? title.trim().slice(0, 28) : useMilliy ? 'Milliy 45' : 'Titul';
  const rightEdgeLabel = `${safeCount} talik (${shortTitle})`;
  const displayAriaTitle = title.trim()
    ? title.trim()
    : `${safeCount} talik javob varag‘i`;

  // Left-margin vertical binary strip (clean horizontal bars like ZipGrade sheet ID)
  const barStartY = useMilliy ? 740 : 730;
  const barPitch = 28;

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${tpl.width} ${tpl.height}`}
      className="w-full h-auto block select-none bg-white"
      role="img"
      aria-label={displayAriaTitle}
    >
      <rect x="0" y="0" width={tpl.width} height={tpl.height} fill="#ffffff" />

      {/* 4 Concentric Corner Registration Targets */}
      <FinderSquare cx={tpl.markers.tl.cx} cy={tpl.markers.tl.cy} size={tpl.markers.size} />
      <FinderSquare cx={tpl.markers.tr.cx} cy={tpl.markers.tr.cy} size={tpl.markers.size} />
      <FinderSquare cx={tpl.markers.bl.cx} cy={tpl.markers.bl.cy} size={tpl.markers.size} />
      <FinderSquare cx={tpl.markers.br.cx} cy={tpl.markers.br.cy} size={tpl.markers.size} />

      {/* Middle Side Markers for 45-question Milliy Sertifikat piecewise homography */}
      {tpl.markers.midLeft && (
        <rect
          x={tpl.markers.midLeft.cx - 8}
          y={tpl.markers.midLeft.cy - 8}
          width={16}
          height={16}
          fill="#000000"
        />
      )}
      {tpl.markers.midRight && (
        <rect
          x={tpl.markers.midRight.cx - 8}
          y={tpl.markers.midRight.cy - 8}
          width={16}
          height={16}
          fill="#000000"
        />
      )}

      {/* Left Vertical Rotated Brand Label */}
      <text
        x={64}
        y={390}
        textAnchor="middle"
        fill="#0f172a"
        fontSize={22}
        fontWeight={700}
        letterSpacing="2.5"
        fontFamily="monospace"
        transform="rotate(-90 64 390)"
      >
        {leftEdgeBrand}
      </text>

      {/* Left Margin Horizontal Binary Code Bars */}
      <g>
        {tpl.codeBits.map((bit, idx) => (
          <rect
            key={idx}
            x={32}
            y={barStartY + idx * barPitch}
            width={34}
            height={bit === 1 ? 13 : 6}
            fill={bit === 1 ? '#000000' : '#000000'}
            opacity={bit === 1 ? 1 : 0.16}
          />
        ))}
      </g>

      {/* Right Vertical Rotated Spec Label */}
      <text
        x={936}
        y={360}
        textAnchor="middle"
        fill="#0f172a"
        fontSize={22}
        fontWeight={600}
        fontFamily="sans-serif"
        transform="rotate(-90 936 360)"
      >
        {rightEdgeLabel}
      </text>

      {/* Sharp ZipGrade-style Top Identity Boxes (labels above boxes, rx=0) */}
      <g>
        {/* Optional center logo tucked cleanly top-right inside safe band */}
        {branding?.centerLogoDataUrl && (
          <image
            href={branding.centerLogoDataUrl}
            x={856}
            y={74}
            width={52}
            height={52}
            preserveAspectRatio="xMidYMid meet"
          />
        )}

        <text
          x={tpl.nameCropRect.x}
          y={tpl.nameCropRect.y - 12}
          fill="#0f172a"
          fontSize={23}
          fontWeight={600}
          fontFamily="sans-serif"
        >
          Ism va Familiya
        </text>
        <rect
          x={tpl.nameCropRect.x}
          y={tpl.nameCropRect.y}
          width={tpl.nameCropRect.w}
          height={tpl.nameCropRect.h}
          rx={0}
          fill="#ffffff"
          stroke="#000000"
          strokeWidth={2.4}
        />

        <text
          x={tpl.classBoxRect.x}
          y={tpl.classBoxRect.y - 11}
          fill="#0f172a"
          fontSize={23}
          fontWeight={600}
          fontFamily="sans-serif"
        >
          Sinf
        </text>
        <rect
          x={tpl.classBoxRect.x}
          y={tpl.classBoxRect.y}
          width={tpl.classBoxRect.w}
          height={tpl.classBoxRect.h}
          rx={0}
          fill="#ffffff"
          stroke="#000000"
          strokeWidth={2.4}
        />
        {classNameLabel.trim() && (
          <text
            x={tpl.classBoxRect.x + 14}
            y={tpl.classBoxRect.y + tpl.classBoxRect.h / 2 + 7}
            fill="#64748b"
            fontSize={20}
            fontWeight={500}
            fontFamily="sans-serif"
          >
            {classNameLabel.trim().slice(0, 22)}
          </text>
        )}

        <text
          x={tpl.idBoxRect.x}
          y={tpl.idBoxRect.y - 11}
          fill="#0f172a"
          fontSize={23}
          fontWeight={600}
          fontFamily="sans-serif"
        >
          ID / Variant
        </text>
        <rect
          x={tpl.idBoxRect.x}
          y={tpl.idBoxRect.y}
          width={tpl.idBoxRect.w}
          height={tpl.idBoxRect.h}
          rx={0}
          fill="#ffffff"
          stroke="#000000"
          strokeWidth={2.4}
        />
      </g>

      {/* Borderless Clean Answer Bubble Columns */}
      {tpl.mcColumnBoxes.map((col, colIdx) => (
        <g key={colIdx}>
          {col.rows.map((row) => (
            <g key={row.qNum}>
              <text
                x={row.labelX}
                y={row.cy + (safeCount <= 20 ? 8 : 5)}
                textAnchor="end"
                fill="#000000"
                fontSize={safeCount <= 20 ? 25 : safeCount <= 60 ? 18 : safeCount <= 120 ? 14.5 : 12.5}
                fontWeight={600}
                fontFamily="sans-serif"
              >
                {row.qNum}
              </text>
              {row.bubbles.map((b) => (
                <g key={`${row.qNum}-${b.value}`}>
                  <circle
                    cx={b.cx}
                    cy={b.cy}
                    r={b.r}
                    fill="#ffffff"
                    stroke="#64748b"
                    strokeWidth={1.5}
                  />
                  <text
                    x={b.cx}
                    y={b.cy + (b.r >= 15 ? 5.5 : 3.8)}
                    textAnchor="middle"
                    fill="#64748b"
                    fontSize={b.r >= 15 ? 16 : b.r >= 11 ? 11.5 : 9.5}
                    fontWeight={500}
                    fontFamily="sans-serif"
                  >
                    {b.label}
                  </text>
                </g>
              ))}
            </g>
          ))}
        </g>
      ))}

      {/* 45-Question Milliy Sertifikat Open-Ended Section (36-45 a/b + ✓/✗) */}
      {useMilliy && (
        <g>
          <text
            x={500}
            y={660}
            textAnchor="middle"
            fill="#0f172a"
            fontSize={13.5}
            fontWeight={700}
            fontFamily="sans-serif"
          >
            36–45 YOZMA JAVOBLAR VA BAHOLASH (✓ / ✗)
          </text>

          {tpl.openBoxes.map((row) => {
            const qA = tpl.questions[row.itemIndexA];
            const qB = tpl.questions[row.itemIndexB];
            return (
              <g key={row.qNum}>
                <text
                  x={row.x + 18}
                  y={row.y + row.h / 2 + 5}
                  textAnchor="middle"
                  fill="#000000"
                  fontSize={16}
                  fontWeight={700}
                  fontFamily="sans-serif"
                >
                  {row.qNum}
                </text>

                <text
                  x={row.boxA.x - 16}
                  y={row.boxA.y + 25}
                  fill="#0f172a"
                  fontSize={12.5}
                  fontWeight={600}
                  fontFamily="monospace"
                >
                  a)
                </text>
                <rect
                  x={row.boxA.x}
                  y={row.boxA.y}
                  width={row.boxA.w}
                  height={row.boxA.h}
                  rx={0}
                  fill="#ffffff"
                  stroke="#000000"
                  strokeWidth={1.6}
                />

                <text
                  x={row.boxB.x - 16}
                  y={row.boxB.y + 25}
                  fill="#0f172a"
                  fontSize={12.5}
                  fontWeight={600}
                  fontFamily="monospace"
                >
                  b)
                </text>
                <rect
                  x={row.boxB.x}
                  y={row.boxB.y}
                  width={row.boxB.w}
                  height={row.boxB.h}
                  rx={0}
                  fill="#ffffff"
                  stroke="#000000"
                  strokeWidth={1.6}
                />

                <text
                  x={row.x + 266}
                  y={qA.bubbles[0].cy + 4}
                  fill="#0f172a"
                  fontSize={12}
                  fontWeight={700}
                  fontFamily="monospace"
                >
                  a:
                </text>
                {qA.bubbles.map((b) => (
                  <g key={`${row.qNum}a-${b.value}`}>
                    <circle
                      cx={b.cx}
                      cy={b.cy}
                      r={b.r}
                      fill="#ffffff"
                      stroke="#64748b"
                      strokeWidth={1.5}
                    />
                    <text
                      x={b.cx}
                      y={b.cy + 4}
                      textAnchor="middle"
                      fill="#64748b"
                      fontSize={11.5}
                      fontWeight={600}
                    >
                      {b.label}
                    </text>
                  </g>
                ))}

                <text
                  x={row.x + 266}
                  y={qB.bubbles[0].cy + 4}
                  fill="#0f172a"
                  fontSize={12}
                  fontWeight={700}
                  fontFamily="monospace"
                >
                  b:
                </text>
                {qB.bubbles.map((b) => (
                  <g key={`${row.qNum}b-${b.value}`}>
                    <circle
                      cx={b.cx}
                      cy={b.cy}
                      r={b.r}
                      fill="#ffffff"
                      stroke="#64748b"
                      strokeWidth={1.5}
                    />
                    <text
                      x={b.cx}
                      y={b.cy + 4}
                      textAnchor="middle"
                      fill="#64748b"
                      fontSize={11.5}
                      fontWeight={600}
                    >
                      {b.label}
                    </text>
                  </g>
                ))}
              </g>
            );
          })}
        </g>
      )}
    </svg>
  );
}

interface OmrPrintablePageProps {
  sheetsPerPage: SheetsPerPage;
  questionCount: QuestionCount;
  isMilliy45?: boolean;
  title?: string;
  classNameLabel?: string;
  branding?: CenterBranding;
  primarySvgRef?: RefObject<SVGSVGElement | null>;
}

export function OmrPrintablePage({
  sheetsPerPage,
  questionCount,
  isMilliy45 = questionCount === 45,
  title = '',
  classNameLabel = '',
  branding,
  primarySvgRef,
}: OmrPrintablePageProps) {
  if (sheetsPerPage === 1) {
    return (
      <OmrSheetCanvas
        svgRef={primarySvgRef}
        questionCount={questionCount}
        isMilliy45={isMilliy45}
        title={title}
        classNameLabel={classNameLabel}
        branding={branding}
      />
    );
  }

  const { cols } = getSheetGridDimensions(sheetsPerPage);

  return (
    <div
      className={`grid gap-2 sm:gap-3 ${cols === 2 ? 'grid-cols-2' : 'grid-cols-1'}`}
    >
      {Array.from({ length: sheetsPerPage }, (_, idx) => (
        <div
          key={idx}
          className={`bg-white border border-dashed border-slate-300 p-1 flex items-center justify-center ${
            sheetsPerPage === 2 ? 'max-w-[54%] mx-auto w-full' : 'w-full'
          }`}
        >
          <OmrSheetCanvas
            svgRef={idx === 0 ? primarySvgRef : undefined}
            questionCount={questionCount}
            isMilliy45={isMilliy45}
            title={title}
            classNameLabel={classNameLabel}
            branding={branding}
          />
        </div>
      ))}
    </div>
  );
}
