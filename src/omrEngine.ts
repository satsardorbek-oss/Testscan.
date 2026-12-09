import { getOmrTemplate, type OmrSheetTemplate } from './omrTemplate.ts';
import type { AnswerValue, QuestionCount, ScanExtractionResult } from './types.ts';

export interface Point2D {
  x: number;
  y: number;
}

export interface DetectedCorners {
  tl: Point2D;
  tr: Point2D;
  bl: Point2D;
  br: Point2D;
  /** Normalized 0..1 coordinates for overlay drawing */
  norm: {
    tl: Point2D;
    tr: Point2D;
    bl: Point2D;
    br: Point2D;
  };
  /** How many corners cleanly locked (0..4) for UI feedback */
  candidateCount: number;
}

/**
 * Checks whether all 4 detected corners stayed steady between consecutive video frames
 * so auto-capture only fires once autofocus and hand motion have settled.
 */
export function areCornersStable(
  prev: DetectedCorners | null,
  next: DetectedCorners,
  maxDeltaNorm = 0.020
): boolean {
  if (!prev) return false;
  const pairs: Array<[Point2D, Point2D]> = [
    [prev.norm.tl, next.norm.tl],
    [prev.norm.tr, next.norm.tr],
    [prev.norm.bl, next.norm.bl],
    [prev.norm.br, next.norm.br],
  ];
  for (const [a, b] of pairs) {
    if (Math.hypot(a.x - b.x, a.y - b.y) > maxDeltaNorm) {
      return false;
    }
  }
  return true;
}

interface FinderCandidate {
  x: number;
  y: number;
  size: number;
  hits: number;
}

/**
 * Plays a crisp ZipGrade-style confirmation chime and triggers a short haptic vibration.
 */
export function playScanSuccessTone(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(45);
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const now = ctx.currentTime;
    osc.frequency.setValueAtTime(1046.5, now); // C6
    osc.frequency.setValueAtTime(1318.5, now + 0.06); // E6
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.18, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.17);
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 250);
  } catch {
    // Ignore audio context errors on restricted devices
  }
}

/**
 * Computes blue-ink & black-ink sensitive luminance (0..255).
 * White paper stays bright (~220-255); black pen, pencil, and blue pen all turn dark.
 */
function inkLuminance(r: number, g: number, b: number): number {
  return 0.48 * r + 0.42 * g + 0.1 * b;
}

/**
 * Fast Bradley Adaptive Thresholding via Integral Image.
 * Returns Uint8Array binary mask (1 = dark pixel, 0 = light pixel).
 */
function computeAdaptiveBinary(
  lum: Uint8Array,
  w: number,
  h: number,
  thresholdFactor = 0.83,
  radiusFrac = 0.032
): Uint8Array {
  const integral = new Int32Array((w + 1) * (h + 1));
  const stride = w + 1;

  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    const rowOff = y * w;
    const intRow = (y + 1) * stride;
    const prevIntRow = y * stride;
    for (let x = 0; x < w; x++) {
      rowSum += lum[rowOff + x];
      integral[intRow + x + 1] = integral[prevIntRow + x + 1] + rowSum;
    }
  }

  const radius = Math.max(7, Math.round(Math.min(w, h) * radiusFrac));
  const binary = new Uint8Array(w * h);

  for (let y = 0; y < h; y++) {
    const y1 = Math.max(0, y - radius);
    const y2 = Math.min(h - 1, y + radius);
    const rowOff = y * w;
    const intY1 = y1 * stride;
    const intY2 = (y2 + 1) * stride;

    for (let x = 0; x < w; x++) {
      const x1 = Math.max(0, x - radius);
      const x2 = Math.min(w - 1, x + radius);
      const count = (x2 - x1 + 1) * (y2 - y1 + 1);
      const sum =
        integral[intY2 + x2 + 1] -
        integral[intY2 + x1] -
        integral[intY1 + x2 + 1] +
        integral[intY1 + x1];
      binary[rowOff + x] = lum[rowOff + x] * count < sum * thresholdFactor ? 1 : 0;
    }
  }

  return binary;
}

function matchesFinderRatio(counts: [number, number, number, number, number]): boolean {
  const total = counts[0] + counts[1] + counts[2] + counts[3] + counts[4];
  if (total < 7) return false;
  const moduleSize = total / 7;
  const maxVar = Math.max(2.0, moduleSize * 0.72);

  if (
    Math.abs(counts[0] - moduleSize) > maxVar ||
    Math.abs(counts[1] - moduleSize) > maxVar ||
    Math.abs(counts[2] - 3 * moduleSize) > 2.2 * maxVar ||
    Math.abs(counts[3] - moduleSize) > maxVar ||
    Math.abs(counts[4] - moduleSize) > maxVar
  ) {
    return false;
  }

  // Symmetric outer edges & gaps
  if (Math.abs(counts[0] - counts[4]) > Math.max(3, moduleSize * 0.95)) return false;
  if (Math.abs(counts[1] - counts[3]) > Math.max(3, moduleSize * 0.95)) return false;
  return true;
}

function checkVerticalCross(
  binary: Uint8Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  expectedTotal: number
): number | null {
  if (cx < 0 || cx >= w || cy < 0 || cy >= h) return null;
  if (binary[cy * w + cx] !== 1) return null;

  const maxScan = Math.round(expectedTotal * 1.15);
  const c: [number, number, number, number, number] = [0, 0, 0, 0, 0];

  // Center black bar split up & down
  let y = cy;
  let upCenter = 0;
  while (y >= 0 && upCenter < maxScan && binary[y * w + cx] === 1) {
    upCenter++;
    y--;
  }
  let upWhite = 0;
  while (y >= 0 && upWhite < maxScan && binary[y * w + cx] === 0) {
    upWhite++;
    y--;
  }
  let upOuter = 0;
  while (y >= 0 && upOuter < maxScan && binary[y * w + cx] === 1) {
    upOuter++;
    y--;
  }

  y = cy + 1;
  let downCenter = 0;
  while (y < h && downCenter < maxScan && binary[y * w + cx] === 1) {
    downCenter++;
    y++;
  }
  let downWhite = 0;
  while (y < h && downWhite < maxScan && binary[y * w + cx] === 0) {
    downWhite++;
    y++;
  }
  let downOuter = 0;
  while (y < h && downOuter < maxScan && binary[y * w + cx] === 1) {
    downOuter++;
    y++;
  }

  c[0] = upOuter;
  c[1] = upWhite;
  c[2] = upCenter + downCenter;
  c[3] = downWhite;
  c[4] = downOuter;

  if (!matchesFinderRatio(c)) return null;
  const totalV = c[0] + c[1] + c[2] + c[3] + c[4];
  const ratioHV = totalV / expectedTotal;
  if (ratioHV < 0.55 || ratioHV > 1.8) return null;

  // Return true vertical center of the finder square for diagonal ring verification
  const topEdge = cy - upCenter + 1;
  const botEdge = cy + downCenter;
  return (topEdge + botEdge) * 0.5;
}

