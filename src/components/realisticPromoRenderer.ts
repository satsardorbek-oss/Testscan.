// Photorealistic Commercial Video Renderer tailored specifically to TestScan.
// Combines real studio-grade photography keyframes with 3D Ken-Burns camera motion,
// perspective-aligned live iPhone OMR laser HUD overlays, Rasch analytics charts, and Web Audio groove.

import teacherHeroUrl from '../assets/images/testscan_teacher_hero_1796882221252.jpg';
import paperStackUrl from '../assets/images/testscan_paper_stack_1796882221983.jpg';
import iphoneScanUrl from '../assets/images/testscan_iphone_scan_1796882222810.jpg';
import studentsExamUrl from '../assets/images/testscan_students_exam_1796882222989.jpg';
import titulPrinterUrl from '../assets/images/testscan_titul_printer_1796882224756.jpg';
import studioFinaleUrl from '../assets/images/testscan_studio_finale_1796882226552.jpg';

import voice1Url from '../assets/audio/voice_1.mp3';
import voice2Url from '../assets/audio/voice_2.mp3';
import voice3Url from '../assets/audio/voice_3.mp3';
import voice4Url from '../assets/audio/voice_4.mp3';
import voice5Url from '../assets/audio/voice_5.mp3';
import voice6Url from '../assets/audio/voice_6.mp3';

export const REALISTIC_DURATION_S = 25.5;

export const REALISTIC_CHAPTERS = [
  { label: 'Kirish', time: 0.4 },
  { label: 'Muammo', time: 4.3 },
  { label: 'Jonli OMR Skaner', time: 7.5 },
  { label: 'Imtihon & Rasch', time: 12.1 },
  { label: 'Titul A4 Chop', time: 16.8 },
  { label: 'Final', time: 21.2 },
] as const;

export interface VoiceoverSegment {
  id: string;
  label: string;
  time: number;
  endTime: number;
  text: string;
}

export interface DecodedVoiceClip {
  id: string;
  time: number;
  text: string;
  buffer: AudioBuffer;
}

export const DEFAULT_VOICEOVER_SCRIPT: VoiceoverSegment[] = [
  {
    id: 'scene1',
    label: '1. Kirish',
    time: 0.16,
    endTime: 3.92,
    text: 'Salom! Test tekshirishga hali ham soatlab vaqt sarflayapsizmi?',
  },
  {
    id: 'scene2',
    label: '2. Muammo',
    time: 4.15,
    endTime: 6.92,
    text: 'Yuzlab varaqlarni qo‘lda tekshirish endi o‘tmishda qoldi!',
  },
  {
    id: 'scene3',
    label: '3. OMR Skaner',
    time: 7.18,
    endTime: 11.48,
    text: 'Shunchaki telefon kamerasini tuting — TestScan javoblarni bir lahzada aniq o‘qiydi!',
  },
  {
    id: 'scene4',
    label: '4. Rasch Tahlil',
    time: 11.78,
    endTime: 16.2,
    text: 'O‘quvchilar ballari jamlanib, Rasch tahlili va PDF hisobot avtomatik tayyor bo‘ladi.',
  },
  {
    id: 'scene5',
    label: '5. Titul A4',
    time: 16.45,
    endTime: 20.38,
    text: 'Tayyor A4 va ikki barobar tejamkor albom varaqlari bir klikda chop etiladi!',
  },
  {
    id: 'scene6',
    label: '6. Final',
    time: 20.68,
    endTime: 25.3,
    text: 'TestScan — tezkor, aniq va oflayn ishlaydi. Bugunoq bepul sinab ko‘ring!',
  },
];

const BUNDLED_VOICE_SOURCES = [
  { id: 'scene1', time: 0.16, text: DEFAULT_VOICEOVER_SCRIPT[0].text, url: voice1Url },
  { id: 'scene2', time: 4.15, text: DEFAULT_VOICEOVER_SCRIPT[1].text, url: voice2Url },
  { id: 'scene3', time: 7.18, text: DEFAULT_VOICEOVER_SCRIPT[2].text, url: voice3Url },
  { id: 'scene4', time: 11.78, text: DEFAULT_VOICEOVER_SCRIPT[3].text, url: voice4Url },
  { id: 'scene5', time: 16.45, text: DEFAULT_VOICEOVER_SCRIPT[4].text, url: voice5Url },
  { id: 'scene6', time: 20.68, text: DEFAULT_VOICEOVER_SCRIPT[5].text, url: voice6Url },
];

let bundledVoiceBytesPromise: Promise<Array<{ id: string; time: number; text: string; bytes: ArrayBuffer }>> | null = null;

export function preloadBundledVoiceBytes() {
  if (!bundledVoiceBytesPromise) {
    bundledVoiceBytesPromise = Promise.all(
      BUNDLED_VOICE_SOURCES.map(async (item) => {
        try {
          const res = await fetch(item.url);
          const bytes = await res.arrayBuffer();
          return { id: item.id, time: item.time, text: item.text, bytes };
        } catch {
          return { id: item.id, time: item.time, text: item.text, bytes: new ArrayBuffer(0) };
        }
      })
    );
  }
  return bundledVoiceBytesPromise;
}

export async function ensureBundledVoiceBuffers(
  audioCtx: AudioContext
): Promise<DecodedVoiceClip[]> {
  const rawList = await preloadBundledVoiceBytes();
  const decoded: DecodedVoiceClip[] = [];
  for (const item of rawList) {
    if (!item.bytes || item.bytes.byteLength === 0) continue;
    try {
      const audioBuffer = await audioCtx.decodeAudioData(item.bytes.slice(0));
      decoded.push({
        id: item.id,
        time: item.time,
        text: item.text,
        buffer: audioBuffer,
      });
    } catch {
      // skip decode error
    }
  }
  return decoded;
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function decodeVoiceoverWavClips(
  audioCtx: AudioContext,
  rawClips: Array<{ id: string; time: number; text: string; wavBase64: string }>
): Promise<DecodedVoiceClip[]> {
  const decoded: DecodedVoiceClip[] = [];
  for (const clip of rawClips) {
    try {
      const buf = base64ToArrayBuffer(clip.wavBase64);
      const audioBuffer = await audioCtx.decodeAudioData(buf.slice(0));
      decoded.push({
        id: clip.id,
        time: clip.time,
        text: clip.text,
        buffer: audioBuffer,
      });
    } catch {
      // skip invalid clip
    }
  }
  return decoded;
}

const FONT_DISPLAY =
  '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Outfit", "Plus Jakarta Sans", system-ui, sans-serif';
const FONT_TEXT =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Plus Jakarta Sans", system-ui, sans-serif';

const BRAND_BLUE = '#1A4BFF';
const BRAND_DARK = '#0F172A';
const BRAND_EMERALD = '#10B981';

interface SceneAssets {
  teacher: HTMLImageElement;
  papers: HTMLImageElement;
  scan: HTMLImageElement;
  students: HTMLImageElement;
  printer: HTMLImageElement;
  finale: HTMLImageElement;
}

let cachedAssets: SceneAssets | null = null;
let loadingPromise: Promise<SceneAssets> | null = null;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().catch(() => {}).finally(() => resolve(img));
      } else {
        resolve(img);
      }
    };
    img.onerror = () => resolve(img);
    img.src = src;
  });
}

