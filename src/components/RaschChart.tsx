import { useState } from 'react';
import type { RaschItemStat } from '../types.ts';
import { computeMilliyBallMetrics } from '../utils.ts';

interface RaschChartProps {
  items: RaschItemStat[];
  meanTheta?: number | null;
  sdTheta?: number | null;
  studentThetas?: Array<{ studentName: string; theta: number | null; scorePercent: number }>;
}

const BELL_ZONES = [
  { zFrom: -4, zTo: -0.4, tFrom: 10, tTo: 46, color: '#EF4444', label: 'C dan quyi', textColor: '#FFFFFF' },
  { zFrom: -0.4, zTo: 0.0, tFrom: 46, tTo: 50, color: '#FACC15', label: 'C', textColor: '#422006' },
  { zFrom: 0.0, zTo: 0.5, tFrom: 50, tTo: 55, color: '#FACC15', label: 'C+', textColor: '#422006' },
  { zFrom: 0.5, zTo: 1.0, tFrom: 55, tTo: 60, color: '#16A34A', label: 'B', textColor: '#FFFFFF' },
  { zFrom: 1.0, zTo: 1.5, tFrom: 60, tTo: 65, color: '#16A34A', label: 'B+', textColor: '#FFFFFF' },
  { zFrom: 1.5, zTo: 2.0, tFrom: 65, tTo: 70, color: '#0284C7', label: 'A', textColor: '#FFFFFF' },
  { zFrom: 2.0, zTo: 4.0, tFrom: 70, tTo: 90, color: '#0284C7', label: 'A+', textColor: '#FFFFFF' },
] as const;

function normalPdf(z: number): number {
  return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
}