function checkDiagonalRing(
  binary: Uint8Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  moduleSize: number
): boolean {
  // On a concentric finder square, the white ring spans [1.5*mod .. 2.5*mod] in both X and Y.
  const offset = Math.max(2, Math.round(moduleSize * 2.0));
  const dirs = [
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ];
  let whiteHits = 0;
  for (const [dx, dy] of dirs) {
    const px = Math.round(cx + dx * offset);
    const py = Math.round(cy + dy * offset);
    if (px >= 0 && px < w && py >= 0 && py < h && binary[py * w + px] === 0) {
      whiteHits++;
    }
  }
  return whiteHits >= 3;
}

function distSq(a: Point2D, b: Point2D): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

function cross2D(o: Point2D, a: Point2D, b: Point2D): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

interface OrientedQuadResult {
  tl: FinderCandidate;
  tr: FinderCandidate;
  bl: FinderCandidate;
  br: FinderCandidate;
  score: number;
}

function sampleLumGray(lum: Uint8Array, w: number, h: number, px: number, py: number): number {
  const x = Math.max(0, Math.min(w - 1, Math.round(px)));
  const y = Math.max(0, Math.min(h - 1, Math.round(py)));
  return lum[y * w + x];
}

/**
 * Scores how well a given corner ordering [tl, tr, bl, br] matches TestScan's asymmetric
 * left-margin codeBits strip (x=49, y=735..1020) vs clean white right-margin mirror (x=951),
 * plus top identity box borders vs bottom margin.
 */
function scoreGrayOrientation(
  lum: Uint8Array,
  w: number,
  h: number,
  tl: Point2D,
  tr: Point2D,
  bl: Point2D,
  br: Point2D
): number {
  const H = solveHomography(
    [
      { x: 48, y: 48 },
      { x: 952, y: 48 },
      { x: 48, y: 1312 },
      { x: 952, y: 1312 },
    ],
    [tl, tr, bl, br]
  );

  // Measure LOCAL contrast between left barcode strip (x=49) and adjacent clean paper 31px inward (x=80)
  // vs the blank right-margin mirror (x=951 vs x=920). Because pairs are only 31px apart, shadows across
  // either side of the sheet cancel completely out.
  let leftBarHits = 0;
  let rightBarHits = 0;
  let leftContrastSum = 0;
  let rightContrastSum = 0;
  let samples = 0;

  for (let ty = 726; ty <= 1036; ty += 6) {
    for (const dx of [-6, 0, 6]) {
      const pL = projectPoint(H, 49 + dx, ty);
      const pLPaper = projectPoint(H, 80, ty);
      const pR = projectPoint(H, 951 + dx, ty);
      const pRPaper = projectPoint(H, 920, ty);

      const lLum = sampleLumGray(lum, w, h, pL.x, pL.y);
      const lRef = sampleLumGray(lum, w, h, pLPaper.x, pLPaper.y);
      const rLum = sampleLumGray(lum, w, h, pR.x, pR.y);
      const rRef = sampleLumGray(lum, w, h, pRPaper.x, pRPaper.y);

      const cL = (lRef - lLum) / Math.max(40, lRef);
      const cR = (rRef - rLum) / Math.max(40, rRef);
      leftContrastSum += cL;
      rightContrastSum += cR;
      if (cL > 0.35) leftBarHits++;
      if (cR > 0.35) rightBarHits++;
      samples++;
    }
  }

  // Secondary check: top identity box border vs adjacent white interior (shadow-invariant)
  let topLineSignal = 0;
  let botLineSignal = 0;
  for (const tx of [240, 400, 600, 740]) {
    const pTopEdge = projectPoint(H, tx, 148);
    const pTopWhite = projectPoint(H, tx, 162);
    topLineSignal +=
      (sampleLumGray(lum, w, h, pTopWhite.x, pTopWhite.y) -
        sampleLumGray(lum, w, h, pTopEdge.x, pTopEdge.y)) /
      Math.max(40, sampleLumGray(lum, w, h, pTopWhite.x, pTopWhite.y));

    const pBotEdge = projectPoint(H, tx, 1282);
    const pBotWhite = projectPoint(H, tx, 1296);
    botLineSignal +=
      (sampleLumGray(lum, w, h, pBotWhite.x, pBotWhite.y) -
        sampleLumGray(lum, w, h, pBotEdge.x, pBotEdge.y)) /
      Math.max(40, sampleLumGray(lum, w, h, pBotWhite.x, pBotWhite.y));
  }

  const avgContrastDiff = ((leftContrastSum - rightContrastSum) / Math.max(1, samples)) * 180;
  const hitDiff = ((leftBarHits - rightBarHits) / Math.max(1, samples)) * 220;
  const headerBonus = (topLineSignal - botLineSignal) * 12;
  return avgContrastDiff + hitDiff + headerBonus;
}

/**
 * Validates a 4-point quad in either upright/180° OR 90°/270° rotated framing,
 * rejects multi-sheet (2x2 / 1x2) mismatched outer quads via marker-to-sheet scale check,
 * and returns the exact oriented [tl, tr, bl, br] corners.
 */