export function ensureRealisticPromoAssets(): Promise<SceneAssets> {
  if (cachedAssets) return Promise.resolve(cachedAssets);
  if (!loadingPromise) {
    loadingPromise = Promise.all([
      loadImage(teacherHeroUrl),
      loadImage(paperStackUrl),
      loadImage(iphoneScanUrl),
      loadImage(studentsExamUrl),
      loadImage(titulPrinterUrl),
      loadImage(studioFinaleUrl),
    ]).then(([teacher, papers, scan, students, printer, finale]) => {
      cachedAssets = { teacher, papers, scan, students, printer, finale };
      return cachedAssets;
    });
  }
  return loadingPromise;
}

function getSyncAssets(): SceneAssets | null {
  if (!cachedAssets && !loadingPromise) {
    void ensureRealisticPromoAssets();
  }
  return cachedAssets;
}

function clamp(v: number, lo = 0, hi = 1): number {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  const u = clamp(t);
  return 1 - Math.pow(1 - u, 3);
}

function easeOutBack(t: number): number {
  const u = clamp(t);
  const c1 = 1.65;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
}

function easeInOutCubic(t: number): number {
  const u = clamp(t);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

function seg(t: number, start: number, end: number): number {
  return clamp((t - start) / Math.max(0.001, end - start));
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawTestScanLogo(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  darkMode = true
) {
  ctx.save();
  // crisp scanner icon mark
  ctx.fillStyle = BRAND_BLUE;
  roundRectPath(ctx, x, y - size * 0.78, size * 0.88, size * 0.88, size * 0.22);
  ctx.fill();

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(2.5, size * 0.09);
  ctx.lineCap = 'round';
  const bx = x + size * 0.16;
  const by = y - size * 0.62;
  const bw = size * 0.56;
  const k = size * 0.16;
  ctx.beginPath();
  ctx.moveTo(bx, by + k);
  ctx.lineTo(bx, by);
  ctx.lineTo(bx + k, by);
  ctx.moveTo(bx + bw - k, by);
  ctx.lineTo(bx + bw, by);
  ctx.lineTo(bx + bw, by + k);
  ctx.moveTo(bx, by + bw - k);
  ctx.lineTo(bx, by + bw);
  ctx.lineTo(bx + k, by + bw);
  ctx.moveTo(bx + bw - k, by + bw);
  ctx.lineTo(bx + bw, by + bw);
  ctx.lineTo(bx + bw, by + bw - k);
  ctx.stroke();

  // subtle emerald scan bar inside logo
  ctx.strokeStyle = '#34D399';
  ctx.lineWidth = Math.max(2, size * 0.08);
  ctx.beginPath();
  ctx.moveTo(bx + size * 0.06, by + bw * 0.5);
  ctx.lineTo(bx + bw - size * 0.06, by + bw * 0.5);
  ctx.stroke();

  // Brand name
  ctx.fillStyle = darkMode ? '#ffffff' : BRAND_DARK;
  ctx.font = `800 ${Math.round(size * 0.92)}px ${FONT_DISPLAY}`;
  ctx.textAlign = 'left';
  ctx.fillText('TestScan', x + size * 1.08, y - size * 0.06);
  ctx.restore();
}

// Compute cover-drawn bounding rectangle inside a target viewport so overlays align 1:1 with photo coordinates!
interface ImageDrawBox {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | undefined,
  vx: number,
  vy: number,
  vw: number,
  vh: number,
  zoom = 1.0,
  panX = 0, // -1..1 normalized pan offset
  anchorY = 0.5 // 0 = top, 0.5 = center, 1 = bottom
): ImageDrawBox {
  if (!img || !img.naturalWidth || !img.naturalHeight) {
    const grad = ctx.createLinearGradient(vx, vy, vx, vy + vh);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(1, '#1e293b');
    ctx.fillStyle = grad;
    ctx.fillRect(vx, vy, vw, vh);
    return { dx: vx, dy: vy, dw: vw, dh: vh };
  }

  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const baseScale = Math.max(vw / iw, vh / ih);
  const scale = baseScale * zoom;
  const dw = iw * scale;
  const dh = ih * scale;
  const extraX = dw - vw;
  const extraY = dh - vh;
  const dx = vx - extraX * 0.5 + panX * extraX * 0.35;
  const dy = vy - extraY * anchorY;

  ctx.save();
  ctx.beginPath();
  ctx.rect(vx, vy, vw, vh);
  ctx.clip();
  ctx.drawImage(img, dx, dy, dw, dh);
  ctx.restore();

  return { dx, dy, dw, dh };
}

function drawCinemaGradeAndVignette(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  topAlpha = 0.32,
  bottomAlpha = 0.72
) {
  const topGrad = ctx.createLinearGradient(0, 0, 0, H * 0.28);
  topGrad.addColorStop(0, `rgba(7, 11, 22, ${topAlpha})`);
  topGrad.addColorStop(1, 'rgba(7, 11, 22, 0)');
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, W, H * 0.28);

  const botGrad = ctx.createLinearGradient(0, H * 0.52, 0, H);
  botGrad.addColorStop(0, 'rgba(7, 11, 22, 0)');
  botGrad.addColorStop(0.55, `rgba(7, 11, 22, ${bottomAlpha * 0.65})`);
  botGrad.addColorStop(1, `rgba(7, 11, 22, ${bottomAlpha})`);
  ctx.fillStyle = botGrad;
  ctx.fillRect(0, H * 0.52, W, H * 0.48);
}

function drawBokehMotes(ctx: CanvasRenderingContext2D, W: number, H: number, t: number) {
  ctx.save();
  for (let i = 0; i < 14; i++) {
    const px = ((Math.sin(i * 41.7 + t * 0.18) * 0.5 + 0.5) * 0.9 + 0.05) * W;
    const py = (((i * 0.19 - t * 0.06) % 1 + 1) % 1) * H;
    const r = 4 + (i % 5) * 3.5;
    const alpha = 0.1 + 0.08 * Math.sin(t * 2 + i);
    const g = ctx.createRadialGradient(px, py, 0, px, py, r * 2);
    g.addColorStop(0, `rgba(255, 232, 179, ${alpha})`);
    g.addColorStop(1, 'rgba(255, 232, 179, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, r * 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawGlassStatBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  bigText: string,
  subText: string,
  accentColor: string,
  appear: number
) {
  if (appear <= 0.01) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(appear, appear);
  ctx.globalAlpha = clamp(appear);

  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 14;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
  roundRectPath(ctx, -w / 2, -h / 2, w, h, 26);
  ctx.fill();

  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Left accent bar
  ctx.fillStyle = accentColor;
  roundRectPath(ctx, -w / 2 + 16, -h / 2 + 18, 8, h - 36, 4);
  ctx.fill();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 ${Math.round(h * 0.37)}px ${FONT_DISPLAY}`;
  ctx.fillText(bigText, -w / 2 + 38, -2);

  ctx.fillStyle = '#CBD5E1';
  ctx.font = `600 ${Math.round(h * 0.21)}px ${FONT_TEXT}`;
  ctx.fillText(subText, -w / 2 + 38, Math.round(h * 0.27));

  ctx.restore();
}

function drawBottomEditorialHeadline(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  isVertical: boolean,
  eyebrow: string,
  line1: string,
  line2: string,
  progress: number,
  accent = '#38BDF8'
) {
  const ease = easeOutCubic(progress);
  const yShift = lerp(34, 0, ease);
  ctx.save();
  ctx.globalAlpha = ease;
  ctx.translate(0, yShift);

  const leftPad = isVertical ? 64 : 84;
  const botY = isVertical ? H - 150 : H - 96;

  // Eyebrow pill
  ctx.font = `800 ${isVertical ? 26 : 24}px ${FONT_DISPLAY}`;
  const eyeW = ctx.measureText(eyebrow.toUpperCase()).width + 44;
  ctx.fillStyle = 'rgba(26, 75, 255, 0.9)';
  roundRectPath(ctx, leftPad, botY - (isVertical ? 174 : 156), eyeW, 44, 22);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.fillText(eyebrow.toUpperCase(), leftPad + 22, botY - (isVertical ? 143 : 125));

  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 18;
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 ${isVertical ? 58 : 54}px ${FONT_DISPLAY}`;
  ctx.fillText(line1, leftPad, botY - (isVertical ? 64 : 58));

  ctx.fillStyle = accent;
  ctx.font = `900 ${isVertical ? 58 : 54}px ${FONT_DISPLAY}`;
  ctx.fillText(line2, leftPad, botY + (isVertical ? 6 : 6));

  ctx.restore();
}

// Overlay live crisp TestScan OMR viewfinder & green laser detection directly onto the photorealistic iPhone glass in Scene 3!
function drawLiveOmrScreenOverlay(
  ctx: CanvasRenderingContext2D,
  box: ImageDrawBox,
  u: number,
  t: number
) {
  // Exact normalized coordinates of the black phone glass inside testscan_iphone_scan_1796882222810.jpg
  const sx = box.dx + box.dw * 0.342;
  const sy = box.dy + box.dh * 0.228;
  const sw = box.dw * 0.316;
  const sh = box.dh * 0.525;
  const rad = sw * 0.11;

  ctx.save();
  roundRectPath(ctx, sx, sy, sw, sh, rad);
  ctx.clip();

  // Deep translucent camera-feed tint inside the glass
  const bg = ctx.createLinearGradient(sx, sy, sx, sy + sh);
  bg.addColorStop(0, 'rgba(8, 17, 36, 0.88)');
  bg.addColorStop(0.22, 'rgba(13, 30, 62, 0.72)');
  bg.addColorStop(0.82, 'rgba(10, 24, 52, 0.76)');
  bg.addColorStop(1, 'rgba(8, 15, 32, 0.94)');
  ctx.fillStyle = bg;
  ctx.fillRect(sx, sy, sw, sh);

  // Subtle top bar inside iPhone screen
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 ${Math.round(sw * 0.075)}px ${FONT_DISPLAY}`;
  ctx.textAlign = 'left';
  ctx.fillText('TestScan OMR', sx + sw * 0.08, sy + sh * 0.078);

  // Live "0.1s" pill in top-right of phone screen
  ctx.fillStyle = BRAND_EMERALD;
  roundRectPath(ctx, sx + sw * 0.68, sy + sh * 0.044, sw * 0.24, sh * 0.042, sw * 0.04);
  ctx.fill();
  ctx.fillStyle = '#052E16';
  ctx.font = `900 ${Math.round(sw * 0.052)}px ${FONT_DISPLAY}`;
  ctx.textAlign = 'center';
  ctx.fillText('ANIQLANDI', sx + sw * 0.8, sy + sh * 0.072);

  // Virtual live OMR grid aligned inside phone viewfinder
  const gridX = sx + sw * 0.1;
  const gridY = sy + sh * 0.14;
  const gridW = sw * 0.8;
  const gridH = sh * 0.62;

  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  roundRectPath(ctx, gridX, gridY, gridW, gridH, sw * 0.03);
  ctx.fill();

  // 4 alignment corner marks inside phone camera preview
  const lockFlash = clamp((u - 0.1) * 4);
  ctx.fillStyle = lockFlash > 0.5 ? BRAND_EMERALD : '#0F172A';
  const m = sw * 0.032;
  ctx.fillRect(gridX + m * 0.5, gridY + m * 0.5, m, m);
  ctx.fillRect(gridX + gridW - m * 1.5, gridY + m * 0.5, m, m);
  ctx.fillRect(gridX + m * 0.5, gridY + gridH - m * 1.5, m, m);
  ctx.fillRect(gridX + gridW - m * 1.5, gridY + gridH - m * 1.5, m, m);

  // Bubble rows detected dynamically as laser sweeps down
  const scanPhase = clamp((u - 0.12) / 0.62);
  const laserY = lerp(gridY + 12, gridY + gridH - 12, scanPhase);

  const rows = 10;
  const cols = 4;
  const keyCols = [1, 2, 0, 3, 1, 2, 2, 0, 3, 1];
  const studentCols = [1, 2, 0, 1, 1, 2, 2, 0, 3, 1]; // 9/10 match!

  for (let r = 0; r < rows; r++) {
    const ry = gridY + gridH * 0.14 + (r / (rows - 1)) * (gridH * 0.76);
    const scanned = ry <= laserY || scanPhase >= 0.99;

    ctx.fillStyle = '#64748B';
    ctx.font = `700 ${Math.round(sw * 0.04)}px ${FONT_TEXT}`;
    ctx.textAlign = 'right';
    ctx.fillText(String(r + 1), gridX + gridW * 0.16, ry + sw * 0.015);

    for (let c = 0; c < cols; c++) {
      const cx = gridX + gridW * 0.29 + c * (gridW * 0.17);
      const isStudent = studentCols[r] === c;
      const isCorrect = keyCols[r] === studentCols[r];

      ctx.beginPath();
      ctx.arc(cx, ry, sw * 0.025, 0, Math.PI * 2);
      if (isStudent) {
        ctx.fillStyle = scanned ? (isCorrect ? '#10B981' : '#EF4444') : '#1E293B';
        ctx.fill();
        if (scanned) {
          ctx.strokeStyle = isCorrect ? '#34D399' : '#FCA5A5';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      } else {
        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
  }

  // Sweeping glowing emerald laser beam
  if (scanPhase > 0 && scanPhase < 0.99) {
    const lGrad = ctx.createLinearGradient(0, laserY - 26, 0, laserY + 12);
    lGrad.addColorStop(0, 'rgba(16, 185, 129, 0)');
    lGrad.addColorStop(0.75, 'rgba(16, 185, 129, 0.55)');
    lGrad.addColorStop(1, 'rgba(52, 211, 153, 0.98)');
    ctx.fillStyle = lGrad;
    ctx.fillRect(gridX, laserY - 26, gridW, 38);

    ctx.strokeStyle = '#6EE7B7';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(gridX, laserY);
    ctx.lineTo(gridX + gridW, laserY);
    ctx.stroke();
  }

  // Green corner targeting brackets around viewfinder
  const bLen = sw * 0.08;
  ctx.strokeStyle = '#34D399';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(gridX - 4, gridY + bLen);
  ctx.lineTo(gridX - 4, gridY - 4);
  ctx.lineTo(gridX + bLen, gridY - 4);
  ctx.moveTo(gridX + gridW - bLen, gridY - 4);
  ctx.lineTo(gridX + gridW + 4, gridY - 4);
  ctx.lineTo(gridX + gridW + 4, gridY + bLen);
  ctx.moveTo(gridX - 4, gridY + gridH - bLen);
  ctx.lineTo(gridX - 4, gridY + gridH + 4);
  ctx.lineTo(gridX + bLen, gridY + gridH + 4);
  ctx.moveTo(gridX + gridW - bLen, gridY + gridH + 4);
  ctx.lineTo(gridX + gridW + 4, gridY + gridH + 4);
  ctx.lineTo(gridX + gridW + 4, gridY + gridH - bLen);
  ctx.stroke();

  // Result toast slides up at bottom of phone screen after scan completes
  const resultSlide = easeOutBack(seg(u, 0.52, 0.78));
  if (resultSlide > 0.02) {
    const ry = lerp(sy + sh + 40, sy + sh * 0.8, resultSlide);
    ctx.fillStyle = '#0F172A';
    roundRectPath(ctx, sx + sw * 0.07, ry, sw * 0.86, sh * 0.155, sw * 0.05);
    ctx.fill();
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.65)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#34D399';
    ctx.font = `900 ${Math.round(sw * 0.086)}px ${FONT_DISPLAY}`;
    ctx.fillText('28 / 30  (93%)', sx + sw * 0.13, ry + sh * 0.072);

    ctx.fillStyle = '#CBD5E1';
    ctx.font = `600 ${Math.round(sw * 0.048)}px ${FONT_TEXT}`;
    ctx.fillText('Saqlandi • 0.11 soniya', sx + sw * 0.13, ry + sh * 0.122);
  }

  // Subtle diagonal glass highlight so UI looks genuinely laminated inside physical phone display
  const glare = ctx.createLinearGradient(sx, sy, sx + sw, sy + sh * 0.7);
  glare.addColorStop(0, `rgba(255,255,255,${0.14 + 0.04 * Math.sin(t * 2)})`);
  glare.addColorStop(0.45, 'rgba(255,255,255,0.02)');
  glare.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glare;
  ctx.fillRect(sx, sy, sw, sh);

  ctx.restore();
}

// Live Rasch Bell Curve & Live Score Overlay Card for Scene 4
function drawRaschAnalyticsOverlay(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  progress: number
) {
  const ease = easeOutBack(progress);
  if (ease <= 0.02) return;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(ease, ease);
  ctx.globalAlpha = clamp(ease);

  ctx.shadowColor = 'rgba(0,0,0,0.4)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 16;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
  roundRectPath(ctx, -w / 2, -h / 2, w, h, 28);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#60A5FA';
  ctx.font = `800 22px ${FONT_DISPLAY}`;
  ctx.fillText('RASCH PSIXOMETRIK TAHLIL', -w / 2 + 28, -h / 2 + 42);

  ctx.fillStyle = '#ffffff';
  ctx.font = `900 34px ${FONT_DISPLAY}`;
  ctx.fillText('Ballar adolatli me’yorda', -w / 2 + 28, -h / 2 + 86);

  // Smooth animated bell curve inside card
  const cw = w - 56;
  const ch = h * 0.36;
  const bx = -cw / 2;
  const by = h / 2 - 28;
  const drawProg = clamp(progress * 1.15);

  ctx.beginPath();
  ctx.moveTo(bx, by);
  const steps = 40;
  for (let i = 0; i <= Math.floor(steps * drawProg); i++) {
    const p = i / steps;
    const x = bx + p * cw;
    const bell = Math.exp(-Math.pow((p - 0.54) / 0.19, 2));
    const y = by - bell * ch;
    ctx.lineTo(x, y);
  }
  ctx.strokeStyle = '#34D399';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.stroke();

  // Fill under curve
  if (drawProg > 0.05) {
    const lastP = Math.floor(steps * drawProg) / steps;
    ctx.lineTo(bx + lastP * cw, by);
    ctx.closePath();
    const fillGrad = ctx.createLinearGradient(0, by - ch, 0, by);
    fillGrad.addColorStop(0, 'rgba(52, 211, 153, 0.42)');
    fillGrad.addColorStop(1, 'rgba(52, 211, 153, 0.02)');
    ctx.fillStyle = fillGrad;
    ctx.fill();
  }

  ctx.restore();
}

// Helper for 16:9 widescreen editorial framing so portrait 3:4 photography always stays 100% framed without clipping heads!
function drawWidescreenStageFrame(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | undefined,
  W: number,
  H: number,
  zoom: number,
  anchorY: number
): ImageDrawBox {
  // Subtle blurred dark studio backdrop
  ctx.save();
  ctx.filter = 'blur(34px) brightness(0.45) saturate(1.15)';
  drawCoverImage(ctx, img, -40, -40, W + 80, H + 80, 1.12, 0, 0.35);
  ctx.restore();

  // Crisp elevated cinema frame on right side of 16:9 screen
  const fh = H * 0.84;
  const fw = fh * 0.78;
  const fx = W - fw - 72;
  const fy = (H - fh) / 2;

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 46;
  ctx.shadowOffsetY = 20;
  roundRectPath(ctx, fx, fy, fw, fh, 34);
  ctx.fillStyle = '#0F172A';
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, fx, fy, fw, fh, 34);
  ctx.clip();
  const box = drawCoverImage(ctx, img, fx, fy, fw, fh, zoom, 0, anchorY);
  ctx.restore();

  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 3;
  roundRectPath(ctx, fx, fy, fw, fh, 34);
  ctx.stroke();

  return box;
}

function renderRealisticSceneBody(
  ctx: CanvasRenderingContext2D,
  t: number,
  siteUrl: string,
  W: number,
  H: number,
  assets: SceneAssets | null
) {
  const isVertical = H > W;
  const renderTopBrand = (darkBg = true) => {
    drawTestScanLogo(ctx, isVertical ? 58 : 84, isVertical ? 114 : 112, isVertical ? 54 : 56, darkBg);
  };

  // SCENE 1 (0.0 -> 4.0s): Sunlit Teacher Hero Hook
  if (t < 4.0) {
    const u = seg(t, 0, 4.0);
    const zoom = lerp(1.01, 1.1, easeInOutCubic(u));

    if (isVertical) {
      drawCoverImage(ctx, assets?.teacher, 0, 0, W, H, zoom, 0, 0.22);
      drawCinemaGradeAndVignette(ctx, W, H, 0.38, 0.78);
    } else {
      drawWidescreenStageFrame(ctx, assets?.teacher, W, H, zoom, 0.22);
    }

    drawBokehMotes(ctx, W, H, t);
    renderTopBrand(true);

    drawGlassStatBadge(
      ctx,
      isVertical ? W - 260 : W * 0.27,
      isVertical ? 265 : H * 0.45,
      isVertical ? 380 : 410,
      138,
      '0.1 SONIYA',
      'Kamera orqali tekshirish',
      BRAND_EMERALD,
      easeOutBack(seg(u, 0.22, 0.55))
    );

    drawBottomEditorialHeadline(
      ctx,
      W,
      H,
      isVertical,
      'Yangi avlod OMR tizimi',
      'Test tekshirish —',
      'endi bir lahzada.',
      seg(u, 0.05, 0.35),
      '#60A5FA'
    );
    return;
  }

  // SCENE 2 (4.0 -> 7.0s): Evening Paper Stack Problem vs Speed Contrast
  if (t < 7.0) {
    const u = seg(t, 4.0, 7.0);
    const zoom = lerp(1.06, 1.0, easeOutCubic(u));

    if (isVertical) {
      drawCoverImage(ctx, assets?.papers, 0, 0, W, H, zoom, 0, 0.45);
      drawCinemaGradeAndVignette(ctx, W, H, 0.45, 0.82);
    } else {
      drawWidescreenStageFrame(ctx, assets?.papers, W, H, zoom, 0.45);
    }

    renderTopBrand(true);

    drawGlassStatBadge(
      ctx,
      isVertical ? W * 0.5 : W * 0.27,
      isVertical ? H * 0.44 : H * 0.46,
      isVertical ? 520 : 450,
      146,
      'SOATLAB VAQT?',
      'Qizil ruchka bilan tekshirish o‘tmishda',
      '#F43F5E',
      easeOutBack(seg(u, 0.14, 0.5))
    );

    drawBottomEditorialHeadline(
      ctx,
      W,
      H,
      isVertical,
      'Muammo va Yechim',
      'Yuzlab varaqlarni',
      'qo‘lda tekshirmang.',
      seg(u, 0.05, 0.38),
      '#FDA4AF'
    );
    return;
  }

  // SCENE 3 (7.0 -> 11.6s): Photorealistic iPhone scanning OMR bubble sheet with LIVE Laser Overlay!
  if (t < 11.6) {
    const u = seg(t, 7.0, 11.6);
    const zoom = lerp(1.0, 1.07, easeInOutCubic(u));

    const box = isVertical
      ? drawCoverImage(ctx, assets?.scan, 0, 0, W, H, zoom, 0, 0.5)
      : drawWidescreenStageFrame(ctx, assets?.scan, W, H, zoom, 0.5);

    drawLiveOmrScreenOverlay(ctx, box, u, t);

    if (isVertical) {
      drawCinemaGradeAndVignette(ctx, W, H, 0.35, 0.72);
    }
    renderTopBrand(true);

    drawGlassStatBadge(
      ctx,
      isVertical ? 265 : W * 0.26,
      isVertical ? 255 : H * 0.45,
      isVertical ? 390 : 420,
      138,
      '99.4% ANIQLIK',
      'Oflayn ham ishlaydi',
      BRAND_EMERALD,
      easeOutBack(seg(u, 0.45, 0.75))
    );

    drawBottomEditorialHeadline(
      ctx,
      W,
      H,
      isVertical,
      'AI / OMR Kamera Skaner',
      'Kamerani tuting —',
      'natija tayyor.',
      seg(u, 0.05, 0.32),
      '#34D399'
    );
    return;
  }

  // SCENE 4 (11.6 -> 16.3s): Sunlit Classroom Exam + Live Rasch Analytics Card
  if (t < 16.3) {
    const u = seg(t, 11.6, 16.3);
    const zoom = lerp(1.0, 1.08, easeInOutCubic(u));

    if (isVertical) {
      drawCoverImage(ctx, assets?.students, 0, 0, W, H, zoom, 0, 0.36);
      drawCinemaGradeAndVignette(ctx, W, H, 0.35, 0.78);
    } else {
      drawWidescreenStageFrame(ctx, assets?.students, W, H, zoom, 0.36);
    }

    drawBokehMotes(ctx, W, H, t);
    renderTopBrand(true);

    drawRaschAnalyticsOverlay(
      ctx,
      isVertical ? W * 0.5 : W * 0.27,
      isVertical ? H * 0.34 : H * 0.46,
      isVertical ? 680 : 480,
      isVertical ? 310 : 280,
      seg(u, 0.14, 0.55)
    );

    drawBottomEditorialHeadline(
      ctx,
      W,
      H,
      isVertical,
      'Chuqur Psixometrika',
      'Har bir o‘quvchi uchun',
      'Rasch va PDF hisobot.',
      seg(u, 0.05, 0.34),
      '#60A5FA'
    );
    return;
  }

  // SCENE 5 (16.3 -> 20.5s): Laser Printer Printing Crisp A4 Titul Sheets
  if (t < 20.5) {
    const u = seg(t, 16.3, 20.5);
    const zoom = lerp(1.02, 1.1, easeInOutCubic(u));

    if (isVertical) {
      drawCoverImage(ctx, assets?.printer, 0, 0, W, H, zoom, 0, 0.48);
      drawCinemaGradeAndVignette(ctx, W, H, 0.35, 0.78);
    } else {
      drawWidescreenStageFrame(ctx, assets?.printer, W, H, zoom, 0.48);
    }

    renderTopBrand(true);

    drawGlassStatBadge(
      ctx,
      isVertical ? W * 0.5 : W * 0.27,
      isVertical ? H * 0.28 : H * 0.44,
      isVertical ? 540 : 450,
      142,
      'TITUL A4 + 2×',
      'Albom formatida qog‘oz 2× tejaladi',
      '#38BDF8',
      easeOutBack(seg(u, 0.14, 0.5))
    );

    drawBottomEditorialHeadline(
      ctx,
      W,
      H,
      isVertical,
      '1 Klikda Chop Etish',
      'Tayyor A4 varaqlar —',
      'PDF va Excel eksport.',
      seg(u, 0.05, 0.34),
      '#38BDF8'
    );
    return;
  }

  // SCENE 6 (20.5 -> 25.5s): Apple-Grade Minimalist Silver Studio Product Finale
  const u = seg(t, 20.5, 25.5);
  const zoom = lerp(1.04, 1.0, easeOutCubic(u));
  const cleanSite = (siteUrl || 'testscan-91uh.onrender.com').trim();

  if (isVertical) {
    const box = drawCoverImage(ctx, assets?.finale, 0, 0, W, H, zoom, 0, 0.65);

    const topWash = ctx.createLinearGradient(0, 0, 0, H * 0.48);
    topWash.addColorStop(0, 'rgba(241, 245, 249, 0.96)');
    topWash.addColorStop(0.7, 'rgba(241, 245, 249, 0.72)');
    topWash.addColorStop(1, 'rgba(241, 245, 249, 0)');
    ctx.fillStyle = topWash;
    ctx.fillRect(0, 0, W, H * 0.48);

    ctx.save();
    const glowX = box.dx + box.dw * 0.28;
    const glowY = box.dy + box.dh * 0.56;
    const g = ctx.createRadialGradient(glowX, glowY, 10, glowX, glowY, 170);
    g.addColorStop(0, `rgba(26, 75, 255, ${0.26 * easeOutCubic(u)})`);
    g.addColorStop(1, 'rgba(26, 75, 255, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(glowX, glowY, 170, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const enter = easeOutCubic(seg(u, 0.04, 0.35));
    ctx.save();
    ctx.globalAlpha = enter;
    ctx.translate(0, lerp(28, 0, enter));

    drawTestScanLogo(ctx, W * 0.5 - 195, 195, 68, false);

    ctx.textAlign = 'center';
    ctx.fillStyle = BRAND_DARK;
    ctx.font = `900 72px ${FONT_DISPLAY}`;
    ctx.fillText('Tezkor. Aniq.', W * 0.5, 320);

    ctx.fillStyle = BRAND_BLUE;
    ctx.font = `900 72px ${FONT_DISPLAY}`;
    ctx.fillText('Oson tekshiruv.', W * 0.5, 405);

    ctx.fillStyle = '#475569';
    ctx.font = `600 32px ${FONT_TEXT}`;
    ctx.fillText('0.1s OMR Skaner  •  Rasch  •  Oflayn', W * 0.5, 480);

    const ctaEnter = easeOutBack(seg(u, 0.16, 0.48));
    ctx.save();
    ctx.translate(W * 0.5, H - 185);
    ctx.scale(ctaEnter, ctaEnter);
    ctx.shadowColor = 'rgba(15, 23, 42, 0.35)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = BRAND_DARK;
    roundRectPath(ctx, -370, -48, 740, 96, 48);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 34px ${FONT_DISPLAY}`;
    ctx.fillText(cleanSite, 0, 11);
    ctx.restore();

    ctx.restore();
  } else {
    ctx.fillStyle = '#E2E8F0';
    ctx.fillRect(0, 0, W, H);
    drawWidescreenStageFrame(ctx, assets?.finale, W, H, zoom, 0.58);

    const bgGrad = ctx.createLinearGradient(0, 0, W * 0.55, 0);
    bgGrad.addColorStop(0, '#F8FAFC');
    bgGrad.addColorStop(0.85, '#F1F5F9');
    bgGrad.addColorStop(1, 'rgba(241, 245, 249, 0)');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W * 0.56, H);

    const enter = easeOutCubic(seg(u, 0.04, 0.36));
    ctx.save();
    ctx.globalAlpha = enter;
    ctx.translate(lerp(-32, 0, enter), 0);

    drawTestScanLogo(ctx, 110, 210, 74, false);

    ctx.textAlign = 'left';
    ctx.fillStyle = BRAND_DARK;
    ctx.font = `900 84px ${FONT_DISPLAY}`;
    ctx.fillText('Tezkor. Aniq.', 110, 390);

    ctx.fillStyle = BRAND_BLUE;
    ctx.font = `900 84px ${FONT_DISPLAY}`;
    ctx.fillText('Oson tekshiruv.', 110, 490);

    ctx.fillStyle = '#475569';
    ctx.font = `600 36px ${FONT_TEXT}`;
    ctx.fillText('0.1s Kamera OMR  •  Rasch tahlil  •  PDF/Excel', 110, 590);

    ctx.fillStyle = BRAND_DARK;
    roundRectPath(ctx, 110, 690, 650, 96, 48);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = `800 36px ${FONT_DISPLAY}`;
    ctx.fillText(cleanSite, 110 + 325, 750);

    ctx.restore();
  }
}

function drawVoiceoverCaptionAndWave(
  ctx: CanvasRenderingContext2D,
  t: number,
  W: number,
  H: number,
  isVertical: boolean,
  script: VoiceoverSegment[],
  hasVoiceAudio: boolean
) {
  const active = script.find((s) => t >= s.time && t <= s.endTime);
  if (!active) return;

  // Live animated voice equalizer pill in top-right when voice audio is active
  if (hasVoiceAudio) {
    ctx.save();
    const wx = W - (isVertical ? 236 : 260);
    const wy = isVertical ? 82 : 78;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    roundRectPath(ctx, wx, wy, 180, 46, 23);
    ctx.fill();
    ctx.strokeStyle = 'rgba(96, 165, 250, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    for (let b = 0; b < 5; b++) {
      const bh = 8 + Math.abs(Math.sin(t * 11 + b * 1.4)) * 16;
      ctx.fillStyle = '#34D399';
      roundRectPath(ctx, wx + 18 + b * 9, wy + 23 - bh / 2, 5, bh, 2.5);
      ctx.fill();
    }

    ctx.fillStyle = '#F8FAFC';
    ctx.font = `700 18px ${FONT_TEXT}`;
    ctx.textAlign = 'left';
    ctx.fillText('DIKTOR', wx + 74, wy + 29);
    ctx.restore();
  }

  // Crisp high-contrast subtitle strip near bottom margin
  const segProg = clamp((t - active.time) / Math.max(0.25, active.endTime - active.time));
  const fade = Math.min(clamp((t - active.time) / 0.16), clamp((active.endTime - t) / 0.16));

  ctx.save();
  ctx.globalAlpha = fade;
  const maxW = isVertical ? W - 104 : W - 260;
  ctx.font = `700 ${isVertical ? 28 : 26}px ${FONT_TEXT}`;

  // Simple 2-line wrap
  const words = active.text.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const test = current ? `${current} ${w}` : w;
    if (ctx.measureText(test).width > maxW - 56 && current) {
      lines.push(current);
      current = w;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);

  const lineH = isVertical ? 36 : 34;
  const boxH = lines.length * lineH + 26;
  const boxW = Math.min(
    maxW,
    Math.max(...lines.map((l) => ctx.measureText(l).width)) + 58
  );
  const bx = W * 0.5 - boxW * 0.5;
  const by = isVertical ? H - boxH - 36 : H - boxH - 20;

  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 18;
  ctx.fillStyle = 'rgba(7, 11, 22, 0.84)';
  roundRectPath(ctx, bx, by, boxW, boxH, 20);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'center';
  lines.forEach((line, idx) => {
    const ly = by + 16 + (idx + 0.72) * lineH;
    // Highlight progress tint subtly on active spoken line
    ctx.fillStyle = segProg > idx / Math.max(1, lines.length) ? '#FFFFFF' : '#CBD5E1';
    ctx.fillText(line, W * 0.5, ly);
  });

  ctx.restore();
}

