export interface TutorialChapter {
  id: number;
  numberLabel: string;
  title: string;
  shortTip: string;
  durationSec: number;
  audioFile: string;
  caption: string;
}

export type VideoMode = 'promo' | 'guide';

export const SUBTITLE_WORD_COLORS = [
  '#38BDF8', // sky
  '#34D399', // emerald
  '#FBBF24', // amber
  '#F472B6', // pink
  '#A78BFA', // violet
  '#FDE047', // yellow
  '#FB7185', // rose
  '#2DD4BF', // teal
] as const;

export interface TimedSubtitleWord {
  text: string;
  color: string;
  startFrac: number;
  endFrac: number;
  wordIdx: number;
}

export function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

function easeOutBack(t: number): number {
  const x = clamp01(t);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function segmentProgress(p: number, start: number, end: number): number {
  if (end <= start) return 1;
  return easeOutCubic((p - start) / (end - start));
}

export function estimateWordWeight(word: string): number {
  const clean = word.replace(/[.,!?;:—–\-"'«»‘’“”()]/g, '');
  let base = Math.max(2.2, clean.length);
  if (clean.includes('.')) base += 5.5;
  if (/\d/.test(clean)) base += 3.2;
  const last = word.slice(-1);
  if ('.!?'.includes(last)) base += 5.5;
  else if ('—:'.includes(last)) base += 4.2;
  else if (',;'.includes(last)) base += 2.6;
  return base;
}

export function buildTimedSubtitlePhrases(caption: string): TimedSubtitleWord[][] {
  const rawWords = caption.trim().split(/\s+/).filter(Boolean);
  if (rawWords.length === 0) return [];

  const rawPhrases: string[][] = [];
  let current: string[] = [];
  let currentChars = 0;

  for (const w of rawWords) {
    current.push(w);
    currentChars += w.length + 1;
    const endsSentence = /[.!?]$/.test(w);
    const endsMajorClause = /[—:]$/.test(w) && current.length >= 4;
    if (
      (endsSentence && current.length >= 3) ||
      endsMajorClause ||
      current.length >= 8 ||
      currentChars >= 56
    ) {
      rawPhrases.push(current);
      current = [];
      currentChars = 0;
    }
  }
  if (current.length > 0) {
    if (current.length <= 2 && rawPhrases.length > 0) {
      rawPhrases[rawPhrases.length - 1].push(...current);
    } else {
      rawPhrases.push(current);
    }
  }

  const weights = rawWords.map(estimateWordWeight);
  const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;
  const activeSpan = 0.97;

  const phrases: TimedSubtitleWord[][] = [];
  let accWeight = 0;
  let globalIdx = 0;

  for (const words of rawPhrases) {
    const timedPhrase: TimedSubtitleWord[] = [];
    for (const wordText of words) {
      const w = weights[globalIdx] ?? 3;
      const startFrac = globalIdx === 0 ? 0 : (accWeight / totalWeight) * activeSpan;
      accWeight += w;
      const endFrac =
        globalIdx === rawWords.length - 1 ? 1 : (accWeight / totalWeight) * activeSpan;

      timedPhrase.push({
        text: wordText,
        color: SUBTITLE_WORD_COLORS[globalIdx % SUBTITLE_WORD_COLORS.length],
        startFrac,
        endFrac,
        wordIdx: globalIdx,
      });
      globalIdx += 1;
    }
    phrases.push(timedPhrase);
  }

  return phrases;
}

export function getVisibleSubtitleWords(
  phrases: TimedSubtitleWord[][],
  progress: number
): { visibleWords: TimedSubtitleWord[]; activeWordIdx: number } {
  if (phrases.length === 0) {
    return { visibleWords: [], activeWordIdx: -1 };
  }

  const p = clamp01(progress);
  let targetPhrase = phrases[0];
  for (let i = phrases.length - 1; i >= 0; i -= 1) {
    const first = phrases[i][0];
    if (first && p >= first.startFrac) {
      targetPhrase = phrases[i];
      break;
    }
  }

  const visibleWords = targetPhrase.filter((w) => p >= w.startFrac);
  if (visibleWords.length === 0 && targetPhrase[0]) {
    visibleWords.push(targetPhrase[0]);
  }
  const activeWordIdx = visibleWords[visibleWords.length - 1]?.wordIdx ?? -1;
  return { visibleWords, activeWordIdx };
}

export const PROMO_CHAPTERS: readonly TutorialChapter[] = [
  {
    id: 0,
    numberLabel: '01',
    title: 'Tanishing: TestScan · testscan.ai.studio',
    shortTip: 'Qog‘ozda soatlab tekshirishga chek — loginsiz kiring va ilova qilib o‘rnating.',
    durationSec: 32,
    audioFile: 'promo-0.mp3',
    caption:
      'O‘quv markazingizda yoki maktabda yuzlab qog‘oz testlarni bittalab tekshirishdan, kalit solishtirishdan va Rasch modelida ball hisoblay olmay soatlab vaqt yo‘qotishdan charchadingizmi? Tanishing — TestScan ilovasi! Brauzeringizdan testscan.ai.studio saytiga kiring — loginsiz darhol ishlaysiz, xohlasangiz telefoningizga alohida ilova qilib yuklab olasiz!',
  },
  {
    id: 1,
    numberLabel: '02',
    title: 'Guruhlar, 1–150 savol va Tayyor Titul PDF',
    shortTip: '5 xonali ID, 45 talik Milliy sertifikat va markaz logotipli A4 varaqasi.',
    durationSec: 28,
    audioFile: 'promo-1.mp3',
    caption:
      'Birinchi qadamda guruhlaringizga 5 xonali ID raqam biriktirasiz. Keyin oddiy 1–150 savolli yoki 45 talik Milliy sertifikat formatini tanlab kalitlarni belgilaysiz. Dastur bir soniyada tayyor A4 Titul varaqasini PDF qilib chiqaradi — ustiga o‘quv markazingiz logotipi va nomini ham qo‘shishingiz mumkin!',
  },
  {
    id: 2,
    numberLabel: '03',
    title: 'CHSB, Olimpiada (ball berish) va Ism/ID Skrinshot',
    shortTip: 'Har bir savolga alohida ball bering; o‘quvchining qo‘lyozma ID skrinshoti saqlanadi.',
    durationSec: 22,
    audioFile: 'promo-chsb.mp3',
    caption:
      'TestScan endi yanada kuchli! Oddiy test va 45 talik Milliy sertifikatdan tashqari, maktablar uchun CHSB hamda Olimpiada savollarini ham bir soniyada tekshiring — har bir savol oldiga xohlagancha alohida ball qo‘ying! Har bir skanerda o‘quvchining qo‘lda yozilgan familiyasi, ismi va ID raqami skrinshot bo‘lib, natija hamda Rasch jadvali yonida saqlanadi!',
  },
  {
    id: 3,
    numberLabel: '04',
    title: '1 soniyada oflayn skaner · 20 ta varaq BEPUL',
    shortTip: 'Internetsiz o‘qiydi, chala bo‘yalgan javobni ko‘rsatadi. 20 ta varaq bepul!',
    durationSec: 28,
    audioFile: 'promo-2.mp3',
    caption:
      'Test tugagach telefon kamerasini varaqaning 4 burchagiga to‘g‘rilaysiz. TestScan hatto internet yo‘q joyda ham 1 soniyada javoblarni va ID dan o‘quvchini avtomatik taniydi! Chala yoki ikki belgilangan savollar alohida ko‘rinadi. Mehmon sifatida 20 ta varaq skanerlash mutlaqo bepul!',
  },
  {
    id: 4,
    numberLabel: '05',
    title: 'Aqlli tekshiruv: xatolarni 1 bosishda tuzatish',
    shortTip: 'Shubhali javoblar va skrinshotni saqlashdan oldin darhol tasdiqlang.',
    durationSec: 16,
    audioFile: 'ch-5.mp3',
    caption:
      'Suratga olingandan so‘ng darhol Tekshirish oynasi ochiladi. Bu yerda o‘quvchining ismi, ID raqami va har bir savolga belgilagan javobi ko‘rinadi. Agar o‘quvchi ikkita doirachani belgilagan yoki chala bo‘yagan bo‘lsa, dastur uni alohida ko‘rsatadi va siz bir bosishda tuzatishingiz mumkin.',
  },
  {
    id: 5,
    numberLabel: '06',
    title: 'Rasmiy Rasch (Z & T = 50+10Z · 46+ C..A+)',
    shortTip: '1 ta 20 talik testni Rasch qilish bepul. Proporsional 1-blok va 2-blok ballari.',
    durationSec: 28,
    audioFile: 'promo-3.mp3',
    caption:
      'Unda haqiqiy Rasch modeli o‘rnatilgan! Bitta testdagi 20 ta varaqning barchasini Rasch bo‘yicha mutlaqo bepul tahlil qilasiz: savollar qiyinligi, 0 dan 75 gacha Milliy sertifikat ballari va A+ dan C gacha darajalar chiqadi. Tayyor natijalarni PDF yoki Excel qilib ota-onalar va Telegramga ulashing!',
  },
  {
    id: 6,
    numberLabel: '07',
    title: '5 Format Eksport & testscan.ai.studio',
    shortTip: 'PNG, JPG, PDF, Word, Excel yuklab oling — hoziroq boshlang!',
    durationSec: 25,
    audioFile: 'promo-finale.mp3',
    caption:
      'Tayyor natijalarni PDF, Word, Excel, PNG va JPG formatlarining xohlaganidan bir tugmada yuklab oling! Mehmon sifatida 20 ta varaq skanerlash va bitta 20 ta varaqli testni Rasch qilish mutlaqo bepul! Cheksiz ishlash uchun ilova ichidan Telegramga yozib promokod oling. Hoziroq testscan.ai.studio saytiga kiring va ilovani yuklab oling!',
  },
];

export const GUIDE_CHAPTERS: readonly TutorialChapter[] = [
  {
    id: 0,
    numberLabel: '01',
    title: 'Nega TestScan va ilovani o‘rnatish',
    shortTip: 'Qog‘ozda qiynalmang — kodsiz kiring va telefoningizga ilova qilib o‘rnating.',
    durationSec: 14,
    audioFile: 'ch-0.mp3',
    caption:
      'Qog‘ozda test tekshirib, Rasch qilolmay, o‘quvchilaringizning aniq darajasini aniqlashdan charchadingizmi? Unda bizning TestScan ilovamiz aynan siz uchun! Saytga kirishingiz bilan login va parolsiz darhol ishlaysiz, brauzerdan telefonga ilova qilib o‘rnatib olishingiz ham mumkin.',
  },
  {
    id: 1,
    numberLabel: '02',
    title: 'Sinf ochish va 5 xonali ID',
    shortTip: 'Guruh oching va o‘quvchilarga 5 xonali ID bering — ismlar oflayn chiqadi.',
    durationSec: 18,
    audioFile: 'ch-1.mp3',
    caption:
      'Birinchi qadam — bosh sahifadagi Sinflar bo‘limini oching. Sinf yoki guruh nomini yozib, Yangi sinf yarating. Ichiga kirib har bir o‘quvchining familiyasi, ismi va 5 xonali ID raqamini kiriting. Shu ID raqam orqali dastur oflayn holatda ham o‘quvchini avtomatik taniydi.',
  },
  {
    id: 2,
    numberLabel: '03',
    title: 'Test yaratish va kalit kiritish',
    shortTip: '1–150 savol yoki 45 talik Milliy sertifikat formatini tanlab kalit belgilang.',
    durationSec: 22,
    audioFile: 'ch-2.mp3',
    caption:
      'Ikkinchi qadam — Yangi test tugmasini bosing. Test nomini yozing, kerakli sinfni biriktiring va savollar sonini tanlang: 1 tadan 150 tagacha oddiy test yoki 45 talik Milliy sertifikat formati. So‘ng A, B, C, D doirachalariga to‘g‘ri javob kalitlarini belgilab, saqlang.',
  },
  {
    id: 3,
    numberLabel: '04',
    title: 'CHSB va Olimpiada: har savolga ball berish',
    shortTip: 'Kalit oldida ball kiriting (1.5, 2, 3 ball) — CHSB va Olimpiada avtomatik hisoblanadi.',
    durationSec: 26,
    audioFile: 'ch-chsb.mp3',
    caption:
      'Endi CHSB va Olimpiada testlarini tekshirishni ko‘ramiz! Test yaratayotganda har bir savol kaliti oldidagi ball katakchasiga xohlagan ballingizni kiriting: masalan, 1.5, 2 yoki 3 ball. Ball kiritmasangiz, dastur 1 ball qilib oladi. Skaner varaqani o‘qishi bilan CHSB va Olimpiada ballari hamda o‘quvchining qo‘lda yozilgan familiyasi, ismi va ID skrinshoti darhol saqlanadi!',
  },
  {
    id: 4,
    numberLabel: '05',
    title: 'Titul PDF va markaz logotipi',
    shortTip: 'A4 titul varaqasini PDF qilib chop eting; o‘quv markazi logotipi ham qo‘shiladi.',
    durationSec: 16,
    audioFile: 'ch-3.mp3',
    caption:
      'Test yaratilishi bilan yonida A4 formatdagi tayyor Titul varaqasi paydo bo‘ladi. Uni PDF qilib yuklab olib, istalgan printerda chop etasiz. Agar admin ruxsat bergan bo‘lsa, Sozlamalar orqali o‘quv markazingiz logotipi, nomi va telefon raqamini ham varaqaga qo‘shishingiz mumkin.',
  },
  {
    id: 5,
    numberLabel: '06',
    title: 'Kamera skaneri (20 ta bepul sinov)',
    shortTip: '4 burchakni ramkaga tuting — 1 soniyada oflayn o‘qiydi. 20 ta varaq bepul.',
    durationSec: 14,
    audioFile: 'ch-4.mp3',
    caption:
      'Uchinchi qadam — test tugagach, Skanerlash tugmasini bosing. Telefoningiz kamerasini javob varaqasining to‘rt burchagidagi qora kvadratlarga to‘g‘rilang. Dastur 1 soniyada, hatto internetsiz ham javoblarni o‘qiydi. Mehmonlarga 20 ta varaq skanerlash mutlaqo bepul!',
  },
  {
    id: 6,
    numberLabel: '07',
    title: 'Tekshirish, ism/ID skrinshot va tuzatish',
    shortTip: 'Qo‘lda yozilgan ism + ID skrinshotini va shubhali javoblarni ko‘rib tuzating.',
    durationSec: 16,
    audioFile: 'ch-5.mp3',
    caption:
      'Suratga olingandan so‘ng darhol Tekshirish oynasi ochiladi. Bu yerda o‘quvchining ismi, ID raqami va har bir savolga belgilagan javobi ko‘rinadi. Agar o‘quvchi ikkita doirachani belgilagan yoki chala bo‘yagan bo‘lsa, dastur uni alohida ko‘rsatadi va siz bir bosishda tuzatishingiz mumkin.',
  },
  {
    id: 7,
    numberLabel: '08',
    title: 'Rasmiy Rasch (Z & T = 50+10Z · 46+ C..A+)',
    shortTip: '1 ta 20 talik testni Rasch qilish bepul; bell-curve va proporsional blok ballari.',
    durationSec: 15,
    audioFile: 'ch-6.mp3',
    caption:
      'Natijalar saqlanishi bilan tahlil oynasi yangilanadi. Siz bitta testdagi 20 ta varaqning barchasini Rasch modeli bo‘yicha bepul tahlil qilishingiz mumkin: savollar qiyinligi, 0 dan 75 gacha Milliy sertifikat ballari hamda A+ dan C gacha darajalar avtomatik hisoblanadi.',
  },
  {
    id: 8,
    numberLabel: '09',
    title: 'PDF, Word, Excel, PNG, JPG va zaxira',
    shortTip: '5 ta formatdan xohlaganida yuklab oling, rasmlarni va zaxira faylni saqlang.',
    durationSec: 16,
    audioFile: 'ch-7.mp3',
    caption:
      'Tayyor natijalarni bir tugma bilan PDF, Word, Excel, PNG yoki JPG formatida yuklab olishingiz mumkin. Sozlamalar bo‘limida esa skanerlangan varaqalar rasmini telefon xotirasida saqlash va barcha testlarni zaxira fayl qilib eksport yoki tiklash imkoniyati mavjud.',
  },
  {
    id: 9,
    numberLabel: '10',
    title: 'Cheksiz ochish va yuklab olish',
    shortTip: '20 ta skanerdan keyin Telegramdan promokod oling. Hoziroq yuklab oling!',
    durationSec: 14,
    audioFile: 'ch-8.mp3',
    caption:
      '20 ta bepul skanerdan keyin cheksiz ishlash uchun ilova ichidagi Telegram havolasi orqali adminga yozing — sizga Login, Parol va 1 oylik yoki 1 yillik promokod beriladi. Eski testlaringiz yo‘qolmaydi. Bizning ilovadan foydalaning, hoziroq yuklab oling!',
  },
];

export const TUTORIAL_CHAPTERS = GUIDE_CHAPTERS;

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string,
  stroke?: string,
  lineWidth = 1.5
) {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

/* ============================================================================
 * REKLAMA STAGE RENDERER (Midnight Deep Navy #030A18 + White + Electric Sky #38BDF8)
 * Clean widescreen broadcast styling distinct from Amaliyot walkthrough
 * ==========================================================================*/

function drawCinemaStageBackdrop(ctx: CanvasRenderingContext2D, p: number, chapterIdx: number) {
  const bg = ctx.createLinearGradient(0, 0, 960, 540);
  bg.addColorStop(0, '#030A18');
  bg.addColorStop(0.55, '#0A1D3D');
  bg.addColorStop(1, '#040E22');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 960, 540);

  // Luminous sky & royal navy radial studio spotlights
  const skyOrb = ctx.createRadialGradient(
    180 + Math.sin(p * Math.PI * 2 + chapterIdx) * 40,
    130,
    10,
    220,
    140,
    380
  );
  skyOrb.addColorStop(0, 'rgba(56, 189, 248, 0.22)');
  skyOrb.addColorStop(0.55, 'rgba(56, 189, 248, 0.06)');
  skyOrb.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = skyOrb;
  ctx.fillRect(0, 0, 960, 540);

  const navyOrb = ctx.createRadialGradient(780, 410, 20, 780, 410, 400);
  navyOrb.addColorStop(0, 'rgba(37, 99, 235, 0.24)');
  navyOrb.addColorStop(0.6, 'rgba(37, 99, 235, 0.06)');
  navyOrb.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = navyOrb;
  ctx.fillRect(0, 0, 960, 540);

  // Crisp architectural light beams
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
  ctx.lineWidth = 42;
  const shift = ((p * 260) % 260) - 130;
  for (let i = -2; i < 6; i++) {
    const bx = i * 240 + shift;
    ctx.beginPath();
    ctx.moveTo(bx, 540);
    ctx.lineTo(bx + 220, 0);
    ctx.stroke();
  }
  ctx.restore();

  // Micro precision dot matrix
  ctx.fillStyle = 'rgba(186, 230, 253, 0.09)';
  for (let x = 28; x < 950; x += 36) {
    for (let y = 52; y < 510; y += 36) {
      ctx.fillRect(x, y, 1.5, 1.5);
    }
  }

  // Top & bottom hairline HUD bars
  ctx.fillStyle = 'rgba(3, 10, 24, 0.92)';
  ctx.fillRect(0, 0, 960, 38);
  ctx.fillRect(0, 512, 960, 28);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
  ctx.fillRect(0, 38, 960, 1);
  ctx.fillRect(0, 512, 960, 1);

  // Top-left brand mark
  drawCard(ctx, 24, 8, 22, 22, 6, '#FFFFFF');
  ctx.fillStyle = '#0F294A';
  ctx.font = '800 12px "Outfit", sans-serif';
  ctx.fillText('T', 31, 23);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 12.5px "Outfit", sans-serif';
  ctx.fillText('TESTSCAN', 54, 24);
  ctx.fillStyle = '#7DD3FC';
  ctx.font = '600 11px "JetBrains Mono", monospace';
  ctx.fillText(`// TAQDIMOT 0${chapterIdx + 1}`, 132, 24);

  // Top-right crisp URL badge
  drawCard(ctx, 694, 6, 242, 26, 6, 'rgba(255, 255, 255, 0.12)', '#38BDF8', 1);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 12px "JetBrains Mono", monospace';
  ctx.fillText('https://testscan.ai.studio', 710, 23);

  // Bottom progress rail
  ctx.fillStyle = '#1E3A5F';
  ctx.fillRect(24, 524, 912, 4);
  const railW = Math.round(912 * ((chapterIdx + clamp01(p)) / PROMO_CHAPTERS.length));
  const railGrad = ctx.createLinearGradient(24, 0, 936, 0);
  railGrad.addColorStop(0, '#38BDF8');
  railGrad.addColorStop(0.55, '#FFFFFF');
  railGrad.addColorStop(1, '#60A5FA');
  ctx.fillStyle = railGrad;
  ctx.fillRect(24, 524, railW, 4);
}

// Promo Cinema 0: Old Paper Chaos vs TestScan Laser Era + testscan.ai.studio
function drawPromoCinema0(ctx: CanvasRenderingContext2D, p: number) {
  if (p < 0.48) {
    const lp = p / 0.48;
    // Giant editorial hook headline
    ctx.fillStyle = '#FDE047';
    ctx.font = '700 12px "JetBrains Mono", monospace';
    ctx.fillText('QO‘LDA TEKSHIRISH DAVRI TUGADI', 48, 72);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 30px "Outfit", sans-serif';
    ctx.fillText('100 ta qog‘oz test — 4 soatmi yoki 2 daqiqa?', 48, 108);

    // Left shattered crimson card
    const leftP = segmentProgress(lp, 0.04, 0.42);
    ctx.save();
    ctx.globalAlpha = leftP;
    ctx.translate((1 - leftP) * -28, 0);
    drawCard(ctx, 48, 134, 412, 344, 18, 'rgba(42, 10, 14, 0.85)', 'rgba(244, 63, 94, 0.65)', 1.5);
    ctx.fillStyle = '#FB7185';
    ctx.font = '700 13px "JetBrains Mono", monospace';
    ctx.fillText('ESKI USUL · QO‘LDA TEKSHIRISH', 74, 168);

    const counterHrs = Math.min(4, Math.round(leftP * 4 * 10) / 10).toFixed(1);
    ctx.fillStyle = '#FFE4E6';
    ctx.font = '800 44px "Outfit", sans-serif';
    ctx.fillText(`${counterHrs} SOAT`, 74, 224);

    const oldFacts = [
      'Kalitlarni bittalab ko‘z bilan solishtirish',
      'CHSB / Olimpiada ballarini kalkulyatorda qo‘shish',
      'Rasch Z & T formulasini qo‘lda yecha olmaslik',
      'Word, Excel va PDF hisobotlarga alohida yozish',
    ];
    oldFacts.forEach((txt, i) => {
      const yy = 252 + i * 52;
      drawCard(ctx, 74, yy, 360, 42, 8, 'rgba(136, 19, 55, 0.4)', 'rgba(244, 63, 94, 0.25)', 1);
      ctx.fillStyle = '#FECDD3';
      ctx.font = '500 12.5px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`✕  ${txt}`, 88, yy + 26);
    });
    ctx.restore();

    // Glowing VS Core Divider
    const vsP = segmentProgress(lp, 0.25, 0.65);
    ctx.save();
    ctx.globalAlpha = vsP;
    drawCard(ctx, 466, 282, 36, 36, 18, '#F59E0B');
    ctx.fillStyle = '#040711';
    ctx.font = '800 13px "Outfit", sans-serif';
    ctx.fillText('VS', 474, 305);
    ctx.restore();

    // Right championship navy + white card
    const rightP = segmentProgress(lp, 0.34, 0.78);
    ctx.save();
    ctx.globalAlpha = rightP;
    ctx.translate((1 - rightP) * 28, 0);
    drawCard(ctx, 508, 134, 404, 344, 18, 'rgba(15, 41, 74, 0.96)', '#38BDF8', 2);
    ctx.fillStyle = '#7DD3FC';
    ctx.font = '700 13px "JetBrains Mono", monospace';
    ctx.fillText('TESTSCAN PRO · SUN’IY ZAKO BILAN', 534, 168);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 44px "Outfit", sans-serif';
    ctx.fillText('1 SONIYA', 534, 224);

    const proFacts = [
      'Kamera 4 burchakni ushlab oflayn skanerlaydi',
      'CHSB, Olimpiada va Milliy 45 avtomat hisob',
      'Ism-familiya + ID qo‘lyozma skrinshoti saqlanadi',
      'PNG, JPG, PDF, Word, Excel — bir soniyada tayyor',
    ];
    proFacts.forEach((txt, i) => {
      const yy = 252 + i * 52;
      drawCard(ctx, 534, yy, 352, 42, 8, 'rgba(255, 255, 255, 0.12)', 'rgba(125, 211, 252, 0.45)', 1);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '600 12.5px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`✓  ${txt}`, 548, yy + 26);
    });
    ctx.restore();
    return;
  }

  // Second half: Sleek Deep Navy & White App Reveal + testscan.ai.studio
  const lp = (p - 0.48) / 0.52;
  const reveal = easeOutBack(segmentProgress(lp, 0, 0.35));

  ctx.save();
  ctx.translate(480, 275);
  ctx.scale(0.92 + 0.08 * reveal, 0.92 + 0.08 * reveal);
  ctx.translate(-480, -275);

  // Sleek Navy & White phone showcase on left
  drawCard(ctx, 56, 72, 260, 412, 32, '#0A1D3D', '#38BDF8', 2.2);
  drawCard(ctx, 68, 86, 236, 384, 22, '#FFFFFF');
  drawCard(ctx, 68, 86, 236, 46, 0, '#0F294A');
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 15px "Outfit", sans-serif';
  ctx.fillText('TESTSCAN', 82, 115);
  drawCard(ctx, 218, 96, 74, 24, 6, '#FFFFFF');
  ctx.fillStyle = '#0F294A';
  ctx.font = '700 10px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('O‘RNATISH', 227, 112);

  drawCard(ctx, 82, 146, 208, 72, 12, '#EFF6FF', '#93C5FD', 1);
  ctx.fillStyle = '#0F294A';
  ctx.font = '700 11px "JetBrains Mono", monospace';
  ctx.fillText('LOGINSIZ · OFLAYN TAYYOR', 94, 170);
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 16px "Outfit", sans-serif';
  ctx.fillText('20 ta skaner BEPUL', 94, 198);

  const phoneItems = [
    ['Milliy sertifikat 45', 'T = 50 + 10Z'],
    ['CHSB & Olimpiada', 'Savolga alohida ball'],
    ['Knijniy Titul A4', '1 / 2 / 4 / 6 ta / sahifa'],
  ];
  phoneItems.forEach(([t, s], i) => {
    const py = 232 + i * 58;
    drawCard(ctx, 82, py, 208, 48, 10, '#F8FAFC', '#CBD5E1', 1);
    ctx.fillStyle = '#0F294A';
    ctx.font = '700 12px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(t, 94, py + 20);
    ctx.fillStyle = '#64748B';
    ctx.font = '500 11px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(s, 94, py + 38);
  });

  drawCard(ctx, 82, 414, 208, 42, 10, '#0F294A');
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 13px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('HOZIROQ BOSHLASH →', 110, 440);
  ctx.restore();

  // Right editorial callouts
  ctx.fillStyle = '#F59E0B';
  ctx.font = '700 12px "JetBrains Mono", monospace';
  ctx.fillText('BRAUZER VA TELEFON ILOVASI · PWA', 356, 98);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 32px "Outfit", sans-serif';
  ctx.fillText('testscan.ai.studio', 356, 136);
  ctx.fillStyle = '#CBD5E1';
  ctx.font = '500 15px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Kodsiz kiring. Bir bosishda telefonga o‘rnating.', 356, 166);

  const cards = [
    { num: '01', title: 'Loginsiz va parolsiz tezkor start', desc: 'Mehmon rejimida 20 ta varaq va 1 ta Rasch tahlili bepul.', at: 0.16, col: '#F59E0B' },
    { num: '02', title: 'Internetsiz (100% oflayn) kamera skaneri', desc: 'Tog‘li hudud yoki imtihon zalida internetsiz ishlaydi.', at: 0.38, col: '#10B981' },
    { num: '03', title: 'O‘qituvchi, repetitor va markazlar uchun', desc: 'Minglab varaqlarni bitta telefonda tartibli boshqaring.', at: 0.6, col: '#38BDF8' },
  ];
  cards.forEach((c, idx) => {
    const cp = segmentProgress(lp, c.at, c.at + 0.22);
    const cy = 200 + idx * 92 + (1 - cp) * 18;
    ctx.save();
    ctx.globalAlpha = cp;
    drawCard(ctx, 356, cy, 554, 76, 14, 'rgba(15, 23, 42, 0.9)', c.col, 1.4);
    drawCard(ctx, 374, cy + 18, 42, 40, 10, c.col);
    ctx.fillStyle = '#040711';
    ctx.font = '800 16px "JetBrains Mono", monospace';
    ctx.fillText(c.num, 384, cy + 44);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 16.5px "Outfit", sans-serif';
    ctx.fillText(c.title, 430, cy + 34);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '400 13px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(c.desc, 430, cy + 56);
    ctx.restore();
  });
}

// Promo Cinema 1: Blueprint Architect (5-digit ID + 1-150 / Milliy 45 + Markaz Brand A4 PDF)
function drawPromoCinema1(ctx: CanvasRenderingContext2D, p: number) {
  ctx.fillStyle = '#F59E0B';
  ctx.font = '700 12px "JetBrains Mono", monospace';
  ctx.fillText('ARXITEKTURA · 3 SONIYADA TAYYOR TIZIM', 48, 72);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 28px "Outfit", sans-serif';
  ctx.fillText('Guruh ID · 1–150 / Milliy 45 · Brendli A4 Titul', 48, 106);

  const p1 = segmentProgress(p, 0.04, 0.34);
  const p2 = segmentProgress(p, 0.3, 0.62);
  const p3 = segmentProgress(p, 0.56, 0.88);

  // Pillar 1: Neon Emerald Roster
  ctx.save();
  ctx.globalAlpha = p1;
  ctx.translate(0, (1 - p1) * 24);
  drawCard(ctx, 48, 134, 274, 348, 16, 'rgba(15, 23, 42, 0.92)', '#10B981', 1.5);
  ctx.fillStyle = '#10B981';
  ctx.font = '700 11.5px "JetBrains Mono", monospace';
  ctx.fillText('01 // SINFLAR VA 5 XONALI ID', 68, 166);
  [
    ['Karimov Aziz', '10001'],
    ['Alimova Madina', '10002'],
    ['Rustamov Bekzod', '10003'],
    ['Saidova Dilnoza', '10004'],
  ].forEach(([n, id], idx) => {
    const ry = 188 + idx * 66;
    drawCard(ctx, 68, ry, 234, 52, 10, 'rgba(2, 6, 23, 0.75)', '#1E293B', 1);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '600 13.5px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(n, 82, ry + 22);
    ctx.fillStyle = '#34D399';
    ctx.font = '700 12px "JetBrains Mono", monospace';
    ctx.fillText(`ID: ${id}`, 82, ry + 41);
  });
  ctx.restore();

  // Pillar 2: Format Matrix
  ctx.save();
  ctx.globalAlpha = p2;
  ctx.translate(0, (1 - p2) * 24);
  drawCard(ctx, 342, 134, 274, 348, 16, 'rgba(15, 23, 42, 0.92)', '#F59E0B', 1.5);
  ctx.fillStyle = '#FDE047';
  ctx.font = '700 11.5px "JetBrains Mono", monospace';
  ctx.fillText('02 // 1–150 YOKI MILLIY 45', 362, 166);
  drawCard(ctx, 362, 184, 234, 46, 10, 'rgba(245, 158, 11, 0.14)', '#F59E0B', 1);
  ctx.fillStyle = '#FDE047';
  ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('30 · 45 Milliy · 90 · 150', 392, 212);

  ['B', 'A', 'D', 'C', 'A'].forEach((ans, r) => {
    const ry = 250 + r * 42;
    ctx.fillStyle = '#94A3B8';
    ctx.font = '700 12px "JetBrains Mono", monospace';
    ctx.fillText(`${r + 1}.`, 368, ry + 18);
    ['A', 'B', 'C', 'D'].forEach((opt, oi) => {
      const cx = 414 + oi * 46;
      const sel = opt === ans;
      ctx.beginPath();
      ctx.arc(cx, ry + 13, 12, 0, Math.PI * 2);
      ctx.fillStyle = sel ? '#F59E0B' : '#020617';
      ctx.fill();
      ctx.strokeStyle = sel ? '#FDE047' : '#334155';
      ctx.stroke();
      ctx.fillStyle = sel ? '#040711' : '#94A3B8';
      ctx.font = '700 11px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(opt, cx - 4, ry + 17);
    });
  });
  ctx.restore();

  // Pillar 3: Knijniy A4 Titul PDF (1 / 2 / 4 / 6 per page)
  ctx.save();
  ctx.globalAlpha = p3;
  ctx.translate(0, (1 - p3) * 24);
  drawCard(ctx, 636, 134, 276, 348, 16, 'rgba(15, 23, 42, 0.92)', '#38BDF8', 1.5);
  ctx.fillStyle = '#38BDF8';
  ctx.font = '700 11.5px "JetBrains Mono", monospace';
  ctx.fillText('03 // KNIJNIY A4 TITUL · 1/2/4/6', 656, 166);
  // Crisp Portrait (Knijniy) A4 Sheet Preview
  drawCard(ctx, 684, 180, 180, 232, 8, '#FFFFFF', '#38BDF8', 1.5);
  ctx.fillStyle = '#040711';
  ctx.fillRect(694, 190, 9, 9);
  ctx.fillRect(845, 190, 9, 9);
  ctx.fillRect(694, 394, 9, 9);
  ctx.fillRect(845, 394, 9, 9);
  drawCard(ctx, 710, 188, 128, 26, 5, '#0F294A');
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 9.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('MARKAZ LOGOTIPI', 722, 204);
  for (let r = 0; r < 7; r++) {
    const by = 232 + r * 24;
    ctx.fillStyle = '#475569';
    ctx.font = '700 9.5px "JetBrains Mono", monospace';
    ctx.fillText(`${r + 1}.`, 704, by + 3);
    for (let o = 0; o < 4; o++) {
      ctx.beginPath();
      ctx.arc(734 + o * 28, by, 5, 0, Math.PI * 2);
      ctx.strokeStyle = '#0F294A';
      ctx.stroke();
    }
  }
  drawCard(ctx, 658, 424, 232, 42, 10, '#FFFFFF');
  ctx.fillStyle = '#0F294A';
  ctx.font = '800 12.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('KNIJNIY A4 · 1 / 2 / 4 / 6 TA', 678, 450);
  ctx.restore();
}

// Promo Cinema 2: NEW HERO! CHSB & Olimpiada Custom Points + Handwritten Name/ID Screenshot
function drawPromoCinema2(ctx: CanvasRenderingContext2D, p: number) {
  ctx.fillStyle = '#FDE047';
  ctx.font = '700 12px "JetBrains Mono", monospace';
  ctx.fillText('YANGI IMKONIYAT · CHSB & OLIMPIADA + SKRINSHOT', 48, 72);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 28px "Outfit", sans-serif';
  ctx.fillText('Har savolga alohida ball + O‘quvchi qo‘lyozma skrinshoti', 48, 106);

  // Left card: CHSB / Olimpiada Custom Weighted Points Matrix
  const lp = segmentProgress(p, 0.04, 0.45);
  ctx.save();
  ctx.globalAlpha = lp;
  drawCard(ctx, 48, 132, 434, 352, 16, 'rgba(15, 23, 42, 0.94)', '#F59E0B', 1.8);
  drawCard(ctx, 68, 150, 146, 26, 6, '#F59E0B');
  ctx.fillStyle = '#040711';
  ctx.font = '800 11.5px "JetBrains Mono", monospace';
  ctx.fillText('CHSB / OLIMPIADA', 78, 167);
  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Xohlasangiz kiriting · bo‘sh = 1', 236, 168);

  const chsbRows = [
    { q: '1.', pts: '1.5', ans: 'B', type: 'Oddiy' },
    { q: '2.', pts: '2.0', ans: 'A', type: 'CHSB' },
    { q: '3.', pts: '3.1', ans: 'D', type: 'Olimpiada' },
    { q: '4.', pts: '1.0', ans: 'C', type: 'Standart' },
    { q: '5.', pts: '2.5', ans: 'A', type: 'CHSB' },
  ];
  chsbRows.forEach((row, idx) => {
    const rp = segmentProgress(p, 0.1 + idx * 0.07, 0.28 + idx * 0.07);
    const ry = 192 + idx * 46;
    ctx.save();
    ctx.globalAlpha = rp;
    drawCard(ctx, 68, ry, 394, 38, 9, 'rgba(2, 6, 23, 0.85)', '#334155', 1);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '700 12px "JetBrains Mono", monospace';
    ctx.fillText(row.q, 80, ry + 24);

    // Highlighted Gold Numeric Ball Box
    drawCard(ctx, 108, ry + 5, 58, 28, 6, 'rgba(245, 158, 11, 0.18)', '#F59E0B', 1.4);
    ctx.fillStyle = '#FDE047';
    ctx.font = '800 12px "JetBrains Mono", monospace';
    ctx.fillText(row.pts, 122, ry + 23);

    ['A', 'B', 'C', 'D'].forEach((opt, oi) => {
      const cx = 194 + oi * 38;
      const sel = opt === row.ans;
      ctx.beginPath();
      ctx.arc(cx, ry + 19, 11, 0, Math.PI * 2);
      ctx.fillStyle = sel ? '#10B981' : '#0F172A';
      ctx.fill();
      ctx.strokeStyle = sel ? '#34D399' : '#475569';
      ctx.stroke();
      ctx.fillStyle = sel ? '#040711' : '#94A3B8';
      ctx.font = '700 10.5px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(opt, cx - 3.5, ry + 23);
    });

    ctx.fillStyle = '#34D399';
    ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(`${row.pts} ball`, 392, ry + 24);
    ctx.restore();
  });

  drawCard(ctx, 68, 428, 394, 40, 10, 'rgba(16, 185, 129, 0.18)', '#10B981', 1);
  ctx.fillStyle = '#ECFDF5';
  ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Jami avtomatik hisob:', 84, 453);
  ctx.fillStyle = '#FDE047';
  ctx.font = '800 15px "JetBrains Mono", monospace';
  ctx.fillText('42.5 / 50.0 BALL (85%)', 250, 453);
  ctx.restore();

  // Right card: Handwritten Familiya / Ism + ID Screenshot Proof Capture
  const rp = segmentProgress(p, 0.38, 0.82);
  ctx.save();
  ctx.globalAlpha = rp;
  drawCard(ctx, 502, 132, 410, 352, 16, 'rgba(15, 23, 42, 0.94)', '#10B981', 1.8);
  ctx.fillStyle = '#34D399';
  ctx.font = '700 11.5px "JetBrains Mono", monospace';
  ctx.fillText('QO‘LYOZMA SKRINSHOT · HAR NATIJADA SAQLANADI', 524, 164);

  // Mock handwritten paper snippet crop
  drawCard(ctx, 524, 182, 366, 134, 10, '#F8FAFC', '#34D399', 2);
  ctx.fillStyle = '#475569';
  ctx.font = '700 10px "JetBrains Mono", monospace';
  ctx.fillText('FAMILIYA VA ISM (QO‘LDA YOZILGAN)', 540, 202);
  // Handwritten signature style text
  ctx.fillStyle = '#1E3A8A';
  ctx.font = 'italic 700 22px "Outfit", sans-serif';
  ctx.fillText('Karimov Azizbek', 542, 232);
  ctx.strokeStyle = '#94A3B8';
  ctx.beginPath();
  ctx.moveTo(540, 240);
  ctx.lineTo(868, 240);
  ctx.stroke();

  ctx.fillStyle = '#475569';
  ctx.font = '700 10px "JetBrains Mono", monospace';
  ctx.fillText('O‘QUVCHI ID:  1   0   0   4   8', 540, 266);
  [1, 0, 0, 4, 8].forEach((d, idx) => {
    drawCard(ctx, 646 + idx * 32, 276, 22, 24, 5, '#1E293B');
    ctx.fillStyle = '#FDE047';
    ctx.font = '700 12px "JetBrains Mono", monospace';
    ctx.fillText(String(d), 653 + idx * 32, 293);
  });

  // Laser crop lock overlay
  const cropScan = segmentProgress(p, 0.55, 0.9);
  ctx.strokeStyle = '#10B981';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(528, 186, 358, 126);

  // Proof badge showing inline table placement
  drawCard(ctx, 524, 334, 366, 132, 12, 'rgba(2, 6, 23, 0.85)', '#38BDF8', 1);
  ctx.fillStyle = '#38BDF8';
  ctx.font = '700 12px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Natijalar va Rasch jadvalida ko‘rinadi:', 542, 360);
  drawCard(ctx, 542, 376, 330, 74, 8, 'rgba(30, 41, 59, 0.85)', '#334155', 1);
  drawCard(ctx, 552, 386, 92, 54, 6, '#F8FAFC', '#10B981', 1.5);
  ctx.fillStyle = '#1E3A8A';
  ctx.font = 'italic 700 10.5px "Outfit", sans-serif';
  ctx.fillText('Karimov A.', 560, 410);
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 9.5px "JetBrains Mono", monospace';
  ctx.fillText('ID: 10048', 560, 428);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 14px "Outfit", sans-serif';
  ctx.fillText('Karimov Azizbek', 658, 408);
  ctx.fillStyle = '#FDE047';
  ctx.font = '700 12.5px "JetBrains Mono", monospace';
  ctx.fillText(cropScan > 0.4 ? '42.5 ball · A · Skrinshot ✓' : 'Saqlanmoqda...', 658, 432);
  ctx.restore();
}

