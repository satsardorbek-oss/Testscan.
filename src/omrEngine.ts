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
  h: number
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

  const radius = Math.max(8, Math.round(Math.min(w, h) * 0.032));
  const binary = new Uint8Array(w * h);
  const thresholdFactor = 0.83;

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
  if (total < 10) return false;
  const moduleSize = total / 7;
  const maxVar = Math.max(2.0, moduleSize * 0.65);

  if (
    Math.abs(counts[0] - moduleSize) > maxVar ||
    Math.abs(counts[1] - moduleSize) > maxVar ||
    Math.abs(counts[2] - 3 * moduleSize) > 2.1 * maxVar ||
    Math.abs(counts[3] - moduleSize) > maxVar ||
    Math.abs(counts[4] - moduleSize) > maxVar
  ) {
    return false;
  }

  // Symmetric outer edges & gaps
  if (Math.abs(counts[0] - counts[4]) > Math.max(3, moduleSize * 0.9)) return false;
  if (Math.abs(counts[1] - counts[3]) > Math.max(3, moduleSize * 0.9)) return false;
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

  const maxScan = Math.round(expectedTotal * 1.1);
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
  if (ratioHV < 0.58 || ratioHV > 1.72) return null;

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
  // On an axis-aligned concentric square, the white ring spans [1.5*mod .. 2.5*mod] in both X and Y.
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

function isValidQuad(
  tl: Point2D,
  tr: Point2D,
  bl: Point2D,
  br: Point2D,
  w: number,
  h: number,
  targetAspect: number
): boolean {
  // Check ordering & convexity
  if (tl.x >= tr.x || bl.x >= br.x) return false;
  if (tl.y >= bl.y || tr.y >= br.y) return false;
  if (cross2D(tl, tr, br) <= 0) return false;
  if (cross2D(tr, br, bl) <= 0) return false;
  if (cross2D(br, bl, tl) <= 0) return false;
  if (cross2D(bl, tl, tr) <= 0) return false;

  const topW = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const botW = Math.hypot(br.x - bl.x, br.y - bl.y);
  const leftH = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const rightH = Math.hypot(br.x - tr.x, br.y - tr.y);

  // Must occupy meaningful area of the camera frame
  if (Math.min(topW, botW) < w * 0.28) return false;
  if (Math.min(leftH, rightH) < h * 0.22) return false;

  const wRatio = Math.max(topW, botW) / Math.max(1, Math.min(topW, botW));
  const hRatio = Math.max(leftH, rightH) / Math.max(1, Math.min(leftH, rightH));
  if (wRatio > 1.75 || hRatio > 1.75) return false;

  const avgW = (topW + botW) / 2;
  const avgH = (leftH + rightH) / 2;
  const measuredAspect = avgW / Math.max(1, avgH);

  // Check aspect ratio compatibility with target question sheet
  if (measuredAspect < targetAspect * 0.55 || measuredAspect > targetAspect * 1.85) {
    return false;
  }

  return true;
}

/**
 * Fast live detector that finds the 4 concentric ZipGrade corner finder squares.
 * Works on video, image, or canvas elements; returns null if sheet corners aren't locked.
 */
export function detectSheetCorners(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
  targetAspect: number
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

  const maxAnalysisDim = 860;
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
  return detectSheetCornersFromAnalysisRgba(imgData, w, h, scale, targetAspect);
}

/**
 * Pure RGBA corner finder operating on an analysis-resolution buffer (max dim ~540px).
 */