const CUT_TIMES = [4.0, 7.0, 11.6, 16.3, 20.5];
const CROSSFADE_DUR = 0.28;

export function renderRealisticPromoFrame(
  ctx: CanvasRenderingContext2D,
  tRaw: number,
  siteUrl: string,
  W: number,
  H: number,
  voiceScript: VoiceoverSegment[] = DEFAULT_VOICEOVER_SCRIPT,
  hasVoiceAudio = true
) {
  const t = clamp(tRaw, 0, REALISTIC_DURATION_S);
  const assets = getSyncAssets();
  const isVertical = H > W;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, W, H);

  let renderedViaCrossfade = false;
  for (const cut of CUT_TIMES) {
    if (t >= cut && t < cut + CROSSFADE_DUR) {
      const mix = easeInOutCubic((t - cut) / CROSSFADE_DUR);
      ctx.save();
      renderRealisticSceneBody(ctx, cut - 0.001, siteUrl, W, H, assets);
      ctx.globalAlpha = mix;
      renderRealisticSceneBody(ctx, t, siteUrl, W, H, assets);
      ctx.restore();
      renderedViaCrossfade = true;
      break;
    }
  }

  if (!renderedViaCrossfade) {
    renderRealisticSceneBody(ctx, t, siteUrl, W, H, assets);
  }

  drawVoiceoverCaptionAndWave(ctx, t, W, H, isVertical, voiceScript, hasVoiceAudio);
}

