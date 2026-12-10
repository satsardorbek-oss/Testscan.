import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Download,
  Volume2,
  VolumeX,
  Film,
  Loader2,
  CheckCircle2,
  Sparkles,
  Mic,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  DEFAULT_VOICEOVER_SCRIPT,
  REALISTIC_CHAPTERS,
  REALISTIC_DURATION_S,
  decodeVoiceoverWavClips,
  ensureBundledVoiceBuffers,
  ensureRealisticPromoAssets,
  preloadBundledVoiceBytes,
  renderRealisticPromoFrame,
  scheduleRealisticPromoTrack,
  type DecodedVoiceClip,
  type VoiceoverSegment,
} from './realisticPromoRenderer';

const VIDEO_W = 1080;
const VIDEO_H = 1920;
const TOTAL_DURATION_S = 17.0;

const APPLE_CRIMSON = '#FA243C';
const APPLE_DARK = '#0B0B0E';
const APPLE_NAVY = '#0F294A';
const FONT_DISPLAY =
  '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Outfit", "Plus Jakarta Sans", system-ui, sans-serif';
const FONT_TEXT =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Plus Jakarta Sans", system-ui, sans-serif';

const CHAPTERS = [
  { label: 'Kirish', time: 0.55 },
  { label: 'Lock Screen', time: 1.55 },
  { label: '3D Skaner', time: 3.45 },
  { label: 'Dock Zoom', time: 5.05 },
  { label: 'Boshqaruv', time: 6.45 },
  { label: 'Hamroh', time: 8.2 },
  { label: 'Titul PDF', time: 10.45 },
  { label: 'Bento Morph', time: 12.15 },
  { label: 'Rasch Tahlil', time: 13.85 },
  { label: 'Final', time: 16.2 },
] as const;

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

function easeOutQuart(t: number): number {
  const u = clamp(t);
  return 1 - Math.pow(1 - u, 4);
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

function drawTestScanMark(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string,
  innerBg: string
) {
  const half = size / 2;
  const mod = size / 7;
  ctx.fillStyle = color;
  roundRectPath(ctx, cx - half, cy - half, size, size, size * 0.18);
  ctx.fill();

  ctx.fillStyle = innerBg;
  roundRectPath(
    ctx,
    cx - half + mod,
    cy - half + mod,
    size - 2 * mod,
    size - 2 * mod,
    size * 0.09
  );
  ctx.fill();

  ctx.fillStyle = color;
  roundRectPath(ctx, cx - 1.5 * mod, cy - 1.5 * mod, 3 * mod, 3 * mod, size * 0.06);
  ctx.fill();
}

type VectorIconKind = 'tests' | 'scan' | 'titul' | 'rasch' | 'trophy' | 'export' | 'shield';

function drawVectorIcon(
  ctx: CanvasRenderingContext2D,
  kind: VectorIconKind,
  cx: number,
  cy: number,
  size: number,
  color: string
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(2, size * 0.1);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const r = size * 0.44;
  if (kind === 'tests') {
    roundRectPath(ctx, -r * 0.85, -r * 0.9, r * 1.7, r * 1.85, r * 0.25);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-r * 0.4, -r * 0.2);
    ctx.lineTo(r * 0.45, -r * 0.2);
    ctx.moveTo(-r * 0.4, r * 0.25);
    ctx.lineTo(r * 0.45, r * 0.25);
    ctx.moveTo(-r * 0.4, r * 0.65);
    ctx.lineTo(r * 0.15, r * 0.65);
    ctx.stroke();
  } else if (kind === 'scan') {
    const k = r * 0.9;
    const b = r * 0.45;
    ctx.beginPath();
    ctx.moveTo(-k, -k + b);
    ctx.lineTo(-k, -k);
    ctx.lineTo(-k + b, -k);
    ctx.moveTo(k - b, -k);
    ctx.lineTo(k, -k);
    ctx.lineTo(k, -k + b);
    ctx.moveTo(-k, k - b);
    ctx.lineTo(-k, k);
    ctx.lineTo(-k + b, k);
    ctx.moveTo(k - b, k);
    ctx.lineTo(k, k);
    ctx.lineTo(k, k - b);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-k * 0.72, 0);
    ctx.lineTo(k * 0.72, 0);
    ctx.stroke();
  } else if (kind === 'titul') {
    roundRectPath(ctx, -r * 0.78, -r * 0.95, r * 1.56, r * 1.9, r * 0.18);
    ctx.stroke();
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 2; col++) {
        ctx.beginPath();
        ctx.arc(-r * 0.3 + col * r * 0.6, -r * 0.2 + row * r * 0.55, r * 0.15, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (kind === 'rasch') {
    ctx.beginPath();
    ctx.moveTo(-r * 0.75, r * 0.75);
    ctx.lineTo(-r * 0.75, r * 0.15);
    ctx.moveTo(-r * 0.25, r * 0.75);
    ctx.lineTo(-r * 0.25, -r * 0.45);
    ctx.moveTo(r * 0.25, r * 0.75);
    ctx.lineTo(r * 0.25, -r * 0.15);
    ctx.moveTo(r * 0.75, r * 0.75);
    ctx.lineTo(r * 0.75, -r * 0.75);
    ctx.stroke();
  } else if (kind === 'trophy') {
    ctx.beginPath();
    ctx.moveTo(-r * 0.55, -r * 0.75);
    ctx.lineTo(r * 0.55, -r * 0.75);
    ctx.quadraticCurveTo(r * 0.5, r * 0.25, 0, r * 0.35);
    ctx.quadraticCurveTo(-r * 0.5, r * 0.25, -r * 0.55, -r * 0.75);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, r * 0.35);
    ctx.lineTo(0, r * 0.8);
    ctx.moveTo(-r * 0.45, r * 0.8);
    ctx.lineTo(r * 0.45, r * 0.8);
    ctx.stroke();
  } else if (kind === 'export') {
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.8);
    ctx.lineTo(0, r * 0.35);
    ctx.moveTo(-r * 0.42, -r * 0.05);
    ctx.lineTo(0, r * 0.38);
    ctx.lineTo(r * 0.42, -r * 0.05);
    ctx.moveTo(-r * 0.75, r * 0.75);
    ctx.lineTo(r * 0.75, r * 0.75);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.88);
    ctx.lineTo(r * 0.75, -r * 0.48);
    ctx.quadraticCurveTo(r * 0.72, r * 0.45, 0, r * 0.88);
    ctx.quadraticCurveTo(-r * 0.72, r * 0.45, -r * 0.75, -r * 0.48);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-r * 0.3, 0.02 * r);
    ctx.lineTo(-r * 0.06, r * 0.26);
    ctx.lineTo(r * 0.34, -r * 0.22);
    ctx.stroke();
  }
  ctx.restore();
}

function drawOmrSheetArt(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  laserPhase: number,
  darkBg = false
) {
  ctx.save();
  ctx.fillStyle = darkBg ? '#18181f' : '#ffffff';
  roundRectPath(ctx, x, y, w, h, Math.min(w, h) * 0.08);
  ctx.fill();
  ctx.strokeStyle = darkBg ? 'rgba(255,255,255,0.16)' : '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 4 corner OMR fiducials
  const m = w * 0.075;
  const f = Math.max(6, w * 0.065);
  ctx.fillStyle = darkBg ? '#f4f4f5' : '#0f172a';
  ctx.fillRect(x + m, y + m, f, f);
  ctx.fillRect(x + w - m - f, y + m, f, f);
  ctx.fillRect(x + m, y + h - m - f, f, f);
  ctx.fillRect(x + w - m - f, y + h - m - f, f, f);

  // Header bar
  ctx.fillStyle = darkBg ? '#3f3f46' : '#0F294A';
  roundRectPath(ctx, x + m * 2.2, y + m, w - m * 4.4, f, 4);
  ctx.fill();

  // OMR bubbles (5 rows x 4 options)
  const answers = [1, 3, 0, 2, 1];
  const startY = y + h * 0.28;
  const rowGap = (h * 0.58) / 5;
  const startX = x + w * 0.22;
  const colGap = (w * 0.56) / 3;
  const rad = Math.max(4, Math.min(w, h) * 0.045);

  for (let r = 0; r < 5; r++) {
    const ry = startY + r * rowGap;
    for (let c = 0; c < 4; c++) {
      const rx = startX + c * colGap;
      const isFilled = answers[r] === c;
      ctx.beginPath();
      ctx.arc(rx, ry, rad, 0, Math.PI * 2);
      if (isFilled) {
        ctx.fillStyle = r / 5 <= laserPhase ? '#22c55e' : darkBg ? '#f4f4f5' : '#0F294A';
        ctx.fill();
      } else {
        ctx.strokeStyle = darkBg ? '#52525b' : '#94a3b8';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
    }
  }

  // Sweeping glowing laser bar
  if (laserPhase >= 0 && laserPhase <= 1) {
    const ly = y + h * 0.18 + laserPhase * h * 0.68;
    const lg = ctx.createLinearGradient(x, ly - 18, x, ly + 18);
    lg.addColorStop(0, 'rgba(34, 197, 94, 0)');
    lg.addColorStop(0.5, 'rgba(34, 197, 94, 0.42)');
    lg.addColorStop(1, 'rgba(34, 197, 94, 0)');
    ctx.fillStyle = lg;
    ctx.fillRect(x + 4, ly - 18, w - 8, 36);

    ctx.strokeStyle = '#4ade80';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x + 8, ly);
    ctx.lineTo(x + w - 8, ly);
    ctx.stroke();
  }
  ctx.restore();
}

function drawAlbomniyArt(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  roundRectPath(ctx, x, y, w, h, 14);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.4)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Dashed middle cut line
  ctx.strokeStyle = '#94a3b8';
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(x + w / 2, y + 8);
  ctx.lineTo(x + w / 2, y + h - 8);
  ctx.stroke();
  ctx.setLineDash([]);

  drawOmrSheetArt(ctx, x + 8, y + 8, w / 2 - 14, h - 16, -1, false);
  drawOmrSheetArt(ctx, x + w / 2 + 6, y + 8, w / 2 - 14, h - 16, -1, false);
  ctx.restore();
}