// Promo Cinema 3: Holographic Offline Scanner + 20 Free Sheets
function drawPromoCinema3(ctx: CanvasRenderingContext2D, p: number) {
  ctx.fillStyle = '#34D399';
  ctx.font = '700 12px "JetBrains Mono", monospace';
  ctx.fillText('AVTOMAT SKANER · INTERNETSIZ 1 SONIYADA', 48, 72);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 28px "Outfit", sans-serif';
  ctx.fillText('4 burchakka to‘g‘rilang · 20 ta varaq mutlaqo BEPUL', 48, 106);

  // Dark optical viewfinder
  drawCard(ctx, 48, 130, 432, 354, 18, '#020617', '#10B981', 2);
  drawCard(ctx, 106, 152, 316, 310, 10, '#F8FAFC');
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 12px "Outfit", sans-serif';
  ctx.fillText('Karimov Azizbek · ID 10048', 140, 186);
  ctx.fillRect(118, 164, 12, 12);
  ctx.fillRect(396, 164, 12, 12);
  ctx.fillRect(118, 436, 12, 12);
  ctx.fillRect(396, 436, 12, 12);

  // Bubbles with emerald lock sweep
  const filled = [1, 0, 3, 2, 0, 2, 1, 3];
  filled.forEach((ansIdx, r) => {
    const by = 216 + r * 28;
    ctx.fillStyle = '#475569';
    ctx.font = '700 10.5px "JetBrains Mono", monospace';
    ctx.fillText(`${r + 1}.`, 136, by + 4);
    for (let o = 0; o < 4; o++) {
      const bx = 176 + o * 42;
      const scannedPast = p > 0.18 + r * 0.05;
      ctx.beginPath();
      ctx.arc(bx, by, 7.5, 0, Math.PI * 2);
      if (o === ansIdx) {
        ctx.fillStyle = scannedPast ? '#10B981' : '#0F172A';
        ctx.fill();
      } else {
        ctx.strokeStyle = '#94A3B8';
        ctx.stroke();
      }
    }
  });

  if (p >= 0.12 && p <= 0.82) {
    const scanT = (p - 0.12) / 0.7;
    const beamY = 166 + scanT * 276;
    const g = ctx.createLinearGradient(0, beamY - 16, 0, beamY + 16);
    g.addColorStop(0, 'rgba(16, 185, 129, 0)');
    g.addColorStop(0.5, 'rgba(245, 158, 11, 0.85)');
    g.addColorStop(1, 'rgba(16, 185, 129, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(110, beamY - 16, 308, 32);
  }

  // Right HUD telemetry cards
  const c1 = segmentProgress(p, 0.25, 0.6);
  ctx.save();
  ctx.globalAlpha = c1;
  drawCard(ctx, 504, 130, 408, 166, 16, 'rgba(15, 41, 74, 0.94)', '#38BDF8', 1.8);
  ctx.fillStyle = '#7DD3FC';
  ctx.font = '700 12px "JetBrains Mono", monospace';
  ctx.fillText('OFLAYN O‘QILDI · 0.8 SONIYA', 528, 164);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 24px "Outfit", sans-serif';
  ctx.fillText('Karimov Azizbek', 528, 202);
  ctx.fillStyle = '#FDE047';
  ctx.font = '800 22px "JetBrains Mono", monospace';
  ctx.fillText('42.5 ball  ·  91%', 528, 238);
  ctx.fillStyle = '#E2E8F0';
  ctx.font = '500 13px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('CHSB, Olimpiada va Milliy 45 uchun aniq', 528, 272);
  ctx.restore();

  const c2 = segmentProgress(p, 0.5, 0.85);
  ctx.save();
  ctx.globalAlpha = c2;
  drawCard(ctx, 504, 314, 408, 170, 16, '#FFFFFF', '#38BDF8', 1.8);
  ctx.fillStyle = '#0F294A';
  ctx.font = '800 28px "Outfit", sans-serif';
  ctx.fillText('20 TA VARAQ BEPUL', 528, 360);
  ctx.fillStyle = '#334155';
  ctx.font = '500 14px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Mehmon foydalanuvchi uchun 20 ta varaqni', 528, 396);
  ctx.fillText('skanerlash va 1 ta Rasch tahlili bepul!', 528, 420);
  ctx.fillStyle = '#1D4ED8';
  ctx.font = '700 12.5px "JetBrains Mono", monospace';
  ctx.fillText('✓ Chala va 2 belgilangan javobni tutadi', 528, 456);
  ctx.restore();
}

