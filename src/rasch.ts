import type { AnswerValue, QuestionCount, RaschAnalysis, RaschItemStat } from './types.ts';
import { getItemLabel } from './utils.ts';

export interface RaschStudentInput {
  id: string;
  answers: Array<AnswerValue | null>;
}

export interface RaschComputationOutput {
  studentThetas: Map<string, { theta: number | null; se: number | null }>;
  analysis: RaschAnalysis;
}

function logistic(x: number): number {
  if (x > 20) return 1 - 1e-9;
  if (x < -20) return 1e-9;
  return 1 / (1 + Math.exp(-x));
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function round3(val: number): number {
  return Math.round(val * 1000) / 1000;
}

/**
 * Computes Rasch dichotomous model parameters using Joint Maximum Likelihood Estimation (JMLE).
 * Iteratively removes students and items with all-correct or all-wrong response patterns before estimating.
 */
export function computeRaschJMLE(
  answerKey: AnswerValue[],
  students: RaschStudentInput[],
  questionCount?: QuestionCount
): RaschComputationOutput {
  const N = students.length;
  const L = answerKey.length;
  const effectiveQCount: QuestionCount =
    questionCount ?? (L === 55 ? 45 : (L as QuestionCount));
  const isMilliy45 = effectiveQCount === 45 && L === 55;

  const studentThetas = new Map<string, { theta: number | null; se: number | null }>();
  for (const s of students) {
    studentThetas.set(s.id, { theta: null, se: null });
  }

  // Build 0/1 response matrix: matrix[n][i] = 1 if student answered correctly, else 0
  const matrix: number[][] = students.map((student) =>
    answerKey.map((keyVal, idx) => (student.answers[idx] === keyVal ? 1 : 0))
  );

  // Raw counts per item across all students
  const rawItemCorrectCounts: number[] = Array.from({ length: L }, (_, i) => {
    let sum = 0;
    for (let n = 0; n < N; n++) {
      sum += matrix[n][i];
    }
    return sum;
  });

  // Track active indices during iterative extreme-pattern pruning
  let activeStudents = Array.from({ length: N }, (_, n) => n);
  let activeItems = Array.from({ length: L }, (_, i) => i);

  const itemExcludedReason = new Map<number, 'all_correct' | 'all_wrong'>();

  if (N > 0) {
    for (let i = 0; i < L; i++) {
      if (rawItemCorrectCounts[i] === 0) {
        itemExcludedReason.set(i, 'all_wrong');
      } else if (rawItemCorrectCounts[i] === N) {
        itemExcludedReason.set(i, 'all_correct');
      }
    }
  }

  let changed = true;
  while (changed && activeStudents.length > 0 && activeItems.length > 0) {
    changed = false;

    const nextItems: number[] = [];
    for (const i of activeItems) {
      let colSum = 0;
      for (const n of activeStudents) {
        colSum += matrix[n][i];
      }
      if (colSum === 0) {
        itemExcludedReason.set(i, 'all_wrong');
        changed = true;
      } else if (colSum === activeStudents.length) {
        itemExcludedReason.set(i, 'all_correct');
        changed = true;
      } else {
        nextItems.push(i);
      }
    }
    activeItems = nextItems;

    if (activeItems.length === 0) break;

    const nextStudents: number[] = [];
    for (const n of activeStudents) {
      let rowSum = 0;
      for (const i of activeItems) {
        rowSum += matrix[n][i];
      }
      if (rowSum === 0 || rowSum === activeItems.length) {
        changed = true;
      } else {
        nextStudents.push(n);
      }
    }
    activeStudents = nextStudents;
  }

  const canEstimate = activeStudents.length >= 2 && activeItems.length >= 2;

  if (!canEstimate) {
    const items: RaschItemStat[] = answerKey.map((keyVal, i) => ({
      question_number: i + 1,
      item_label: getItemLabel(effectiveQCount, i, isMilliy45),
      correct_answer: keyVal,
      correct_count: rawItemCorrectCounts[i],
      total_students: N,
      correct_percent: N > 0 ? Math.round((rawItemCorrectCounts[i] / N) * 1000) / 10 : 0,
      difficulty: null,
      se: null,
      excluded_reason: itemExcludedReason.get(i) ?? (N > 0 ? 'insufficient_data' : null),
    }));

    return {
      studentThetas,
      analysis: {
        total_students: N,
        estimated_students: 0,
        excluded_students: N,
        estimated_items: 0,
        excluded_items: L,
        converged: false,
        iterations: 0,
        low_sample_warning: N < 30,
        mean_theta: null,
        sd_theta: null,
        items,
      },
    };
  }

  const nPrime = activeStudents.length;
  const lPrime = activeItems.length;

  const rowSums = activeStudents.map((n) => {
    let sum = 0;
    for (const i of activeItems) sum += matrix[n][i];
    return sum;
  });

  const colSums = activeItems.map((i) => {
    let sum = 0;
    for (const n of activeStudents) sum += matrix[n][i];
    return sum;
  });

  const b = colSums.map((c) => {
    const p = clamp(c / nPrime, 0.01, 0.99);
    return -Math.log(p / (1 - p));
  });

  const initMeanB = b.reduce((acc, v) => acc + v, 0) / lPrime;
  for (let idx = 0; idx < lPrime; idx++) {
    b[idx] -= initMeanB;
  }

  const theta = rowSums.map((r) => {
    const q = clamp(r / lPrime, 0.01, 0.99);
    return Math.log(q / (1 - q));
  });

  let iterations = 0;
  let converged = false;
  const maxIterations = 60;
  const tolerance = 1e-4;

  for (let iter = 1; iter <= maxIterations; iter++) {
    iterations = iter;
    let maxDelta = 0;

    for (let sIdx = 0; sIdx < nPrime; sIdx++) {
      let sumP = 0;
      let info = 0;
      for (let iIdx = 0; iIdx < lPrime; iIdx++) {
        const p = logistic(theta[sIdx] - b[iIdx]);
        sumP += p;
        info += p * (1 - p);
      }
      if (info > 1e-6) {
        const delta = clamp((rowSums[sIdx] - sumP) / info, -1.0, 1.0);
        theta[sIdx] = clamp(theta[sIdx] + delta, -6.0, 6.0);
        maxDelta = Math.max(maxDelta, Math.abs(delta));
      }
    }

    for (let iIdx = 0; iIdx < lPrime; iIdx++) {
      let sumP = 0;
      let info = 0;
      for (let sIdx = 0; sIdx < nPrime; sIdx++) {
        const p = logistic(theta[sIdx] - b[iIdx]);
        sumP += p;
        info += p * (1 - p);
      }
      if (info > 1e-6) {
        const delta = clamp((sumP - colSums[iIdx]) / info, -1.0, 1.0);
        b[iIdx] = clamp(b[iIdx] + delta, -6.0, 6.0);
        maxDelta = Math.max(maxDelta, Math.abs(delta));
      }
    }

    const meanB = b.reduce((acc, v) => acc + v, 0) / lPrime;
    for (let iIdx = 0; iIdx < lPrime; iIdx++) {
      b[iIdx] -= meanB;
    }
    for (let sIdx = 0; sIdx < nPrime; sIdx++) {
      theta[sIdx] -= meanB;
    }

    if (maxDelta < tolerance) {
      converged = true;
      break;
    }
  }

  let thetaSum = 0;
  for (let sIdx = 0; sIdx < nPrime; sIdx++) {
    let info = 0;
    for (let iIdx = 0; iIdx < lPrime; iIdx++) {
      const p = logistic(theta[sIdx] - b[iIdx]);
      info += p * (1 - p);
    }
    const se = info > 1e-6 ? round3(1 / Math.sqrt(info)) : null;
    const roundedTheta = round3(theta[sIdx]);
    thetaSum += roundedTheta;

    const originalStudentIdx = activeStudents[sIdx];
    const studentId = students[originalStudentIdx].id;
    studentThetas.set(studentId, { theta: roundedTheta, se });
  }

  const itemDifficultyMap = new Map<number, { difficulty: number; se: number | null }>();
  for (let iIdx = 0; iIdx < lPrime; iIdx++) {
    let info = 0;
    for (let sIdx = 0; sIdx < nPrime; sIdx++) {
      const p = logistic(theta[sIdx] - b[iIdx]);
      info += p * (1 - p);
    }
    const se = info > 1e-6 ? round3(1 / Math.sqrt(info)) : null;
    const originalItemIdx = activeItems[iIdx];
    itemDifficultyMap.set(originalItemIdx, {
      difficulty: round3(b[iIdx]),
      se,
    });
  }

  const items: RaschItemStat[] = answerKey.map((keyVal, i) => {
    const est = itemDifficultyMap.get(i);
    return {
      question_number: i + 1,
      item_label: getItemLabel(effectiveQCount, i, isMilliy45),
      correct_answer: keyVal,
      correct_count: rawItemCorrectCounts[i],
      total_students: N,
      correct_percent: N > 0 ? Math.round((rawItemCorrectCounts[i] / N) * 1000) / 10 : 0,
      difficulty: est ? est.difficulty : null,
      se: est ? est.se : null,
      excluded_reason: est ? null : itemExcludedReason.get(i) ?? 'insufficient_data',
    };
  });

  let thetaMeanRaw = 0;
  for (let sIdx = 0; sIdx < nPrime; sIdx++) {
    thetaMeanRaw += theta[sIdx];
  }
  thetaMeanRaw = nPrime > 0 ? thetaMeanRaw / nPrime : 0;

  let thetaVarSum = 0;
  for (let sIdx = 0; sIdx < nPrime; sIdx++) {
    const diff = theta[sIdx] - thetaMeanRaw;
    thetaVarSum += diff * diff;
  }
  const sdTheta = nPrime >= 2 ? round3(Math.sqrt(thetaVarSum / nPrime)) : null;

  return {
    studentThetas,
    analysis: {
      total_students: N,
      estimated_students: nPrime,
      excluded_students: N - nPrime,
      estimated_items: lPrime,
      excluded_items: L - lPrime,
      converged,
      iterations,
      low_sample_warning: N < 30,
      mean_theta: nPrime > 0 ? round3(thetaSum / nPrime) : null,
      sd_theta: sdTheta,
      items,
    },
  };
}
