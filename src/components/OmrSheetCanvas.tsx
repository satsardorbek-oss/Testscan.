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
  // 2 sheets per page uses Landscape (Albomniy) side-by-side layout
  if (sheetsPerPage === 2) return { cols: 2, rows: 1 };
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
  const isLandscape = sheetsPerPage === 2;
  const doc = new jsPDF({
    orientation: isLandscape ? 'landscape' : 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 5;
  const gap = sheetsPerPage === 1 ? 0 : isLandscape ? 6 : 4;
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
    // High-res A4 sheet at 200 DPI: Landscape (2339 x 1654) for 2 sheets, Portrait (1654 x 2339) for 4/6 sheets
    const isLandscape = sheetsPerPage === 2;
    const pageW = isLandscape ? 2339 : 1654;
    const pageH = isLandscape ? 1654 : 2339;
    const margin = 40;
    const gap = isLandscape ? 44 : 30;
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

  const brandName = (branding?.centerName?.trim() || 'TESTSCAN').toUpperCase().slice(0, 24);
  const hasLogo = Boolean(branding?.centerLogoDataUrl);
  const shortTitle = title.trim() ? title.trim().slice(0, 34) : '';
  const countLabel = useMilliy ? '45 savol (Milliy)' : `${safeCount} savol`;
  const displayAriaTitle = title.trim()
    ? title.trim()
    : `${safeCount} talik javob varag‘i`;

  // Left-margin vertical binary strip (sheet format identification bits)
  const barStartY = useMilliy ? 740 : 730;
  const barPitch = 28;

  const mastheadLeft = tpl.nameCropRect.x;
  const mastheadRight = tpl.nameCropRect.x + tpl.nameCropRect.w;
  const mastheadRuleY = useMilliy ? 44 : 48;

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

      {/* Left Margin Binary Code Strip */}
      <g>
        {tpl.codeBits.map((bit, idx) => (
          <rect
            key={idx}
            x={32}
            y={barStartY + idx * barPitch}
            width={34}
            height={bit === 1 ? 12 : 5}
            fill="#000000"
            opacity={bit === 1 ? 1 : 0.14}
          />
        ))}
      </g>

      {/* Clean Minimal Academic Header Line (pure monochrome, zero heavy blocks) */}
      <g>
        <text
          x={mastheadLeft}
          y={mastheadRuleY - 10}
          fill="#111827"
          fontSize={16}
          fontWeight={800}
          letterSpacing="1.8"
          fontFamily="sans-serif"
        >
          {brandName}
        </text>
        <text
          x={hasLogo ? mastheadRight - 42 : mastheadRight}
          y={mastheadRuleY - 10}
          textAnchor="end"
          fill="#475569"
          fontSize={13.5}
          fontWeight={600}
          fontFamily="sans-serif"
        >
          {shortTitle ? `${shortTitle} · ${countLabel}` : `Javob varag‘i · ${countLabel}`}
        </text>
        <line
          x1={mastheadLeft}
          y1={mastheadRuleY}
          x2={mastheadRight}
          y2={mastheadRuleY}
          stroke="#1e293b"
          strokeWidth={1.2}
        />
        {hasLogo && branding?.centerLogoDataUrl && (
          <image
            href={branding.centerLogoDataUrl}
            x={mastheadRight - 34}
            y={mastheadRuleY - 34}
            width={32}
            height={32}
            preserveAspectRatio="xMidYMid meet"
          />
        )}
      </g>

      {/* Clean Rounded Monochrome Identity Boxes */}
      <g>
        {/* Ism va Familiya */}
        <text
          x={tpl.nameCropRect.x + 2}
          y={tpl.nameCropRect.y - 7}
          fill="#334155"
          fontSize={12.5}
          fontWeight={700}
          letterSpacing="0.5"
          fontFamily="sans-serif"
        >
          ISM VA FAMILIYA
        </text>
        <rect
          x={tpl.nameCropRect.x}
          y={tpl.nameCropRect.y}
          width={tpl.nameCropRect.w}
          height={tpl.nameCropRect.h}
          rx={5}
          fill="#ffffff"
          stroke="#1e293b"
          strokeWidth={1.5}
        />

        {/* Sinf */}
        <text
          x={tpl.classBoxRect.x + 2}
          y={tpl.classBoxRect.y - 7}
          fill="#334155"
          fontSize={12.5}
          fontWeight={700}
          letterSpacing="0.5"
          fontFamily="sans-serif"
        >
          SINF
        </text>
        <rect
          x={tpl.classBoxRect.x}
          y={tpl.classBoxRect.y}
          width={tpl.classBoxRect.w}
          height={tpl.classBoxRect.h}
          rx={5}
          fill="#ffffff"
          stroke="#1e293b"
          strokeWidth={1.5}
        />
        {classNameLabel.trim() && (
          <text
            x={tpl.classBoxRect.x + 14}
            y={tpl.classBoxRect.y + tpl.classBoxRect.h / 2 + 6.5}
            fill="#475569"
            fontSize={19}
            fontWeight={500}
            fontFamily="sans-serif"
          >
            {classNameLabel.trim().slice(0, 22)}
          </text>
        )}

        {/* ID / Variant */}
        <text
          x={tpl.idBoxRect.x + 2}
          y={tpl.idBoxRect.y - 7}
          fill="#334155"
          fontSize={12.5}
          fontWeight={700}
          letterSpacing="0.5"
          fontFamily="sans-serif"
        >
          ID / VARIANT
        </text>
        <rect
          x={tpl.idBoxRect.x}
          y={tpl.idBoxRect.y}
          width={tpl.idBoxRect.w}
          height={tpl.idBoxRect.h}
          rx={5}
          fill="#ffffff"
          stroke="#1e293b"
          strokeWidth={1.5}
        />
      </g>

      {/* Clean Airy Answer Columns (subtle thin frame, light letter headers, 5-row guides) */}
      {tpl.mcColumnBoxes.map((col, colIdx) => {
        const headerFontSize = tpl.mcColumnBoxes.length >= 5 ? 11.5 : 13;
        const headerBaseY = useMilliy ? col.headerY : col.y - 9;
        const ruleY = useMilliy ? col.y + 20 : col.y - 3;

        return (
          <g key={colIdx}>
            {/* Light Column Letter Headers (no heavy box) */}
            <text
              x={col.rows[0]?.labelX ?? col.x + 24}
              y={headerBaseY}
              textAnchor="end"
              fill="#64748b"
              fontSize={11.5}
              fontWeight={700}
              fontFamily="sans-serif"
            >
              №
            </text>
            {col.headers.map((h) => (
              <text
                key={h.label}
                x={h.cx}
                y={headerBaseY}
                textAnchor="middle"
                fill="#111827"
                fontSize={headerFontSize}
                fontWeight={700}
                fontFamily="sans-serif"
              >
                {h.label}
              </text>
            ))}
            <line
              x1={col.x + 6}
              y1={ruleY}
              x2={col.x + col.w - 4}
              y2={ruleY}
              stroke="#cbd5e1"
              strokeWidth={1}
            />

            {/* Rows with subtle 5-question guide hairlines */}
            {col.rows.map((row, rIdx) => {
              const rowR = row.bubbles[0]?.r ?? 11;
              const nextRow = col.rows[rIdx + 1];
              const showGroupRule = Boolean(nextRow) && row.qNum % 5 === 0;
              const dividerY = nextRow ? (row.cy + nextRow.cy) / 2 : row.cy + rowR + 6;

              return (
                <g key={row.qNum}>
                  <text
                    x={row.labelX}
                    y={row.cy + (safeCount <= 20 ? 7.5 : 4.5)}
                    textAnchor="end"
                    fill="#111827"
                    fontSize={safeCount <= 20 ? 23 : safeCount <= 60 ? 17 : safeCount <= 120 ? 14 : 12}
                    fontWeight={700}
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
                        stroke="#334155"
                        strokeWidth={1.4}
                      />
                      <text
                        x={b.cx}
                        y={b.cy + (b.r >= 15 ? 5.5 : 3.8)}
                        textAnchor="middle"
                        fill="#64748b"
                        fontSize={b.r >= 15 ? 15.5 : b.r >= 11 ? 11.5 : 9.5}
                        fontWeight={500}
                        fontFamily="sans-serif"
                      >
                        {b.label}
                      </text>
                    </g>
                  ))}
                  {showGroupRule && (
                    <line
                      x1={col.x + 6}
                      y1={dividerY}
                      x2={col.x + col.w - 4}
                      y2={dividerY}
                      stroke="#e2e8f0"
                      strokeWidth={0.9}
                    />
                  )}
                </g>
              );
            })}
          </g>
        );
      })}

      {/* 45-Question Milliy Sertifikat Open-Ended Section (36-45 a/b + ✓/✗) */}
      {useMilliy && (
        <g>
          <line x1={112} y1={654} x2={296} y2={654} stroke="#cbd5e1" strokeWidth={1} />
          <text
            x={504}
            y={658.5}
            textAnchor="middle"
            fill="#111827"
            fontSize={12.5}
            fontWeight={700}
            letterSpacing="0.5"
            fontFamily="sans-serif"
          >
            36–45 YOZMA JAVOBLAR VA TEKSHIRUV (✓ / ✗)
          </text>
          <line x1={712} y1={654} x2={896} y2={654} stroke="#cbd5e1" strokeWidth={1} />

          {tpl.openSectionRects.map((sec, idx) => (
            <g key={idx}>
              <rect
                x={sec.x}
                y={sec.y}
                width={sec.w}
                height={sec.h}
                rx={6}
                fill="#ffffff"
                stroke="#334155"
                strokeWidth={1.3}
              />
              <line
                x1={sec.x}
                y1={sec.y + 30}
                x2={sec.x + sec.w}
                y2={sec.y + 30}
                stroke="#cbd5e1"
                strokeWidth={1}
              />
              <text
                x={sec.x + 18}
                y={sec.headerY}
                textAnchor="middle"
                fill="#475569"
                fontSize={11.5}
                fontWeight={700}
                fontFamily="sans-serif"
              >
                №
              </text>
              <text
                x={sec.x + 150}
                y={sec.headerY}
                textAnchor="middle"
                fill="#475569"
                fontSize={11.5}
                fontWeight={700}
                fontFamily="sans-serif"
              >
                Yozma javob
              </text>
              <text
                x={sec.x + 334}
                y={sec.headerY}
                textAnchor="middle"
                fill="#475569"
                fontSize={11.5}
                fontWeight={700}
                fontFamily="sans-serif"
              >
                Tekshiruv
              </text>
            </g>
          ))}

          {tpl.openBoxes.map((row, idx) => {
            const qA = tpl.questions[row.itemIndexA];
            const qB = tpl.questions[row.itemIndexB];
            const isLastInCol = idx % 5 === 4;
            return (
              <g key={row.qNum}>
                {!isLastInCol && (
                  <line
                    x1={row.x + 8}
                    y1={row.y + row.h}
                    x2={row.x + row.w - 8}
                    y2={row.y + row.h}
                    stroke="#e2e8f0"
                    strokeWidth={0.9}
                  />
                )}
                <text
                  x={row.x + 18}
                  y={row.y + row.h / 2 + 5}
                  textAnchor="middle"
                  fill="#111827"
                  fontSize={16}
                  fontWeight={700}
                  fontFamily="sans-serif"
                >
                  {row.qNum}
                </text>

                <text
                  x={row.boxA.x - 16}
                  y={row.boxA.y + 25}
                  fill="#334155"
                  fontSize={12.5}
                  fontWeight={600}
                  fontFamily="sans-serif"
                >
                  a)
                </text>
                <rect
                  x={row.boxA.x}
                  y={row.boxA.y}
                  width={row.boxA.w}
                  height={row.boxA.h}
                  rx={4}
                  fill="#ffffff"
                  stroke="#334155"
                  strokeWidth={1.3}
                />

                <text
                  x={row.boxB.x - 16}
                  y={row.boxB.y + 25}
                  fill="#334155"
                  fontSize={12.5}
                  fontWeight={600}
                  fontFamily="sans-serif"
                >
                  b)
                </text>
                <rect
                  x={row.boxB.x}
                  y={row.boxB.y}
                  width={row.boxB.w}
                  height={row.boxB.h}
                  rx={4}
                  fill="#ffffff"
                  stroke="#334155"
                  strokeWidth={1.3}
                />

                <text
                  x={row.x + 266}
                  y={qA.bubbles[0].cy + 4}
                  fill="#334155"
                  fontSize={12}
                  fontWeight={600}
                  fontFamily="sans-serif"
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
                      stroke="#334155"
                      strokeWidth={1.4}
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
                  fill="#334155"
                  fontSize={12}
                  fontWeight={600}
                  fontFamily="sans-serif"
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
                      stroke="#334155"
                      strokeWidth={1.4}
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

      {/* Quiet Monochrome Footer Legend */}
      <g>
        <line x1={mastheadLeft} y1={1294} x2={mastheadRight} y2={1294} stroke="#cbd5e1" strokeWidth={0.9} />
        <circle cx={mastheadLeft + 10} cy={1313} r={7.5} fill="#111827" stroke="#111827" strokeWidth={1.2} />
        <text
          x={mastheadLeft + 24}
          y={1317}
          fill="#334155"
          fontSize={11.5}
          fontWeight={600}
          fontFamily="sans-serif"
        >
          To‘g‘ri bo‘yash
        </text>

        <circle cx={mastheadLeft + 148} cy={1313} r={7.5} fill="#ffffff" stroke="#64748b" strokeWidth={1.2} />
        <path
          d={`M ${mastheadLeft + 143} 1313 L ${mastheadLeft + 147} 1317 L ${mastheadLeft + 153} 1309`}
          fill="none"
          stroke="#334155"
          strokeWidth={1.4}
        />
        <circle cx={mastheadLeft + 172} cy={1313} r={7.5} fill="#ffffff" stroke="#64748b" strokeWidth={1.2} />
        <path
          d={`M ${mastheadLeft + 168} 1309 L ${mastheadLeft + 176} 1317 M ${mastheadLeft + 176} 1309 L ${mastheadLeft + 168} 1317`}
          fill="none"
          stroke="#334155"
          strokeWidth={1.4}
        />
        <text
          x={mastheadLeft + 186}
          y={1317}
          fill="#64748b"
          fontSize={11.5}
          fontWeight={500}
          fontFamily="sans-serif"
        >
          Xato
        </text>

        <text
          x={mastheadRight}
          y={1317}
          textAnchor="end"
          fill="#64748b"
          fontSize={11}
          fontWeight={600}
          fontFamily="sans-serif"
        >
          {branding?.centerPhone?.trim()
            ? `${branding.centerPhone.trim().slice(0, 20)} · TestScan`
            : 'TestScan · A4'}
        </text>
      </g>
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
  const isLandscape = sheetsPerPage === 2;

  return (
    <>
      {isLandscape && (
        <style>{`@media print { @page { size: A4 landscape; margin: 6mm; } }`}</style>
      )}
      <div
        className={`grid gap-2 sm:gap-3 ${cols === 2 ? 'grid-cols-2' : 'grid-cols-1'}`}
      >
        {Array.from({ length: sheetsPerPage }, (_, idx) => (
          <div
            key={idx}
            className="bg-white border border-dashed border-slate-300 p-1 flex items-center justify-center w-full"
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
    </>
  );
}