// Promo Cinema 4: Smart Doubt Resolution HUD
function drawPromoCinema4(ctx: CanvasRenderingContext2D, p: number) {
  ctx.fillStyle = '#F59E0B';
  ctx.font = '700 12px "JetBrains Mono", monospace';
  ctx.fillText('AQLLI NAZORAT · XATONI 1 BOSISHDA TUZATISH', 48, 72);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 28px "Outfit", sans-serif';
  ctx.fillText('Shubhali belgi va o‘quvchi skrinshoti bitta oynada', 48, 106);

  drawCard(ctx, 48, 132, 864, 352, 18, 'rgba(15, 23, 42, 0.94)', '#334155', 1.5);

  // Captured handwritten crop banner inside review
  drawCard(ctx, 72, 154, 398, 74, 12, '#F8FAFC', '#10B981', 1.8);
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 11px "JetBrains Mono", monospace';
  ctx.fillText('SKRINSHOT: ISM & ID', 88, 174);
  ctx.fillStyle = '#1E3A8A';
  ctx.font = 'italic 700 19px "Outfit", sans-serif';
  ctx.fillText('Karimov Azizbek · ID 10048', 88, 208);

  drawCard(ctx, 490, 154, 398, 74, 12, 'rgba(245, 158, 11, 0.14)', '#F59E0B', 1.5);
  ctx.fillStyle = '#FDE047';
  ctx.font = '700 14px "Outfit", sans-serif';
  ctx.fillText('Shubhali savol topildi: № 14', 510, 184);
  ctx.fillStyle = '#FDE68A';
  ctx.font = '500 12.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('2 ta doiracha chala bo‘yalgan — to‘g‘risini tanlang', 510, 208);

  const fixProg = segmentProgress(p, 0.45, 0.72);
  const rows = [
    { q: '12.', sel: 'A', ok: true },
    { q: '13.', sel: 'C', ok: true },
    { q: '14.', sel: fixProg > 0.5 ? 'B' : 'A/B', ok: fixProg > 0.5 },
    { q: '15.', sel: 'D', ok: true },
  ];
  rows.forEach((item, idx) => {
    const qy = 248 + idx * 44;
    drawCard(
      ctx,
      72,
      qy,
      816,
      36,
      8,
      item.ok ? 'rgba(2, 6, 23, 0.8)' : 'rgba(120, 53, 15, 0.45)',
      item.ok ? '#334155' : '#F59E0B',
      1
    );
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 13px "JetBrains Mono", monospace';
    ctx.fillText(item.q, 92, qy + 23);
    ['A', 'B', 'C', 'D'].forEach((opt, oi) => {
      const ox = 166 + oi * 74;
      const sel = item.sel.includes(opt);
      drawCard(
        ctx,
        ox,
        qy + 5,
        46,
        26,
        6,
        sel ? (item.ok ? '#10B981' : '#F59E0B') : '#0F172A',
        '#475569',
        1
      );
      ctx.fillStyle = sel ? '#040711' : '#94A3B8';
      ctx.font = '800 12px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(opt, ox + 19, qy + 22);
    });
    ctx.fillStyle = item.ok ? '#34D399' : '#FDE047';
    ctx.font = '700 12.5px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(item.ok ? 'TASDIQLANDI ✓' : 'TEKSHIRISH KERAK', 706, qy + 23);
  });

  drawCard(ctx, 520, 430, 368, 40, 10, p > 0.72 ? '#10B981' : '#F59E0B');
  ctx.fillStyle = '#040711';
  ctx.font = '800 13.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('SAQLASH VA KEYINGI VARAQ →', 586, 455);
}