function evaluateQuad(
  pts: [FinderCandidate, FinderCandidate, FinderCandidate, FinderCandidate],
  w: number,
  h: number,
  targetAspect: number,
  lum: Uint8Array
): OrientedQuadResult | null {
  // Check finder square size consistency across all 4 corners
  const sizes = pts.map((p) => p.size);
  const minSize = Math.min(...sizes);
  const maxSize = Math.max(...sizes);
  if (minSize <= 0 || maxSize / minSize > 2.2) return null;

  // Order clockwise around centroid
  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) * 0.25;
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) * 0.25;
  const ordered = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)
  ) as [FinderCandidate, FinderCandidate, FinderCandidate, FinderCandidate];

  // Convexity check
  for (let i = 0; i < 4; i++) {
    const o = ordered[i];
    const a = ordered[(i + 1) % 4];
    const b = ordered[(i + 2) % 4];
    if (cross2D(o, a, b) <= 0) return null;
  }

  // Test the 2 orthogonal axis pairings:
  // Shift 0/2: ordered[0]->ordered[1] is top edge (width)
  // Shift 1/3: ordered[1]->ordered[2] is top edge (width, i.e. 90-degree rotated sheet)
  const avgMarkerSize = (sizes[0] + sizes[1] + sizes[2] + sizes[3]) * 0.25;
  const expectedMarkerRatio = 42 / 904; // ~0.04646 on TestScan template
  const totalHits = pts[0].hits + pts[1].hits + pts[2].hits + pts[3].hits;

  const candidatePairs: Array<{
    a: [FinderCandidate, FinderCandidate, FinderCandidate, FinderCandidate];
    b: [FinderCandidate, FinderCandidate, FinderCandidate, FinderCandidate];
  }> = [
    {
      // [tl, tr, bl, br]
      a: [ordered[0], ordered[1], ordered[3], ordered[2]],
      b: [ordered[2], ordered[3], ordered[1], ordered[0]],
    },
    {
      // 90° rotated
      a: [ordered[1], ordered[2], ordered[0], ordered[3]],
      b: [ordered[3], ordered[0], ordered[2], ordered[1]],
    },
  ];

  let best: OrientedQuadResult | null = null;

  for (const pair of candidatePairs) {
    const [tl, tr, bl, br] = pair.a;
    const topW = Math.hypot(tr.x - tl.x, tr.y - tl.y);
    const botW = Math.hypot(br.x - bl.x, br.y - bl.y);
    const leftH = Math.hypot(bl.x - tl.x, bl.y - tl.y);
    const rightH = Math.hypot(br.x - tr.x, br.y - tr.y);

    if (Math.min(topW, botW, leftH, rightH) < Math.min(w, h) * 0.18) continue;

    const wRatio = Math.max(topW, botW) / Math.max(1, Math.min(topW, botW));
    const hRatio = Math.max(leftH, rightH) / Math.max(1, Math.min(leftH, rightH));
    if (wRatio > 1.8 || hRatio > 1.8) continue;

    const avgW = (topW + botW) * 0.5;
    const avgH = (leftH + rightH) * 0.5;
    const measuredAspect = avgW / Math.max(1, avgH);

    // Reject if aspect doesn't match sheet's 1000:1360 portrait proportions
    if (measuredAspect < targetAspect * 0.56 || measuredAspect > targetAspect * 1.78) {
      continue;
    }

    // Critical multi-sheet (2x2 uncut grid) guard:
    // On a single sheet, finder square size is ~4.65% of horizontal corner span.
    // On an uncut 2x2 page, outer corners span ~2 sheets (~2.2%), so reject < 2.8%.
    const markerToWidthRatio = avgMarkerSize / Math.max(1, avgW);
    if (markerToWidthRatio < 0.027 || markerToWidthRatio > 0.095) {
      continue;
    }

    // Disambiguate 0° vs 180° using left-margin codeBits strip + top header asymmetry
    const scoreA = scoreGrayOrientation(lum, w, h, pair.a[0], pair.a[1], pair.a[2], pair.a[3]);
    const scoreB = scoreGrayOrientation(lum, w, h, pair.b[0], pair.b[1], pair.b[2], pair.b[3]);
    const chosen = scoreA >= scoreB ? pair.a : pair.b;
    const orientMargin = Math.abs(scoreA - scoreB);

    const scalePenalty = (Math.abs(markerToWidthRatio - expectedMarkerRatio) / expectedMarkerRatio) * 35;
    const aspectPenalty = Math.abs(measuredAspect - targetAspect) * 18;
    const qualityScore = totalHits * 3 + Math.min(60, orientMargin * 0.4) - scalePenalty - aspectPenalty;

    if (!best || qualityScore > best.score) {
      best = {
        tl: chosen[0],
        tr: chosen[1],
        bl: chosen[2],
        br: chosen[3],
        score: qualityScore,
      };
    }
  }

  return best;
}

function scanBinaryForFinderCandidates(
  binary: Uint8Array,
  w: number,
  h: number,
  rowStep: number
): FinderCandidate[] {
  const candidates: FinderCandidate[] = [];

  for (let y = 4; y < h - 4; y += rowStep) {
    const rowOff = y * w;
    const stateCounts: [number, number, number, number, number] = [0, 0, 0, 0, 0];
    let currentState = 0; // 0=B, 1=W, 2=B, 3=W, 4=B

    let x = 0;
    while (x < w && binary[rowOff + x] === 0) x++;

    for (; x < w; x++) {
      const px = binary[rowOff + x];
      if (px === 1) {
        if ((currentState & 1) === 1) {
          currentState++;
        }
        stateCounts[currentState]++;
      } else {
        if ((currentState & 1) === 0) {
          if (currentState === 4) {
            if (matchesFinderRatio(stateCounts)) {
              const total =
                stateCounts[0] +
                stateCounts[1] +
                stateCounts[2] +
                stateCounts[3] +
                stateCounts[4];
              const cx = Math.round(
                x - stateCounts[4] - stateCounts[3] - stateCounts[2] / 2
              );
              const moduleSize = total / 7;

              const exactCy =
                total <= w * 0.16 ? checkVerticalCross(binary, w, h, cx, y, total) : null;
              if (
                exactCy !== null &&
                checkDiagonalRing(binary, w, h, cx, exactCy, moduleSize)
              ) {
                let merged = false;
                const clusterDistSq = Math.pow(Math.max(10, moduleSize * 3.5), 2);
                for (const cand of candidates) {
                  if (distSq(cand, { x: cx, y: exactCy }) <= clusterDistSq) {
                    const totalHits = cand.hits + 1;
                    cand.x = (cand.x * cand.hits + cx) / totalHits;
                    cand.y = (cand.y * cand.hits + exactCy) / totalHits;
                    cand.size = (cand.size * cand.hits + total) / totalHits;
                    cand.hits = totalHits;
                    merged = true;
                    break;
                  }
                }
                if (!merged) {
                  candidates.push({ x: cx, y: exactCy, size: total, hits: 1 });
                }
              }
            }

            stateCounts[0] = stateCounts[2];
            stateCounts[1] = stateCounts[3];
            stateCounts[2] = stateCounts[4];
            stateCounts[3] = 1;
            stateCounts[4] = 0;
            currentState = 3;
            continue;
          } else {
            currentState++;
            stateCounts[currentState]++;
          }
        } else {
          stateCounts[currentState]++;
        }
      }
    }
  }

  return candidates;
}

export interface DetectCornersOptions {
  highAccuracy?: boolean;
}

/**
 * Fast live detector that finds the 4 concentric TestScan corner finder squares.
 * Supports 0°, 90°, 180°, and 270° sheet rotations and rejects multi-sheet outer mis-pairings.
 */