export function RaschChart({
  items,
  meanTheta = null,
  sdTheta = null,
  studentThetas = [],
}: RaschChartProps) {
  const [selectedQuestion, setSelectedQuestion] = useState<number | null>(null);

  const estimatedValues = items
    .map((it) => it.difficulty)
    .filter((d): d is number => d !== null);

  if (estimatedValues.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600">
        Savol qiyinligi va normal taqsimot grafigini chizish uchun kamida 2 ta chegaraviy bo‘lmagan o‘quvchi va 2 ta savol natijasi kerak.
      </div>
    );
  }

  // Bell curve dimensions (T = 50 + 10Z, z in [-4, 4])
  const bellW = 720;
  const bellH = 235;
  const bPadL = 28;
  const bPadR = 28;
  const bPadT = 22;
  const bBaseY = 172;
  const bMaxH = bBaseY - bPadT;
  const bPlotW = bellW - bPadL - bPadR;
  const peakPdf = normalPdf(0);

  const zToX = (z: number) => bPadL + ((z + 4) / 8) * bPlotW;
  const zToY = (z: number) => bBaseY - (normalPdf(z) / peakPdf) * bMaxH;

  const fullCurvePoints: string[] = [];
  for (let i = 0; i <= 160; i++) {
    const z = -4 + (i / 160) * 8;
    fullCurvePoints.push(`${i === 0 ? 'M' : 'L'}${zToX(z).toFixed(2)},${zToY(z).toFixed(2)}`);
  }
  const fullCurvePath = fullCurvePoints.join(' ');

  const studentZPoints = studentThetas
    .map((st) => {
      const m = computeMilliyBallMetrics(st.theta, st.scorePercent, { meanTheta, sdTheta });
      if (m.ball === null) return null;
      const z = (m.ball - 50) / 10;
      return {
        name: st.studentName,
        ball: m.ball,
        z: Math.max(-3.9, Math.min(3.9, z)),
        daraja: m.daraja,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  // Item difficulty bar chart dimensions
  const maxAbs = Math.max(2.0, ...estimatedValues.map((v) => Math.abs(v)));
  const yMax = Math.ceil(maxAbs * 2) / 2;
  const chartHeight = 220;
  const padTop = 20;
  const padBottom = 28;
  const padLeft = 40;
  const padRight = 14;
  const plotHeight = chartHeight - padTop - padBottom;
  const zeroY = padTop + plotHeight / 2;

  const barStep = items.length <= 20 ? 28 : items.length <= 50 ? 18 : 13;
  const barWidth = Math.max(7, barStep - 6);
  const svgWidth = Math.max(540, padLeft + padRight + items.length * barStep);

  const selectedItem =
    selectedQuestion !== null
      ? items.find((i) => i.question_number === selectedQuestion) ?? null
      : null;

  return (
    <div className="space-y-4">
      {/* 1. Rasmiylashtirilgan T = 50 + 10Z Normal Distribution Bell Curve */}
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <div>
            <h4 className="text-sm font-semibold text-slate-900">
              Standart ball shkalasi (T = 50 + 10Z) va darajalar taqsimoti
            </h4>
            <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
              Z = (θ − μ) / σ
              {meanTheta !== null && meanTheta !== undefined
                ? ` · μ = ${meanTheta.toFixed(3)}`
                : ''}
              {sdTheta !== null && sdTheta !== undefined ? ` · σ = ${sdTheta.toFixed(3)}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700 font-medium">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-red-500" />
              C dan quyi (&lt;46)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-yellow-400" />
              C / C+ (46–54.9)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-green-600" />
              B / B+ (55–64.9)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-sky-600" />
              A / A+ (65+)
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <svg
            viewBox={`0 0 ${bellW} ${bellH}`}
            className="w-full min-w-[540px] max-w-4xl mx-auto h-auto select-none"
            role="img"
            aria-label="Rasch T = 50 + 10Z normal taqsimot egri chizig‘i"
          >
            {/* Colored area polygons */}
            {BELL_ZONES.map((zone) => {
              const steps = 40;
              const pts: string[] = [`M${zToX(zone.zFrom).toFixed(2)},${bBaseY}`];
              for (let i = 0; i <= steps; i++) {
                const z = zone.zFrom + (i / steps) * (zone.zTo - zone.zFrom);
                pts.push(`L${zToX(z).toFixed(2)},${zToY(z).toFixed(2)}`);
              }
              pts.push(`L${zToX(zone.zTo).toFixed(2)},${bBaseY} Z`);
              const midZ = (zone.zFrom + zone.zTo) / 2;
              const labelZ =
                zone.label === 'C dan quyi'
                  ? -1.1
                  : zone.label === 'A+'
                  ? 2.25
                  : zone.label === 'A'
                  ? 1.72
                  : midZ;
              return (
                <g key={zone.label}>
                  <path d={pts.join(' ')} fill={zone.color} />
                  <text
                    x={zToX(labelZ)}
                    y={bBaseY - 12}
                    textAnchor="middle"
                    fill={zone.textColor}
                    className="text-[10.5px] font-bold font-sans"
                  >
                    {zone.label}
                  </text>
                </g>
              );
            })}

            {/* Dashed vertical boundary lines matching PDF Page 1 */}
            {[-0.4, 0.0, 0.5, 1.0, 1.5, 2.0].map((zb) => (
              <line
                key={zb}
                x1={zToX(zb)}
                y1={zToY(zb)}
                x2={zToX(zb)}
                y2={bBaseY}
                stroke="#0F172A"
                strokeWidth={0.9}
                strokeDasharray="3 3"
                opacity={0.65}
              />
            ))}

            {/* Student dot markers along baseline */}
            {studentZPoints.map((pt, idx) => (
              <circle
                key={`${pt.name}-${idx}`}
                cx={zToX(pt.z)}
                cy={bBaseY - 3}
                r={3}
                fill="#0F172A"
                stroke="#FFFFFF"
                strokeWidth={0.9}
              >
                <title>
                  {pt.name}: {pt.ball.toFixed(2)} ball ({pt.daraja})
                </title>
              </circle>
            ))}

            {/* Crisp black bell outline */}
            <path d={fullCurvePath} fill="none" stroke="#0F172A" strokeWidth={1.8} />

            {/* T-score axis (10..90) */}
            <line x1={bPadL} y1={bBaseY} x2={bellW - bPadR} y2={bBaseY} stroke="#0F172A" strokeWidth={1.2} />
            {[10, 20, 30, 40, 50, 60, 70, 80, 90].map((tVal) => {
              const z = (tVal - 50) / 10;
              const x = zToX(z);
              return (
                <g key={`T-${tVal}`}>
                  <line x1={x} y1={bBaseY} x2={x} y2={bBaseY + 4} stroke="#334155" strokeWidth={1} />
                  <text
                    x={x}
                    y={bBaseY + 15}
                    textAnchor="middle"
                    className="fill-slate-700 text-[10px] font-mono tabular-nums"
                  >
                    {tVal}
                  </text>
                </g>
              );
            })}

            {/* Z-score axis (-4..+4) */}
            <line
              x1={bPadL}
              y1={bBaseY + 23}
              x2={bellW - bPadR}
              y2={bBaseY + 23}
              stroke="#64748B"
              strokeWidth={1}
            />
            {[-4, -3, -2, -1, 0, 1, 2, 3, 4].map((zVal) => {
              const x = zToX(zVal);
              return (
                <g key={`Z-${zVal}`}>
                  <line
                    x1={x}
                    y1={bBaseY + 23}
                    x2={x}
                    y2={bBaseY + 27}
                    stroke="#64748B"
                    strokeWidth={1}
                  />
                  <text
                    x={x}
                    y={bBaseY + 38}
                    textAnchor="middle"
                    className="fill-slate-600 text-[10px] font-mono tabular-nums"
                  >
                    {zVal}
                  </text>
                </g>
              );
            })}

            <text
              x={bellW / 2}
              y={bellH - 4}
              textAnchor="middle"
              className="fill-slate-900 text-[11px] font-mono font-bold"
            >
              T = 50 + 10Z
            </text>
          </svg>
        </div>
      </div>

      {/* 2. Savollar qiyinligi grafigi (b, logit) */}
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h4 className="text-sm font-semibold text-slate-900">
              Savollar qiyinligi grafigi (b, logit)
            </h4>
            <p className="text-xs text-slate-500">
              Yuqori (+b) — qiyin savollar · Past (-b) — oson savollar. Tafsilot uchun ustunga bosing.
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600" />
              Oson (b &lt; 0)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-blue-600" />
              Qiyin (b &ge; 0)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-slate-300" />
              Chegaraviy
            </span>
          </div>
        </div>

        <div className="overflow-x-auto pb-1">
          <svg
            width={svgWidth}
            height={chartHeight}
            viewBox={`0 0 ${svgWidth} ${chartHeight}`}
            className="block select-none"
            role="img"
            aria-label="Savollar qiyinligi bo'yicha Rasch grafigi"
          >
            {[-yMax, -yMax / 2, 0, yMax / 2, yMax].map((tick) => {
              const y = zeroY - (tick / yMax) * (plotHeight / 2);
              const isZero = tick === 0;
              return (
                <g key={tick}>
                  <line
                    x1={padLeft}
                    y1={y}
                    x2={svgWidth - padRight}
                    y2={y}
                    stroke={isZero ? '#64748B' : '#E2E8F0'}
                    strokeWidth={isZero ? 1.2 : 1}
                    strokeDasharray={isZero ? undefined : '3 3'}
                  />
                  <text
                    x={padLeft - 6}
                    y={y + 4}
                    textAnchor="end"
                    className="fill-slate-500 text-[10px] font-mono tabular-nums"
                  >
                    {tick > 0 ? `+${tick.toFixed(1)}` : tick.toFixed(1)}
                  </text>
                </g>
              );
            })}

            {items.map((item, idx) => {
              const x = padLeft + idx * barStep + (barStep - barWidth) / 2;
              const isSelected = selectedQuestion === item.question_number;
              const d = item.difficulty;

              let barY = zeroY - 3;
              let barH = 6;
              let fill = '#CBD5E1';

              if (d !== null) {
                const mag = (Math.abs(d) / yMax) * (plotHeight / 2);
                barH = Math.max(3, mag);
                if (d >= 0) {
                  barY = zeroY - barH;
                  fill = isSelected ? '#1D4ED8' : '#2563EB';
                } else {
                  barY = zeroY;
                  fill = isSelected ? '#047857' : '#059669';
                }
              }

              const showLabel =
                items.length <= 20 ||
                item.question_number === 1 ||
                item.question_number % 5 === 0 ||
                isSelected;

              return (
                <g
                  key={item.question_number}
                  onClick={() => setSelectedQuestion(item.question_number)}
                  className="cursor-pointer"
                >
                  <rect
                    x={padLeft + idx * barStep}
                    y={padTop}
                    width={barStep}
                    height={plotHeight}
                    fill={isSelected ? 'rgba(37, 99, 235, 0.08)' : 'transparent'}
                  />
                  <rect x={x} y={barY} width={barWidth} height={barH} rx={2} fill={fill} />
                  {showLabel && (
                    <text
                      x={padLeft + idx * barStep + barStep / 2}
                      y={chartHeight - 8}
                      textAnchor="middle"
                      className={`text-[9px] font-mono tabular-nums ${
                        isSelected ? 'fill-blue-700 font-semibold' : 'fill-slate-500'
                      }`}
                    >
                      {item.item_label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        {selectedItem && (
          <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
            <div className="flex items-center gap-2 font-medium">
              <span className="font-mono tabular-nums text-slate-900">
                {selectedItem.item_label}-savol
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Kalit:{' '}
                {selectedItem.correct_answer === '1' ? '✓ (To‘g‘ri)' : selectedItem.correct_answer}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                To‘g‘ri: {selectedItem.correct_count}/{selectedItem.total_students} (
                {selectedItem.correct_percent}%)
              </span>
            </div>
            <div className="font-mono tabular-nums font-semibold text-slate-900">
              {selectedItem.difficulty !== null ? (
                <>
                  b ={' '}
                  {selectedItem.difficulty > 0
                    ? `+${selectedItem.difficulty.toFixed(3)}`
                    : selectedItem.difficulty.toFixed(3)}
                  {selectedItem.se !== null ? ` (±${selectedItem.se.toFixed(2)})` : ''}
                </>
              ) : (
                <span className="text-slate-500">
                  {selectedItem.excluded_reason === 'all_correct'
                    ? 'Chegaraviy (100% to‘g‘ri)'
                    : selectedItem.excluded_reason === 'all_wrong'
                    ? 'Chegaraviy (0% to‘g‘ri)'
                    : 'Hisoblanmadi'}
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