// Create reusable short white noise buffer for cinema whooshes, camera shutters, and paper rustles
function createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

function scheduleWhoosh(
  ctx: AudioContext,
  dest: AudioNode,
  noiseBuf: AudioBuffer,
  when: number,
  nodes: AudioNode[],
  gainPeak = 0.14
) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.setValueAtTime(1.8, when);
  filter.frequency.setValueAtTime(220, when);
  filter.frequency.exponentialRampToValueAtTime(2600, when + 0.18);
  filter.frequency.exponentialRampToValueAtTime(420, when + 0.36);

  const g = ctx.createGain();
  g.gain.setValueAtTime(0.001, when);
  g.gain.linearRampToValueAtTime(gainPeak, when + 0.16);
  g.gain.exponentialRampToValueAtTime(0.001, when + 0.38);

  src.connect(filter);
  filter.connect(g);
  g.connect(dest);
  src.start(when);
  src.stop(when + 0.4);
  nodes.push(src, filter, g);
}

function scheduleTone(
  ctx: AudioContext,
  dest: AudioNode,
  when: number,
  freqStart: number,
  freqEnd: number,
  dur: number,
  type: OscillatorType,
  peakGain: number,
  nodes: AudioNode[]
) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freqStart, when);
  if (freqEnd !== freqStart) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), when + dur);
  }
  g.gain.setValueAtTime(peakGain, when);
  g.gain.exponentialRampToValueAtTime(0.001, when + dur);
  osc.connect(g);
  g.connect(dest);
  osc.start(when);
  osc.stop(when + dur + 0.02);
  nodes.push(osc, g);
}