export function detectSheetCorners(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
  targetAspect: number,
  options?: DetectCornersOptions
): DetectedCorners | null {
  const srcW =
    source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
      ? source.naturalWidth || source.width
      : source.width;
  const srcH =
    source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
      ? source.naturalHeight || source.height
      : source.height;

  if (!srcW || !srcH) return null;

  const highAccuracy = Boolean(options?.highAccuracy);
  const maxAnalysisDim = highAccuracy ? 1400 : 1080;
  const scale = Math.min(1, maxAnalysisDim / Math.max(srcW, srcH));
  const w = Math.max(64, Math.round(srcW * scale));
  const h = Math.max(64, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(source, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h).data;
  return detectSheetCornersFromAnalysisRgba(imgData, w, h, scale, targetAspect, highAccuracy);
}

/**
 * Pure RGBA corner finder operating on an analysis-resolution buffer.
 */
export function detectSheetCornersFromAnalysisRgba(
  imgData: Uint8ClampedArray,
  w: number,
  h: number,
  scale: number,
  targetAspect: number,
  highAccuracy = false
): DetectedCorners | null {
  const lum = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
    lum[i] = Math.round(inkLuminance(imgData[p], imgData[p + 1], imgData[p + 2]));
  }

  const rowStep = highAccuracy ? 1 : 2;
  const passConfigs: Array<{ factor: number; radFrac: number }> = highAccuracy
    ? [
        { factor: 0.83, radFrac: 0.032 },
        { factor: 0.89, radFrac: 0.022 },
      ]
    : [{ factor: 0.83, radFrac: 0.032 }];

  for (const cfg of passConfigs) {
    const binary = computeAdaptiveBinary(lum, w, h, cfg.factor, cfg.radFrac);
    const candidates = scanBinaryForFinderCandidates(binary, w, h, rowStep);

    const minHits = highAccuracy ? 2 : 2;
    const strong = candidates
      .filter((c) => c.hits >= minHits)
      .sort((a, b) => b.hits - a.hits)
      .slice(0, 12);

    if (strong.length < 4) {
      continue;
    }

    let bestQuad: OrientedQuadResult | null = null;

    if (strong.length === 4) {
      bestQuad = evaluateQuad(
        [strong[0], strong[1], strong[2], strong[3]],
        w,
        h,
        targetAspect,
        lum
      );
    } else {
      // Search top-10 candidates cleanly (at most 210 4-tuples) to avoid multi-sheet or stray false pairings
      const pool = strong.slice(0, 10);
      for (let i = 0; i < pool.length - 3; i++) {
        for (let j = i + 1; j < pool.length - 2; j++) {
          for (let k = j + 1; k < pool.length - 1; k++) {
            for (let m = k + 1; m < pool.length; m++) {
              const res = evaluateQuad(
                [pool[i], pool[j], pool[k], pool[m]],
                w,
                h,
                targetAspect,
                lum
              );
              if (res && (!bestQuad || res.score > bestQuad.score)) {
                bestQuad = res;
              }
            }
          }
        }
      }
    }

    if (!bestQuad) {
      continue;
    }

    const invScale = 1 / scale;
    const { tl, tr, bl, br } = bestQuad;
    return {
      tl: { x: tl.x * invScale, y: tl.y * invScale },
      tr: { x: tr.x * invScale, y: tr.y * invScale },
      bl: { x: bl.x * invScale, y: bl.y * invScale },
      br: { x: br.x * invScale, y: br.y * invScale },
      norm: {
        tl: { x: tl.x / w, y: tl.y / h },
        tr: { x: tr.x / w, y: tr.y / h },
        bl: { x: bl.x / w, y: bl.y / h },
        br: { x: br.x / w, y: br.y / h },
      },
      candidateCount: 4,
    };
  }

  return null;
}

/**
 * Solves 3x3 projective homography mapping srcPts[0..3] -> dstPts[0..3].
 * Returns 9-element row-major matrix [h0..h8] with h8 = 1.
 */
function solveHomography(
  src: [Point2D, Point2D, Point2D, Point2D],
  dst: [Point2D, Point2D, Point2D, Point2D]
): number[] {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const sx = src[i].x;
    const sy = src[i].y;
    const dx = dst[i].x;
    const dy = dst[i].y;

    A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
    b.push(dx);

    A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
    b.push(dy);
  }

  // Gaussian elimination with partial pivoting
  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(A[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(A[row][col]);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = row;
      }
    }
    if (pivotRow !== col) {
      [A[col], A[pivotRow]] = [A[pivotRow], A[col]];
      [b[col], b[pivotRow]] = [b[pivotRow], b[col]];
    }

    const pivot = A[col][col] || 1e-12;
    for (let row = col + 1; row < n; row++) {
      const factor = A[row][col] / pivot;
      for (let k = col; k < n; k++) {
        A[row][k] -= factor * A[col][k];
      }
      b[row] -= factor * b[col];
    }
  }

  const h = new Array<number>(9).fill(0);
  h[8] = 1;
  for (let row = n - 1; row >= 0; row--) {
    let sum = b[row];
    for (let col = row + 1; col < n; col++) {
      sum -= A[row][col] * h[col];
    }
    h[row] = sum / (A[row][row] || 1e-12);
  }

  return h;
}

function projectPoint(H: number[], tx: number, ty: number): Point2D {
  const denom = H[6] * tx + H[7] * ty + H[8];
  return {
    x: (H[0] * tx + H[1] * ty + H[2]) / denom,
    y: (H[3] * tx + H[4] * ty + H[5]) / denom,
  };
}

interface CornerContrast {
  lumWhite: number;
  dynRange: number;
}

interface CornerContrastGrid {
  tl: CornerContrast;
  tr: CornerContrast;
  bl: CornerContrast;
  br: CornerContrast;
  spanX: number;
  spanY: number;
  minX: number;
  minY: number;
}

/**
 * Samples raw ink luminance (0 = pure black, 255 = pure white) at (px, py) with bilinear interpolation.
 */
function sampleLuminanceBilinear(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  px: number,
  py: number
): number {
  const x0 = Math.max(0, Math.min(w - 2, Math.floor(px)));
  const y0 = Math.max(0, Math.min(h - 2, Math.floor(py)));
  const fx = Math.max(0, Math.min(1, px - x0));
  const fy = Math.max(0, Math.min(1, py - y0));

  const idx00 = (y0 * w + x0) * 4;
  const idx10 = idx00 + 4;
  const idx01 = idx00 + w * 4;
  const idx11 = idx01 + 4;

  const l00 = inkLuminance(data[idx00], data[idx00 + 1], data[idx00 + 2]);
  const l10 = inkLuminance(data[idx10], data[idx10 + 1], data[idx10 + 2]);
  const l01 = inkLuminance(data[idx01], data[idx01 + 1], data[idx01 + 2]);
  const l11 = inkLuminance(data[idx11], data[idx11 + 1], data[idx11 + 2]);

  const top = l00 * (1 - fx) + l10 * fx;
  const bot = l01 * (1 - fx) + l11 * fx;
  return top * (1 - fy) + bot * fy;
}