export function detectSheetCornersFromAnalysisRgba(
  imgData: Uint8ClampedArray,
  w: number,
  h: number,
  scale: number,
  targetAspect: number
): DetectedCorners | null {
  const lum = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
    lum[i] = Math.round(inkLuminance(imgData[p], imgData[p + 1], imgData[p + 2]));
  }

  const binary = computeAdaptiveBinary(lum, w, h);
  const candidates: FinderCandidate[] = [];

  const rowStep = 2;
  for (let y = 4; y < h - 4; y += rowStep) {
    const rowOff = y * w;
    const stateCounts: [number, number, number, number, number] = [0, 0, 0, 0, 0];
    let currentState = 0; // 0=B, 1=W, 2=B, 3=W, 4=B

    // Wait for first black pixel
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
                // Cluster with nearby candidate
                let merged = false;
                const clusterDistSq = Math.pow(Math.max(12, moduleSize * 3.5), 2);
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

              // Shift counts by 2 states to continue scanning overlapping runs
              stateCounts[0] = stateCounts[2];
              stateCounts[1] = stateCounts[3];
              stateCounts[2] = stateCounts[4];
              stateCounts[3] = 1;
              stateCounts[4] = 0;
              currentState = 3;
              continue;
            } else {
              stateCounts[0] = stateCounts[2];
              stateCounts[1] = stateCounts[3];
              stateCounts[2] = stateCounts[4];
              stateCounts[3] = 1;
              stateCounts[4] = 0;
              currentState = 3;
              continue;
            }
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

  // Keep strong multi-hit candidates (at least 2 scanline confirmations)
  const strong = candidates
    .filter((c) => c.hits >= 2)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 12);

  if (strong.length < 4) {
    return null;
  }

  // Pick outermost corner candidates in each quadrant relative to centroid of strong points
  const cx = strong.reduce((s, p) => s + p.x, 0) / strong.length;
  const cy = strong.reduce((s, p) => s + p.y, 0) / strong.length;

  let tl: FinderCandidate | null = null;
  let tr: FinderCandidate | null = null;
  let bl: FinderCandidate | null = null;
  let br: FinderCandidate | null = null;

  for (const p of strong) {
    if (p.x < cx && p.y < cy) {
      if (!tl || distSq(p, { x: 0, y: 0 }) < distSq(tl, { x: 0, y: 0 })) tl = p;
    } else if (p.x >= cx && p.y < cy) {
      if (!tr || distSq(p, { x: w, y: 0 }) < distSq(tr, { x: w, y: 0 })) tr = p;
    } else if (p.x < cx && p.y >= cy) {
      if (!bl || distSq(p, { x: 0, y: h }) < distSq(bl, { x: 0, y: h })) bl = p;
    } else {
      if (!br || distSq(p, { x: w, y: h }) < distSq(br, { x: w, y: h })) br = p;
    }
  }

  if (!tl || !tr || !bl || !br) {
    return null;
  }

  if (!isValidQuad(tl, tr, bl, br, w, h, targetAspect)) {
    return null;
  }

  const invScale = 1 / scale;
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
 * Samples locally-calibrated ink darkness (0 = paper under local illumination, 1 = corner black ink)
 * inside a circle (cx, cy, r) using 13 interior annulus points <= 0.52r that down-weight the
 * printed center letter while avoiding the outer printed circle border.
 */
