import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  PlayCircle,
  Captions,
  Download,
  Copy,
  Check,
} from 'lucide-react';
import {
  GUIDE_CHAPTERS,
  PROMO_CHAPTERS,
  TutorialChapter,
  VideoMode,
  buildTimedSubtitlePhrases,
  clamp01,
  drawTutorialFrame,
  getVisibleSubtitleWords,
} from '../tutorialCanvas';

export { PROMO_CHAPTERS, GUIDE_CHAPTERS, TUTORIAL_CHAPTERS } from '../tutorialCanvas';
export type { TutorialChapter } from '../tutorialCanvas';

export interface IntroTutorialVideoProps {
  isAdmin?: boolean;
}

const PROMO_MP4_URL = '/api/admin/promo-video/download';
const AUDIO_VERSION_PARAM = 'v=6';
const COLLAPSE_STORAGE_KEY = 'testscan_intro_video_collapsed_v6';

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function IntroTutorialVideo({ isAdmin = false }: IntroTutorialVideoProps) {
  const [videoMode, setVideoMode] = useState<VideoMode>(() => (isAdmin ? 'promo' : 'guide'));
  const effectiveMode: VideoMode = isAdmin ? videoMode : 'guide';

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(COLLAPSE_STORAGE_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const [activeChapter, setActiveChapter] = useState(0);
  const [chapterProgress, setChapterProgress] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasStartedOnce, setHasStartedOnce] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [showCaptions, setShowCaptions] = useState(true);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioUnavailable, setAudioUnavailable] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [shareLoading, setShareLoading] = useState(false);
  const [voiceBars, setVoiceBars] = useState<[number, number, number, number, number]>([
    0.2, 0.2, 0.2, 0.2, 0.2,
  ]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number>(0);
  const preloadedUrlsRef = useRef<Set<string>>(new Set());

  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceAttachedRef = useRef(false);
  const freqDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);

  // If admin logs out while watching promo, immediately switch safely to Amaliyot guide
  useEffect(() => {
    if (!isAdmin && videoMode !== 'guide') {
      setIsPlaying(false);
      setHasStartedOnce(false);
      setActiveChapter(0);
      setChapterProgress(0);
      audioRef.current?.pause();
      setVideoMode('guide');
    }
  }, [isAdmin, videoMode]);

  const chapters = effectiveMode === 'promo' ? PROMO_CHAPTERS : GUIDE_CHAPTERS;
  const totalNominalSec = chapters.reduce((acc, c) => acc + c.durationSec, 0);
  const promoTotalSec = PROMO_CHAPTERS.reduce((acc, c) => acc + c.durationSec, 0);
  const guideTotalSec = GUIDE_CHAPTERS.reduce((acc, c) => acc + c.durationSec, 0);

  const safeChapterIdx = Math.max(0, Math.min(chapters.length - 1, activeChapter));
  const currentChapter = chapters[safeChapterIdx] ?? chapters[0];

  const timedSubtitlePhrases = useMemo(
    () => buildTimedSubtitlePhrases(currentChapter.caption),
    [currentChapter.caption]
  );
  const { visibleWords, activeWordIdx } = useMemo(
    () => getVisibleSubtitleWords(timedSubtitlePhrases, chapterProgress),
    [timedSubtitlePhrases, chapterProgress]
  );

  const getAudioUrl = useCallback(
    (idx: number, list: readonly TutorialChapter[]) => {
      const file = list[idx]?.audioFile ?? 'ch-0.mp3';
      return `/tutorial-audio/${file}?${AUDIO_VERSION_PARAM}`;
    },
    []
  );

  const toggleCollapsed = (next: boolean) => {
    setCollapsed(next);
    if (next && isPlaying) {
      setIsPlaying(false);
      audioRef.current?.pause();
    }
    try {
      localStorage.setItem(COLLAPSE_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // ignore storage failure
    }
  };

  const ensureAudioAnalyser = useCallback(() => {
    const audioEl = audioRef.current;
    if (!audioEl || typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      if (audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
      if (!sourceAttachedRef.current) {
        const srcNode = audioCtxRef.current.createMediaElementSource(audioEl);
        const analyser = audioCtxRef.current.createAnalyser();
        analyser.fftSize = 64;
        analyser.smoothingTimeConstant = 0.72;
        srcNode.connect(analyser);
        analyser.connect(audioCtxRef.current.destination);
        analyserRef.current = analyser;
        freqDataRef.current = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
        sourceAttachedRef.current = true;
      }
    } catch {
      // Safe fallback: native audio element playback continues
    }
  }, []);

  const preloadChapterAudio = useCallback(
    (idx: number, list: readonly TutorialChapter[]) => {
      if (idx < 0 || idx >= list.length) return;
      const url = getAudioUrl(idx, list);
      if (preloadedUrlsRef.current.has(url)) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      preloadedUrlsRef.current.add(url);
      fetch(url).catch(() => {
        preloadedUrlsRef.current.delete(url);
      });
    },
    [getAudioUrl]
  );

  const startAudioSynchronously = useCallback(
    (chapterIdx: number, mutedOverride?: boolean, listOverride?: readonly TutorialChapter[]) => {
      const audioEl = audioRef.current;
      const list = listOverride ?? chapters;
      const mutedNow = mutedOverride ?? isMuted;
      if (!audioEl || mutedNow || audioUnavailable) return;

      ensureAudioAnalyser();
      const targetUrl = getAudioUrl(chapterIdx, list);
      if (!audioEl.src.endsWith(targetUrl)) {
        audioEl.src = targetUrl;
      }
      audioEl.muted = false;
      setAudioLoading(true);
      const p = audioEl.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          setAudioLoading(false);
        });
      }
      if (chapterIdx + 1 < list.length) {
        preloadChapterAudio(chapterIdx + 1, list);
      }
    },
    [audioUnavailable, chapters, ensureAudioAnalyser, getAudioUrl, isMuted, preloadChapterAudio]
  );

  useEffect(() => {
    if (collapsed) return;
    preloadChapterAudio(0, chapters);
  }, [chapters, collapsed, preloadChapterAudio]);

  useEffect(() => {
    const audioEl = audioRef.current;
    if (!audioEl) return;

    if (!isPlaying || isMuted || collapsed || audioUnavailable) {
      audioEl.pause();
      setAudioLoading(false);
      setVoiceBars([0.2, 0.2, 0.2, 0.2, 0.2]);
      return;
    }

    const targetUrl = getAudioUrl(safeChapterIdx, chapters);
    if (!audioEl.src.endsWith(targetUrl)) {
      audioEl.src = targetUrl;
      audioEl.load();
    }
    if (safeChapterIdx + 1 < chapters.length) {
      preloadChapterAudio(safeChapterIdx + 1, chapters);
    }

    if (audioEl.paused) {
      setAudioLoading(true);
      const p = audioEl.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          setAudioLoading(false);
        });
      }
    }
  }, [
    safeChapterIdx,
    audioUnavailable,
    chapters,
    collapsed,
    getAudioUrl,
    isMuted,
    isPlaying,
    preloadChapterAudio,
  ]);

  useEffect(() => {
    if (collapsed) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(960 * dpr);
    const targetH = Math.round(540 * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const previewProgress =
      !hasStartedOnce && !isPlaying && safeChapterIdx === 0 && chapterProgress === 0
        ? effectiveMode === 'promo'
          ? 0.26
          : 0.88
        : chapterProgress;

    drawTutorialFrame(ctx, targetW, targetH, effectiveMode, safeChapterIdx, previewProgress);

    if (!isPlaying) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }

    lastFrameTimeRef.current = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - lastFrameTimeRef.current) / 1000));
      lastFrameTimeRef.current = now;

      const audioEl = audioRef.current;
      const usingAudioClock =
        !isMuted &&
        !audioUnavailable &&
        audioEl &&
        !audioEl.paused &&
        Number.isFinite(audioEl.duration) &&
        audioEl.duration > 0;

      if (usingAudioClock && analyserRef.current && freqDataRef.current) {
        analyserRef.current.getByteFrequencyData(freqDataRef.current);
        const d = freqDataRef.current;
        const b1 = clamp01((d[1] + d[2]) / 360 + 0.15);
        const b2 = clamp01((d[3] + d[4]) / 340 + 0.18);
        const b3 = clamp01((d[5] + d[6]) / 320 + 0.22);
        const b4 = clamp01((d[7] + d[8]) / 340 + 0.18);
        const b5 = clamp01((d[9] + d[10]) / 360 + 0.15);
        setVoiceBars([b1, b2, b3, b4, b5]);
      } else if (usingAudioClock || isPlaying) {
        const t = now * 0.012;
        setVoiceBars([
          0.25 + 0.35 * Math.abs(Math.sin(t)),
          0.35 + 0.45 * Math.abs(Math.sin(t + 1.1)),
          0.4 + 0.55 * Math.abs(Math.sin(t + 2.2)),
          0.35 + 0.45 * Math.abs(Math.sin(t + 3.3)),
          0.25 + 0.35 * Math.abs(Math.sin(t + 4.4)),
        ]);
      }

      if (usingAudioClock && audioEl) {
        const nextP = clamp01(audioEl.currentTime / audioEl.duration);
        setChapterProgress(nextP);
      } else if (!audioLoading || isMuted || audioUnavailable) {
        setChapterProgress((prev) => {
          const next = prev + dt / currentChapter.durationSec;
          if (next >= 1) {
            if (safeChapterIdx < chapters.length - 1) {
              setActiveChapter((ch) => Math.min(chapters.length - 1, ch + 1));
              return 0;
            }
            setIsPlaying(false);
            return 1;
          }
          return next;
        });
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [
    safeChapterIdx,
    audioLoading,
    audioUnavailable,
    chapterProgress,
    chapters.length,
    collapsed,
    currentChapter.durationSec,
    hasStartedOnce,
    isMuted,
    isPlaying,
    effectiveMode,
  ]);

  const handleModeChange = (nextMode: VideoMode) => {
    if (!isAdmin || nextMode === videoMode) return;
    setIsPlaying(false);
    setHasStartedOnce(false);
    setActiveChapter(0);
    setChapterProgress(0);
    setAudioUnavailable(false);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
    }
    setVideoMode(nextMode);
  };

  const handleTogglePlay = () => {
    setHasStartedOnce(true);
    if (!isPlaying) {
      let targetChapter = safeChapterIdx;
      if (safeChapterIdx === chapters.length - 1 && chapterProgress >= 0.99) {
        targetChapter = 0;
        setActiveChapter(0);
        setChapterProgress(0);
        if (audioRef.current) {
          audioRef.current.currentTime = 0;
        }
      }
      setIsPlaying(true);
      startAudioSynchronously(targetChapter);
    } else {
      setIsPlaying(false);
      audioRef.current?.pause();
    }
  };

  const handleSelectChapter = (idx: number) => {
    const safeIdx = Math.max(0, Math.min(chapters.length - 1, idx));
    setHasStartedOnce(true);
    setActiveChapter(safeIdx);
    setChapterProgress(0);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = getAudioUrl(safeIdx, chapters);
      audioRef.current.currentTime = 0;
    }
    setIsPlaying(true);
    startAudioSynchronously(safeIdx);
  };

  const handleRestart = () => {
    handleSelectChapter(0);
  };

  const handleCopySharePost = async () => {
    if (!isAdmin || shareLoading) return;
    setShareLoading(true);
    setShareError(null);
    try {
      const res = await fetch('/api/admin/promo-text', {
        credentials: 'same-origin',
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'Reklama matnini olishga ruxsat yo‘q.');
      }
      const data = (await res.json()) as { text?: string };
      if (!data.text) {
        throw new Error('Reklama matni topilmadi.');
      }
      await navigator.clipboard.writeText(data.text);
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 2600);
    } catch (err) {
      setShareError(
        err instanceof Error ? err.message : 'Matnni nusxalashda xatolik yuz berdi.'
      );
      window.setTimeout(() => setShareError(null), 3500);
    } finally {
      setShareLoading(false);
    }
  };

  const elapsedBeforeCurrent = chapters
    .slice(0, safeChapterIdx)
    .reduce((acc, c) => acc + c.durationSec, 0);
  const totalElapsedSec = elapsedBeforeCurrent + chapterProgress * currentChapter.durationSec;

  const isPromoActive = effectiveMode === 'promo';

  if (collapsed) {
    return (
      <div className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-lg bg-blue-50 text-[#0F294A] border border-blue-100 flex items-center justify-center shrink-0">
            <PlayCircle className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900 truncate">
              {isAdmin
                ? 'Reklama va Amaliyot videosi · testscan.ai.studio'
                : 'Amaliyot videosi · Dasturdan foydalanish qo‘llanmasi'}
            </p>
            <p className="text-xs text-slate-500">
              {formatClock(totalNominalSec)} ·{' '}
              {isAdmin
                ? 'Admin uchun reklama videosi (HD MP4) va amaliyot videosi'
                : 'CHSB, Olimpiada, Milliy sertifikat va Rasch qo‘llanmasi'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => toggleCollapsed(false)}
          className="min-h-[42px] px-4 py-2 rounded-lg bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#173B6B] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Play className="w-3.5 h-3.5 fill-current" />
          <span>Videoni ochish</span>
        </button>
      </div>
    );
  }

  return (
    <section
      aria-label={isAdmin ? 'TestScan reklama va amaliyot videosi' : 'TestScan amaliyot videosi'}
      className="mb-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4"
    >
      {/* Hidden audio element for Uzbek studio voiceover */}
      <audio
        ref={audioRef}
        preload="none"
        onCanPlay={() => setAudioLoading(false)}
        onPlaying={() => setAudioLoading(false)}
        onWaiting={() => {
          if (isPlaying && !isMuted) setAudioLoading(true);
        }}
        onError={() => {
          setAudioLoading(false);
          setAudioUnavailable(true);
        }}
        onEnded={() => {
          if (safeChapterIdx < chapters.length - 1) {
            const nextIdx = safeChapterIdx + 1;
            setActiveChapter(nextIdx);
            setChapterProgress(0);
          } else {
            setIsPlaying(false);
            setChapterProgress(1);
          }
        }}
      />

      {/* Section Header + Admin-Only Mode Switcher */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-[#0F294A] font-display">
            {isPromoActive
              ? 'TestScan Reklama videosi (Admin) — testscan.ai.studio'
              : 'Amaliyot videosi — Dasturdan foydalanish qo‘llanmasi'}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            {formatClock(totalNominalSec)} · {chapters.length} ta qism ·{' '}
            {isPromoActive
              ? 'YouTube va Telegramda ulashish uchun taqdimot videosi'
              : 'CHSB, Olimpiada, Milliy 45 va Rasch tahlili bo‘yicha amaliy ko‘rsatma'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <div
              role="tablist"
              aria-label="Video turini tanlash"
              className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200"
            >
              <button
                type="button"
                role="tab"
                aria-selected={isPromoActive}
                onClick={() => handleModeChange('promo')}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  isPromoActive
                    ? 'bg-[#0F294A] text-white shadow-sm'
                    : 'text-slate-600 hover:text-[#0F294A]'
                }`}
              >
                Reklama ({formatClock(promoTotalSec)})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={!isPromoActive}
                onClick={() => handleModeChange('guide')}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  !isPromoActive
                    ? 'bg-[#0F294A] text-white shadow-sm'
                    : 'text-slate-600 hover:text-[#0F294A]'
                }`}
              >
                Amaliyot videosi ({formatClock(guideTotalSec)})
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => toggleCollapsed(true)}
            className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <ChevronUp className="w-4 h-4" />
            <span>Yig‘ish</span>
          </button>
        </div>
      </div>

      {/* Full-Width 16:9 Widescreen Showcase Stage + Chapter List */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-7 flex flex-col gap-3">
          <div className="relative rounded-xl overflow-hidden bg-[#061329] border border-slate-200 select-none flex flex-col">
            <div className="relative w-full aspect-video bg-[#07152E]">
              <canvas
                ref={canvasRef}
                className="w-full h-full block cursor-pointer"
                onClick={handleTogglePlay}
              />

              <div className="pointer-events-none absolute top-0 inset-x-0 px-3.5 py-2.5 bg-gradient-to-b from-[#040D1E]/85 via-[#040D1E]/35 to-transparent flex items-center justify-between gap-2 text-xs text-white">
                <span className="font-semibold truncate">
                  {currentChapter.numberLabel}. {currentChapter.title}
                </span>
                <span className="font-mono tabular-nums text-sky-100 shrink-0">
                  {formatClock(totalElapsedSec)} / {formatClock(totalNominalSec)}
                </span>
              </div>

              {!isPlaying && !hasStartedOnce && (
                <div className="absolute inset-0 bg-[#040D1E]/40 flex items-center justify-center p-4">
                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    className={`min-h-[52px] px-6 py-3 rounded-2xl text-sm font-semibold shadow-xl transition-transform active:scale-[0.98] inline-flex items-center gap-2.5 whitespace-nowrap ${
                      isPromoActive
                        ? 'bg-white hover:bg-blue-50 text-[#0F294A] border border-blue-200'
                        : 'bg-[#0F294A] hover:bg-[#173B6B] text-white border border-white/25'
                    }`}
                  >
                    <Play className="w-5 h-5 fill-current" />
                    <span>
                      {isPromoActive
                        ? `Reklama videosini ko‘rish (${formatClock(totalNominalSec)})`
                        : `Amaliyot videosini boshlash (${formatClock(totalNominalSec)})`}
                    </span>
                  </button>
                </div>
              )}
            </div>

            {showCaptions && (
              <div className="px-4 py-3 bg-[#040D1E] border-t border-slate-800/80 min-h-[68px] flex items-center justify-center">
                {!hasStartedOnce && !isPlaying && chapterProgress === 0 ? (
                  <p className="text-xs sm:text-sm font-medium text-sky-200/75 text-center">
                    Subtitrlar ovoz bilan birga so‘zma-so‘z chiqadi
                  </p>
                ) : (
                  <p
                    className="text-xs sm:text-sm leading-relaxed text-center max-w-3xl mx-auto flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5"
                    aria-live="polite"
                  >
                    {visibleWords.map((w) => {
                      const isCurrent = w.wordIdx === activeWordIdx;
                      return (
                        <span
                          key={w.wordIdx}
                          style={{ color: w.color }}
                          className={`inline-block transition-transform duration-150 ${
                            isCurrent
                              ? 'font-bold scale-[1.06] underline decoration-2 underline-offset-4'
                              : 'font-semibold opacity-95'
                          }`}
                        >
                          {w.text}
                        </span>
                      );
                    })}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Scrubber & Transport Controls */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
            <div
              className="grid gap-1"
              style={{
                gridTemplateColumns: chapters.map((c) => `${c.durationSec}fr`).join(' '),
              }}
              role="group"
              aria-label="Video qismlari chizig‘i"
            >
              {chapters.map((ch, idx) => {
                const fillPct =
                  idx < safeChapterIdx
                    ? 100
                    : idx > safeChapterIdx
                    ? 0
                    : Math.round(chapterProgress * 100);
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => handleSelectChapter(idx)}
                    title={`${ch.numberLabel}. ${ch.title}`}
                    aria-label={`${ch.numberLabel}. ${ch.title}`}
                    className="h-2.5 rounded-full bg-slate-200 overflow-hidden relative cursor-pointer focus-visible:outline-2 focus-visible:outline-[#0F294A]"
                  >
                    <span
                      className={`block h-full transition-all duration-75 ${
                        isPromoActive ? 'bg-[#1D4ED8]' : 'bg-[#0F294A]'
                      }`}
                      style={{ width: `${fillPct}%` }}
                    />
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-[#0F294A] text-white text-xs sm:text-sm font-semibold hover:bg-[#173B6B] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {isPlaying ? (
                    <>
                      <Pause className="w-4 h-4 fill-current" />
                      <span>Pauza</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4 fill-current" />
                      <span>{hasStartedOnce ? 'Davom etish' : 'Ko‘rish'}</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectChapter(safeChapterIdx - 1)}
                  disabled={safeChapterIdx === 0}
                  aria-label="Oldingi qism"
                  className="min-h-[42px] min-w-[42px] rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 inline-flex items-center justify-center transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectChapter(safeChapterIdx + 1)}
                  disabled={safeChapterIdx === chapters.length - 1}
                  aria-label="Keyingi qism"
                  className="min-h-[42px] min-w-[42px] rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 inline-flex items-center justify-center transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={handleRestart}
                  aria-label="Boshidan ko‘rish"
                  title="Boshidan ko‘rish"
                  className="min-h-[42px] min-w-[42px] rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center transition-colors"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const nextMuted = !isMuted;
                    if (audioUnavailable) setAudioUnavailable(false);
                    setIsMuted(nextMuted);
                    if (!nextMuted && isPlaying) {
                      startAudioSynchronously(safeChapterIdx, false);
                    }
                  }}
                  className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                >
                  {isMuted || audioUnavailable ? (
                    <>
                      <VolumeX className="w-4 h-4 text-slate-500" />
                      <span>Ovozsiz</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="w-4 h-4 text-[#0F294A]" />
                      <span>{audioLoading ? 'Yuklanmoqda...' : 'Ovozli'}</span>
                      <span className="inline-flex items-end gap-0.5 h-3.5" aria-hidden="true">
                        {voiceBars.map((lvl, i) => (
                          <span
                            key={i}
                            className="w-0.5 rounded-full transition-all duration-75"
                            style={{
                              height: `${Math.round(3 + lvl * 11)}px`,
                              backgroundColor: isPlaying ? '#0F294A' : '#94A3B8',
                            }}
                          />
                        ))}
                      </span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setShowCaptions((c) => !c)}
                  aria-pressed={showCaptions}
                  className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                    showCaptions
                      ? 'border-blue-200 bg-blue-50 text-[#0F294A]'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Captions className="w-4 h-4" />
                  <span>Subtitr</span>
                </button>
              </div>
            </div>

            {/* Strictly Admin-Only YouTube & Telegram Creator Export Row */}
            {isAdmin && (
              <div className="pt-2 border-t border-slate-200 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-slate-600">
                    Admin: YouTube va Telegramga joylash uchun HD video ({formatClock(promoTotalSec)}) va post matni
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={PROMO_MP4_URL}
                      download="TestScan-Reklama-testscan.ai.studio.mp4"
                      className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#0F294A] hover:bg-[#173B6B] text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>HD MP4 yuklab olish</span>
                    </a>
                    <button
                      type="button"
                      onClick={handleCopySharePost}
                      disabled={shareLoading}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-60 text-slate-800 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      {shareCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#0F294A]" />
                          <span className="text-[#0F294A]">Post matni nusxalandi</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Reklama matnini nusxalash</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
                {shareError && (
                  <p className="text-xs text-rose-600 text-right">{shareError}</p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Zone: Chapter Deck */}
        <div className="lg:col-span-5 flex flex-col">
          <div className="space-y-1.5 lg:max-h-[468px] lg:overflow-y-auto pr-0.5">
            {chapters.map((ch, idx) => {
              const isActive = idx === safeChapterIdx;
              return (
                <button
                  key={`${effectiveMode}-${ch.id}`}
                  type="button"
                  onClick={() => handleSelectChapter(idx)}
                  className={`w-full text-left rounded-xl border p-2.5 sm:p-3 transition-colors flex items-start gap-2.5 min-h-[54px] ${
                    isActive
                      ? 'border-[#0F294A] bg-blue-50/75'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <span
                    className={`w-7 h-7 rounded-lg text-xs font-mono font-bold tabular-nums flex items-center justify-center shrink-0 mt-0.5 ${
                      isActive
                        ? 'bg-[#0F294A] text-white'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {ch.numberLabel}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs sm:text-sm font-semibold truncate text-slate-900">
                        {ch.title}
                      </p>
                      <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                        {ch.durationSec}s
                      </span>
                    </div>
                    <p className="text-[11.5px] sm:text-xs text-slate-600 mt-0.5 leading-snug">
                      {ch.shortTip}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