function measureCornerContrast(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  H: number[],
  cx: number,
  cy: number,
  mod: number
): CornerContrast {
  const blackPts: Array<[number, number]> = [
    [0, 0],
    [0.55 * mod, 0],
    [-0.55 * mod, 0],
    [0, 0.55 * mod],
    [0, -0.55 * mod],
  ];
  const blackSamples = blackPts.map(([ox, oy]) => {
    const p = projectPoint(H, cx + ox, cy + oy);
    return sampleLuminanceBilinear(data, w, h, p.x, p.y);
  });
  blackSamples.sort((a, b) => a - b);

  const ringPts: Array<[number, number]> = [
    [2.0 * mod, 2.0 * mod],
    [-2.0 * mod, 2.0 * mod],
    [2.0 * mod, -2.0 * mod],
    [-2.0 * mod, -2.0 * mod],
  ];
  const whiteSamples = ringPts.map(([ox, oy]) => {
    const p = projectPoint(H, cx + ox, cy + oy);
    return sampleLuminanceBilinear(data, w, h, p.x, p.y);
  });
  whiteSamples.sort((a, b) => a - b);

  const lumBlack = blackSamples[Math.floor(blackSamples.length * 0.4)] ?? 20;
  const lumWhite = whiteSamples[Math.floor(whiteSamples.length * 0.65)] ?? 230;
  return {
    lumWhite,
    dynRange: Math.max(45, lumWhite - lumBlack),
  };
}

function measureSheetContrastGrid(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  H: number[],
  tpl: OmrSheetTemplate
): CornerContrastGrid {
  const mod = tpl.markers.size / 7;
  const { tl, tr, bl, br } = tpl.markers;
  return {
    tl: measureCornerContrast(data, w, h, H, tl.cx, tl.cy, mod),
    tr: measureCornerContrast(data, w, h, H, tr.cx, tr.cy, mod),
    bl: measureCornerContrast(data, w, h, H, bl.cx, bl.cy, mod),
    br: measureCornerContrast(data, w, h, H, br.cx, br.cy, mod),
    minX: tl.cx,
    minY: tl.cy,
    spanX: Math.max(1, tr.cx - tl.cx),
    spanY: Math.max(1, bl.cy - tl.cy),
  };
}

function interpolateContrast(grid: CornerContrastGrid, tx: number, ty: number): CornerContrast {
  const u = Math.max(0, Math.min(1, (tx - grid.minX) / grid.spanX));
  const v = Math.max(0, Math.min(1, (ty - grid.minY) / grid.spanY));

  const topWhite = grid.tl.lumWhite * (1 - u) + grid.tr.lumWhite * u;
  const botWhite = grid.bl.lumWhite * (1 - u) + grid.br.lumWhite * u;
  const lumWhite = topWhite * (1 - v) + botWhite * v;

  const topRange = grid.tl.dynRange * (1 - u) + grid.tr.dynRange * u;
  const botRange = grid.bl.dynRange * (1 - u) + grid.br.dynRange * u;
  const dynRange = topRange * (1 - v) + botRange * v;

  return { lumWhite, dynRange };
}

/**
 * Estimates the clean white paper luminance immediately surrounding bubble (cx, cy, r)
 * from its 4 diagonal outer corners (at 1.30r outside the circle border) + optional clean
 * inter-bubble reference point, neutralizing phone shadows and uneven desk lighting.
 */
function sampleLocalBubbleWhite(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  H: number[],
  cx: number,
  cy: number,
  r: number,
  extraPaperRef?: { cx: number; cy: number }
): number {
  const d = r * 0.94;
  const pts: Array<[number, number]> = [
    [cx - d, cy - d],
    [cx + d, cy - d],
    [cx - d, cy + d],
    [cx + d, cy + d],
  ];
  if (extraPaperRef) {
    pts.push([extraPaperRef.cx, extraPaperRef.cy]);
  }
  const samples = pts.map(([tx, ty]) => {
    const p = projectPoint(H, tx, ty);
    return sampleLuminanceBilinear(data, w, h, p.x, p.y);
  });
  samples.sort((a, b) => a - b);
  // Trimmed middle average (drops darkest 1 smudge + brightest 1 corner) matches illumination
  // right at the bubble center even when a sharp shadow edge bisects the bubble.
  if (samples.length === 4) {
    return (samples[1] + samples[2]) * 0.5;
  }
  const mid = Math.floor(samples.length / 2);
  return (samples[mid] + samples[Math.min(samples.length - 1, mid + 1)]) * 0.5;
}

/**
 * Samples locally-calibrated ink darkness (0 = clean paper directly around THIS bubble,
 * 1 = solid black ink scaled to local illumination) inside (cx, cy, r) using a 21-point
 * uniform interior pattern <= 0.54r that down-weights the faint printed center letter
 * while remaining safely inside the outer printed circle border.
 */
function sampleBubbleDarkness(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  H: number[],
  grid: CornerContrastGrid,
  cx: number,
  cy: number,
  r: number,
  extraPaperRef?: { cx: number; cy: number }
): number {
  const offsets: Array<[number, number, number]> = [
    [0, 0, 0.3],
    // Inner ring ~0.26r
    [0.26, 0, 0.9],
    [-0.26, 0, 0.9],
    [0, 0.26, 0.9],
    [0, -0.26, 0.9],
    [0.2, 0.2, 0.95],
    [-0.2, 0.2, 0.95],
    [0.2, -0.2, 0.95],
    [-0.2, -0.2, 0.95],
    // Outer interior ring ~0.46r..0.54r (safely clear of 1.0r printed circle stroke)
    [0.44, 0, 1.0],
    [-0.44, 0, 1.0],
    [0, 0.44, 1.0],
    [0, -0.44, 1.0],
    [0.36, 0.36, 1.0],
    [-0.36, 0.36, 1.0],
    [0.36, -0.36, 1.0],
    [-0.36, -0.36, 1.0],
    [0.54, 0, 0.85],
    [-0.54, 0, 0.85],
    [0, 0.54, 0.85],
    [0, -0.54, 0.85],
  ];

  const cornerCal = interpolateContrast(grid, cx, cy);
  const localWhite = sampleLocalBubbleWhite(data, w, h, H, cx, cy, r, extraPaperRef);

  // Under shadows, white and black luminance scale proportionally with ambient light
  const cornerRatio = Math.max(
    0.45,
    Math.min(0.97, cornerCal.dynRange / Math.max(60, cornerCal.lumWhite))
  );
  const localDynRange = Math.max(38, localWhite * cornerRatio);

  let totalWeight = 0;
  let weightedSum = 0;

  for (const [ox, oy, weight] of offsets) {
    const p = projectPoint(H, cx + ox * r, cy + oy * r);
    const lum = sampleLuminanceBilinear(data, w, h, p.x, p.y);
    const calibratedDark = Math.max(
      -0.08,
      Math.min(1.15, (localWhite - lum) / localDynRange)
    );
    weightedSum += calibratedDark * weight;
    totalWeight += weight;
  }

  return weightedSum / totalWeight;
}