// Studio soundtrack + multi-layered Foley SFX + synchronized pre-baked Uzbek human narration!
export function scheduleRealisticPromoTrack(
  ctx: AudioContext,
  dest: AudioNode,
  startWhen: number,
  offsetSec = 0,
  totalSec = REALISTIC_DURATION_S,
  voiceClips: DecodedVoiceClip[] = []
): () => void {
  const bpm = 116;
  const beatDur = 60 / bpm;
  const stepDur = beatDur / 2;
  const totalSteps = Math.ceil((totalSec - offsetSec) / stepDur);
  const nodes: AudioNode[] = [];
  const hasVoice = voiceClips.length > 0;

  // Music bed ducks softly so the human voice sits crisp and prominent up front
  const musicBus = ctx.createGain();
  musicBus.gain.setValueAtTime(hasVoice ? 0.34 : 0.85, startWhen);
  musicBus.connect(dest);
  nodes.push(musicBus);

  const sfxBus = ctx.createGain();
  sfxBus.gain.setValueAtTime(hasVoice ? 0.72 : 1.0, startWhen);
  sfxBus.connect(dest);
  nodes.push(sfxBus);

  const voiceBus = ctx.createGain();
  voiceBus.gain.setValueAtTime(1.25, startWhen);
  voiceBus.connect(dest);
  nodes.push(voiceBus);

  // 1. Schedule Real Spoken Uzbek Human Narration Clips
  for (const clip of voiceClips) {
    const clipDur = clip.buffer.duration;
    const clipEnd = clip.time + clipDur;
    if (clipEnd <= offsetSec || clip.time >= totalSec) continue;

    const src = ctx.createBufferSource();
    src.buffer = clip.buffer;
    src.connect(voiceBus);

    if (offsetSec > clip.time) {
      const skip = offsetSec - clip.time;
      src.start(startWhen, skip, Math.max(0.01, clipDur - skip));
    } else {
      const delay = clip.time - offsetSec;
      src.start(startWhen + delay, 0, Math.min(clipDur, totalSec - clip.time));
    }
    nodes.push(src);
  }

  // 2. Schedule Rich Sound Effects synced to the 25.5s timeline
  const noiseBuf = createNoiseBuffer(ctx, 0.45);
  const scheduleAt = (absEventTime: number, fn: (when: number) => void) => {
    if (absEventTime >= offsetSec - 0.02 && absEventTime < totalSec) {
      const when = startWhen + Math.max(0, absEventTime - offsetSec);
      fn(when);
    }
  };

  // Scene transition whooshes
  [0.04, 3.95, 6.95, 11.55, 16.25, 20.45].forEach((wt) => {
    scheduleAt(wt, (w) => scheduleWhoosh(ctx, sfxBus, noiseBuf, w, nodes, 0.16));
  });

  // Scene 1 Glass metric card pop (0.1 SONIYA)
  scheduleAt(0.9, (w) => {
    scheduleTone(ctx, sfxBus, w, 880, 1320, 0.14, 'sine', 0.11, nodes);
    scheduleTone(ctx, sfxBus, w + 0.05, 1320, 1760, 0.18, 'sine', 0.08, nodes);
  });

  // Scene 2 Heavy desk thud + paper rustle
  scheduleAt(4.05, (w) => {
    scheduleTone(ctx, sfxBus, w, 95, 38, 0.25, 'sine', 0.3, nodes);
    scheduleWhoosh(ctx, sfxBus, noiseBuf, w + 0.08, nodes, 0.13);
  });

  // Scene 3 Camera Shutter Snap + Optical Laser Sweep + 10 Row Bubble Pips + Score Ding!
  scheduleAt(7.08, (w) => {
    scheduleTone(ctx, sfxBus, w, 1900, 750, 0.045, 'triangle', 0.18, nodes);
    scheduleTone(ctx, sfxBus, w + 0.055, 1400, 620, 0.04, 'triangle', 0.14, nodes);
  });

  scheduleAt(7.45, (w) => {
    scheduleTone(ctx, sfxBus, w, 340, 1280, 2.35, 'sine', 0.07, nodes);
  });

  for (let row = 0; row < 10; row++) {
    const pipTime = 7.6 + row * 0.215;
    scheduleAt(pipTime, (w) => {
      const pitch = 920 + row * 55;
      scheduleTone(ctx, sfxBus, w, pitch, pitch * 1.15, 0.06, 'sine', 0.1, nodes);
    });
  }

  scheduleAt(9.82, (w) => {
    scheduleTone(ctx, sfxBus, w, 1046.5, 1046.5, 0.18, 'sine', 0.13, nodes);
    scheduleTone(ctx, sfxBus, w + 0.1, 1567.98, 1567.98, 0.32, 'sine', 0.15, nodes);
  });

  // Scene 4 Rasch Bell Curve Harmonic Ascent
  [12.15, 12.45, 12.75, 13.05, 13.35].forEach((rt, idx) => {
    const notes = [523.25, 659.25, 783.99, 987.77, 1174.66];
    scheduleAt(rt, (w) => scheduleTone(ctx, sfxBus, w, notes[idx], notes[idx], 0.26, 'triangle', 0.085, nodes));
  });

  // Scene 5 Laser Printer Feed Mechanical Zip
  scheduleAt(16.55, (w) => {
    scheduleTone(ctx, sfxBus, w, 240, 420, 0.42, 'sawtooth', 0.04, nodes);
    scheduleWhoosh(ctx, sfxBus, noiseBuf, w + 0.22, nodes, 0.14);
  });

  // Scene 6 Studio Finale Impact + Sparkle Chord
  scheduleAt(20.52, (w) => {
    scheduleTone(ctx, sfxBus, w, 110, 40, 0.38, 'sine', 0.3, nodes);
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
      scheduleTone(ctx, sfxBus, w + 0.06 + idx * 0.045, freq, freq, 0.58, 'sine', 0.075, nodes);
    });
  });

  // 3. Modern Inspiring 116 BPM Groove Bed
  const chords = [
    [220.0, 261.63, 329.63, 392.0], // Am7
    [174.61, 220.0, 261.63, 329.63], // Fmaj7
    [130.81, 164.81, 196.0, 246.94], // Cmaj7
    [196.0, 246.94, 293.66, 392.0], // G6
  ];
  const bassNotes = [110.0, 0, 110.0, 110.0, 87.31, 0, 87.31, 98.0];

  for (let i = 0; i < totalSteps; i++) {
    const absTime = offsetSec + i * stepDur;
    if (absTime >= totalSec) break;
    const t = startWhen + i * stepDur;

    if (i % 2 === 0) {
      scheduleTone(ctx, musicBus, t, 118, 42, 0.17, 'sine', 0.24, nodes);
    }

    if (i % 2 === 1) {
      scheduleTone(ctx, musicBus, t, 4800, 4200, 0.045, 'triangle', 0.036, nodes);
    }

    const bass = bassNotes[i % bassNotes.length];
    if (bass > 0) {
      scheduleTone(ctx, musicBus, t, bass, bass, stepDur * 0.88, 'triangle', 0.095, nodes);
    }

    if (i % 8 === 0) {
      const chord = chords[Math.floor(i / 8) % chords.length];
      chord.forEach((freq) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.038, t + 0.14);
        gain.gain.exponentialRampToValueAtTime(0.001, t + stepDur * 7.8);
        osc.connect(gain);
        gain.connect(musicBus);
        osc.start(t);
        osc.stop(t + stepDur * 8);
        nodes.push(osc, gain);
      });
    }
  }

  return () => {
    nodes.forEach((n) => {
      try {
        n.disconnect();
      } catch {
        // ignore cleanup
      }
    });
  };
}