// Promo Cinema 5: Official Rasch Z & T = 50 + 10Z Bell Curve Arena (46+ C..A+)
function drawPromoCinema5(ctx: CanvasRenderingContext2D, p: number) {
  ctx.fillStyle = '#34D399';
  ctx.font = '700 12px "JetBrains Mono", monospace';
  ctx.fillText('RASMIY RASCH STANDARTI · Z = (θ − μ)/σ · T = 50 + 10Z', 48, 72);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 28px "Outfit", sans-serif';
  ctx.fillText('0–75 Ball · C (46+) dan A+ gacha · 1-blok (93) & 2-blok (63)', 48, 106);

  // Left: Glowing Multi-Zone Bell Curve
  const chartProg = segmentProgress(p, 0.05, 0.48);
  drawCard(ctx, 48, 132, 434, 352, 16, 'rgba(15, 23, 42, 0.94)', '#38BDF8', 1.6);
  ctx.fillStyle = '#38BDF8';
  ctx.font = '700 13.5px "JetBrains Mono", monospace';
  ctx.fillText('NORMAL TAQSIMOT · T = 50 + 10Z', 72, 166);

  // Bell curve zones matching official PDF (10..46 Red, 46..55 Amber, 55..65 Emerald, 65..90 Sky)
  const zones = [
    { t0: 10, t1: 46, fill: 'rgba(239, 68, 68, 0.45)', label: '<46' },
    { t0: 46, t1: 55, fill: 'rgba(234, 179, 8, 0.5)', label: 'C/C+' },
    { t0: 55, t1: 65, fill: 'rgba(16, 185, 129, 0.52)', label: 'B/B+' },
    { t0: 65, t1: 90, fill: 'rgba(56, 189, 248, 0.55)', label: 'A/A+' },
  ];
  const baseY = 398;
  const xOfT = (t: number) => 76 + ((t - 10) / 80) * 378;
  const bellY = (t: number) => {
    const z = (t - 50) / 10;
    return baseY - Math.exp(-0.5 * z * z) * 188 * chartProg;
  };

  zones.forEach((z) => {
    ctx.beginPath();
    ctx.moveTo(xOfT(z.t0), baseY);
    for (let t = z.t0; t <= z.t1; t += 0.5) {
      ctx.lineTo(xOfT(t), bellY(t));
    }
    ctx.lineTo(xOfT(z.t1), baseY);
    ctx.closePath();
    ctx.fillStyle = z.fill;
    ctx.fill();
  });

  // Glowing outer bell stroke
  ctx.beginPath();
  for (let t = 10; t <= 90; t += 0.5) {
    const x = xOfT(t);
    const y = bellY(t);
    if (t === 10) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = '#F8FAFC';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Baseline + tick labels
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(74, baseY);
  ctx.lineTo(456, baseY);
  ctx.stroke();

  [20, 35, 46, 55, 65, 75].forEach((tick) => {
    ctx.fillStyle = tick === 46 || tick === 65 ? '#FDE047' : '#94A3B8';
    ctx.font = '700 10.5px "JetBrains Mono", monospace';
    ctx.fillText(String(tick), xOfT(tick) - 8, baseY + 18);
  });
  ctx.fillStyle = '#34D399';
  ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('1 ta test (20 ta varaq) Rasch BEPUL!', 110, 456);

  // Right: Ranked Milliy Sertifikat + DTM Proportional Table
  drawCard(ctx, 502, 132, 410, 352, 16, 'rgba(15, 23, 42, 0.94)', '#F59E0B', 1.6);
  ctx.fillStyle = '#FDE047';
  ctx.font = '700 14px "Outfit", sans-serif';
  ctx.fillText('SERTIFIKAT & PROPORSIONAL DTM BALL', 524, 166);

  const rows = [
    { name: 'Karimov Azizbek', t: '71.4', g: 'A+', dtm: '93.0 / 63.0', col: '#10B981', at: 0.14 },
    { name: 'Alimova Madina', t: '65.8', g: 'A', dtm: '93.0 / 63.0', col: '#38BDF8', at: 0.3 },
    { name: 'Rustamov Bekzod', t: '58.4', g: 'B', dtm: '83.6 / 56.6', col: '#F59E0B', at: 0.46 },
    { name: 'Saidova Dilnoza', t: '46.2', g: 'C', dtm: '66.1 / 44.8', col: '#EAB308', at: 0.62 },
  ];
  rows.forEach((r, idx) => {
    const rp = segmentProgress(p, r.at, r.at + 0.18);
    const ry = 188 + idx * 70;
    ctx.save();
    ctx.globalAlpha = rp;
    drawCard(ctx, 522, ry, 370, 58, 10, 'rgba(2, 6, 23, 0.85)', '#334155', 1);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 14px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(r.name, 538, ry + 24);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.fillText(`1/2-blok: ${r.dtm}`, 538, ry + 44);
    ctx.fillStyle = '#FDE047';
    ctx.font = '800 14px "JetBrains Mono", monospace';
    ctx.fillText(`${r.t}`, 768, ry + 34);
    drawCard(ctx, 830, ry + 13, 46, 32, 8, r.col);
    ctx.fillStyle = '#040711';
    ctx.font = '800 14px "Outfit", sans-serif';
    ctx.fillText(r.g, r.g.length === 1 ? 847 : 842, ry + 34);
    ctx.restore();
  });
}

// Promo Cinema 6: Grand Finale — 5 Formats (PDF, Word, Excel, PNG, JPG) + 20 Free + testscan.ai.studio
function drawPromoCinema6(ctx: CanvasRenderingContext2D, p: number) {
  ctx.fillStyle = '#FDE047';
  ctx.font = '700 12px "JetBrains Mono", monospace';
  ctx.fillText('NATIJALARNI EKSPORT QILISH · 5 XIL FORMATDA', 48, 72);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 28px "Outfit", sans-serif';
  ctx.fillText('PDF · Word · Excel · PNG · JPG — Hoziroq yuklab oling!', 48, 106);

  // Top 5-Format showcase strip
  const formats = [
    { ext: 'PDF', sub: 'Hisobot & Sertifikat', col: '#EF4444' },
    { ext: 'WORD', sub: 'Tahrirlanuvchi .docx', col: '#2563EB' },
    { ext: 'EXCEL', sub: 'Jadval .xlsx', col: '#10B981' },
    { ext: 'PNG', sub: 'Yuqori sifatli rasm', col: '#8B5CF6' },
    { ext: 'JPG', sub: 'Telegramda ulashish', col: '#F59E0B' },
  ];
  formats.forEach((f, idx) => {
    const fp = segmentProgress(p, idx * 0.08, 0.25 + idx * 0.08);
    const fx = 48 + idx * 176;
    const fy = 132 + (1 - fp) * 20;
    ctx.save();
    ctx.globalAlpha = fp;
    drawCard(ctx, fx, fy, 160, 122, 14, 'rgba(15, 23, 42, 0.94)', f.col, 1.8);
    drawCard(ctx, fx + 16, fy + 16, 74, 30, 8, f.col);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 13px "JetBrains Mono", monospace';
    ctx.fillText(f.ext, fx + 28, fy + 36);
    ctx.fillStyle = '#E2E8F0';
    ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(f.sub, fx + 16, fy + 76);
    ctx.fillStyle = '#34D399';
    ctx.font = '700 11px "JetBrains Mono", monospace';
    ctx.fillText('↓ 1 bosishda', fx + 16, fy + 102);
    ctx.restore();
  });

  // Bottom Grand Finale Hero Banner (Deep Navy + Crisp White Contrast)
  const ctaP = segmentProgress(p, 0.36, 0.78);
  ctx.save();
  ctx.globalAlpha = ctaP;
  drawCard(ctx, 48, 278, 864, 206, 20, 'rgba(15, 41, 74, 0.96)', '#38BDF8', 2.2);

  // Left offer column
  ctx.fillStyle = '#7DD3FC';
  ctx.font = '700 12.5px "JetBrains Mono", monospace';
  ctx.fillText('MEHMONLAR UCHUN BEPUL START + TELEGRAM PROMOKOD', 78, 314);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 32px "Outfit", sans-serif';
  ctx.fillText('https://testscan.ai.studio', 78, 356);
  ctx.fillStyle = '#E2E8F0';
  ctx.font = '500 15px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('• 20 ta varaq skanerlash + 1 ta test Rasch tahlili BEPUL', 78, 394);
  ctx.fillText('• Cheksiz kirish uchun Telegramdan 1 oylik / 1 yillik promokod oling', 78, 420);
  ctx.fillStyle = '#38BDF8';
  ctx.font = '600 14px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('• Barcha test, sinf va skrinshotlaringiz xavfsiz saqlanadi', 78, 446);

  // Right crisp white CTA block
  drawCard(ctx, 646, 316, 238, 128, 16, '#FFFFFF');
  ctx.fillStyle = '#1D4ED8';
  ctx.font = '800 13px "JetBrains Mono", monospace';
  ctx.fillText('HOZIROQ BOSHLANG', 686, 352);
  ctx.fillStyle = '#0F294A';
  ctx.font = '800 22px "Outfit", sans-serif';
  ctx.fillText('YUKLAB OLING', 686, 386);
  drawCard(ctx, 678, 400, 174, 30, 8, '#0F294A');
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 12px "JetBrains Mono", monospace';
  ctx.fillText('testscan.ai.studio →', 694, 420);
  ctx.restore();
}

/* ============================================================================
 * AMALIYOT GUIDE SCENES (Clean Step-by-Step App UI Walkthrough)
 * ==========================================================================*/

// Guide Scene 0: Kodsiz kirish & Ilova o'rnatish
function drawScene0(ctx: CanvasRenderingContext2D, p: number) {
  const phoneEnter = segmentProgress(p, 0, 0.22);
  const phoneY = 58 + (1 - phoneEnter) * 24;

  ctx.save();
  ctx.globalAlpha = phoneEnter;
  drawCard(ctx, 42, phoneY, 272, 412, 28, '#1E293B', '#475569', 2);
  drawCard(ctx, 54, phoneY + 14, 248, 384, 20, '#F8FAFC');

  drawCard(ctx, 54, phoneY + 14, 248, 44, 0, '#0F294A');
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 15px "Outfit", sans-serif';
  ctx.fillText('TESTSCAN', 66, phoneY + 41);

  const installHighlight = segmentProgress(p, 0.45, 0.72);
  drawCard(
    ctx,
    206,
    phoneY + 23,
    88,
    26,
    8,
    installHighlight > 0.5 ? '#FFFFFF' : 'rgba(255,255,255,0.2)',
    '#93C5FD',
    1
  );
  ctx.fillStyle = installHighlight > 0.5 ? '#0F294A' : '#FFFFFF';
  ctx.font = '600 10.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Yuklab olish', 216, phoneY + 40);

  drawCard(ctx, 66, phoneY + 72, 224, 56, 12, '#FFFFFF', '#CBD5E1', 1);
  ctx.fillStyle = '#0F294A';
  ctx.font = '700 12px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Loginsiz darhol boshlang', 78, phoneY + 94);
  ctx.fillStyle = '#64748B';
  ctx.font = '500 10.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('20 ta skaner · 1 ta Rasch bepul', 78, phoneY + 114);

  drawCard(ctx, 66, phoneY + 140, 106, 86, 12, '#FFFFFF', '#E2E8F0', 1);
  ctx.fillStyle = '#0F294A';
  ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Testlar', 80, phoneY + 170);
  ctx.fillStyle = '#64748B';
  ctx.font = '500 11px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('1–150 / CHSB', 80, phoneY + 190);
  ctx.fillText('Knijniy Titul', 80, phoneY + 208);

  drawCard(ctx, 184, phoneY + 140, 106, 86, 12, '#FFFFFF', '#E2E8F0', 1);
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Sinflar', 198, phoneY + 170);
  ctx.fillStyle = '#64748B';
  ctx.font = '500 11px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('O‘quvchilar', 198, phoneY + 190);
  ctx.fillText('5 xonali ID', 198, phoneY + 208);

  drawCard(ctx, 66, phoneY + 240, 224, 42, 12, '#0F294A');
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '600 13px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('+ Yangi test', 132, phoneY + 266);

  const toastProg = segmentProgress(p, 0.56, 0.85);
  if (toastProg > 0.02) {
    ctx.save();
    ctx.globalAlpha = toastProg;
    drawCard(ctx, 72, phoneY + 302, 212, 56, 12, '#0F294A', '#38BDF8', 1);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 12px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('Bosh ekranga o‘rnatildi!', 102, phoneY + 325);
    ctx.fillStyle = '#BAE6FD';
    ctx.font = '500 10.5px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('Internetsiz ham ochiladi', 110, phoneY + 344);
    ctx.restore();
  }
  ctx.restore();

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 24px "Outfit", sans-serif';
  ctx.fillText('Qog‘ozda tekshirishdan charchadingizmi?', 356, 98);
  ctx.fillStyle = '#38BDF8';
  ctx.font = '600 15px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('TestScan ilovamiz aynan siz uchun — loginsiz darhol boshlang', 356, 130);

  const items = [
    {
      t: 'Qog‘ozda soatlab tekshirishga chek qo‘ying',
      s: 'CHSB, Olimpiada va Rasch ballarini 1 soniyada hisoblang',
      at: 0.14,
    },
    {
      t: '20 ta varaq skaner + 1 ta Rasch bepul',
      s: 'Mehmonlar 20 ta varaq va 1 ta test Rasch tahlilini bepul sinaydi',
      at: 0.42,
    },
    {
      t: 'Telefonga ilova qilib o‘rnating (oflayn)',
      s: 'Brauzerdan o‘rnating — internetsiz ham tez ishlaydi',
      at: 0.68,
    },
  ];
  items.forEach((f, idx) => {
    const fp = segmentProgress(p, f.at, f.at + 0.22);
    const fy = 176 + idx * 92 + (1 - fp) * 14;
    ctx.save();
    ctx.globalAlpha = fp;
    drawCard(ctx, 356, fy, 558, 74, 16, 'rgba(15, 41, 74, 0.85)', 'rgba(125, 211, 252, 0.28)', 1);
    drawCard(ctx, 374, fy + 19, 36, 36, 10, '#FFFFFF');
    ctx.fillStyle = '#0F294A';
    ctx.font = '800 18px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('✓', 385, fy + 43);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '600 16px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(f.t, 424, fy + 34);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '400 13.5px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(f.s, 424, fy + 55);
    ctx.restore();
  });
}