function renderHomographyRectData(
  ctx: CanvasRenderingContext2D,
  srcData: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  H: number[],
  rect: { x: number; y: number; w: number; h: number },
  outW: number,
  outH: number
): ImageData {
  const outImg = ctx.createImageData(outW, outH);
  const dst = outImg.data;

  for (let y = 0; y < outH; y++) {
    const ty = rect.y + (y / outH) * rect.h;
    for (let x = 0; x < outW; x++) {
      const tx = rect.x + (x / outW) * rect.w;
      const p = projectPoint(H, tx, ty);
      const sx = Math.max(0, Math.min(srcW - 1, Math.round(p.x)));
      const sy = Math.max(0, Math.min(srcH - 1, Math.round(p.y)));
      const sIdx = (sy * srcW + sx) * 4;
      const dIdx = (y * outW + x) * 4;
      dst[dIdx] = srcData[sIdx];
      dst[dIdx + 1] = srcData[sIdx + 1];
      dst[dIdx + 2] = srcData[sIdx + 2];
      dst[dIdx + 3] = 255;
    }
  }

  return outImg;
}

/**
 * Crops the upright de-skewed Familiya/Ism header strip via inverse homography
 * into a lightweight (~22KB) JPEG data URL for fast background name OCR.
 */
function extractNameCropDataUrl(
  srcData: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  H: number[],
  tpl: OmrSheetTemplate
): string {
  const rect = tpl.nameCropRect;
  const outW = 600;
  const outH = Math.round((rect.h / rect.w) * outW);

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const outImg = renderHomographyRectData(ctx, srcData, srcW, srcH, H, rect, outW, outH);
  ctx.putImageData(outImg, 0, 0);
  return canvas.toDataURL('image/jpeg', 0.85);
}

/**
 * Captures a compact upright composite JPEG showing BOTH handwritten Familiya/Ism
 * AND handwritten/bubbled ID Raqam side-by-side (~26KB) for permanent verification.
 */
function extractIdentityCropDataUrl(
  srcData: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  H: number[],
  tpl: OmrSheetTemplate
): string {
  const outW = 720;
  const outH = 240;
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);

  // Left: Familiya + Ism box (exact aspect preserved)
  const nameRect = tpl.nameCropRect;
  const nameDrawW = 486;
  const nameDrawH = Math.max(40, Math.round((nameRect.h / nameRect.w) * nameDrawW));
  const nameCanvas = document.createElement('canvas');
  nameCanvas.width = nameDrawW;
  nameCanvas.height = nameDrawH;
  const nCtx = nameCanvas.getContext('2d');
  if (nCtx) {
    const img = renderHomographyRectData(nCtx, srcData, srcW, srcH, H, nameRect, nameDrawW, nameDrawH);
    nCtx.putImageData(img, 0, 0);
    const nameY = Math.round((outH - nameDrawH) / 2);
    ctx.drawImage(nameCanvas, 10, nameY);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.strokeRect(10, nameY, nameDrawW, nameDrawH);
  }

  // Divider
  ctx.strokeStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.moveTo(506, 12);
  ctx.lineTo(506, outH - 12);
  ctx.stroke();

  // Right: ID / Variant handwritten box (exact aspect ratio preserved inside 196x220 slot)
  const idRect = tpl.idBoxRect;
  const idScale = Math.min(196 / idRect.w, 220 / idRect.h);
  const idDrawW = Math.max(84, Math.round(idRect.w * idScale));
  const idDrawH = Math.max(36, Math.round(idRect.h * idScale));
  const idCanvas = document.createElement('canvas');
  idCanvas.width = idDrawW;
  idCanvas.height = idDrawH;
  const iCtx = idCanvas.getContext('2d');
  if (iCtx) {
    const img = renderHomographyRectData(iCtx, srcData, srcW, srcH, H, idRect, idDrawW, idDrawH);
    iCtx.putImageData(img, 0, 0);
    const idX = 514 + Math.round((outW - 522 - idDrawW) / 2);
    const idY = Math.round((outH - idDrawH) / 2);
    ctx.drawImage(idCanvas, idX, idY);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.strokeRect(idX, idY, idDrawW, idDrawH);
  }

  return canvas.toDataURL('image/jpeg', 0.80);
}

/**
 * Performs complete, instant (<100ms) local OMR grading on a captured canvas or image
 * using exact template coordinates & projective homography from the 4 corner squares.
 */
export function gradeSheetInstant(
  source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
  questionCount: QuestionCount,
  corners: DetectedCorners,
  isMilliy45 = questionCount === 45
): ScanExtractionResult {
  const srcW =
    source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
      ? source.naturalWidth || source.width
      : source.width;
  const srcH =
    source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
      ? source.naturalHeight || source.height
      : source.height;

  const canvas = document.createElement('canvas');
  canvas.width = srcW;
  canvas.height = srcH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Canvas kontekstini ochib bo‘lmadi.');
  }
  ctx.drawImage(source, 0, 0, srcW, srcH);
  const { data } = ctx.getImageData(0, 0, srcW, srcH);

  return gradeSheetFromRgba(data, srcW, srcH, questionCount, corners, isMilliy45);
}

/**
 * Refines a detected finder corner center to sub-pixel precision using 3 iterative
 * weighted-centroid passes on its inner black square inside the surrounding white ring.
 */
function refineCornerCenter(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  approx: Point2D,
  estInnerRadiusPx: number
): Point2D {
  let cx = approx.x;
  let cy = approx.y;

  for (let pass = 0; pass < 3; pass++) {
    const win = Math.max(8, Math.round(estInnerRadiusPx * (pass === 0 ? 1.55 : 1.45)));
    const x0 = Math.max(0, Math.round(cx - win));
    const x1 = Math.min(w - 1, Math.round(cx + win));
    const y0 = Math.max(0, Math.round(cy - win));
    const y1 = Math.min(h - 1, Math.round(cy + win));

    let minLum = 255;
    let maxLum = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const idx = (y * w + x) * 4;
        const lum = inkLuminance(data[idx], data[idx + 1], data[idx + 2]);
        if (lum < minLum) minLum = lum;
        if (lum > maxLum) maxLum = lum;
      }
    }

    const thresh = minLum + (maxLum - minLum) * 0.45;
    let sumWX = 0;
    let sumWY = 0;
    let sumW = 0;
    let count = 0;
    // Inner square half-width = 1.5*mod; outer black ring starts at 2.5*mod = 1.667*estInnerRadiusPx
    const maxR2 = Math.pow(estInnerRadiusPx * (pass === 0 ? 1.38 : 1.32), 2);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy > maxR2) continue;
        const idx = (y * w + x) * 4;
        const lum = inkLuminance(data[idx], data[idx + 1], data[idx + 2]);
        if (lum < thresh) {
          const weight = Math.max(1, thresh - lum);
          sumWX += x * weight;
          sumWY += y * weight;
          sumW += weight;
          count++;
        }
      }
    }
    if (count < 6 || sumW <= 0) break;
    cx = sumWX / sumW;
    cy = sumWY / sumW;
  }

  return { x: cx, y: cy };
}