function drawRaschCurveArt(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.save();
  // Grid lines
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1.5;
  for (let i = 1; i <= 3; i++) {
    const gy = y + (h * i) / 4;
    ctx.beginPath();
    ctx.moveTo(x, gy);
    ctx.lineTo(x + w, gy);
    ctx.stroke();
  }
  // Smooth S-curve
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.beginPath();
  for (let i = 0; i <= 24; i++) {
    const u = i / 24;
    const px = x + u * w;
    const sig = 1 / (1 + Math.exp(-(u * 8 - 4)));
    const py = y + h - sig * h * 0.85 - h * 0.08;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();

  // Data nodes
  [0.25, 0.5, 0.78].forEach((u) => {
    const px = x + u * w;
    const sig = 1 / (1 + Math.exp(-(u * 8 - 4)));
    const py = y + h - sig * h * 0.85 - h * 0.08;
    ctx.fillStyle = '#4ade80';
    ctx.beginPath();
    ctx.arc(px, py, 6, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
}

type ArtworkVariant = 'scanner' | 'milliy' | 'albomniy' | 'rasch' | 'export' | 'offline';

function drawVisualFeatureCard(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  rotRad: number,
  skewX: number,
  skewY: number,
  scaleX: number,
  scaleY: number,
  c1: string,
  c2: string,
  title: string,
  subtitle: string,
  art: ArtworkVariant,
  localT: number,
  shadowDepth = 1
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotRad);
  ctx.transform(scaleX, skewY, skewX, scaleY, 0, 0);

  // Soft 3D drop shadow
  ctx.save();
  ctx.shadowColor = `rgba(10, 10, 20, ${0.26 * shadowDepth})`;
  ctx.shadowBlur = 46 * shadowDepth;
  ctx.shadowOffsetX = -14 * shadowDepth;
  ctx.shadowOffsetY = 28 * shadowDepth;
  const g = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
  g.addColorStop(0, c1);
  g.addColorStop(1, c2);
  ctx.fillStyle = g;
  roundRectPath(ctx, -w / 2, -h / 2, w, h, Math.min(w, h) * 0.13);
  ctx.fill();
  ctx.restore();

  // Clip card interior
  ctx.save();
  roundRectPath(ctx, -w / 2, -h / 2, w, h, Math.min(w, h) * 0.13);
  ctx.clip();

  // Diagonal glossy glass highlight
  const sheen = ctx.createLinearGradient(-w / 2, -h / 2, w * 0.4, h * 0.25);
  sheen.addColorStop(0, 'rgba(255,255,255,0.28)');
  sheen.addColorStop(0.5, 'rgba(255,255,255,0.06)');
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(-w / 2, -h / 2, w, h);

  // Custom art per card type
  const pad = w * 0.08;
  if (art === 'scanner') {
    drawOmrSheetArt(
      ctx,
      w * 0.06,
      -h * 0.38,
      w * 0.36,
      h * 0.56,
      (localT * 1.4) % 1,
      false
    );
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    roundRectPath(ctx, -w / 2 + pad, -h / 2 + pad, 60, 60, 16);
    ctx.fill();
    drawVectorIcon(ctx, 'scan', -w / 2 + pad + 30, -h / 2 + pad + 30, 34, '#ffffff');
  } else if (art === 'milliy') {
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    roundRectPath(ctx, -w / 2 + pad, -h / 2 + pad, w - pad * 2, h * 0.42, 16);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${Math.round(h * 0.19)}px ${FONT_DISPLAY}`;
    ctx.textAlign = 'left';
    ctx.fillText('1–35 A–D · 36–45 Ochiq', -w / 2 + pad + 18, -h * 0.16);
  } else if (art === 'albomniy') {
    drawAlbomniyArt(ctx, w * 0.02, -h * 0.38, w * 0.4, h * 0.46);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    roundRectPath(ctx, -w / 2 + pad, -h / 2 + pad, 60, 60, 16);
    ctx.fill();
    drawVectorIcon(ctx, 'titul', -w / 2 + pad + 30, -h / 2 + pad + 30, 34, '#ffffff');
  } else if (art === 'rasch') {
    drawRaschCurveArt(ctx, w * 0.04, -h * 0.38, w * 0.38, h * 0.44);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    roundRectPath(ctx, -w / 2 + pad, -h / 2 + pad, 60, 60, 16);
    ctx.fill();
    drawVectorIcon(ctx, 'rasch', -w / 2 + pad + 30, -h / 2 + pad + 30, 34, '#ffffff');
  } else if (art === 'export') {
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    roundRectPath(ctx, -w / 2 + pad, -h / 2 + pad, 60, 60, 16);
    ctx.fill();
    drawVectorIcon(ctx, 'export', -w / 2 + pad + 30, -h / 2 + pad + 30, 34, '#ffffff');
    ctx.fillStyle = 'rgba(255,255,255,0.2)';
    roundRectPath(ctx, w * 0.08, -h * 0.34, w * 0.32, 46, 12);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 22px ${FONT_TEXT}`;
    ctx.textAlign = 'center';
    ctx.fillText('PDF · XLS', w * 0.24, -h * 0.34 + 31);
  } else {
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    roundRectPath(ctx, -w / 2 + pad, -h / 2 + pad, 60, 60, 16);
    ctx.fill();
    drawVectorIcon(ctx, 'shield', -w / 2 + pad + 30, -h / 2 + pad + 30, 34, '#ffffff');
  }

  // Title + subtitle at bottom
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${Math.round(Math.min(36, w * 0.072))}px ${FONT_DISPLAY}`;
  ctx.fillText(title, -w / 2 + pad, h / 2 - pad - 34);

  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.font = `600 ${Math.round(Math.min(23, w * 0.046))}px ${FONT_TEXT}`;
  ctx.fillText(subtitle, -w / 2 + pad, h / 2 - pad);

  ctx.restore();

  // Specular rim border
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 2;
  roundRectPath(ctx, -w / 2, -h / 2, w, h, Math.min(w, h) * 0.13);
  ctx.stroke();

  ctx.restore();
}

type PhoneScreenMode = 'lock' | 'home' | 'dashboard' | 'companion' | 'titul' | 'bento' | 'rasch';

function drawIPhone3D(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  rotRad: number,
  skewX: number,
  skewY: number,
  mode: PhoneScreenMode,
  darkMode: boolean,
  localT: number,
  options?: {
    hideCardIdx?: boolean;
    bentoRevealProgress?: number;
    popOutTitul?: number;
    shadowAlpha?: number;
  }
) {
  const phoneW = 684;
  const phoneH = 1404;
  const bezel = 22;
  const outerR = 108;
  const innerR = 88;
  const shadowAlpha = options?.shadowAlpha ?? 0.34;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotRad);
  ctx.transform(scale, skewY * scale, skewX * scale, scale, 0, 0);

  // Ambient + contact drop shadows
  ctx.save();
  ctx.shadowColor = `rgba(0, 0, 0, ${shadowAlpha})`;
  ctx.shadowBlur = 72;
  ctx.shadowOffsetX = -16;
  ctx.shadowOffsetY = 36;
  ctx.fillStyle = '#09090b';
  roundRectPath(ctx, -phoneW / 2, -phoneH / 2, phoneW, phoneH, outerR);
  ctx.fill();
  ctx.restore();

  // Side hardware buttons (left volume & action, right power)
  ctx.fillStyle = '#3f3f46';
  roundRectPath(ctx, -phoneW / 2 - 5, -390, 5, 62, 2.5);
  ctx.fill();
  roundRectPath(ctx, -phoneW / 2 - 5, -300, 5, 96, 2.5);
  ctx.fill();
  roundRectPath(ctx, -phoneW / 2 - 5, -184, 5, 96, 2.5);
  ctx.fill();
  roundRectPath(ctx, phoneW / 2, -280, 5, 148, 2.5);
  ctx.fill();

  // Titanium metallic outer rim
  const rimGrad = ctx.createLinearGradient(-phoneW / 2, -phoneH / 2, phoneW / 2, phoneH / 2);
  rimGrad.addColorStop(0, '#71717a');
  rimGrad.addColorStop(0.25, '#27272a');
  rimGrad.addColorStop(0.65, '#52525b');
  rimGrad.addColorStop(1, '#18181b');
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = 7;
  roundRectPath(ctx, -phoneW / 2, -phoneH / 2, phoneW, phoneH, outerR);
  ctx.stroke();

  // Inner OLED black bezel
  ctx.fillStyle = '#050507';
  roundRectPath(ctx, -phoneW / 2 + 4, -phoneH / 2 + 4, phoneW - 8, phoneH - 8, outerR - 3);
  ctx.fill();

  const sx = -phoneW / 2 + bezel;
  const sy = -phoneH / 2 + bezel;
  const sw = phoneW - bezel * 2;
  const sh = phoneH - bezel * 2;

  ctx.save();
  roundRectPath(ctx, sx, sy, sw, sh, innerR);
  ctx.clip();

  if (mode === 'lock') {
    // Rich crimson-amber aurora lockscreen wallpaper matching Apple Music 00:01
    const base = ctx.createLinearGradient(sx, sy, sx + sw, sy + sh);
    base.addColorStop(0, '#3b0a18');
    base.addColorStop(0.42, '#7f1d1d');
    base.addColorStop(0.75, '#1e1b4b');
    base.addColorStop(1, '#09090b');
    ctx.fillStyle = base;
    ctx.fillRect(sx, sy, sw, sh);

    const glow1 = ctx.createRadialGradient(sx + sw * 0.35, sy + sh * 0.25, 20, sx + sw * 0.35, sy + sh * 0.25, 420);
    glow1.addColorStop(0, 'rgba(251, 113, 133, 0.55)');
    glow1.addColorStop(1, 'rgba(251, 113, 133, 0)');
    ctx.fillStyle = glow1;
    ctx.fillRect(sx, sy, sw, sh);

    const glow2 = ctx.createRadialGradient(sx + sw * 0.8, sy + sh * 0.6, 10, sx + sw * 0.8, sy + sh * 0.6, 360);
    glow2.addColorStop(0, 'rgba(249, 115, 22, 0.36)');
    glow2.addColorStop(1, 'rgba(249, 115, 22, 0)');
    ctx.fillStyle = glow2;
    ctx.fillRect(sx, sy, sw, sh);

    // Date & Clock
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = `600 28px ${FONT_TEXT}`;
    ctx.fillText('Dushanba, 8-Dekabr', sx + sw * 0.5, sy + 132);

    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.font = `700 144px ${FONT_DISPLAY}`;
    ctx.fillText('9:41', sx + sw * 0.5, sy + 272);

    // Lock notification card
    const notifSlide = (1 - easeOutBack(seg(localT, 0.08, 0.55))) * 48;
    const ny = sy + 520 + notifSlide;
    ctx.fillStyle = 'rgba(28, 28, 34, 0.78)';
    roundRectPath(ctx, sx + 26, ny, sw - 52, 168, 36);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    drawTestScanMark(ctx, sx + 88, ny + 84, 72, APPLE_CRIMSON, '#ffffff');
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 26px ${FONT_DISPLAY}`;
    ctx.fillText('TestScan · Yangi natija', sx + 148, ny + 70);
    ctx.fillStyle = '#e4e4e7';
    ctx.font = `500 22px ${FONT_TEXT}`;
    ctx.fillText('11-A sinf · 32 ta varaq tekshirildi ✓', sx + 148, ny + 108);
    ctx.fillStyle = '#a1a1aa';
    ctx.font = `500 19px ${FONT_TEXT}`;
    ctx.fillText('Milliy 45 · O‘rtacha 51 / 55 ball', sx + 148, ny + 138);

    // Circular lockscreen widgets
    const wy = ny + 216;
    [
      { label: '99.4%', sub: 'Aniqlik', pct: 0.99 },
      { label: '0.1s', sub: 'Tezlik', pct: 0.88 },
    ].forEach((wg, i) => {
      const wx = sx + 150 + i * 160;
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.beginPath();
      ctx.arc(wx, wy, 52, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = i === 0 ? '#4ade80' : '#fb7185';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(wx, wy, 44, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * wg.pct);
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 21px ${FONT_DISPLAY}`;
      ctx.fillText(wg.label, wx, wy + 7);
    });

    // Bottom flashlight & camera circles
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.beginPath();
    ctx.arc(sx + 88, sy + sh - 92, 34, 0, Math.PI * 2);
    ctx.arc(sx + sw - 88, sy + sh - 92, 34, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = darkMode ? '#09090d' : '#ffffff';
    ctx.fillRect(sx, sy, sw, sh);

    // Status bar
    ctx.fillStyle = darkMode ? '#f4f4f5' : '#0f172a';
    ctx.font = `700 24px ${FONT_TEXT}`;
    ctx.textAlign = 'left';
    ctx.fillText('9:41', sx + 52, sy + 52);

    // 5G & battery icons
    ctx.fillStyle = darkMode ? '#f4f4f5' : '#0f172a';
    for (let b = 0; b < 4; b++) {
      roundRectPath(ctx, sx + sw - 154 + b * 8, sy + 45 - b * 3, 5, 8 + b * 3, 2);
      ctx.fill();
    }
    roundRectPath(ctx, sx + sw - 102, sy + 33, 44, 21, 6);
    ctx.fill();

    if (mode === 'home') {
      ctx.fillStyle = '#0f172a';
      ctx.font = `700 54px ${FONT_DISPLAY}`;
      ctx.fillText('TestScan', sx + 38, sy + 148);

      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.arc(sx + sw - 64, sy + 130, 28, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = APPLE_NAVY;
      ctx.font = `700 20px ${FONT_DISPLAY}`;
      ctx.textAlign = 'center';
      ctx.fillText('TS', sx + sw - 64, sy + 137);
      ctx.textAlign = 'left';

      // Subtle slot placeholder under floating 3D hero card
      const slotGrad = ctx.createLinearGradient(sx + 38, sy + 190, sx + sw - 38, sy + 560);
      slotGrad.addColorStop(0, '#f1f5f9');
      slotGrad.addColorStop(1, '#e2e8f0');
      ctx.fillStyle = slotGrad;
      roundRectPath(ctx, sx + 38, sy + 190, sw - 76, 360, 32);
      ctx.fill();

      ctx.fillStyle = '#0f172a';
      ctx.font = `700 32px ${FONT_DISPLAY}`;
      ctx.fillText('So‘nggi testlar ›', sx + 38, sy + 626);

      const rows = [
        { t: 'Milliy Sertifikat 45', s: 'Matematika · 11-A sinf', p: '96%', c: '#0F294A' },
        { t: 'DTM Blok Test 30', s: 'Fizika · 34 o‘quvchi', p: '89%', c: APPLE_CRIMSON },
        { t: 'Ona tili va adabiyot', s: '50 savol · Rasch 1PL', p: '94%', c: '#059669' },
        { t: 'Ingliz tili Grammar', s: '100 savol · Oflayn', p: '87%', c: '#2563eb' },
      ];
      rows.forEach((r, i) => {
        const ry = sy + 668 + i * 122;
        drawOmrSheetArt(ctx, sx + 38, ry, 84, 88, -1, false);
        ctx.fillStyle = r.c;
        roundRectPath(ctx, sx + 38, ry, 24, 24, 8);
        ctx.fill();

        ctx.fillStyle = '#0f172a';
        ctx.font = `700 26px ${FONT_DISPLAY}`;
        ctx.fillText(r.t, sx + 142, ry + 34);
        ctx.fillStyle = '#64748b';
        ctx.font = `500 21px ${FONT_TEXT}`;
        ctx.fillText(r.s, sx + 142, ry + 68);

        ctx.textAlign = 'right';
        ctx.fillStyle = '#059669';
        ctx.font = `700 25px ${FONT_DISPLAY}`;
        ctx.fillText(r.p, sx + sw - 40, ry + 52);
        ctx.textAlign = 'left';

        ctx.strokeStyle = '#f1f5f9';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx + 142, ry + 104);
        ctx.lineTo(sx + sw - 38, ry + 104);
        ctx.stroke();
      });
    } else if (mode === 'dashboard') {
      ctx.fillStyle = '#0f172a';
      ctx.font = `700 52px ${FONT_DISPLAY}`;
      ctx.fillText('Boshqaruv', sx + 38, sy + 148);

      ctx.fillStyle = '#0f172a';
      ctx.font = `700 29px ${FONT_DISPLAY}`;
      ctx.fillText('Asosiy vositalar', sx + 38, sy + 206);

      // Left big crimson scanner card with real OMR + laser
      const g1 = ctx.createLinearGradient(sx + 38, sy + 236, sx + 360, sy + 640);
      g1.addColorStop(0, APPLE_CRIMSON);
      g1.addColorStop(1, '#9f1239');
      ctx.fillStyle = g1;
      roundRectPath(ctx, sx + 38, sy + 236, 326, 420, 30);
      ctx.fill();
      drawOmrSheetArt(ctx, sx + 74, sy + 272, 254, 232, (localT * 1.3) % 1, false);
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 28px ${FONT_DISPLAY}`;
      ctx.fillText('Kamera OMR', sx + 64, sy + 566);
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.font = `500 21px ${FONT_TEXT}`;
      ctx.fillText('0.1 soniyada natija', sx + 64, sy + 602);

      // Right dark navy Milliy 45 card
      const g2 = ctx.createLinearGradient(sx + 384, sy + 236, sx + sw - 38, sy + 640);
      g2.addColorStop(0, APPLE_NAVY);
      g2.addColorStop(1, '#09090b');
      ctx.fillStyle = g2;
      roundRectPath(ctx, sx + 384, sy + 236, 224, 420, 30);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      roundRectPath(ctx, sx + 408, sy + 266, 176, 190, 20);
      ctx.fill();
      ctx.fillStyle = '#4ade80';
      ctx.font = `700 58px ${FONT_DISPLAY}`;
      ctx.fillText('45', sx + 428, sy + 356);
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 26px ${FONT_DISPLAY}`;
      ctx.fillText('Milliy', sx + 408, sy + 566);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.font = `500 21px ${FONT_TEXT}`;
      ctx.fillText('Sertifikat', sx + 408, sy + 602);

      ctx.fillStyle = '#0f172a';
      ctx.font = `700 30px ${FONT_DISPLAY}`;
      ctx.fillText('Oxirgi sinflar ›', sx + 38, sy + 728);

      [
        { n: '11-A · Matematika', v: '32 o‘quvchi · 94%', c: '#0F294A' },
        { n: '10-B · Biologiya', v: '28 o‘quvchi · 88%', c: '#059669' },
        { n: '9-V · Ingliz tili', v: '30 o‘quvchi · 91%', c: APPLE_CRIMSON },
      ].forEach((cls, idx) => {
        const cyRow = sy + 768 + idx * 124;
        ctx.fillStyle = cls.c;
        roundRectPath(ctx, sx + 38, cyRow, 94, 94, 22);
        ctx.fill();
        drawVectorIcon(ctx, idx === 0 ? 'trophy' : idx === 1 ? 'rasch' : 'tests', sx + 85, cyRow + 47, 42, '#ffffff');
        ctx.fillStyle = '#0f172a';
        ctx.font = `700 26px ${FONT_DISPLAY}`;
        ctx.fillText(cls.n, sx + 154, cyRow + 40);
        ctx.fillStyle = '#64748b';
        ctx.font = `500 21px ${FONT_TEXT}`;
        ctx.fillText(cls.v, sx + 154, cyRow + 74);
      });
    } else if (mode === 'companion') {
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 50px ${FONT_DISPLAY}`;
      ctx.fillText('TestScan Pro', sx + 38, sy + 148);

      const cards = [
        { t: 'Kamera OMR', s: '99.4% aniqlik', c1: APPLE_CRIMSON, c2: '#881337', art: 'scanner' as const },
        { t: 'Milliy 45', s: '1–35 + 36–45', c1: '#1d4ed8', c2: '#0f172a', art: 'milliy' as const },
        { t: 'Albomniy 2x', s: 'Qog‘oz tejamkor', c1: '#059669', c2: '#064e3b', art: 'albomniy' as const },
        { t: 'Rasch 1PL', s: 'Ilmiy baholash', c1: '#7c3aed', c2: '#3b0764', art: 'rasch' as const },
      ];
      cards.forEach((c, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const gx = sx + 38 + col * 290;
        const gy = sy + 200 + row * 316;
        const g = ctx.createLinearGradient(gx, gy, gx + 270, gy + 292);
        g.addColorStop(0, c.c1);
        g.addColorStop(1, c.c2);
        ctx.fillStyle = g;
        roundRectPath(ctx, gx, gy, 270, 292, 28);
        ctx.fill();

        if (c.art === 'scanner') {
          drawOmrSheetArt(ctx, gx + 48, gy + 26, 174, 152, (localT * 1.5) % 1, false);
        } else if (c.art === 'albomniy') {
          drawAlbomniyArt(ctx, gx + 30, gy + 36, 210, 128);
        } else if (c.art === 'rasch') {
          drawRaschCurveArt(ctx, gx + 28, gy + 38, 214, 122);
        } else {
          ctx.fillStyle = 'rgba(255,255,255,0.16)';
          roundRectPath(ctx, gx + 24, gy + 30, 222, 130, 18);
          ctx.fill();
          ctx.fillStyle = '#4ade80';
          ctx.font = `700 54px ${FONT_DISPLAY}`;
          ctx.fillText('55 ball', gx + 42, gy + 114);
        }

        ctx.fillStyle = '#ffffff';
        ctx.font = `700 28px ${FONT_DISPLAY}`;
        ctx.fillText(c.t, gx + 22, gy + 224);
        ctx.fillStyle = 'rgba(255,255,255,0.82)';
        ctx.font = `500 20px ${FONT_TEXT}`;
        ctx.fillText(c.s, gx + 22, gy + 258);
      });

      ctx.fillStyle = '#f4f4f5';
      ctx.font = `700 29px ${FONT_DISPLAY}`;
      ctx.fillText('So‘nggi natijalar ›', sx + 38, sy + 884);
      [
        ['11-A · Aliyeva Madina', '54 / 55 ball'],
        ['10-B · Karimov Sardor', '29 / 30 to‘g‘ri'],
      ].forEach((rw, i) => {
        const ry = sy + 920 + i * 112;
        ctx.fillStyle = '#18181f';
        roundRectPath(ctx, sx + 38, ry, sw - 76, 92, 22);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = `600 24px ${FONT_TEXT}`;
        ctx.fillText(rw[0], sx + 64, ry + 54);
        ctx.textAlign = 'right';
        ctx.fillStyle = '#4ade80';
        ctx.font = `700 24px ${FONT_DISPLAY}`;
        ctx.fillText(rw[1], sx + sw - 64, ry + 54);
        ctx.textAlign = 'left';
      });
    } else if (mode === 'titul') {
      ctx.fillStyle = '#0f172a';
      ctx.font = `700 50px ${FONT_DISPLAY}`;
      ctx.fillText('Titul va Tizim', sx + 38, sy + 148);

      const menu: Array<{ lbl: string; icon: VectorIconKind }> = [
        { lbl: 'Kamera OMR', icon: 'scan' },
        { lbl: 'Titul A4 PDF', icon: 'titul' },
        { lbl: 'Rasch Tahlil', icon: 'rasch' },
        { lbl: 'Sinflar ro‘yxati', icon: 'trophy' },
        { lbl: 'Excel Eksport', icon: 'export' },
      ];
      menu.forEach((m, i) => {
        const my = sy + 206 + i * 84;
        drawVectorIcon(ctx, m.icon, sx + 56, my + 26, 30, APPLE_CRIMSON);
        ctx.fillStyle = '#0f172a';
        ctx.font = `600 28px ${FONT_TEXT}`;
        ctx.fillText(m.lbl, sx + 98, my + 35);
        ctx.strokeStyle = '#f1f5f9';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx + 40, my + 68);
        ctx.lineTo(sx + sw - 40, my + 68);
        ctx.stroke();
      });

      ctx.fillStyle = '#0f172a';
      ctx.font = `700 30px ${FONT_DISPLAY}`;
      ctx.fillText('Tayyor shablonlar', sx + 38, sy + 676);

      if ((options?.popOutTitul ?? 0) < 0.15) {
        drawOmrSheetArt(ctx, sx + 38, sy + 712, 272, 344, -1, false);
      }
      drawAlbomniyArt(ctx, sx + 332, sy + 712, 272, 210);
      ctx.fillStyle = '#0F294A';
      roundRectPath(ctx, sx + 332, sy + 942, 272, 114, 20);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 24px ${FONT_DISPLAY}`;
      ctx.fillText('2× Albomniy A4', sx + 354, sy + 995);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = `500 19px ${FONT_TEXT}`;
      ctx.fillText('1 betga 2 ta titul', sx + 354, sy + 1028);
    } else if (mode === 'bento') {
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 48px ${FONT_DISPLAY}`;
      ctx.fillText('Imkoniyatlar', sx + 38, sy + 148);

      const reveal = options?.bentoRevealProgress ?? 1;
      const grid = [
        { t: 'Tezkor Skaner', s: '0.1 soniyada', c1: APPLE_CRIMSON, c2: '#9f1239', art: 'scanner' as const },
        { t: '150 Savolgacha', s: 'DTM / Olimpiada', c1: APPLE_NAVY, c2: '#1e3a8a', art: 'milliy' as const },
        { t: 'Albomniy 2x', s: 'Qog‘oz tejamkor', c1: '#059669', c2: '#064e3b', art: 'albomniy' as const },
        { t: 'Rasch 1PL', s: 'Ilmiy shkala', c1: '#7c3aed', c2: '#4c1d95', art: 'rasch' as const },
        { t: 'PDF / Excel', s: 'Tayyor hisobot', c1: '#d97706', c2: '#92400e', art: 'export' as const },
        { t: 'Oflayn Rejim', s: 'Internetsiz ham', c1: '#334155', c2: '#0f172a', art: 'offline' as const },
      ];
      grid.forEach((gItem, idx) => {
        if (reveal < 0.99) return; // Rendered during morph transition outside clip!
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const gx = sx + 38 + col * 290;
        const gy = sy + 196 + row * 256;
        drawVisualFeatureCard(
          ctx,
          gx + 135,
          gy + 116,
          270,
          232,
          0,
          0,
          0,
          1,
          1,
          gItem.c1,
          gItem.c2,
          gItem.t,
          gItem.s,
          gItem.art,
          localT,
          0.35
        );
      });
    } else if (mode === 'rasch') {
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 48px ${FONT_DISPLAY}`;
      ctx.fillText('Tahlil va Reyting', sx + 38, sy + 148);

      // Top 2 Hero Metric Cards
      const c1g = ctx.createLinearGradient(sx + 38, sy + 190, sx + 306, sy + 430);
      c1g.addColorStop(0, APPLE_CRIMSON);
      c1g.addColorStop(1, '#9f1239');
      ctx.fillStyle = c1g;
      roundRectPath(ctx, sx + 38, sy + 190, 268, 240, 28);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.font = `600 22px ${FONT_TEXT}`;
      ctx.fillText('O‘rtacha natija', sx + 60, sy + 238);
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 62px ${FONT_DISPLAY}`;
      ctx.fillText('94.2%', sx + 60, sy + 328);
      ctx.fillStyle = '#bbf7d0';
      ctx.font = `600 20px ${FONT_TEXT}`;
      ctx.fillText('↑ +12% o‘sish', sx + 60, sy + 394);

      const c2g = ctx.createLinearGradient(sx + 332, sy + 190, sx + sw - 38, sy + 430);
      c2g.addColorStop(0, '#2563eb');
      c2g.addColorStop(1, '#0F294A');
      ctx.fillStyle = c2g;
      roundRectPath(ctx, sx + 332, sy + 190, 268, 240, 28);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.font = `600 22px ${FONT_TEXT}`;
      ctx.fillText('Rasch 1PL Ball', sx + 354, sy + 238);
      drawRaschCurveArt(ctx, sx + 354, sy + 266, 224, 134);

      // Animated Daily Top / Item heatmap bars
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 30px ${FONT_DISPLAY}`;
      ctx.fillText('Savollar qiyinlik grafigi', sx + 38, sy + 498);

      const bars = [0.92, 0.78, 0.96, 0.62, 0.89, 0.54, 0.94, 0.85];
      const barGrow = easeOutCubic(seg(localT, 0.05, 0.65));
      bars.forEach((b, i) => {
        const bx = sx + 44 + i * 71;
        const bh = b * 230 * barGrow;
        const bg = ctx.createLinearGradient(bx, sy + 768 - bh, bx, sy + 768);
        bg.addColorStop(0, b > 0.7 ? '#4ade80' : '#fbbf24');
        bg.addColorStop(1, b > 0.7 ? '#16a34a' : '#d97706');
        ctx.fillStyle = bg;
        roundRectPath(ctx, bx, sy + 768 - bh, 46, Math.max(12, bh), 14);
        ctx.fill();
      });

      // Top Student Leaderboard
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 28px ${FONT_DISPLAY}`;
      ctx.fillText('Sinf yetakchilari', sx + 38, sy + 840);
      [
        ['1. Aliyeva Madina', '74.8 B · 98%'],
        ['2. Karimov Sardor', '71.2 B · 95%'],
      ].forEach((st, idx) => {
        const syRow = sy + 868 + idx * 88;
        ctx.fillStyle = '#18181f';
        roundRectPath(ctx, sx + 38, syRow, sw - 76, 72, 18);
        ctx.fill();
        ctx.fillStyle = '#f4f4f5';
        ctx.font = `600 23px ${FONT_TEXT}`;
        ctx.fillText(st[0], sx + 60, syRow + 44);
        ctx.textAlign = 'right';
        ctx.fillStyle = '#4ade80';
        ctx.font = `700 23px ${FONT_DISPLAY}`;
        ctx.fillText(st[1], sx + sw - 60, syRow + 44);
        ctx.textAlign = 'left';
      });
    }

    // Bottom frosted iOS Floating Tab Dock (distinct icons!)
    const dockW = sw - 72;
    const dockH = 92;
    const dockX = sx + 36;
    const dockY = sy + sh - 128;
    ctx.fillStyle = darkMode ? 'rgba(28, 28, 34, 0.92)' : 'rgba(241, 245, 249, 0.94)';
    roundRectPath(ctx, dockX, dockY, dockW, dockH, 46);
    ctx.fill();
    ctx.strokeStyle = darkMode ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.08)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const tabs: Array<{ lbl: string; icon: VectorIconKind }> = [
      { lbl: 'Testlar', icon: 'tests' },
      { lbl: 'Skaner', icon: 'scan' },
      { lbl: 'Titul', icon: 'titul' },
      { lbl: 'Tahlil', icon: 'rasch' },
    ];
    const activeTabIdx =
      mode === 'titul' ? 2 : mode === 'rasch' ? 3 : mode === 'dashboard' ? 1 : 0;
    tabs.forEach((tb, idx) => {
      const tx = dockX + 74 + idx * 140;
      const active = idx === activeTabIdx;
      const col = active ? APPLE_CRIMSON : darkMode ? '#a1a1aa' : '#475569';
      if (active) {
        ctx.fillStyle = darkMode ? 'rgba(250, 36, 60, 0.16)' : 'rgba(250, 36, 60, 0.11)';
        roundRectPath(ctx, tx - 56, dockY + 10, 112, dockH - 20, 36);
        ctx.fill();
      }
      drawVectorIcon(ctx, tb.icon, tx, dockY + 34, 28, col);
      ctx.font = `700 18px ${FONT_TEXT}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = col;
      ctx.fillText(tb.lbl, tx, dockY + 74);
    });
    ctx.textAlign = 'left';
  }

  // Screen glass diagonal catchlight
  const glassSheen = ctx.createLinearGradient(sx, sy, sx + sw * 0.7, sy + sh * 0.55);
  glassSheen.addColorStop(0, 'rgba(255,255,255,0.09)');
  glassSheen.addColorStop(0.45, 'rgba(255,255,255,0.015)');
  glassSheen.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glassSheen;
  ctx.fillRect(sx, sy, sw, sh);

  // Dynamic Island pill with recessed lens glint
  ctx.fillStyle = '#050507';
  roundRectPath(ctx, -96, sy + 20, 192, 52, 26);
  ctx.fill();
  ctx.fillStyle = '#18181b';
  ctx.beginPath();
  ctx.arc(54, sy + 46, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#38bdf8';
  ctx.beginPath();
  ctx.arc(56, sy + 44, 4, 0, Math.PI * 2);
  ctx.fill();

  // Home indicator bar
  ctx.fillStyle = darkMode || mode === 'lock' ? 'rgba(255,255,255,0.48)' : 'rgba(15,23,42,0.34)';
  roundRectPath(ctx, -110, sy + sh - 22, 220, 8, 4);
  ctx.fill();

  ctx.restore(); // inner screen clip
  ctx.restore(); // 3D transform
}

export function renderPromoVideoFrame(
  ctx: CanvasRenderingContext2D,
  t: number,
  siteUrl: string
) {
  const cleanUrl = siteUrl.trim() || 'testscan-91uh.onrender.com';

  // Cut 1 (0.00 - 0.95s): Minimal Dark "Bu" -> "TestScan"
  if (t < 0.95) {
    ctx.fillStyle = APPLE_DARK;
    ctx.fillRect(0, 0, VIDEO_W, VIDEO_H);

    const isSecond = t >= 0.46;
    const p = isSecond ? seg(t, 0.46, 0.78) : seg(t, 0.0, 0.28);
    const scale = lerp(0.86, 1.0, easeOutBack(p));

    ctx.save();
    ctx.translate(VIDEO_W / 2, VIDEO_H / 2);
    ctx.scale(scale, scale);

    if (!isSecond) {
      ctx.fillStyle = APPLE_CRIMSON;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 108px ${FONT_DISPLAY}`;
      ctx.fillText('Bu', 0, 0);
    } else {
      drawTestScanMark(ctx, -238, 0, 92, APPLE_CRIMSON, '#ffffff');
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `700 104px ${FONT_DISPLAY}`;
      ctx.fillText('TestScan', -164, 4);
    }
    ctx.restore();
    return;
  }

  // Cut 2 (0.95 - 2.75s): Vivid Crimson Lock Screen Peek (00:01 in reference)
  if (t < 2.75) {
    ctx.fillStyle = APPLE_CRIMSON;
    ctx.fillRect(0, 0, VIDEO_W, VIDEO_H);

    const enterP = seg(t, 0.95, 1.85);
    const pullP = seg(t, 2.15, 2.75);
    const x = lerp(VIDEO_W * 1.18, VIDEO_W * 0.72, easeOutQuart(enterP));
    const finalX = lerp(x, VIDEO_W * 0.5, easeInOutCubic(pullP));
    const scale = lerp(1.52, 1.04, easeInOutCubic(pullP));
    const rot = lerp(-0.04, 0, easeInOutCubic(pullP));

    drawIPhone3D(ctx, finalX, VIDEO_H * 0.55, scale, rot, 0, 0, 'lock', true, enterP);
    return;
  }

  // Cut 3 (2.75 - 4.55s): White Home + True 3D Perspective Pop-Out Hero Card (00:02)
  if (t < 4.55) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, VIDEO_W, VIDEO_H);

    const p = seg(t, 2.75, 4.55);
    const phoneScale = lerp(0.96, 1.03, easeOutCubic(p));
    drawIPhone3D(ctx, VIDEO_W / 2, VIDEO_H / 2, phoneScale, 0, 0, 0, 'home', false, p);

    const cardP = easeOutBack(seg(t, 2.86, 3.65));
    const drift = easeOutCubic(p);
    drawVisualFeatureCard(
      ctx,
      lerp(VIDEO_W * 0.48, VIDEO_W * 0.45, drift),
      lerp(VIDEO_H * 0.4, VIDEO_H * 0.36, drift),
      650,
      360,
      lerp(-0.14, -0.07, drift),
      -0.06,
      0.03,
      lerp(0.65, 1.08, cardP),
      lerp(0.65, 1.08, cardP),
      APPLE_NAVY,
      APPLE_CRIMSON,
      'Tezkor OMR Skaner',
      '1 soniyada 150 savol · 99.4% aniq',
      'scanner',
      p,
      1.25
    );
    return;
  }

  // Cut 4 (4.55 - 5.85s): Macro 3.1x Frosted Glass Tab Dock Zoom (00:03)
  if (t < 5.85) {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, VIDEO_W, VIDEO_H);

    const p = seg(t, 4.55, 5.85);
    const panX = lerp(VIDEO_W * 0.42, -VIDEO_W * 0.36, easeInOutCubic(p));

    ctx.save();
    ctx.translate(VIDEO_W / 2 + panX, VIDEO_H * 0.5);
    ctx.scale(3.15, 3.15);

    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.16)';
    ctx.shadowBlur = 34;
    ctx.shadowOffsetY = 16;
    ctx.fillStyle = 'rgba(232, 236, 242, 0.96)';
    roundRectPath(ctx, -370, -82, 740, 164, 82);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 3;
    roundRectPath(ctx, -370, -82, 740, 164, 82);
    ctx.stroke();

    const tabs: Array<{ lbl: string; icon: VectorIconKind; active: boolean }> = [
      { lbl: 'Testlar', icon: 'tests', active: p < 0.42 },
      { lbl: 'Skaner', icon: 'scan', active: p >= 0.42 },
      { lbl: 'Titul', icon: 'titul', active: false },
      { lbl: 'Tahlil', icon: 'rasch', active: false },
    ];
    tabs.forEach((tb, idx) => {
      const ix = -255 + idx * 170;
      if (tb.active) {
        ctx.fillStyle = 'rgba(250, 36, 60, 0.12)';
        roundRectPath(ctx, ix - 74, -64, 148, 128, 64);
        ctx.fill();
      }
      const col = tb.active ? APPLE_CRIMSON : '#1e293b';
      drawVectorIcon(ctx, tb.icon, ix, -16, 46, col);
      ctx.font = `700 26px ${FONT_TEXT}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = col;
      ctx.fillText(tb.lbl, ix, 48);
    });
    ctx.restore();
    return;
  }

  // Cut 5 (5.85 - 7.45s): Sweeping 3D Angled iPhone on Crisp White (00:04 in reference!)
  if (t < 7.45) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, VIDEO_W, VIDEO_H);

    const p = seg(t, 5.85, 7.45);
    const e = easeOutQuart(p);
    drawIPhone3D(
      ctx,
      lerp(VIDEO_W * 0.64, VIDEO_W * 0.5, e),
      lerp(VIDEO_H * 0.96, VIDEO_H * 0.56, e),
      lerp(1.24, 1.1, e),
      lerp(-0.14, -0.06, e),
      0.04,
      -0.02,
      'dashboard',
      false,
      p
    );
    return;
  }

  // Cut 6 (7.45 - 9.20s): Crimson Kinetic Headline "Aqlli test / hamrohingiz" + Dark Phone (00:05)
  if (t < 9.2) {
    ctx.fillStyle = APPLE_CRIMSON;
    ctx.fillRect(0, 0, VIDEO_W, VIDEO_H);

    const p = seg(t, 7.45, 9.2);
    const txtSlide = easeOutQuart(seg(t, 7.45, 8.2));
    const txtY = lerp(240, 198, txtSlide);

    ctx.save();
    ctx.globalAlpha = clamp(txtSlide * 1.4);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.font = `700 112px ${FONT_DISPLAY}`;
    ctx.fillText('Aqlli test', 68, txtY);
    ctx.fillText('hamrohingiz', 68, txtY + 124);
    ctx.restore();

    const phoneY = lerp(VIDEO_H * 1.02, VIDEO_H * 0.72, easeOutQuart(seg(t, 7.5, 8.75)));
    drawIPhone3D(ctx, VIDEO_W * 0.5, phoneY, 1.15, 0, 0, 0, 'companion', true, p);
    return;
  }

  // Cut 7 (9.20 - 11.20s): 3D Diagonal Floating Menu Pills -> Titul Screen -> 3D Sheet Popout (00:06-00:08)
  if (t < 11.2) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, VIDEO_W, VIDEO_H);

    if (t < 10.0) {
      const p = seg(t, 9.2, 10.0);
      const slide = lerp(140, -160, easeInOutCubic(p));
      const pills: Array<{ lbl: string; icon: VectorIconKind }> = [
        { lbl: 'Kamera OMR', icon: 'scan' },
        { lbl: 'Titul A4 PDF', icon: 'titul' },
        { lbl: 'Rasch Tahlil', icon: 'rasch' },
      ];
      pills.forEach((pill, idx) => {
        ctx.save();
        ctx.translate(
          VIDEO_W * 0.52 + slide * (idx === 1 ? 1.25 : 0.9),
          VIDEO_H * 0.34 + idx * 185
        );
        ctx.rotate(-0.17);
        ctx.transform(1.56, 0.04, -0.08, 1.56, 0, 0);

        ctx.shadowColor = 'rgba(15, 23, 42, 0.16)';
        ctx.shadowBlur = 34;
        ctx.shadowOffsetX = -16;
        ctx.shadowOffsetY = 26;
        ctx.fillStyle = '#ffffff';
        roundRectPath(ctx, -220, -46, 440, 92, 24);
        ctx.fill();

        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = 'rgba(15,23,42,0.06)';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        drawVectorIcon(ctx, pill.icon, -164, 0, 34, APPLE_CRIMSON);

        ctx.fillStyle = '#0f172a';
        ctx.font = `700 32px ${FONT_DISPLAY}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(pill.lbl, -118, 2);
        ctx.restore();
      });
    } else {
      const p = seg(t, 10.0, 11.2);
      const pop = easeOutBack(seg(t, 10.32, 10.95));
      drawIPhone3D(ctx, VIDEO_W / 2, VIDEO_H / 2, lerp(1.06, 0.97, p), 0, 0, 0, 'titul', false, p, {
        popOutTitul: pop,
      });

      if (pop > 0.02) {
        const cx = lerp(VIDEO_W * 0.36, VIDEO_W * 0.34, pop);
        const cy = lerp(VIDEO_H * 0.65, VIDEO_H * 0.52, pop);
        const s = lerp(0.88, 1.48, pop);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(lerp(0, -0.05, pop));
        ctx.scale(s, s);
        ctx.shadowColor = 'rgba(15, 23, 42, 0.32)';
        ctx.shadowBlur = 44;
        ctx.shadowOffsetY = 24;
        drawOmrSheetArt(ctx, -136, -172, 272, 344, (p * 1.4) % 1, false);
        ctx.restore();
      }
    }
    return;
  }

  // Cut 8 (11.20 - 13.10s): Fanned 3D Bento Cards -> Smooth Continuous Morph Into Rising Dark Phone (00:08-00:10)
  if (t < 13.1) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, VIDEO_W, VIDEO_H);

    const morphP = easeInOutCubic(seg(t, 12.05, 12.92));
    const phoneScale = lerp(0.86, 1.0, morphP);
    const phoneY = lerp(VIDEO_H * 1.38, VIDEO_H * 0.5, morphP);

    if (morphP > 0.02) {
      drawIPhone3D(ctx, VIDEO_W / 2, phoneY, phoneScale, 0, 0, 0, 'bento', true, seg(t, 11.2, 13.1), {
        bentoRevealProgress: morphP,
      });
    }

    if (morphP < 0.99) {
      const cards = [
        { t: 'Tezkor Skaner', s: '0.1 soniyada', c1: APPLE_CRIMSON, c2: '#9f1239', art: 'scanner' as const, fx: 0.72, fy: 0.24, fr: -0.22 },
        { t: '150 Savolgacha', s: 'DTM / Olimpiada', c1: APPLE_NAVY, c2: '#1e3a8a', art: 'milliy' as const, fx: 0.28, fy: 0.36, fr: 0.16 },
        { t: 'Albomniy 2x', s: 'Qog‘oz tejamkor', c1: '#059669', c2: '#064e3b', art: 'albomniy' as const, fx: 0.74, fy: 0.48, fr: -0.17 },
        { t: 'Rasch 1PL', s: 'Ilmiy shkala', c1: '#7c3aed', c2: '#4c1d95', art: 'rasch' as const, fx: 0.32, fy: 0.6, fr: 0.19 },
        { t: 'PDF / Excel', s: 'Tayyor hisobot', c1: '#d97706', c2: '#92400e', art: 'export' as const, fx: 0.7, fy: 0.72, fr: -0.15 },
        { t: 'Oflayn Rejim', s: 'Internetsiz ham', c1: '#334155', c2: '#0f172a', art: 'offline' as const, fx: 0.35, fy: 0.83, fr: 0.14 },
      ];

      const phoneLeft = VIDEO_W / 2 - 342 * phoneScale + 22 * phoneScale;
      const phoneTop = phoneY - 702 * phoneScale + 22 * phoneScale;

      cards.forEach((c, idx) => {
        const entry = easeOutCubic(seg(t, 11.2 + idx * 0.06, 11.75 + idx * 0.06));
        const fanX = lerp(VIDEO_W * (idx % 2 === 0 ? 1.25 : -0.25), VIDEO_W * c.fx, entry);
        const fanY = lerp(VIDEO_H * c.fy + 90, VIDEO_H * c.fy, entry);

        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const slotX = phoneLeft + (38 + col * 290 + 135) * phoneScale;
        const slotY = phoneTop + (196 + row * 256 + 116) * phoneScale;

        const curX = lerp(fanX, slotX, morphP);
        const curY = lerp(fanY, slotY, morphP);
        const curW = lerp(450, 270 * phoneScale, morphP);
        const curH = lerp(250, 232 * phoneScale, morphP);
        const curRot = lerp(c.fr, 0, morphP);
        const curSkewX = lerp(idx % 2 === 0 ? -0.06 : 0.06, 0, morphP);

        drawVisualFeatureCard(
          ctx,
          curX,
          curY,
          curW,
          curH,
          curRot,
          curSkewX,
          0,
          1,
          1,
          c.c1,
          c.c2,
          c.t,
          c.s,
          c.art,
          seg(t, 11.2, 13.1),
          1 - morphP * 0.65
        );
      });
    }
    return;
  }

  // Cut 9 (13.10 - 14.95s): Crimson "Har bir ustoz / uchun mos" + Rasch & Reyting (00:10-00:12)
  if (t < 14.95) {
    ctx.fillStyle = APPLE_CRIMSON;
    ctx.fillRect(0, 0, VIDEO_W, VIDEO_H);

    const p = seg(t, 13.1, 14.95);
    const txtY = lerp(230, 192, easeOutQuart(seg(t, 13.1, 13.8)));
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.font = `700 108px ${FONT_DISPLAY}`;
    ctx.fillText('Har bir ustoz', 68, txtY);
    ctx.fillText('uchun mos', 68, txtY + 120);

    drawIPhone3D(
      ctx,
      VIDEO_W * 0.5,
      lerp(VIDEO_H * 0.94, VIDEO_H * 0.72, easeOutQuart(seg(t, 13.1, 14.2))),
      1.15,
      0,
      0,
      0,
      'rasch',
      true,
      p
    );
    return;
  }

  // Cut 10 (14.95 - 15.70s): Crisp Apple White Brand Snap (00:13-00:14)
  if (t < 15.7) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, VIDEO_W, VIDEO_H);

    const p = seg(t, 14.95, 15.32);
    const s = lerp(0.84, 1.0, easeOutBack(p));
    ctx.save();
    ctx.translate(VIDEO_W / 2, VIDEO_H / 2);
    ctx.scale(s, s);
    drawTestScanMark(ctx, -238, 0, 96, '#09090b', '#ffffff');
    ctx.fillStyle = '#09090b';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `700 104px ${FONT_DISPLAY}`;
    ctx.fillText('TestScan', -158, 6);
    ctx.restore();
    return;
  }

  // Cut 11 (15.70 - 17.00s): Pitch Black URL Finale (00:15-00:17)
  ctx.fillStyle = APPLE_DARK;
  ctx.fillRect(0, 0, VIDEO_W, VIDEO_H);

  const p = seg(t, 15.7, 16.25);
  ctx.save();
  ctx.globalAlpha = easeOutCubic(p);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Mirror reference subtle red prefix/suffix + glowing crisp white center
  ctx.font = `700 46px ${FONT_DISPLAY}`;
  const dotIdx = cleanUrl.indexOf('.');
  if (dotIdx > 0) {
    const stem = cleanUrl.slice(0, dotIdx);
    const rest = cleanUrl.slice(dotIdx);
    const prefix = 'https://';
    const fullW = ctx.measureText(prefix + stem + rest).width;
    let curX = VIDEO_W / 2 - fullW / 2;
    ctx.textAlign = 'left';

    ctx.fillStyle = '#991b1b';
    ctx.fillText(prefix, curX, VIDEO_H / 2 - 14);
    curX += ctx.measureText(prefix).width;

    ctx.fillStyle = '#ffffff';
    ctx.fillText(stem, curX, VIDEO_H / 2 - 14);
    curX += ctx.measureText(stem).width;

    ctx.fillStyle = '#dc2626';
    ctx.fillText(rest, curX, VIDEO_H / 2 - 14);
  } else {
    ctx.fillStyle = '#ffffff';
    ctx.fillText(cleanUrl, VIDEO_W / 2, VIDEO_H / 2 - 14);
  }

  ctx.textAlign = 'center';
  ctx.font = `600 28px ${FONT_TEXT}`;
  ctx.fillStyle = APPLE_CRIMSON;
  ctx.fillText('Tezkor · Aniq · Oflayn OMR Tizimi', VIDEO_W / 2, VIDEO_H / 2 + 54);
  ctx.restore();
}