// Guide Scene 1: Sinflar va 5 xonali ID
function drawScene1(ctx: CanvasRenderingContext2D, p: number) {
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 28px "Outfit", sans-serif';
  ctx.fillText('Sinflar va 5 xonali o‘quvchi ID', 54, 88);
  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 15px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Sinf ochib 5 xonali ID kiriting — oflayn holatda ham ism avtomatik aniqlanadi', 54, 118);

  const barProg = segmentProgress(p, 0.04, 0.26);
  ctx.save();
  ctx.globalAlpha = barProg;
  drawCard(ctx, 54, 146, 852, 68, 16, '#FFFFFF', '#CBD5E1', 1);
  drawCard(ctx, 72, 159, 576, 42, 10, '#F8FAFC', '#CBD5E1', 1);
  const fullTxt = '10-A Sinf · Matematika guruhi';
  const chars = Math.max(1, Math.floor(segmentProgress(p, 0.08, 0.34) * fullTxt.length));
  ctx.fillStyle = '#0F172A';
  ctx.font = '600 15px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(fullTxt.slice(0, chars), 90, 185);
  drawCard(ctx, 666, 159, 222, 42, 10, '#0F294A');
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '600 14px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('+ Yangi sinf yaratish', 710, 185);
  ctx.restore();

  const tblProg = segmentProgress(p, 0.22, 0.44);
  ctx.save();
  ctx.globalAlpha = tblProg;
  drawCard(ctx, 54, 232, 852, 236, 16, '#FFFFFF', '#CBD5E1', 1);
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 17px "Outfit", sans-serif';
  ctx.fillText('10-A Sinf o‘quvchilari ro‘yxati', 78, 266);
  ctx.fillStyle = '#0F294A';
  ctx.font = '600 12.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('ID varaqadagi doirachalar bilan avtomatik moslanadi', 558, 266);

  const students = [
    { num: '01.', name: 'Karimov Aziz', id: '10001', at: 0.32 },
    { num: '02.', name: 'Alimova Madina', id: '10002', at: 0.48 },
    { num: '03.', name: 'Rustamov Bekzod', id: '10003', at: 0.64 },
  ];
  students.forEach((st, idx) => {
    const sp = segmentProgress(p, st.at, st.at + 0.18);
    const ry = 286 + idx * 54;
    ctx.save();
    ctx.globalAlpha = sp;
    drawCard(ctx, 76, ry, 808, 44, 10, '#F8FAFC', '#E2E8F0', 1);
    ctx.fillStyle = '#64748B';
    ctx.font = '600 13px "JetBrains Mono", monospace';
    ctx.fillText(st.num, 96, ry + 27);
    ctx.fillStyle = '#0F172A';
    ctx.font = '600 15px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(st.name, 142, ry + 27);
    drawCard(ctx, 712, ry + 7, 152, 30, 8, '#EFF6FF');
    ctx.fillStyle = '#0F294A';
    ctx.font = '700 13.5px "JetBrains Mono", monospace';
    ctx.fillText(`ID: ${st.id}`, 742, ry + 27);
    ctx.restore();
  });
  ctx.restore();
}