/**
 * Refines a solid side registration marker (midLeft/midRight 16x16 square) locally.
 * Returns null if obscured or contrast is insufficient so caller can safely fall back to global H.
 */
function refineSolidMarkerCenter(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  approx: Point2D,
  estRadiusPx: number
): Point2D | null {
  const win = Math.max(8, Math.round(estRadiusPx * 2.1));
  const x0 = Math.max(0, Math.round(approx.x - win));
  const x1 = Math.min(w - 1, Math.round(approx.x + win));
  const y0 = Math.max(0, Math.round(approx.y - win));
  const y1 = Math.min(h - 1, Math.round(approx.y + win));

  let minLum = 255;
  let maxLum = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const idx = (y * w + x) * 4;
      const lum = inkLuminance(data[idx], data[idx + 1], data[idx + 2]);
      if (lum < minLum) minLum = lum;
      if (lum > maxLum) maxLum = lum;
    }
  }
  if (maxLum - minLum < 45) return null;

  const thresh = (minLum + maxLum) * 0.5;
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  const maxR2 = (estRadiusPx * 1.9) * (estRadiusPx * 1.9);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - approx.x;
      const dy = y - approx.y;
      if (dx * dx + dy * dy > maxR2) continue;
      const idx = (y * w + x) * 4;
      const lum = inkLuminance(data[idx], data[idx + 1], data[idx + 2]);
      if (lum < thresh) {
        sumX += x;
        sumY += y;
        count++;
      }
    }
  }
  const minExpected = Math.max(6, estRadiusPx * estRadiusPx * 1.2);
  const maxExpected = Math.max(40, estRadiusPx * estRadiusPx * 6.5);
  if (count < minExpected || count > maxExpected) return null;

  const cx = sumX / count;
  const cy = sumY / count;
  if (Math.hypot(cx - approx.x, cy - approx.y) > estRadiusPx * 1.6) return null;
  return { x: cx, y: cy };
}

/**
 * Verifies 0° vs 180° orientation on full-res RGBA using the exact template codeBits
 * on the left margin vs blank white right margin, swapping [tl,tr,bl,br] if upside down.
 */
function ensureUprightCornersFromRgba(
  data: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  corners: { tl: Point2D; tr: Point2D; bl: Point2D; br: Point2D },
  tpl: OmrSheetTemplate,
  isMilliy45: boolean
): { tl: Point2D; tr: Point2D; bl: Point2D; br: Point2D } {
  const barStartY = isMilliy45 ? 740 : 730;
  const barEndY = barStartY + (tpl.codeBits.length - 1) * 28 + 14;

  const scoreAssignment = (tl: Point2D, tr: Point2D, bl: Point2D, br: Point2D): number => {
    const H = solveHomography(
      [
        { x: tpl.markers.tl.cx, y: tpl.markers.tl.cy },
        { x: tpl.markers.tr.cx, y: tpl.markers.tr.cy },
        { x: tpl.markers.bl.cx, y: tpl.markers.bl.cy },
        { x: tpl.markers.br.cx, y: tpl.markers.br.cy },
      ],
      [tl, tr, bl, br]
    );

    let total = 0;
    for (let ty = barStartY; ty <= barEndY; ty += 6) {
      for (const dx of [-6, 0, 6]) {
        const pL = projectPoint(H, 49 + dx, ty);
        const pLPaper = projectPoint(H, 80, ty);
        const pR = projectPoint(H, 951 + dx, ty);
        const pRPaper = projectPoint(H, 920, ty);

        const lumL = sampleLuminanceBilinear(data, srcW, srcH, pL.x, pL.y);
        const refL = sampleLuminanceBilinear(data, srcW, srcH, pLPaper.x, pLPaper.y);
        const lumR = sampleLuminanceBilinear(data, srcW, srcH, pR.x, pR.y);
        const refR = sampleLuminanceBilinear(data, srcW, srcH, pRPaper.x, pRPaper.y);

        const cL = (refL - lumL) / Math.max(40, refL);
        const cR = (refR - lumR) / Math.max(40, refR);
        total += (cL - cR) * 100;
      }
    }
    return total;
  };

  const normalScore = scoreAssignment(corners.tl, corners.tr, corners.bl, corners.br);
  const flippedScore = scoreAssignment(corners.br, corners.bl, corners.tr, corners.tl);

  if (flippedScore > normalScore + 80) {
    return {
      tl: corners.br,
      tr: corners.bl,
      bl: corners.tr,
      br: corners.tl,
    };
  }
  return corners;
}

/**
 * Pure RGBA OMR grader given detected corner coordinates.
 */