/**
 * Schedules a punchy 118-BPM modern hip-hop / synth groove + subtle scene risers.
 */
function scheduleGrooveTrack(
  ctx: AudioContext,
  dest: AudioNode,
  startTimeSec: number,
  fromOffsetSec: number,
  durationSec: number
): () => void {
  const bpm = 118;
  const stepDur = 60 / bpm / 4;
  const nodes: AudioNode[] = [];

  const totalSteps = Math.floor(durationSec / stepDur);
  const startStep = Math.floor(fromOffsetSec / stepDur);

  const bassNotes = [55, 55, 65.41, 73.42];
  const chordSets = [
    [220, 261.63, 329.63],
    [196, 246.94, 293.66],
    [174.61, 220, 261.63],
    [196, 246.94, 329.63],
  ];

  // Subtle transition whooshes on major scene cuts
  const cuts = [0.95, 2.75, 4.55, 5.85, 7.45, 9.2, 11.2, 13.1, 14.95];
  cuts.forEach((cSec) => {
    if (cSec < fromOffsetSec) return;
    const t = startTimeSec + (cSec - fromOffsetSec);
    const bufSize = Math.floor(ctx.sampleRate * 0.16);
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      const env = Math.sin((i / bufSize) * Math.PI);
      ch[i] = (Math.random() * 2 - 1) * env;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(500, Math.max(0, t - 0.1));
    bp.frequency.exponentialRampToValueAtTime(2400, t + 0.06);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.12, Math.max(0, t - 0.1));
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    src.connect(bp);
    bp.connect(g);
    g.connect(dest);
    src.start(Math.max(ctx.currentTime, t - 0.1));
    nodes.push(src, bp, g);
  });

  for (let step = startStep; step <= totalSteps; step++) {
    const t = startTimeSec + (step * stepDur - fromOffsetSec);
    if (t < startTimeSec - 0.01) continue;
    const beatInBar = step % 16;

    // Punchy Kick
    if (beatInBar === 0 || beatInBar === 3 || beatInBar === 6 || beatInBar === 10) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(155, t);
      osc.frequency.exponentialRampToValueAtTime(42, t + 0.11);
      gain.gain.setValueAtTime(0.48, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.21);
      nodes.push(osc, gain);
    }

    // Tight Clap on 4 and 12
    if (beatInBar === 4 || beatInBar === 12) {
      const bufSize = Math.floor(ctx.sampleRate * 0.09);
      const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufSize * 0.24));
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buf;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1900;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.3, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
      noise.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      noise.start(t);
      nodes.push(noise, filter, gain);
    }

    // Crisp Hi-hat
    if (step % 2 === 0) {
      const bufSize = Math.floor(ctx.sampleRate * 0.032);
      const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufSize * 0.22));
      }
      const hat = ctx.createBufferSource();
      hat.buffer = buf;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 6800;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(beatInBar % 4 === 2 ? 0.11 : 0.06, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.032);
      hat.connect(hp);
      hp.connect(gain);
      gain.connect(dest);
      hat.start(t);
      nodes.push(hat, hp, gain);
    }

    // Sub bass
    if (beatInBar === 0 || beatInBar === 8) {
      const barIdx = Math.floor(step / 16) % bassNotes.length;
      const sub = ctx.createOscillator();
      const gain = ctx.createGain();
      sub.type = 'triangle';
      sub.frequency.setValueAtTime(bassNotes[barIdx], t);
      gain.gain.setValueAtTime(0.24, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + stepDur * 4);
      sub.connect(gain);
      gain.connect(dest);
      sub.start(t);
      sub.stop(t + stepDur * 4.1);
      nodes.push(sub, gain);
    }

    // Electric pluck chords
    if (beatInBar === 0 || beatInBar === 6 || beatInBar === 12) {
      const barIdx = Math.floor(step / 16) % chordSets.length;
      chordSets[barIdx].forEach((freq) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.055, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
        osc.connect(gain);
        gain.connect(dest);
        osc.start(t);
        osc.stop(t + 0.26);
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

export function AdminPromoVideoStudio() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rangeRef = useRef<HTMLInputElement | null>(null);
  const timeLabelRef = useRef<HTMLSpanElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const stopAudioRef = useRef<(() => void) | null>(null);

  const [promoStyle, setPromoStyle] = useState<'realistic' | 'apple'>('realistic');
  const [aspectRatio, setAspectRatio] = useState<'9:16' | '16:9'>('9:16');
  const [siteUrl, setSiteUrl] = useState('testscan-91uh.onrender.com');
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportDoneNotice, setExportDoneNotice] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const [voiceScript, setVoiceScript] = useState<VoiceoverSegment[]>(() =>
    DEFAULT_VOICEOVER_SCRIPT.map((s) => ({ ...s }))
  );
  const [voiceName, setVoiceName] = useState<'Puck' | 'Kore' | 'Fenrir' | 'Charon' | 'Zephyr'>('Puck');
  const [rawVoiceClips, setRawVoiceClips] = useState<
    Array<{ id: string; time: number; text: string; wavBase64: string }>
  >([]);
  const [generatingVoice, setGeneratingVoice] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [showScriptEditor, setShowScriptEditor] = useState(false);

  const effectiveAspect: '9:16' | '16:9' = promoStyle === 'apple' ? '9:16' : aspectRatio;
  const videoW = effectiveAspect === '16:9' ? 1920 : VIDEO_W;
  const videoH = effectiveAspect === '16:9' ? 1080 : VIDEO_H;
  const totalDuration = promoStyle === 'realistic' ? REALISTIC_DURATION_S : TOTAL_DURATION_S;
  const activeChapters = promoStyle === 'realistic' ? REALISTIC_CHAPTERS : CHAPTERS;

  const playTimeRef = useRef(0.4); // Start on sunlit teacher hero opening frame
  const lastFrameMsRef = useRef<number | null>(null);
  const audioEpochRef = useRef(0);

  useEffect(() => {
    void ensureRealisticPromoAssets();
    void preloadBundledVoiceBytes();
  }, []);

  const renderFrame = useCallback(
    (ctx: CanvasRenderingContext2D, t: number) => {
      if (promoStyle === 'realistic') {
        renderRealisticPromoFrame(
          ctx,
          t,
          siteUrl,
          videoW,
          videoH,
          voiceScript,
          true
        );
      } else {
        renderPromoVideoFrame(ctx, t, siteUrl);
      }
    },
    [promoStyle, siteUrl, videoH, videoW, voiceScript]
  );

  const scheduleAudio = useCallback(
    (
      audioCtx: AudioContext,
      dest: AudioNode,
      when: number,
      offsetSec: number,
      decodedVoice: DecodedVoiceClip[] = []
    ) => {
      if (promoStyle === 'realistic') {
        return scheduleRealisticPromoTrack(
          audioCtx,
          dest,
          when,
          offsetSec,
          totalDuration,
          decodedVoice
        );
      }
      return scheduleGrooveTrack(audioCtx, dest, when, offsetSec, totalDuration);
    },
    [promoStyle, totalDuration]
  );

  const syncScrubberDom = useCallback((t: number) => {
    if (rangeRef.current) {
      rangeRef.current.value = String(t);
    }
    if (timeLabelRef.current) {
      timeLabelRef.current.textContent = `${t.toFixed(1)}s`;
    }
  }, []);

  const stopLiveAudio = useCallback(() => {
    audioEpochRef.current += 1;
    if (stopAudioRef.current) {
      stopAudioRef.current();
      stopAudioRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  }, []);

  const startLiveAudioFrom = useCallback(
    (
      offsetSec: number,
      forceUnmute = false,
      overrideClips?: Array<{ id: string; time: number; text: string; wavBase64: string }>
    ) => {
      stopLiveAudio();
      if (muted && !forceUnmute) return;
      const epoch = audioEpochRef.current;
      const activeClips = overrideClips ?? rawVoiceClips;

      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }

        if (promoStyle === 'realistic') {
          const voicePromise =
            activeClips.length > 0
              ? decodeVoiceoverWavClips(ctx, activeClips)
              : ensureBundledVoiceBuffers(ctx);
          void voicePromise.then((decoded) => {
            if (audioEpochRef.current !== epoch || audioCtxRef.current !== ctx) return;
            stopAudioRef.current = scheduleAudio(
              ctx,
              ctx.destination,
              ctx.currentTime + 0.03,
              offsetSec,
              decoded
            );
          });
        } else {
          stopAudioRef.current = scheduleAudio(
            ctx,
            ctx.destination,
            ctx.currentTime + 0.03,
            offsetSec,
            []
          );
        }
      } catch {
        // ignore audio restriction
      }
    },
    [muted, promoStyle, rawVoiceClips, scheduleAudio, stopLiveAudio]
  );

  // Smooth 60fps Canvas Loop (zero React state re-renders per frame!)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const tick = (nowMs: number) => {
      if (lastFrameMsRef.current === null) {
        lastFrameMsRef.current = nowMs;
      }
      const dt = (nowMs - lastFrameMsRef.current) / 1000;
      lastFrameMsRef.current = nowMs;

      if (playing && !exporting) {
        playTimeRef.current += Math.min(0.05, Math.max(0, dt));
        if (playTimeRef.current >= totalDuration) {
          playTimeRef.current = 0;
          if (!muted) {
            startLiveAudioFrom(0);
          }
        }
        syncScrubberDom(playTimeRef.current);
      }

      renderFrame(ctx, playTimeRef.current);
      rafRef.current = requestAnimationFrame(tick);
    };

    renderFrame(ctx, playTimeRef.current);
    syncScrubberDom(playTimeRef.current);
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      lastFrameMsRef.current = null;
    };
  }, [exporting, muted, playing, renderFrame, startLiveAudioFrom, syncScrubberDom, totalDuration]);

  useEffect(() => {
    return () => {
      stopLiveAudio();
    };
  }, [stopLiveAudio]);

  const handleTogglePlay = () => {
    const next = !playing;
    setPlaying(next);
    if (next) {
      if (muted) {
        setMuted(false);
        startLiveAudioFrom(playTimeRef.current, true);
      } else {
        startLiveAudioFrom(playTimeRef.current, true);
      }
    } else {
      stopLiveAudio();
    }
  };

  const handleRestart = () => {
    playTimeRef.current = 0;
    syncScrubberDom(0);
    setPlaying(true);
    setMuted(false);
    startLiveAudioFrom(0, true);
  };

  const handleJumpToTime = (sec: number) => {
    playTimeRef.current = sec;
    syncScrubberDom(sec);
    if (playing && !muted) {
      startLiveAudioFrom(sec);
    }
  };

  const handleToggleMute = () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    if (nextMuted) {
      stopLiveAudio();
    } else {
      if (!playing) setPlaying(true);
      startLiveAudioFrom(playTimeRef.current, true);
    }
  };

  const handleSelectStyle = (nextStyle: 'realistic' | 'apple') => {
    if (exporting || nextStyle === promoStyle) return;
    const startOffset = nextStyle === 'realistic' ? 0.4 : 1.25;
    playTimeRef.current = startOffset;
    syncScrubberDom(startOffset);
    setPromoStyle(nextStyle);
    setExportDoneNotice(null);
    setExportError(null);
    if (playing && !muted) {
      stopLiveAudio();
      const epoch = audioEpochRef.current;
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          if (ctx.state === 'suspended') {
            void ctx.resume().catch(() => {});
          }
          const nextTotal = nextStyle === 'realistic' ? REALISTIC_DURATION_S : TOTAL_DURATION_S;
          if (nextStyle === 'realistic') {
            const voicePromise =
              rawVoiceClips.length > 0
                ? decodeVoiceoverWavClips(ctx, rawVoiceClips)
                : ensureBundledVoiceBuffers(ctx);
            void voicePromise.then((decoded) => {
              if (audioEpochRef.current !== epoch || audioCtxRef.current !== ctx) return;
              stopAudioRef.current = scheduleRealisticPromoTrack(
                ctx,
                ctx.destination,
                ctx.currentTime + 0.03,
                startOffset,
                nextTotal,
                decoded
              );
            });
          } else {
            stopAudioRef.current = scheduleGrooveTrack(
              ctx,
              ctx.destination,
              ctx.currentTime + 0.03,
              startOffset,
              nextTotal
            );
          }
        }
      } catch {
        // ignore audio restriction
      }
    }
  };

  const handleGenerateVoiceover = async () => {
    if (generatingVoice || exporting) return;
    setVoiceError(null);
    setVoiceNotice(null);
    setGeneratingVoice(true);
    try {
      const resp = await fetch('/api/admin/promo-voiceover', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voiceName,
          segments: voiceScript.map((s) => ({
            id: s.id,
            time: s.time,
            text: s.text,
          })),
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        clips?: Array<{ id: string; time: number; text: string; wavBase64: string }>;
        error?: string;
      };
      if (!resp.ok || !Array.isArray(data.clips) || data.clips.length === 0) {
        throw new Error(data.error || 'Diktor ovozini yaratib bo‘lmadi.');
      }

      setRawVoiceClips(data.clips);
      setVoiceNotice(`Tayyor! ${data.clips.length} ta jonli diktor ovozi (${voiceName}) videoga biriktirildi.`);
      playTimeRef.current = 0;
      syncScrubberDom(0);
      setPlaying(true);
      setMuted(false);
      startLiveAudioFrom(0, true, data.clips);
    } catch (err) {
      setVoiceError(
        err instanceof Error ? err.message : 'Diktor ovozini yaratishda xatolik yuz berdi.'
      );
    } finally {
      setGeneratingVoice(false);
    }
  };

  const handleExportVideo = async () => {
    if (exporting) return;
    setExportError(null);
    setExportDoneNotice(null);
    stopLiveAudio();
    setPlaying(false);
    setExporting(true);
    setExportProgress(0);

    try {
      if (promoStyle === 'realistic') {
        await ensureRealisticPromoAssets();
      }
      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = videoW;
      exportCanvas.height = videoH;
      const eCtx = exportCanvas.getContext('2d');
      if (!eCtx) throw new Error('Video canvas yaratib bo‘lmadi.');

      const streamCanvas = exportCanvas as HTMLCanvasElement & {
        captureStream?: (frameRate?: number) => MediaStream;
      };
      if (typeof streamCanvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
        throw new Error('Ushbu brauzerda videoni yozib olish qo‘llab-quvvatlanmaydi.');
      }

      const canvasStream = streamCanvas.captureStream(30);
      let combinedStream: MediaStream = canvasStream;
      let recAudioCtx: AudioContext | null = null;
      let stopRecAudio: (() => void) | null = null;

      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          recAudioCtx = new AudioCtx();
          if (recAudioCtx.state === 'suspended') {
            await recAudioCtx.resume().catch(() => {});
          }
          const dest = recAudioCtx.createMediaStreamDestination();
          const decodedVoice =
            promoStyle === 'realistic'
              ? rawVoiceClips.length > 0
                ? await decodeVoiceoverWavClips(recAudioCtx, rawVoiceClips)
                : await ensureBundledVoiceBuffers(recAudioCtx)
              : [];
          stopRecAudio = scheduleAudio(
            recAudioCtx,
            dest,
            recAudioCtx.currentTime + 0.04,
            0,
            decodedVoice
          );
          combinedStream = new MediaStream([
            ...canvasStream.getVideoTracks(),
            ...dest.stream.getAudioTracks(),
          ]);
        }
      } catch {
        // fallback to video-only stream
      }

      const preferredTypes = [
        'video/mp4;codecs=avc1',
        'video/mp4',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
      ];
      const mimeType = preferredTypes.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const isMp4 = mimeType.includes('mp4');

      const recorder = mimeType
        ? new MediaRecorder(combinedStream, {
            mimeType,
            videoBitsPerSecond: 14_000_000,
          })
        : new MediaRecorder(combinedStream);

      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      const blobPromise = new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          resolve(new Blob(chunks, { type: mimeType || 'video/webm' }));
        };
      });

      recorder.start(250);
      const startMs = performance.now();

      await new Promise<void>((resolve) => {
        const step = () => {
          const elapsed = (performance.now() - startMs) / 1000;
          const clampedT = Math.min(totalDuration, elapsed);
          renderFrame(eCtx, clampedT);

          const pCtx = canvasRef.current?.getContext('2d');
          if (pCtx) renderFrame(pCtx, clampedT);

          playTimeRef.current = clampedT;
          syncScrubberDom(clampedT);
          setExportProgress(Math.round((clampedT / totalDuration) * 100));

          if (elapsed >= totalDuration) {
            resolve();
          } else {
            requestAnimationFrame(step);
          }
        };
        requestAnimationFrame(step);
      });

      recorder.stop();
      const blob = await blobPromise;
      if (stopRecAudio) stopRecAudio();
      if (recAudioCtx) recAudioCtx.close().catch(() => {});

      const ext = isMp4 ? 'mp4' : 'webm';
      const aspectTag = effectiveAspect === '16:9' ? '16x9' : '9x16';
      const fileName =
        promoStyle === 'realistic'
          ? `TestScan-Realistik-${aspectTag}.${ext}`
          : `TestScan-Promo-9x16.${ext}`;
      const fileUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = fileUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(fileUrl);

      setExportDoneNotice(`Tayyor! ${fileName} (${videoW}×${videoH}) yuklab olindi.`);
      playTimeRef.current = 0;
      syncScrubberDom(0);
      setPlaying(true);
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Videoni eksport qilishda xatolik yuz berdi.'
      );
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 flex flex-col md:flex-row gap-5 items-center md:items-start">
        {/* Crisp Live Video Canvas Preview */}
        <div
          onClick={() => {
            if (exporting) return;
            if (muted) {
              handleToggleMute();
            } else {
              handleTogglePlay();
            }
          }}
          className={`${
            effectiveAspect === '16:9'
              ? 'w-full md:w-[380px] aspect-video'
              : 'w-[260px] sm:w-[275px] aspect-[9/16]'
          } shrink-0 rounded-3xl overflow-hidden bg-black shadow-2xl border border-slate-800 relative cursor-pointer group`}
          title={muted ? 'Ovozni yoqish uchun bosing' : 'Ijro / Pauza'}
        >
          <canvas
            ref={canvasRef}
            width={videoW}
            height={videoH}
            className="w-full h-full block"
          />

          {!exporting && muted && (
            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-full bg-black/75 backdrop-blur-xs text-white text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap shadow-lg border border-white/15">
              <VolumeX
                className={`w-3.5 h-3.5 ${
                  promoStyle === 'realistic' ? 'text-[#5B82FF]' : 'text-[#FA243C]'
                }`}
              />
              <span>Ovozni yoqish</span>
            </div>
          )}

          {exporting && (
            <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center p-4 text-center text-white">
              <Loader2
                className={`w-8 h-8 animate-spin mb-2 ${
                  promoStyle === 'realistic' ? 'text-[#5B82FF]' : 'text-[#FA243C]'
                }`}
              />
              <p className="text-xs font-bold">Video yozilmoqda...</p>
              <p className="text-sm font-mono tabular-nums mt-1">{exportProgress}%</p>
            </div>
          )}
        </div>

        {/* Studio Controls */}
        <div className="flex-1 w-full space-y-4">
          <div>
            <div className="flex items-center gap-2">
              <Film
                className={`w-4 h-4 ${
                  promoStyle === 'realistic' ? 'text-[#1A4BFF]' : 'text-[#FA243C]'
                }`}
              />
              <h3 className="text-base font-bold text-slate-900">
                TestScan Promo Video (Faqat Admin uchun)
              </h3>
            </div>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              {promoStyle === 'realistic'
                ? `Real o‘qituvchi, telefon kamerasi bilan OMR skanerlash, imtihon xonasi, Rasch tahlili va Titul A4 chop etish kadrlari asosida ${effectiveAspect} (${videoW}×${videoH}) HD reklama videosi.`
                : 'Apple-uslubidagi 3D kadrlar, kamera OMR skaner, Titul A4 va Rasch tahlili bilan Reels / Shorts uchun 9:16 (1080×1920) HD reklama videosi.'}
            </p>
          </div>

          {/* Style & Format Selector */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="space-y-1">
              <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                Reklama uslubi
              </p>
              <div className="grid grid-cols-2 gap-1.5 bg-white p-1 rounded-xl border border-slate-200">
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => handleSelectStyle('realistic')}
                  className={`min-h-[34px] px-2 rounded-lg text-xs font-bold transition-colors ${
                    promoStyle === 'realistic'
                      ? 'bg-[#1A4BFF] text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Realistik Kino
                </button>
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => handleSelectStyle('apple')}
                  className={`min-h-[34px] px-2 rounded-lg text-xs font-bold transition-colors ${
                    promoStyle === 'apple'
                      ? 'bg-[#FA243C] text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Apple 3D UI
                </button>
              </div>
            </div>

            {promoStyle === 'realistic' && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                  Video formati
                </p>
                <div className="grid grid-cols-2 gap-1.5 bg-white p-1 rounded-xl border border-slate-200">
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={() => setAspectRatio('9:16')}
                    className={`min-h-[34px] px-2 rounded-lg text-xs font-bold transition-colors ${
                      aspectRatio === '9:16'
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    9:16 Reels
                  </button>
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={() => setAspectRatio('16:9')}
                    className={`min-h-[34px] px-2 rounded-lg text-xs font-bold transition-colors ${
                      aspectRatio === '16:9'
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    16:9 Keng
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Quick Scene Chapters */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1">
              <Sparkles
                className={`w-3 h-3 ${
                  promoStyle === 'realistic' ? 'text-[#1A4BFF]' : 'text-[#FA243C]'
                }`}
              />
              <span>Sahnalar bo‘yicha tez ko‘rish</span>
            </p>
            <div className="flex flex-wrap gap-1.5">
              {activeChapters.map((ch) => (
                <button
                  key={ch.label}
                  type="button"
                  disabled={exporting}
                  onClick={() => handleJumpToTime(ch.time)}
                  className={`px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 transition-colors disabled:opacity-50 ${
                    promoStyle === 'realistic'
                      ? 'hover:border-[#1A4BFF] hover:text-[#1A4BFF]'
                      : 'hover:border-[#FA243C] hover:text-[#FA243C]'
                  }`}
                >
                  {ch.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="promo-site-url"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Video oxiridagi sayt manzili
            </label>
            <input
              id="promo-site-url"
              type="text"
              value={siteUrl}
              onChange={(e) => setSiteUrl(e.target.value)}
              placeholder="testscan-91uh.onrender.com"
              className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20 focus:border-[#0F294A]"
            />
          </div>

          {promoStyle === 'realistic' && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-bold text-slate-900">
                      Tayyor jonli o‘zbekcha diktor ovozi + kino SFX ulangan
                    </p>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Erkak va ayol diktorlar gapiradi, kamera chirsillashi, lazer, Rasch ohangi, printer tovushi va musiqa avtomatik ijro etiladi — shunchaki ovozni yoqing yoki yuklab oling.
                    </p>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowScriptEditor((v) => !v)}
                className="text-[11px] font-semibold text-[#1A4BFF] hover:underline inline-flex items-center gap-1"
              >
                {showScriptEditor ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                <span>{showScriptEditor ? 'Qo‘shimcha sozlamalarni yopish' : 'Ixtiyoriy: matn va subtitrni tahrirlash'}</span>
              </button>

              {showScriptEditor && (
                <div className="space-y-2.5 pt-2 border-t border-emerald-200/70">
                  {voiceScript.map((seg, idx) => (
                    <div key={seg.id} className="space-y-0.5">
                      <label className="text-[11px] font-semibold text-slate-600 block">
                        {seg.label} ({seg.time.toFixed(1)}s)
                      </label>
                      <input
                        type="text"
                        value={seg.text}
                        maxLength={240}
                        onChange={(e) => {
                          const val = e.target.value;
                          setVoiceScript((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, text: val } : item))
                          );
                        }}
                        className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:border-[#1A4BFF]"
                      />
                    </div>
                  ))}

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <select
                      value={voiceName}
                      disabled={generatingVoice || exporting}
                      onChange={(e) =>
                        setVoiceName(e.target.value as 'Puck' | 'Kore' | 'Fenrir' | 'Charon' | 'Zephyr')
                      }
                      className="min-h-[34px] px-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800"
                      aria-label="Diktor ovozi turi"
                    >
                      <option value="Puck">Puck (Erkak, quvnoq)</option>
                      <option value="Fenrir">Fenrir (Erkak, jiddiy)</option>
                      <option value="Charon">Charon (Erkak, chuqur)</option>
                      <option value="Kore">Kore (Ayol, aniq)</option>
                      <option value="Zephyr">Zephyr (Ayol, mayin)</option>
                    </select>
                    <button
                      type="button"
                      disabled={generatingVoice || exporting}
                      onClick={handleGenerateVoiceover}
                      className="min-h-[34px] px-3 rounded-lg bg-[#1A4BFF] text-white text-xs font-bold hover:bg-[#1439CC] disabled:opacity-60 inline-flex items-center gap-1.5"
                    >
                      {generatingVoice ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Yaratilmoqda...</span>
                        </>
                      ) : (
                        <>
                          <Mic className="w-3.5 h-3.5" />
                          <span>Tahrirlangan matnni ovozlash</span>
                        </>
                      )}
                    </button>
                    {rawVoiceClips.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setRawVoiceClips([]);
                          setVoiceNotice(null);
                          setVoiceError(null);
                          if (!muted) startLiveAudioFrom(playTimeRef.current, true, []);
                        }}
                        className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        Asl tayyor ovozga qaytish
                      </button>
                    )}
                  </div>
                </div>
              )}

              {voiceNotice && (
                <p className="text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                  {voiceNotice}
                </p>
              )}
              {voiceError && (
                <p className="text-[11px] font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                  {voiceError}
                </p>
              )}
            </div>
          )}

          {/* Scrubber Bar */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
              <span ref={timeLabelRef}>0.4s</span>
              <span>{totalDuration.toFixed(1)}s</span>
            </div>
            <input
              ref={rangeRef}
              type="range"
              min={0}
              max={totalDuration}
              step={0.05}
              defaultValue={0.4}
              disabled={exporting}
              onChange={(e) => {
                handleJumpToTime(Number(e.target.value));
              }}
              className={`w-full cursor-pointer ${
                promoStyle === 'realistic' ? 'accent-[#1A4BFF]' : 'accent-[#FA243C]'
              }`}
              aria-label="Video vaqti"
            />
          </div>

          {/* Transport Controls */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={exporting}
              onClick={handleTogglePlay}
              className="min-h-[40px] px-3.5 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{playing ? 'To‘xtatish' : 'Ijro etish'}</span>
            </button>

            <button
              type="button"
              disabled={exporting}
              onClick={handleRestart}
              className="min-h-[40px] px-3 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100 inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Boshidan</span>
            </button>

            <button
              type="button"
              disabled={exporting}
              onClick={handleToggleMute}
              className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 ${
                !muted
                  ? promoStyle === 'realistic'
                    ? 'bg-[#1A4BFF]/10 border-[#1A4BFF]/40 text-[#1A4BFF]'
                    : 'bg-[#FA243C]/10 border-[#FA243C]/40 text-[#FA243C]'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
              aria-pressed={!muted}
            >
              {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              <span>{muted ? 'Ovozni yoqish' : 'Ovoz yoniq'}</span>
            </button>
          </div>

          <button
            type="button"
            disabled={exporting}
            onClick={handleExportVideo}
            className={`w-full min-h-[46px] px-4 rounded-xl text-white text-xs sm:text-sm font-bold disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2 shadow-sm ${
              promoStyle === 'realistic'
                ? 'bg-[#1A4BFF] hover:bg-[#1439CC]'
                : 'bg-[#FA243C] hover:bg-[#e11d48]'
            }`}
          >
            {exporting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Video tayyorlanmoqda ({exportProgress}%)...</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                <span>Videoni yuklab olish ({videoW}×{videoH} HD)</span>
              </>
            )}
          </button>

          {exportDoneNotice && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{exportDoneNotice}</span>
            </div>
          )}

          {exportError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
              {exportError}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