// Guide Scene 2: Yangi test yaratish, 1-150 / Milliy 45 va kalitlar
function drawScene2(ctx: CanvasRenderingContext2D, p: number) {
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 28px "Outfit", sans-serif';
  ctx.fillText('Yangi test va javob kalitlari', 54, 82);
  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 14.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Test nomini yozing, sinfni biriktiring va to‘g‘ri javob kalitlarini belgilang', 54, 110);

  drawCard(ctx, 54, 134, 434, 338, 18, '#FFFFFF', '#CBD5E1', 1);
  ctx.fillStyle = '#64748B';
  ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Test nomi va sinf', 78, 166);
  drawCard(ctx, 78, 176, 386, 40, 10, '#F8FAFC', '#CBD5E1', 1);
  ctx.fillStyle = '#0F172A';
  ctx.font = '600 14px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Choraklik nazorat · 10-A Sinf', 94, 201);

  ctx.fillStyle = '#64748B';
  ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Test formatini tanlang:', 78, 240);

  const milliySelected = p > 0.36;
  drawCard(ctx, 78, 250, 186, 44, 10, !milliySelected ? '#0F294A' : '#F1F5F9');
  ctx.fillStyle = !milliySelected ? '#FFFFFF' : '#475569';
  ctx.font = '600 13px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Oddiy (1–150 savol)', 106, 277);

  drawCard(ctx, 276, 250, 188, 44, 10, milliySelected ? '#0F294A' : '#F1F5F9');
  ctx.fillStyle = milliySelected ? '#FFFFFF' : '#475569';
  ctx.fillText('Milliy sertifikat (45)', 302, 277);

  const badges = [
    { label: '15 savol', x: 78 },
    { label: '30 savol', x: 176 },
    { label: '45 Milliy', x: 274 },
    { label: '90–150', x: 372 },
  ];
  badges.forEach((b, idx) => {
    const active = (milliySelected && idx === 2) || (!milliySelected && idx === 1);
    drawCard(ctx, b.x, 310, 90, 34, 8, active ? '#EFF6FF' : '#F8FAFC', active ? '#0F294A' : '#CBD5E1', 1);
    ctx.fillStyle = active ? '#0F294A' : '#475569';
    ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(b.label, b.x + 14, 331);
  });

  drawCard(ctx, 78, 396, 386, 48, 12, p > 0.72 ? '#173B6B' : '#0F294A');
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '600 14.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(p > 0.72 ? 'Test va kalitlar saqlandi!' : 'Testni saqlash va davom etish', 162, 425);

  drawCard(ctx, 510, 134, 396, 338, 18, '#FFFFFF', '#CBD5E1', 1);
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 16px "Outfit", sans-serif';
  ctx.fillText('Javob kalitlari (A, B, C, D)', 536, 168);

  const keyList: Array<[number, string]> = [
    [1, 'B'],
    [2, 'A'],
    [3, 'D'],
    [4, 'C'],
    [5, 'A'],
    [6, 'C'],
    [7, 'D'],
  ];
  const opts = ['A', 'B', 'C', 'D'];
  keyList.forEach(([qNum, ans], row) => {
    const rp = segmentProgress(p, 0.2 + row * 0.07, 0.34 + row * 0.07);
    const ry = 188 + row * 38;
    ctx.fillStyle = '#334155';
    ctx.font = '600 13.5px "JetBrains Mono", monospace';
    ctx.fillText(`${qNum}.`, 538, ry + 18);
    opts.forEach((opt, oi) => {
      const cx = 602 + oi * 62;
      const isSelected = opt === ans && rp > 0.5;
      ctx.beginPath();
      ctx.arc(cx, ry + 13, 13, 0, Math.PI * 2);
      ctx.fillStyle = isSelected ? '#0F294A' : '#F8FAFC';
      ctx.fill();
      ctx.strokeStyle = isSelected ? '#0F294A' : '#CBD5E1';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = isSelected ? '#FFFFFF' : '#64748B';
      ctx.font = '700 11.5px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(opt, cx - 4, ry + 17);
    });
  });
}

// Guide Scene CHSB & Olimpiada: Optional Per-Question Points + Handwritten Name/ID Crop
function drawGuideChsbScene(ctx: CanvasRenderingContext2D, p: number) {
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 26px "Outfit", sans-serif';
  ctx.fillText('CHSB va Olimpiada: har savolga ball berish', 54, 78);
  ctx.fillStyle = '#7DD3FC';
  ctx.font = '500 14.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Kalit oldidagi ball katakchasiga ball kiriting (yoki bo‘sh qoldiring = 1 ball)', 54, 106);

  // Left App UI Mock: Key Editor with Ball Box before options
  drawCard(ctx, 54, 130, 468, 344, 18, '#FFFFFF', '#CBD5E1', 1);
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 15.5px "Outfit", sans-serif';
  ctx.fillText('Javob kalitlari · CHSB / Olimpiada', 78, 164);
  drawCard(ctx, 358, 144, 142, 28, 8, '#EFF6FF', '#BFDBFE', 1);
  ctx.fillStyle = '#0F294A';
  ctx.font = '700 12px "JetBrains Mono", monospace';
  ctx.fillText('Jami: 42.5 ball', 372, 163);

  const items = [
    { q: '1.', ball: '1.5', ans: 'B', at: 0.1 },
    { q: '2.', ball: '2', ans: 'A', at: 0.22 },
    { q: '3.', ball: '3', ans: 'D', at: 0.34 },
    { q: '4.', ball: '1', ans: 'C', at: 0.46 },
    { q: '5.', ball: '2.5', ans: 'A', at: 0.58 },
  ];
  items.forEach((it, idx) => {
    const rp = segmentProgress(p, it.at, it.at + 0.16);
    const ry = 190 + idx * 52;
    drawCard(ctx, 76, ry, 424, 42, 10, '#F8FAFC', '#E2E8F0', 1);
    ctx.fillStyle = '#475569';
    ctx.font = '700 13px "JetBrains Mono", monospace';
    ctx.fillText(it.q, 90, ry + 26);

    drawCard(ctx, 120, ry + 7, 56, 28, 7, rp > 0.4 ? '#FFFBEB' : '#FFFFFF', rp > 0.4 ? '#F59E0B' : '#CBD5E1', 1.4);
    ctx.fillStyle = rp > 0.4 ? '#B45309' : '#94A3B8';
    ctx.font = '700 12px "JetBrains Mono", monospace';
    ctx.fillText(rp > 0.4 ? it.ball : '1', 136, ry + 26);

    ['A', 'B', 'C', 'D'].forEach((opt, oi) => {
      const cx = 212 + oi * 56;
      const sel = opt === it.ans;
      ctx.beginPath();
      ctx.arc(cx, ry + 21, 12, 0, Math.PI * 2);
      ctx.fillStyle = sel ? '#0F294A' : '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = sel ? '#0F294A' : '#CBD5E1';
      ctx.stroke();
      ctx.fillStyle = sel ? '#FFFFFF' : '#64748B';
      ctx.font = '700 11px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(opt, cx - 4, ry + 25);
    });
  });

  // Right card: Scanned CHSB Result + Handwritten Familiya/Ism & ID Screenshot
  const rp = segmentProgress(p, 0.35, 0.78);
  ctx.save();
  ctx.globalAlpha = rp;
  drawCard(ctx, 542, 130, 364, 344, 18, '#FFFFFF', '#CBD5E1', 1);
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 15.5px "Outfit", sans-serif';
  ctx.fillText('CHSB Natija + Skrinshot', 566, 164);

  drawCard(ctx, 566, 182, 316, 118, 10, '#F8FAFC', '#0F294A', 1.6);
  ctx.fillStyle = '#0F294A';
  ctx.font = '700 10.5px "JetBrains Mono", monospace';
  ctx.fillText('ISM, FAMILIYA VA ID SKRINSHOTI', 580, 202);
  ctx.fillStyle = '#1E3A8A';
  ctx.font = 'italic 700 19px "Outfit", sans-serif';
  ctx.fillText('Karimov Azizbek', 580, 232);
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 12px "JetBrains Mono", monospace';
  ctx.fillText('ID: 1 0 0 4 8', 580, 260);
  ctx.fillStyle = '#64748B';
  ctx.font = '500 11px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Natija va Rasch jadvalida saqlanadi', 580, 282);

  drawCard(ctx, 566, 316, 316, 136, 12, '#0F294A', '#38BDF8', 1.2);
  ctx.fillStyle = '#BAE6FD';
  ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Yig‘ilgan ball (CHSB / Olimpiada):', 586, 348);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 28px "JetBrains Mono", monospace';
  ctx.fillText('42.5 / 50 ball', 586, 388);
  ctx.fillStyle = '#E2E8F0';
  ctx.font = '500 12.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('PNG, JPG, PDF, Word, Excel ga eksport', 586, 424);
  ctx.restore();
}