function sampleBubbleDarkness(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  H: number[],
  grid: CornerContrastGrid,
  cx: number,
  cy: number,
  r: number
): number {
  const offsets: Array<[number, number, number]> = [
    [0, 0, 0.25],
    [0.28, 0, 1.0],
    [-0.28, 0, 1.0],
    [0, 0.28, 1.0],
    [0, -0.28, 1.0],
    [0.34, 0.34, 1.0],
    [-0.34, 0.34, 1.0],
    [0.34, -0.34, 1.0],
    [-0.34, -0.34, 1.0],
    [0.52, 0, 0.9],
    [-0.52, 0, 0.9],
    [0, 0.52, 0.9],
    [0, -0.52, 0.9],
  ];

  const cal = interpolateContrast(grid, cx, cy);
  let totalWeight = 0;
  let weightedSum = 0;

  for (const [ox, oy, weight] of offsets) {
    const p = projectPoint(H, cx + ox * r, cy + oy * r);
    const lum = sampleLuminanceBilinear(data, w, h, p.x, p.y);
    const calibratedDark = Math.max(-0.08, Math.min(1.15, (cal.lumWhite - lum) / cal.dynRange));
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
  const tpl = getOmrTemplate(questionCount, isMilliy45);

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
 * Refines a detected finder corner center to sub-pixel precision by computing the
 * centroid of its isolated inner black square inside the surrounding white ring.
 */
function refineCornerCenter(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  approx: Point2D,
  estInnerRadiusPx: number
): Point2D {
  const win = Math.max(8, Math.round(estInnerRadiusPx * 1.45));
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
  const thresh = (minLum + maxLum) * 0.5;
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  // Pass 1: find center of inner square only (skip outer border ring by capping radius to 0.95*win)
  const maxR2 = (estInnerRadiusPx * 1.25) * (estInnerRadiusPx * 1.25);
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
  if (count < 9) return approx;
  return { x: sumX / count, y: sumY / count };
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
  const tpl = getOmrTemplate(questionCount, isMilliy45);
  const estSheetWidthPx = Math.hypot(
    corners.tr.x - corners.tl.x,
    corners.tr.y - corners.tl.y
  );
  // Inner black square half-width is 1.5 * (markerSize / 7) / (tr.cx - tl.cx) of sheet width
  const markerSpanTpl = tpl.markers.tr.cx - tpl.markers.tl.cx;
  const estInnerRadiusPx =
    estSheetWidthPx * ((1.5 * (tpl.markers.size / 7)) / markerSpanTpl);

  const refinedTL = refineCornerCenter(data, srcW, srcH, corners.tl, estInnerRadiusPx);
  const refinedTR = refineCornerCenter(data, srcW, srcH, corners.tr, estInnerRadiusPx);
  const refinedBL = refineCornerCenter(data, srcW, srcH, corners.bl, estInnerRadiusPx);
  const refinedBR = refineCornerCenter(data, srcW, srcH, corners.br, estInnerRadiusPx);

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

  // 1. Decode ID raqam bubbles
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
    const scores = q.bubbles.map((b) =>
      sampleBubbleDarkness(data, srcW, srcH, qH, calGrid, b.cx, b.cy, b.r)
    );

    if (q.kind === 'open_ab') {
      // 2-option teacher ✓ / ✗ bubbles: teacher only needs to fill ✓ for correct answers;
      // leaving both blank (or filling ✗) counts cleanly as '0' (wrong) without uncertain warning.
      const refDark = q.paperRef
        ? sampleBubbleDarkness(data, srcW, srcH, selectH(q.paperRef.cy), calGrid, q.paperRef.cx, q.paperRef.cy, 8)
        : Math.min(scores[0], scores[1]);

      const dCheck = scores[0] - refDark;
      const dCross = scores[1] - refDark;
      const maxDiff = Math.max(dCheck, dCross);
      const minDiff = Math.min(dCheck, dCross);

      if (maxDiff < 0.11) {
        // Neither ✓ nor ✗ filled -> automatically Xato ('0'), not uncertain
        answers.push('0');
      } else if (minDiff >= 0.17 && maxDiff - minDiff < 0.09) {
        // Both ✓ and ✗ filled -> ambiguous conflict
        answers.push(null);
        uncertainQuestions.push(q.itemIndex + 1);
      } else if (dCheck >= dCross) {
        answers.push('1');
        if (dCheck < 0.16 && dCheck - dCross < 0.10) {
          uncertainQuestions.push(q.itemIndex + 1);
        }
      } else {
        // ✗ filled
        answers.push('0');
      }
    } else {
      // 4-option or 6-option MC row: compare against 2nd lightest bubble in the exact same row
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

      if (max1 < 0.11) {
        // Blank / unmarked
        answers.push(null);
        uncertainQuestions.push(q.itemIndex + 1);
      } else if (max2 >= 0.16 && max1 - max2 < 0.08) {
        // Double-filled bubble
        answers.push(null);
        uncertainQuestions.push(q.itemIndex + 1);
      } else {
        answers.push(q.bubbles[bestIdx].value);
        if (max1 < 0.16 && max1 - max2 < 0.10) {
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