export function gradeSheetFromRgba(
  data: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  questionCount: QuestionCount,
  corners: DetectedCorners,
  isMilliy45 = questionCount === 45
): ScanExtractionResult {
  const useMilliy = questionCount === 45 && isMilliy45;
  const tpl = getOmrTemplate(questionCount, useMilliy);

  const upright = ensureUprightCornersFromRgba(data, srcW, srcH, corners, tpl, useMilliy);

  const estSheetWidthPx = Math.hypot(
    upright.tr.x - upright.tl.x,
    upright.tr.y - upright.tl.y
  );
  // Inner black square half-width is 1.5 * (markerSize / 7) / (tr.cx - tl.cx) of sheet width
  const markerSpanTpl = tpl.markers.tr.cx - tpl.markers.tl.cx;
  const estInnerRadiusPx =
    estSheetWidthPx * ((1.5 * (tpl.markers.size / 7)) / markerSpanTpl);

  const refinedTL = refineCornerCenter(data, srcW, srcH, upright.tl, estInnerRadiusPx);
  const refinedTR = refineCornerCenter(data, srcW, srcH, upright.tr, estInnerRadiusPx);
  const refinedBL = refineCornerCenter(data, srcW, srcH, upright.bl, estInnerRadiusPx);
  const refinedBR = refineCornerCenter(data, srcW, srcH, upright.br, estInnerRadiusPx);

  const H = solveHomography(
    [
      { x: tpl.markers.tl.cx, y: tpl.markers.tl.cy },
      { x: tpl.markers.tr.cx, y: tpl.markers.tr.cy },
      { x: tpl.markers.bl.cx, y: tpl.markers.bl.cy },
      { x: tpl.markers.br.cx, y: tpl.markers.br.cy },
    ],
    [refinedTL, refinedTR, refinedBL, refinedBR]
  );

  // Use 6-point piecewise top/bottom homographies on sheets with middle side markers (45q)
  let hTop = H;
  let hBot = H;
  let midSplitY = Infinity;
  if (tpl.markers.midLeft && tpl.markers.midRight) {
    const estMidRadiusPx = Math.max(3, estSheetWidthPx * (8 / markerSpanTpl));
    const approxML = projectPoint(H, tpl.markers.midLeft.cx, tpl.markers.midLeft.cy);
    const approxMR = projectPoint(H, tpl.markers.midRight.cx, tpl.markers.midRight.cy);
    const refinedML = refineSolidMarkerCenter(data, srcW, srcH, approxML, estMidRadiusPx);
    const refinedMR = refineSolidMarkerCenter(data, srcW, srcH, approxMR, estMidRadiusPx);
    if (refinedML && refinedMR) {
      hTop = solveHomography(
        [
          { x: tpl.markers.tl.cx, y: tpl.markers.tl.cy },
          { x: tpl.markers.tr.cx, y: tpl.markers.tr.cy },
          { x: tpl.markers.midLeft.cx, y: tpl.markers.midLeft.cy },
          { x: tpl.markers.midRight.cx, y: tpl.markers.midRight.cy },
        ],
        [refinedTL, refinedTR, refinedML, refinedMR]
      );
      hBot = solveHomography(
        [
          { x: tpl.markers.midLeft.cx, y: tpl.markers.midLeft.cy },
          { x: tpl.markers.midRight.cx, y: tpl.markers.midRight.cy },
          { x: tpl.markers.bl.cx, y: tpl.markers.bl.cy },
          { x: tpl.markers.br.cx, y: tpl.markers.br.cy },
        ],
        [refinedML, refinedMR, refinedBL, refinedBR]
      );
      midSplitY = tpl.markers.midLeft.cy;
    }
  }
  const selectH = (ty: number) => (ty <= midSplitY ? hTop : hBot);

  const calGrid = measureSheetContrastGrid(data, srcW, srcH, H, tpl);

  // 1. Decode ID raqam bubbles (if template includes idColumns)
  let decodedId = '';
  for (const col of tpl.idColumns) {
    const scores = col.bubbles.map((b) =>
      sampleBubbleDarkness(data, srcW, srcH, selectH(b.cy), calGrid, b.cx, b.cy, b.r)
    );
    const sorted = [...scores].sort((a, b) => a - b);
    const baseline = sorted[Math.min(2, sorted.length - 1)];
    const diffs = scores.map((s) => s - baseline);

    let bestIdx = 0;
    let max1 = -Infinity;
    let max2 = -Infinity;
    diffs.forEach((d, idx) => {
      if (d > max1) {
        max2 = max1;
        max1 = d;
        bestIdx = idx;
      } else if (d > max2) {
        max2 = d;
      }
    });

    if (max1 >= 0.14 && max1 - max2 >= 0.05) {
      decodedId += col.bubbles[bestIdx].value;
    }
  }

  // 2. Grade every question / sub-part
  const answers: Array<AnswerValue | null> = [];
  const uncertainQuestions: number[] = [];

  for (const q of tpl.questions) {
    const qH = selectH(q.bubbles[0].cy);

    if (q.kind === 'open_ab') {
      // 2-option teacher ✓ / ✗ bubbles: printed circle border + center ✓/✗ glyph yield ~0.08..0.25
      // baseline darkness even when empty. A real pen or pencil fill reaches ~0.40..0.95.
      // Requiring maxScore >= 0.31 guarantees empty ✓/✗ pairs never false-trigger '1' (to'g'ri),
      // while leaving both blank (or filling ✗) cleanly grades as '0' (xato).
      const scores = q.bubbles.map((b) =>
        sampleBubbleDarkness(data, srcW, srcH, qH, calGrid, b.cx, b.cy, b.r, q.paperRef)
      );
      const sCheck = scores[0];
      const sCross = scores[1];
      const maxScore = Math.max(sCheck, sCross);
      const minScore = Math.min(sCheck, sCross);

      if (maxScore < 0.31) {
        // Neither ✓ nor ✗ filled -> automatically Xato ('0'), not uncertain
        answers.push('0');
      } else if (minScore >= 0.34 && maxScore - minScore < 0.11) {
        // Both ✓ and ✗ filled -> ambiguous conflict
        answers.push(null);
        uncertainQuestions.push(q.itemIndex + 1);
      } else if (sCheck >= sCross) {
        if (sCheck - sCross < 0.10) {
          answers.push(null);
          uncertainQuestions.push(q.itemIndex + 1);
        } else {
          answers.push('1');
          if (sCheck < 0.36 && sCheck - sCross < 0.14) {
            uncertainQuestions.push(q.itemIndex + 1);
          }
        }
      } else {
        // ✗ filled
        answers.push('0');
      }
    } else {
      // 4-option or 6-option MC row: each bubble is locally white-calibrated right around itself,
      // then compared against the 2nd lightest bubble in the same row to cancel printed A/B/C/D ink.
      const scores = q.bubbles.map((b) =>
        sampleBubbleDarkness(data, srcW, srcH, qH, calGrid, b.cx, b.cy, b.r)
      );
      const sorted = [...scores].sort((a, b) => a - b);
      const baseline = sorted[1];
      const diffs = scores.map((s) => s - baseline);

      let bestIdx = 0;
      let max1 = -Infinity;
      let max2 = -Infinity;
      diffs.forEach((d, idx) => {
        if (d > max1) {
          max2 = max1;
          max1 = d;
          bestIdx = idx;
        } else if (d > max2) {
          max2 = d;
        }
      });

      if (max1 < 0.105) {
        // Blank / unmarked
        answers.push(null);
        uncertainQuestions.push(q.itemIndex + 1);
      } else if (max2 >= 0.24 || (max2 >= 0.16 && max1 - max2 < 0.10)) {
        // Double-filled bubble
        answers.push(null);
        uncertainQuestions.push(q.itemIndex + 1);
      } else {
        answers.push(q.bubbles[bestIdx].value);
        if (max1 < 0.155 && max1 - max2 < 0.095) {
          uncertainQuestions.push(q.itemIndex + 1);
        }
      }
    }
  }

  const nameCropDataUrl =
    typeof document !== 'undefined'
      ? extractNameCropDataUrl(data, srcW, srcH, hTop, tpl)
      : '';
  const identityCropDataUrl =
    typeof document !== 'undefined'
      ? extractIdentityCropDataUrl(data, srcW, srcH, hTop, tpl)
      : '';

  return {
    student_name: '',
    student_last_name: '',
    student_first_name: '',
    student_id: decodedId,
    answers,
    uncertain_questions: uncertainQuestions,
    omr_mode: 'instant',
    name_crop_data_url: nameCropDataUrl || undefined,
    identity_crop_data_url: identityCropDataUrl || undefined,
  };
}

/**
 * Loads a File or Blob onto an HTMLImageElement so the local CV OMR engine
 * can attempt instant grading on uploaded photos before falling back to AI.
 */
export function loadImageElement(file: File | Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Rasmni yuklab bo‘lmadi.'));
    };
    img.src = url;
  });
}