// Guide Scene 3: Tayyor Knijniy A4 Titul PDF (1/2/4/6 per page) + O'quv markaz brendi
function drawScene3(ctx: CanvasRenderingContext2D, p: number) {
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 28px "Outfit", sans-serif';
  ctx.fillText('Knijniy Titul PDF · 1 / 2 / 4 / 6 ta sahifada', 54, 82);
  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 14.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Barcha titul varaqalar A4 knijniy formatda; 1 sahifaga nechta sig‘ishini tanlang', 54, 110);

  const sheetProg = segmentProgress(p, 0.06, 0.38);
  const sy = 128 + (1 - sheetProg) * 24;
  ctx.save();
  ctx.globalAlpha = sheetProg;
  // Crisp Portrait A4 Frame
  drawCard(ctx, 134, sy, 260, 344, 10, '#FFFFFF', '#94A3B8', 1.5);

  ctx.fillStyle = '#0F172A';
  ctx.fillRect(146, sy + 12, 11, 11);
  ctx.fillRect(371, sy + 12, 11, 11);
  ctx.fillRect(146, sy + 320, 11, 11);
  ctx.fillRect(371, sy + 320, 11, 11);

  const brandGlow = segmentProgress(p, 0.45, 0.72);
  drawCard(ctx, 166, sy + 12, 30, 30, 7, brandGlow > 0.3 ? '#0F294A' : '#EFF6FF');
  ctx.fillStyle = brandGlow > 0.3 ? '#FFFFFF' : '#0F294A';
  ctx.font = '700 12.5px "Outfit", sans-serif';
  ctx.fillText('ZI', 174, sy + 32);
  ctx.fillStyle = '#0F294A';
  ctx.font = '700 12.5px "Outfit", sans-serif';
  ctx.fillText('Ziyo Akademiyasi', 206, sy + 26);
  ctx.fillStyle = '#64748B';
  ctx.font = '500 10px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Knijniy A4 · TestScan Titul', 206, sy + 40);

  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(160, sy + 50, 210, 1);

  for (let col = 0; col < 2; col++) {
    for (let r = 0; r < 9; r++) {
      const bx = 166 + col * 102;
      const by = sy + 70 + r * 26;
      ctx.fillStyle = '#475569';
      ctx.font = '600 9.5px "JetBrains Mono", monospace';
      ctx.fillText(`${col * 10 + r + 1}.`, bx, by + 4);
      for (let o = 0; o < 4; o++) {
        ctx.beginPath();
        ctx.arc(bx + 26 + o * 14, by, 4.5, 0, Math.PI * 2);
        ctx.strokeStyle = '#0F294A';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
  }
  ctx.restore();

  const rightProg = segmentProgress(p, 0.25, 0.55);
  ctx.save();
  ctx.globalAlpha = rightProg;
  drawCard(ctx, 496, 134, 410, 198, 16, '#FFFFFF', '#CBD5E1', 1);
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 16px "Outfit", sans-serif';
  ctx.fillText('Sahifada nechta titul + Markaz brendi', 520, 168);

  const lines = [
    { k: 'Format:', v: 'Faqat Knijniy (Portrait A4)' },
    { k: 'Tanlov:', v: '1 ta · 2 ta · 4 ta · 6 ta / sahifa' },
    { k: 'Logotip:', v: 'Titul va PDF hisobotga tushadi ✓' },
  ];
  lines.forEach((l, i) => {
    const ly = 192 + i * 42;
    drawCard(ctx, 520, ly, 362, 34, 8, '#F8FAFC', '#E2E8F0', 1);
    ctx.fillStyle = '#64748B';
    ctx.font = '500 12px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(l.k, 534, ly + 21);
    ctx.fillStyle = '#0F294A';
    ctx.font = '600 12.5px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(l.v, 608, ly + 21);
  });

  drawCard(ctx, 496, 352, 410, 56, 14, '#0F294A');
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 15px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Knijniy Titul PDF ni yuklab olish', 580, 385);

  drawCard(ctx, 496, 420, 410, 50, 14, 'rgba(15, 41, 74, 0.9)', '#38BDF8', 1);
  ctx.fillStyle = '#E2E8F0';
  ctx.font = '500 13px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('1 ta A4 sahifada 1, 2, 4 yoki 6 ta titul chop etiladi', 538, 450);
  ctx.restore();
}

// Guide Scene 4: Kamera bilan skanerlash (20 ta bepul sinov)
function drawScene4(ctx: CanvasRenderingContext2D, p: number) {
  drawCard(ctx, 54, 62, 434, 404, 22, '#020617', '#334155', 2);
  drawCard(ctx, 112, 92, 318, 344, 10, '#FFFFFF');

  ctx.fillStyle = '#0F172A';
  ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Karimov Aziz · ID 10001', 152, 132);
  ctx.fillRect(126, 106, 13, 13);
  ctx.fillRect(403, 106, 13, 13);
  ctx.fillRect(126, 408, 13, 13);
  ctx.fillRect(403, 408, 13, 13);

  const lockProg = segmentProgress(p, 0.08, 0.35);
  ctx.strokeStyle = lockProg > 0.6 ? '#10B981' : '#38BDF8';
  ctx.lineWidth = 3.5;
  const pad = 10 - lockProg * 4;
  ctx.beginPath();
  ctx.moveTo(112 - pad, 122);
  ctx.lineTo(112 - pad, 92 - pad);
  ctx.lineTo(142, 92 - pad);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(400, 92 - pad);
  ctx.lineTo(430 + pad, 92 - pad);
  ctx.lineTo(430 + pad, 122);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(112 - pad, 406);
  ctx.lineTo(112 - pad, 436 + pad);
  ctx.lineTo(142, 436 + pad);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(400, 436 + pad);
  ctx.lineTo(430 + pad, 436 + pad);
  ctx.lineTo(430 + pad, 406);
  ctx.stroke();

  const filled = [1, 0, 3, 2, 0, 2, 1, 3];
  filled.forEach((ansIdx, r) => {
    const by = 166 + r * 28;
    ctx.fillStyle = '#475569';
    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.fillText(`${r + 1}.`, 144, by + 4);
    for (let o = 0; o < 4; o++) {
      const bx = 182 + o * 38;
      const isFilled = o === ansIdx;
      const scannedPast = p > 0.25 + r * 0.05;
      ctx.beginPath();
      ctx.arc(bx, by, 7.5, 0, Math.PI * 2);
      if (isFilled) {
        ctx.fillStyle = scannedPast ? '#059669' : '#0F172A';
        ctx.fill();
      } else {
        ctx.strokeStyle = '#94A3B8';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }
  });

  if (p >= 0.2 && p <= 0.78) {
    const scanT = (p - 0.2) / 0.58;
    const beamY = 108 + scanT * 300;
    const grad = ctx.createLinearGradient(0, beamY - 14, 0, beamY + 14);
    grad.addColorStop(0, 'rgba(16, 185, 129, 0)');
    grad.addColorStop(0.5, 'rgba(16, 185, 129, 0.8)');
    grad.addColorStop(1, 'rgba(16, 185, 129, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(118, beamY - 14, 306, 28);
  }

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 28px "Outfit", sans-serif';
  ctx.fillText('1 soniyada oflayn skaner', 520, 108);
  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 14.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Kamerani 4 burchakka to‘g‘rilang — o‘zi suratga oladi', 520, 138);

  const okCard = segmentProgress(p, 0.42, 0.7);
  ctx.save();
  ctx.globalAlpha = okCard;
  drawCard(ctx, 520, 168, 386, 132, 16, '#0F294A', '#38BDF8', 1.5);
  ctx.fillStyle = '#BAE6FD';
  ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('AVTOMATIK O‘QILDI · OFLAYN HAM ISHLAYDI', 544, 198);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 22px "Outfit", sans-serif';
  ctx.fillText('Karimov Aziz', 544, 234);
  ctx.fillStyle = '#E2E8F0';
  ctx.font = '600 15px "JetBrains Mono", monospace';
  ctx.fillText('41 / 45 to‘g‘ri · 91%', 544, 268);
  ctx.restore();

  const freeCard = segmentProgress(p, 0.6, 0.85);
  ctx.save();
  ctx.globalAlpha = freeCard;
  drawCard(ctx, 520, 322, 386, 122, 16, 'rgba(30, 41, 59, 0.92)', '#38BDF8', 1.5);
  ctx.fillStyle = '#38BDF8';
  ctx.font = '700 18px "Outfit", sans-serif';
  ctx.fillText('20 ta bepul sinov skaneri', 544, 360);
  ctx.fillStyle = '#CBD5E1';
  ctx.font = '400 13.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Dastlabki 20 ta test varaqasini', 544, 390);
  ctx.fillText('hech qanday promokodsiz tekshirib ko‘ring.', 544, 412);
  ctx.restore();
}

// Guide Scene 5: Tekshirish, skrinshot va tuzatish
function drawScene5(ctx: CanvasRenderingContext2D, p: number) {
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 28px "Outfit", sans-serif';
  ctx.fillText('Tekshirish · Ism/ID skrinshoti · Tuzatish', 54, 82);
  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 14.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Ism/ID qo‘lyozma rasmi va shubhali savollarni saqlashdan oldin tasdiqlang', 54, 110);

  drawCard(ctx, 54, 134, 852, 338, 18, '#FFFFFF', '#CBD5E1', 1);

  drawCard(ctx, 78, 156, 390, 62, 12, '#F8FAFC', '#0F294A', 1.2);
  ctx.fillStyle = '#0F294A';
  ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('VARAQDAGI SKRINSHOT · ID: 10001', 94, 178);
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 16px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Karimov Aziz', 94, 202);

  drawCard(ctx, 488, 156, 394, 62, 12, '#FFFBEB', '#F59E0B', 1);
  ctx.fillStyle = '#92400E';
  ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('1 ta shubhali savol topildi: № 14', 506, 183);
  ctx.fillStyle = '#B45309';
  ctx.font = '500 12px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Ikkita doiracha chala bo‘yalgan — to‘g‘ri variantni bosing', 506, 203);

  const fixProg = segmentProgress(p, 0.48, 0.72);
  const questions = [
    { q: '12.', sel: 'A', ok: true },
    { q: '13.', sel: 'C', ok: true },
    { q: '14.', sel: fixProg > 0.5 ? 'B' : 'A/B', ok: fixProg > 0.5 },
    { q: '15.', sel: 'D', ok: true },
  ];
  questions.forEach((item, idx) => {
    const qy = 238 + idx * 44;
    drawCard(
      ctx,
      78,
      qy,
      804,
      36,
      8,
      item.ok ? '#F8FAFC' : '#FEF3C7',
      item.ok ? '#E2E8F0' : '#F59E0B',
      1
    );
    ctx.fillStyle = '#0F172A';
    ctx.font = '700 13px "JetBrains Mono", monospace';
    ctx.fillText(item.q, 96, qy + 23);

    ['A', 'B', 'C', 'D'].forEach((opt, oi) => {
      const ox = 170 + oi * 72;
      const selected = item.sel.includes(opt);
      drawCard(
        ctx,
        ox,
        qy + 5,
        46,
        26,
        6,
        selected ? (item.ok ? '#0F294A' : '#D97706') : '#FFFFFF',
        '#CBD5E1',
        1
      );
      ctx.fillStyle = selected ? '#FFFFFF' : '#475569';
      ctx.font = '700 12px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(opt, ox + 19, qy + 22);
    });

    ctx.fillStyle = item.ok ? '#0F294A' : '#B45309';
    ctx.font = '600 12.5px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(item.ok ? 'Tasdiqlandi ✓' : 'Tekshirish kerak', 730, qy + 22);
  });

  const saveHighlight = segmentProgress(p, 0.72, 0.92);
  drawCard(ctx, 530, 418, 352, 40, 10, saveHighlight > 0.4 ? '#173B6B' : '#0F294A');
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '600 13.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Saqlash va keyingisini skanerlash', 588, 443);
}

// Guide Scene 6: Rasmiy Rasch T = 50 + 10Z Bell Curve (46+ C..A+)
function drawScene6(ctx: CanvasRenderingContext2D, p: number) {
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 26px "Outfit", sans-serif';
  ctx.fillText('Rasmiy Rasch tahlili (T = 50 + 10Z · 46+ C..A+)', 54, 74);
  ctx.fillStyle = '#34D399';
  ctx.font = '600 14px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('1 ta testdagi 20 ta varaqni Rasch bo‘yicha BEPUL tahlil qiling', 54, 100);

  const chartProg = segmentProgress(p, 0.05, 0.45);
  drawCard(ctx, 54, 120, 412, 350, 16, '#FFFFFF', '#CBD5E1', 1);
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 15px "Outfit", sans-serif';
  ctx.fillText('Z = (θ − μ)/σ · T = 50 + 10Z shkalasi', 78, 152);

  const baseY = 394;
  const xOfT = (t: number) => 82 + ((t - 10) / 80) * 356;
  const bellY = (t: number) => {
    const z = (t - 50) / 10;
    return baseY - Math.exp(-0.5 * z * z) * 184 * chartProg;
  };
  const zones = [
    { t0: 10, t1: 46, fill: 'rgba(239, 68, 68, 0.72)' },
    { t0: 46, t1: 55, fill: 'rgba(250, 204, 21, 0.85)' },
    { t0: 55, t1: 65, fill: 'rgba(22, 163, 74, 0.82)' },
    { t0: 65, t1: 90, fill: 'rgba(2, 132, 199, 0.82)' },
  ];
  zones.forEach((z) => {
    ctx.beginPath();
    ctx.moveTo(xOfT(z.t0), baseY);
    for (let t = z.t0; t <= z.t1; t += 0.5) ctx.lineTo(xOfT(t), bellY(t));
    ctx.lineTo(xOfT(z.t1), baseY);
    ctx.closePath();
    ctx.fillStyle = z.fill;
    ctx.fill();
  });

  ctx.beginPath();
  for (let t = 10; t <= 90; t += 0.5) {
    if (t === 10) ctx.moveTo(xOfT(t), bellY(t));
    else ctx.lineTo(xOfT(t), bellY(t));
  }
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 2;
  ctx.stroke();

  [20, 40, 46, 55, 65, 75].forEach((tick) => {
    ctx.fillStyle = '#475569';
    ctx.font = '600 10.5px "JetBrains Mono", monospace';
    ctx.fillText(String(tick), xOfT(tick) - 8, 418);
  });
  ctx.fillStyle = '#64748B';
  ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('C: 46–49.9 · C+: 50 · B: 55 · B+: 60 · A: 65 · A+: 70+', 78, 448);

  drawCard(ctx, 488, 120, 418, 350, 16, '#FFFFFF', '#CBD5E1', 1);
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 15.5px "Outfit", sans-serif';
  ctx.fillText('Milliy sertifikat + Skrinshot jadvali', 512, 152);

  const rows = [
    { name: 'Karimov Aziz', ball: '71.4', grade: 'A+', color: '#059669', at: 0.16 },
    { name: 'Alimova Madina', ball: '65.8', grade: 'A', color: '#0284C7', at: 0.32 },
    { name: 'Rustamov Bekzod', ball: '58.2', grade: 'B', color: '#2563EB', at: 0.48 },
    { name: 'Saidova Dilnoza', ball: '46.4', grade: 'C', color: '#D97706', at: 0.64 },
  ];
  rows.forEach((r, idx) => {
    const rp = segmentProgress(p, r.at, r.at + 0.18);
    const ry = 174 + idx * 66;
    ctx.save();
    ctx.globalAlpha = rp;
    drawCard(ctx, 510, ry, 374, 54, 10, '#F8FAFC', '#E2E8F0', 1);
    drawCard(ctx, 518, ry + 9, 44, 36, 6, '#EFF6FF', '#0F294A', 1);
    ctx.fillStyle = '#0F294A';
    ctx.font = '700 9px "JetBrains Mono", monospace';
    ctx.fillText('ID', 534, ry + 31);

    ctx.fillStyle = '#0F172A';
    ctx.font = '600 14px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(r.name, 574, ry + 32);
    ctx.fillStyle = '#334155';
    ctx.font = '700 14px "JetBrains Mono", monospace';
    ctx.fillText(`${r.ball} ball`, 724, ry + 32);
    drawCard(ctx, 822, ry + 11, 46, 32, 8, r.color);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 13.5px "Outfit", sans-serif';
    ctx.fillText(r.grade, r.grade.length === 1 ? 839 : 834, ry + 32);
    ctx.restore();
  });
}

// Guide Scene 7: 5 Format (PDF, Word, Excel, PNG, JPG) + Zaxira
function drawScene7(ctx: CanvasRenderingContext2D, p: number) {
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 28px "Outfit", sans-serif';
  ctx.fillText('5 formatda yuklab olish va zaxira', 54, 88);
  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 14.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('PNG, JPG, PDF, Word va Excel formatlaridan xohlaganida saqlang', 54, 118);

  const cards = [
    {
      title: 'PDF va Rasm (PNG / JPG) hisobot',
      sub: 'Rasch jadvali, skrinshotlar va 1/2-blok ballari bilan chiroyli hujjat yoki rasm',
      btn: 'PDF · PNG · JPG',
      color: '#0F172A',
      at: 0.08,
    },
    {
      title: 'Word (.docx) va Excel (.xlsx) fayl',
      sub: 'Tahrirlash uchun Word va tahlil uchun haqiqiy Excel jadvali yuklab olinadi',
      btn: 'Word · Excel',
      color: '#0F294A',
      at: 0.34,
    },
    {
      title: 'Sozlamalar va Zaxira (JSON)',
      sub: 'Skaner rasmlarini saqlash, zaxira faylni eksport qilish va qayta tiklash',
      btn: 'Zaxira yaratish',
      color: '#1D4ED8',
      at: 0.6,
    },
  ];
  cards.forEach((c, idx) => {
    const cp = segmentProgress(p, c.at, c.at + 0.24);
    const cy = 148 + idx * 108 + (1 - cp) * 14;
    ctx.save();
    ctx.globalAlpha = cp;
    drawCard(ctx, 54, cy, 852, 90, 16, '#FFFFFF', '#CBD5E1', 1);
    ctx.fillStyle = '#0F172A';
    ctx.font = '700 17px "Outfit", sans-serif';
    ctx.fillText(c.title, 80, cy + 36);
    ctx.fillStyle = '#64748B';
    ctx.font = '400 13.5px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(c.sub, 80, cy + 62);
    drawCard(ctx, 680, cy + 22, 202, 46, 12, c.color);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '600 13.5px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(c.btn, 722, cy + 50);
    ctx.restore();
  });
}

// Guide Scene 8: Telegram + Login + Parol + Promokod
function drawScene8(ctx: CanvasRenderingContext2D, p: number) {
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 28px "Outfit", sans-serif';
  ctx.fillText('Cheksiz skanerlash va promokod', 54, 82);
  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 14.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('20 ta bepul sinovdan so‘ng Telegramdan Login, Parol va Promokod oling', 54, 110);

  drawCard(ctx, 54, 134, 444, 336, 18, '#FFFFFF', '#CBD5E1', 1);

  const tgHighlight = segmentProgress(p, 0.08, 0.34);
  drawCard(ctx, 78, 156, 396, 52, 12, tgHighlight > 0.5 ? '#0284C7' : '#EFF6FF', '#7DD3FC', 1);
  ctx.fillStyle = tgHighlight > 0.5 ? '#FFFFFF' : '#0369A1';
  ctx.font = '700 14.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Telegram orqali admin bilan bog‘lanish', 132, 187);

  const fields = [
    { label: 'Login', val: 'USTOZ12', y: 224, at: 0.24 },
    { label: 'Parol', val: '••••••••', y: 278, at: 0.38 },
    { label: 'Promokod (1 oylik / 1 yillik)', val: 'TS-1YIL-2026', y: 332, at: 0.52 },
  ];
  fields.forEach((f) => {
    drawCard(ctx, 78, f.y, 396, 44, 10, '#F8FAFC', '#CBD5E1', 1);
    ctx.fillStyle = '#64748B';
    ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(f.label, 92, f.y + 16);
    const typedLen = Math.floor(segmentProgress(p, f.at, f.at + 0.16) * f.val.length);
    ctx.fillStyle = '#0F172A';
    ctx.font = '700 13.5px "JetBrains Mono", monospace';
    ctx.fillText(f.val.slice(0, typedLen), 92, f.y + 35);
  });

  drawCard(ctx, 78, 396, 396, 52, 12, p > 0.7 ? '#173B6B' : '#0F294A');
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 14.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(p > 0.7 ? 'Cheksiz skanerlash ochildi!' : 'Kirish va faollashtirish', 180, 427);

  const rightProg = segmentProgress(p, 0.3, 0.75);
  ctx.save();
  ctx.globalAlpha = rightProg;
  drawCard(ctx, 524, 134, 382, 148, 16, '#0F294A', '#38BDF8', 1.5);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 18.5px "Outfit", sans-serif';
  ctx.fillText('Ma’lumotlar saqlanib qoladi', 550, 172);
  ctx.fillStyle = '#E2E8F0';
  ctx.font = '400 13.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Mehmon sifatida yaratgan barcha sinf,', 550, 202);
  ctx.fillText('test va natijalaringiz kabinetingizga', 550, 224);
  ctx.fillText('avtomatik tarzda o‘tadi.', 550, 246);

  drawCard(ctx, 524, 300, 382, 170, 16, '#173B6B', '#60A5FA', 2);
  ctx.fillStyle = '#BAE6FD';
  ctx.font = '700 14px "JetBrains Mono", monospace';
  ctx.fillText('TestScan · Oflayn PWA Ilova', 550, 336);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 19px "Outfit", sans-serif';
  ctx.fillText('Hoziroq sinab ko‘ring!', 550, 370);
  ctx.fillStyle = '#E2E8F0';
  ctx.font = '500 13.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('20 ta varaq skaneri va 1 ta test', 550, 402);
  ctx.fillText('Rasch tahlili mutlaqo bepul!', 550, 424);
  ctx.restore();
}

export function drawTutorialFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  mode: VideoMode,
  chapterIdx: number,
  progress: number
) {
  ctx.save();
  ctx.scale(width / 960, height / 540);

  if (mode === 'promo') {
    drawCinemaStageBackdrop(ctx, progress, chapterIdx);
    if (chapterIdx === 0) drawPromoCinema0(ctx, progress);
    else if (chapterIdx === 1) drawPromoCinema1(ctx, progress);
    else if (chapterIdx === 2) drawPromoCinema2(ctx, progress);
    else if (chapterIdx === 3) drawPromoCinema3(ctx, progress);
    else if (chapterIdx === 4) drawPromoCinema4(ctx, progress);
    else if (chapterIdx === 5) drawPromoCinema5(ctx, progress);
    else drawPromoCinema6(ctx, progress);
  } else {
    ctx.fillStyle = '#07152E';
    ctx.fillRect(0, 0, 960, 540);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
    ctx.lineWidth = 1;
    for (let gx = 40; gx < 960; gx += 48) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, 540);
      ctx.stroke();
    }
    for (let gy = 40; gy < 540; gy += 48) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(960, gy);
      ctx.stroke();
    }

    const glow = ctx.createRadialGradient(480, 240, 20, 480, 240, 460);
    glow.addColorStop(0, 'rgba(30, 64, 175, 0.26)');
    glow.addColorStop(1, 'rgba(7, 21, 46, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 960, 540);

    if (chapterIdx === 0) drawScene0(ctx, progress);
    else if (chapterIdx === 1) drawScene1(ctx, progress);
    else if (chapterIdx === 2) drawScene2(ctx, progress);
    else if (chapterIdx === 3) drawGuideChsbScene(ctx, progress);
    else if (chapterIdx === 4) drawScene3(ctx, progress);
    else if (chapterIdx === 5) drawScene4(ctx, progress);
    else if (chapterIdx === 6) drawScene5(ctx, progress);
    else if (chapterIdx === 7) drawScene6(ctx, progress);
    else if (chapterIdx === 8) drawScene7(ctx, progress);
    else drawScene8(ctx, progress);
  }

  ctx.restore();
}
