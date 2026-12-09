import { computeRaschJMLE } from './rasch.ts';
import {
  calculateWeightedScore,
  getNormalizedQuestionPoints,
  hasCustomQuestionPoints,
} from './utils.ts';
import {
  GUEST_TRIAL_LIMIT,
  type AnswerValue,
  type AppSettings,
  type ClassGroup,
  type ClassStudent,
  type PublicUser,
  type QuestionCount,
  type StudentResult,
  type TestDetailPayload,
  type TestFormat,
  type TestItem,
  type TestSummary,
} from './types.ts';

const DB_NAME = 'testscan_local_store_v1';
const DB_VERSION = 2;
const STORE_USERS = 'user_vaults';
const STORE_META = 'session_meta';
const META_KEY_USER = 'current_user';

export type PendingMutation =
  | { id: string; type: 'delete_test'; testId: string; createdAt: string }
  | { id: string; type: 'delete_result'; testId: string; resultId: string; createdAt: string }
  | {
      id: string;
      type: 'update_result';
      testId: string;
      resultId: string;
      payload: {
        student_last_name: string;
        student_first_name: string;
        student_id: string;
      };
      createdAt: string;
    }
  | { id: string; type: 'upsert_settings'; settings: AppSettings; createdAt: string }
  | {
      id: string;
      type: 'update_class';
      classId: string;
      payload: { name?: string; students?: ClassStudent[] };
      createdAt: string;
    }
  | {
      id: string;
      type: 'update_test';
      testId: string;
      payload: {
        title?: string;
        class_id?: string | null;
        class_name?: string | null;
        answer_key?: AnswerValue[];
        question_points?: number[];
      };
      createdAt: string;
    }
  | { id: string; type: 'delete_class'; classId: string; createdAt: string };

export interface LocalUserVault {
  userCode: string;
  tests: Record<string, TestSummary>;
  details: Record<string, TestDetailPayload>;
  classes: Record<string, ClassGroup>;
  settings: AppSettings;
  images: Record<string, string[]>;
  deletedTestIds: string[];
  deletedResultIds: string[];
  deletedClassIds: string[];
  pendingUploadTestIds: string[];
  pendingUploadResultIds: string[];
  pendingUploadClassIds: string[];
  pendingMutations: PendingMutation[];
  updatedAt: string;
}

export interface LocalStorageStats {
  testCount: number;
  resultCount: number;
  classCount: number;
  imageCount: number;
  pendingCount: number;
}

export interface BackupExportPayload {
  version: 1;
  exported_at: string;
  user_code: string;
  tests: TestItem[];
  results: StudentResult[];
  classes: ClassGroup[];
  settings: AppSettings;
}

function emptyVault(userCode: string): LocalUserVault {
  return {
    userCode: userCode.trim().toUpperCase() || 'DEFAULT',
    tests: {},
    details: {},
    classes: {},
    settings: { save_scanned_images: false },
    images: {},
    deletedTestIds: [],
    deletedResultIds: [],
    deletedClassIds: [],
    pendingUploadTestIds: [],
    pendingUploadResultIds: [],
    pendingUploadClassIds: [],
    pendingMutations: [],
    updatedAt: new Date().toISOString(),
  };
}

let persistentRequested = false;

export async function requestPersistentPhoneStorage(): Promise<void> {
  if (persistentRequested) return;
  persistentRequested = true;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      await navigator.storage.persist();
    }
  } catch {
    // Ignore storage persistence check errors on unsupported browsers
  }
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_USERS)) {
          db.createObjectStore(STORE_USERS, { keyPath: 'userCode' });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveLastSessionUser(user: PublicUser | null): Promise<void> {
  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_META, 'readwrite');
      const store = tx.objectStore(STORE_META);
      if (user) {
        store.put({ key: META_KEY_USER, user, savedAt: new Date().toISOString() });
      } else {
        store.delete(META_KEY_USER);
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function getLastSessionUser(): Promise<PublicUser | null> {
  const db = await openDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_META, 'readonly');
      const store = tx.objectStore(STORE_META);
      const req = store.get(META_KEY_USER);
      req.onsuccess = () => {
        const val = req.result as { user?: PublicUser } | undefined;
        db.close();
        resolve(val?.user ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function readVault(userCode: string): Promise<LocalUserVault> {
  const normalized = userCode.trim().toUpperCase() || 'DEFAULT';
  const db = await openDb();
  if (!db) return emptyVault(normalized);

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_USERS, 'readonly');
      const store = tx.objectStore(STORE_USERS);
      const req = store.get(normalized);
      req.onsuccess = () => {
        const val = req.result as Partial<LocalUserVault> | undefined;
        db.close();
        if (!val) {
          resolve(emptyVault(normalized));
          return;
        }
        resolve({
          userCode: normalized,
          tests: val.tests ?? {},
          details: val.details ?? {},
          classes: val.classes ?? {},
          settings: val.settings ?? { save_scanned_images: false },
          images: val.images ?? {},
          deletedTestIds: Array.isArray(val.deletedTestIds) ? val.deletedTestIds : [],
          deletedResultIds: Array.isArray(val.deletedResultIds) ? val.deletedResultIds : [],
          deletedClassIds: Array.isArray(val.deletedClassIds) ? val.deletedClassIds : [],
          pendingUploadTestIds: Array.isArray(val.pendingUploadTestIds)
            ? val.pendingUploadTestIds
            : [],
          pendingUploadResultIds: Array.isArray(val.pendingUploadResultIds)
            ? val.pendingUploadResultIds
            : [],
          pendingUploadClassIds: Array.isArray(val.pendingUploadClassIds)
            ? val.pendingUploadClassIds
            : [],
          pendingMutations: Array.isArray(val.pendingMutations) ? val.pendingMutations : [],
          updatedAt: val.updatedAt ?? new Date().toISOString(),
        });
      };
      req.onerror = () => {
        db.close();
        resolve(emptyVault(normalized));
      };
    } catch {
      db.close();
      resolve(emptyVault(normalized));
    }
  });
}

async function writeVault(vault: LocalUserVault): Promise<void> {
  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_USERS, 'readwrite');
      const store = tx.objectStore(STORE_USERS);
      vault.updatedAt = new Date().toISOString();
      store.put(vault);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

function summarizeDetail(detail: TestDetailPayload): TestSummary {
  const count = detail.results.length;
  const avg =
    count > 0
      ? Math.round(
          (detail.results.reduce((s, r) => s + r.score_percent, 0) / count) * 10
        ) / 10
      : null;
  return {
    ...detail.test,
    student_count: count,
    average_score_percent: avg,
  };
}

function recomputeDetailRasch(test: TestItem, results: StudentResult[]): TestDetailPayload {
  const { studentThetas, analysis } = computeRaschJMLE(
    test.answer_key,
    results.map((r) => ({ id: r.id, answers: r.answers })),
    test.number_of_questions
  );

  const updatedResults = results
    .map((r) => {
      const est = studentThetas.get(r.id);
      return {
        ...r,
        theta: est ? est.theta : null,
        theta_se: est ? est.se : null,
      };
    })
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  return {
    test,
    results: updatedResults,
    rasch: analysis,
  };
}

export async function saveLocalTestsSnapshot(
  userCode: string,
  serverTests: TestSummary[]
): Promise<void> {
  const vault = await readVault(userCode);
  const deletedTests = new Set(vault.deletedTestIds);
  const pendingResultsSet = new Set(vault.pendingUploadResultIds);

  for (const t of serverTests) {
    if (deletedTests.has(t.id)) continue;
    const existingDetail = vault.details[t.id];
    const hasPendingLocalResults =
      existingDetail?.results.some((r) => pendingResultsSet.has(r.id)) ?? false;

    if (!existingDetail) {
      const { analysis } = computeRaschJMLE(t.answer_key, [], t.number_of_questions);
      vault.tests[t.id] = t;
      vault.details[t.id] = {
        test: {
          id: t.id,
          title: t.title,
          number_of_questions: t.number_of_questions,
          test_format: t.test_format,
          class_id: t.class_id,
          class_name: t.class_name,
          answer_key: t.answer_key,
          question_points: t.question_points,
          created_date: t.created_date,
          owner_id: t.owner_id,
          owner_name: t.owner_name,
        },
        results: [],
        rasch: analysis,
      };
    } else {
      existingDetail.test = {
        id: t.id,
        title: t.title,
        number_of_questions: t.number_of_questions,
        test_format: t.test_format,
        class_id: t.class_id,
        class_name: t.class_name,
        answer_key: t.answer_key,
        question_points: t.question_points,
        created_date: t.created_date,
        owner_id: t.owner_id,
        owner_name: t.owner_name,
      };
      vault.tests[t.id] = hasPendingLocalResults ? summarizeDetail(existingDetail) : t;
    }
  }
  await writeVault(vault);
}

export async function saveLocalTestDetail(
  userCode: string,
  detail: TestDetailPayload
): Promise<TestDetailPayload> {
  const vault = await readVault(userCode);
  vault.deletedTestIds = vault.deletedTestIds.filter((id) => id !== detail.test.id);
  const deletedResults = new Set(vault.deletedResultIds);
  const pendingResultIds = new Set(vault.pendingUploadResultIds);

  const serverResults = detail.results.filter((r) => !deletedResults.has(r.id));
  const serverIds = new Set(serverResults.map((r) => r.id));

  // Preserve any locally-created offline results that haven't synced to server yet
  const existingLocalResults = vault.details[detail.test.id]?.results ?? [];
  const unsyncedLocal = existingLocalResults.filter(
    (r) => pendingResultIds.has(r.id) && !serverIds.has(r.id) && !deletedResults.has(r.id)
  );

  let mergedDetail: TestDetailPayload;
  if (unsyncedLocal.length > 0) {
    mergedDetail = recomputeDetailRasch(detail.test, [...unsyncedLocal, ...serverResults]);
  } else {
    mergedDetail = {
      ...detail,
      results: serverResults,
    };
  }

  vault.details[detail.test.id] = mergedDetail;
  vault.tests[detail.test.id] = summarizeDetail(mergedDetail);
  await writeVault(vault);
  return mergedDetail;
}

export async function createLocalTest(
  user: PublicUser,
  input: {
    title: string;
    number_of_questions: QuestionCount;
    test_format?: TestFormat;
    class_id?: string | null;
    class_name?: string | null;
    answer_key: AnswerValue[];
    question_points?: number[];
  },
  markPendingSync: boolean
): Promise<TestDetailPayload> {
  const vault = await readVault(user.code);

  const isMilliy =
    input.number_of_questions === 45 &&
    input.test_format !== 'standard' &&
    (input.test_format === 'milliy_45' ||
      input.answer_key.length === 35 ||
      input.answer_key.length === 55);

  let normalizedKey: AnswerValue[];
  if (isMilliy) {
    const mc = input.answer_key.slice(0, 35);
    const openItems: AnswerValue[] = Array.from({ length: 20 }, () => '1');
    normalizedKey = [...mc, ...openItems];
  } else {
    normalizedKey = input.answer_key.slice(0, input.number_of_questions);
  }

  const normalizedPoints = hasCustomQuestionPoints(normalizedKey, input.question_points)
    ? getNormalizedQuestionPoints(normalizedKey, input.question_points)
    : undefined;

  const resolvedClass = input.class_id ? vault.classes[input.class_id] : undefined;

  const newTest: TestItem = {
    id: crypto.randomUUID(),
    title: input.title.trim(),
    number_of_questions: input.number_of_questions,
    test_format: isMilliy ? 'milliy_45' : 'standard',
    class_id: input.class_id ?? null,
    class_name: resolvedClass?.name ?? input.class_name ?? null,
    answer_key: normalizedKey,
    question_points: normalizedPoints,
    created_date: new Date().toISOString(),
    owner_id: user.id,
    owner_name: user.full_name,
  };

  const detail = recomputeDetailRasch(newTest, []);
  vault.deletedTestIds = vault.deletedTestIds.filter((id) => id !== newTest.id);
  vault.details[newTest.id] = detail;
  vault.tests[newTest.id] = summarizeDetail(detail);
  if (markPendingSync && !vault.pendingUploadTestIds.includes(newTest.id)) {
    vault.pendingUploadTestIds.push(newTest.id);
  }
  await writeVault(vault);
  return detail;
}

export async function addLocalStudentResult(
  userCode: string,
  testId: string,
  payload: {
    student_name: string;
    student_last_name: string;
    student_first_name: string;
    student_id: string;
    answers: Array<AnswerValue | null>;
    uncertain_questions: number[];
    needs_review: boolean;
    save_image: boolean;
    image_base64_list: string[];
    identity_crop_data_url?: string;
  },
  markPendingSync: boolean
): Promise<{ result: StudentResult; detail: TestDetailPayload }> {
  const vault = await readVault(userCode);
  let detail = vault.details[testId];
  if (!detail) {
    const summary = vault.tests[testId];
    if (!summary) {
      throw new Error('Test telefon xotirasida topilmadi.');
    }
    const baseTest: TestItem = {
      id: summary.id,
      title: summary.title,
      number_of_questions: summary.number_of_questions,
      test_format: summary.test_format,
      class_id: summary.class_id,
      class_name: summary.class_name,
      answer_key: summary.answer_key,
      question_points: summary.question_points,
      created_date: summary.created_date,
      owner_id: summary.owner_id,
      owner_name: summary.owner_name,
    };
    detail = recomputeDetailRasch(baseTest, []);
  }

  const totalScorable = detail.test.answer_key.length;
  const normalizedAnswers: Array<AnswerValue | null> = Array.from(
    { length: totalScorable },
    (_, idx) => payload.answers[idx] ?? null
  );

  const weighted = calculateWeightedScore(
    normalizedAnswers,
    detail.test.answer_key,
    detail.test.question_points
  );

  const resultId = crypto.randomUUID();
  let localImageUrls: string[] | undefined;
  if (payload.save_image && payload.image_base64_list.length > 0) {
    vault.images[resultId] = payload.image_base64_list;
    localImageUrls = payload.image_base64_list.map((_, idx) => `local://${resultId}/${idx}`);
  }

  const last = payload.student_last_name.trim();
  const first = payload.student_first_name.trim();
  const fullName =
    [last, first].filter(Boolean).join(' ') || payload.student_name.trim() || 'Nomsiz o‘quvchi';

  const newResult: StudentResult = {
    id: resultId,
    test_id: detail.test.id,
    student_name: fullName,
    student_last_name: last || undefined,
    student_first_name: first || undefined,
    student_id: payload.student_id.trim(),
    answers: normalizedAnswers,
    correct_count: weighted.correctCount,
    points_earned: weighted.pointsEarned,
    max_points: weighted.maxPoints,
    score_percent: weighted.scorePercent,
    theta: null,
    theta_se: null,
    needs_review: payload.needs_review,
    uncertain_questions: payload.uncertain_questions,
    image_url: localImageUrls?.[0] ?? null,
    image_urls: localImageUrls,
    identity_crop_url: payload.identity_crop_data_url || null,
    created_at: new Date().toISOString(),
  };

  const nextDetail = recomputeDetailRasch(detail.test, [newResult, ...detail.results]);
  vault.details[testId] = nextDetail;
  vault.tests[testId] = summarizeDetail(nextDetail);
  if (markPendingSync && !vault.pendingUploadResultIds.includes(resultId)) {
    vault.pendingUploadResultIds.push(resultId);
  }
  await writeVault(vault);

  const saved = nextDetail.results.find((r) => r.id === resultId) ?? newResult;
  return { result: saved, detail: nextDetail };
}

export async function updateLocalStudentResult(
  userCode: string,
  testId: string,
  resultId: string,
  payload: {
    student_last_name: string;
    student_first_name: string;
    student_id: string;
  },
  queueSyncMutation: boolean
): Promise<TestDetailPayload | null> {
  const vault = await readVault(userCode);
  const detail = vault.details[testId];
  if (!detail) return null;

  const last = payload.student_last_name.trim();
  const first = payload.student_first_name.trim();
  const fullName = [last, first].filter(Boolean).join(' ') || 'Nomsiz o‘quvchi';

  const nextResults = detail.results.map((r) =>
    r.id === resultId
      ? {
          ...r,
          student_last_name: last || undefined,
          student_first_name: first || undefined,
          student_name: fullName,
          student_id: payload.student_id.trim(),
        }
      : r
  );

  const nextDetail: TestDetailPayload = {
    ...detail,
    results: nextResults,
  };

  vault.details[testId] = nextDetail;
  vault.tests[testId] = summarizeDetail(nextDetail);

  // If result is not solely waiting for initial upload, also queue PATCH for server
  if (queueSyncMutation && !vault.pendingUploadResultIds.includes(resultId)) {
    vault.pendingMutations = vault.pendingMutations.filter(
      (m) => !(m.type === 'update_result' && m.resultId === resultId)
    );
    vault.pendingMutations.push({
      id: crypto.randomUUID(),
      type: 'update_result',
      testId,
      resultId,
      payload: {
        student_last_name: last,
        student_first_name: first,
        student_id: payload.student_id.trim(),
      },
      createdAt: new Date().toISOString(),
    });
  }

  await writeVault(vault);
  return nextDetail;
}

export async function updateLocalTest(
  userCode: string,
  testId: string,
  payload: {
    title?: string;
    class_id?: string | null;
    class_name?: string | null;
    answer_key?: AnswerValue[];
    question_points?: number[];
  },
  queueSyncMutation: boolean
): Promise<TestDetailPayload | null> {
  const vault = await readVault(userCode);
  const detail = vault.details[testId];
  if (!detail) return null;

  const existing = detail.test;
  const isMilliy = existing.number_of_questions === 45 && existing.test_format === 'milliy_45';

  let nextKey = existing.answer_key;
  if (payload.answer_key) {
    if (isMilliy) {
      const mc = payload.answer_key.slice(0, 35);
      const openItems: AnswerValue[] = Array.from({ length: 20 }, () => '1');
      nextKey = [...mc, ...openItems];
    } else {
      nextKey = payload.answer_key.slice(0, existing.number_of_questions);
    }
  }

  const nextPoints =
    payload.question_points !== undefined
      ? hasCustomQuestionPoints(nextKey, payload.question_points)
        ? getNormalizedQuestionPoints(nextKey, payload.question_points)
        : undefined
      : existing.question_points;

  const resolvedClass =
    payload.class_id !== undefined
      ? payload.class_id
        ? vault.classes[payload.class_id]
        : undefined
      : undefined;

  const updatedTest: TestItem = {
    ...existing,
    title: payload.title !== undefined && payload.title.trim() ? payload.title.trim() : existing.title,
    class_id: payload.class_id !== undefined ? payload.class_id : existing.class_id,
    class_name:
      payload.class_id !== undefined
        ? resolvedClass?.name ?? payload.class_name ?? null
        : existing.class_name,
    answer_key: nextKey,
    question_points: nextPoints,
  };

  const recalculatedResults = detail.results.map((r) => {
    const weighted = calculateWeightedScore(r.answers, updatedTest.answer_key, updatedTest.question_points);
    return {
      ...r,
      correct_count: weighted.correctCount,
      points_earned: weighted.pointsEarned,
      max_points: weighted.maxPoints,
      score_percent: weighted.scorePercent,
    };
  });

  const nextDetail = recomputeDetailRasch(updatedTest, recalculatedResults);
  vault.details[testId] = nextDetail;
  vault.tests[testId] = summarizeDetail(nextDetail);

  if (queueSyncMutation && !vault.pendingUploadTestIds.includes(testId)) {
    vault.pendingMutations = vault.pendingMutations.filter(
      (m) => !(m.type === 'update_test' && m.testId === testId)
    );
    vault.pendingMutations.push({
      id: crypto.randomUUID(),
      type: 'update_test',
      testId,
      payload: {
        title: updatedTest.title,
        class_id: updatedTest.class_id,
        class_name: updatedTest.class_name,
        answer_key: updatedTest.answer_key,
        question_points: updatedTest.question_points,
      },
      createdAt: new Date().toISOString(),
    });
  }

  await writeVault(vault);
  return nextDetail;
}

export async function saveLocalSettings(
  userCode: string,
  settings: AppSettings,
  queueSyncMutation = false
): Promise<void> {
  const vault = await readVault(userCode);
  vault.settings = settings;
  if (queueSyncMutation) {
    vault.pendingMutations = vault.pendingMutations.filter((m) => m.type !== 'upsert_settings');
    vault.pendingMutations.push({
      id: crypto.randomUUID(),
      type: 'upsert_settings',
      settings,
      createdAt: new Date().toISOString(),
    });
  }
  await writeVault(vault);
}

export async function getLocalSettings(userCode: string): Promise<AppSettings> {
  const vault = await readVault(userCode);
  return vault.settings;
}

export async function saveLocalResultImages(
  userCode: string,
  resultId: string,
  dataUrls: string[]
): Promise<void> {
  if (!resultId || dataUrls.length === 0) return;
  const vault = await readVault(userCode);
  vault.images[resultId] = dataUrls;
  await writeVault(vault);
}

export async function getLocalResultImages(
  userCode: string,
  resultId: string
): Promise<string[]> {
  if (!resultId) return [];
  const vault = await readVault(userCode);
  return vault.images[resultId] ?? [];
}

export async function markLocalTestDeleted(
  userCode: string,
  testId: string,
  queueSyncMutation = false
): Promise<void> {
  const vault = await readVault(userCode);
  if (!vault.deletedTestIds.includes(testId)) {
    vault.deletedTestIds.push(testId);
  }
  const detail = vault.details[testId];
  const deletedResultIds = new Set<string>();
  if (detail) {
    for (const r of detail.results) {
      delete vault.images[r.id];
      deletedResultIds.add(r.id);
    }
  }
  const wasOnlyLocalTest = vault.pendingUploadTestIds.includes(testId);
  vault.pendingUploadTestIds = vault.pendingUploadTestIds.filter((id) => id !== testId);
  vault.pendingUploadResultIds = vault.pendingUploadResultIds.filter(
    (id) => !deletedResultIds.has(id)
  );
  vault.pendingMutations = vault.pendingMutations.filter(
    (m) =>
      !(
        (m.type === 'delete_result' && m.testId === testId) ||
        (m.type === 'update_result' && m.testId === testId)
      )
  );

  if (queueSyncMutation && !wasOnlyLocalTest) {
    if (!vault.pendingMutations.some((m) => m.type === 'delete_test' && m.testId === testId)) {
      vault.pendingMutations.push({
        id: crypto.randomUUID(),
        type: 'delete_test',
        testId,
        createdAt: new Date().toISOString(),
      });
    }
  }

  delete vault.tests[testId];
  delete vault.details[testId];
  await writeVault(vault);
}

export async function markLocalResultDeleted(
  userCode: string,
  testId: string,
  resultId: string,
  queueSyncMutation = false
): Promise<TestDetailPayload | null> {
  const vault = await readVault(userCode);
  if (!vault.deletedResultIds.includes(resultId)) {
    vault.deletedResultIds.push(resultId);
  }
  delete vault.images[resultId];
  const wasOnlyLocalResult = vault.pendingUploadResultIds.includes(resultId);
  vault.pendingUploadResultIds = vault.pendingUploadResultIds.filter((id) => id !== resultId);
  vault.pendingMutations = vault.pendingMutations.filter(
    (m) => !(m.type === 'update_result' && m.resultId === resultId)
  );

  if (queueSyncMutation && !wasOnlyLocalResult) {
    if (!vault.pendingMutations.some((m) => m.type === 'delete_result' && m.resultId === resultId)) {
      vault.pendingMutations.push({
        id: crypto.randomUUID(),
        type: 'delete_result',
        testId,
        resultId,
        createdAt: new Date().toISOString(),
      });
    }
  }

  let updatedDetail: TestDetailPayload | null = null;
  if (vault.details[testId]) {
    const remaining = vault.details[testId].results.filter((r) => r.id !== resultId);
    updatedDetail = recomputeDetailRasch(vault.details[testId].test, remaining);
    vault.details[testId] = updatedDetail;
    vault.tests[testId] = summarizeDetail(updatedDetail);
  }
  await writeVault(vault);
  return updatedDetail;
}

export async function getLocalTestsFallback(userCode: string): Promise<TestSummary[]> {
  const vault = await readVault(userCode);
  const deletedTests = new Set(vault.deletedTestIds);
  return Object.values(vault.tests)
    .filter((t) => !deletedTests.has(t.id))
    .sort((a, b) => new Date(b.created_date).getTime() - new Date(a.created_date).getTime());
}

export async function getLocalTestDetailFallback(
  userCode: string,
  testId: string
): Promise<TestDetailPayload | null> {
  const vault = await readVault(userCode);
  if (vault.deletedTestIds.includes(testId)) return null;
  return vault.details[testId] ?? null;
}

export async function saveLocalClassesSnapshot(
  userCode: string,
  serverClasses: ClassGroup[]
): Promise<ClassGroup[]> {
  const vault = await readVault(userCode);
  const deletedSet = new Set(vault.deletedClassIds);
  const pendingUploadSet = new Set(vault.pendingUploadClassIds);
  const pendingUpdatedClassIds = new Set(
    vault.pendingMutations
      .filter((m): m is Extract<PendingMutation, { type: 'update_class' }> => m.type === 'update_class')
      .map((m) => m.classId)
  );

  for (const cls of serverClasses) {
    if (deletedSet.has(cls.id)) continue;
    if (pendingUpdatedClassIds.has(cls.id) && vault.classes[cls.id]) continue;
    vault.classes[cls.id] = cls;
  }

  for (const existingId of Object.keys(vault.classes)) {
    if (deletedSet.has(existingId)) {
      delete vault.classes[existingId];
      continue;
    }
    if (!pendingUploadSet.has(existingId) && !serverClasses.some((c) => c.id === existingId)) {
      // Keep local classes if server returned partial or cold-started — sync will upload them
    }
  }

  await writeVault(vault);
  return Object.values(vault.classes).sort((a, b) => a.name.localeCompare(b.name, 'uz'));
}

export async function createLocalClass(
  user: PublicUser,
  input: { id?: string; name: string; students?: ClassStudent[]; created_at?: string },
  markPendingSync: boolean
): Promise<ClassGroup> {
  const vault = await readVault(user.code);
  const cls: ClassGroup = {
    id: input.id ?? crypto.randomUUID(),
    name: input.name.trim(),
    students: input.students ?? [],
    created_at: input.created_at ?? new Date().toISOString(),
    owner_id: user.id,
    owner_name: user.full_name,
  };
  vault.deletedClassIds = vault.deletedClassIds.filter((id) => id !== cls.id);
  vault.classes[cls.id] = cls;
  if (markPendingSync && !vault.pendingUploadClassIds.includes(cls.id)) {
    vault.pendingUploadClassIds.push(cls.id);
  }
  await writeVault(vault);
  return cls;
}

export async function updateLocalClass(
  userCode: string,
  classId: string,
  payload: { name?: string; students?: ClassStudent[] },
  queueSyncMutation: boolean
): Promise<ClassGroup | null> {
  const vault = await readVault(userCode);
  const cls = vault.classes[classId];
  if (!cls) return null;

  const nextName = payload.name !== undefined ? payload.name.trim() : cls.name;
  const nextStudents = payload.students !== undefined ? payload.students : cls.students;
  const updated: ClassGroup = {
    ...cls,
    name: nextName || cls.name,
    students: nextStudents,
  };
  vault.classes[classId] = updated;

  // Keep denormalized class_name on cached tests in sync
  for (const t of Object.values(vault.tests)) {
    if (t.class_id === classId) {
      t.class_name = updated.name;
    }
  }
  for (const d of Object.values(vault.details)) {
    if (d.test.class_id === classId) {
      d.test.class_name = updated.name;
    }
  }

  if (queueSyncMutation && !vault.pendingUploadClassIds.includes(classId)) {
    vault.pendingMutations = vault.pendingMutations.filter(
      (m) => !(m.type === 'update_class' && m.classId === classId)
    );
    vault.pendingMutations.push({
      id: crypto.randomUUID(),
      type: 'update_class',
      classId,
      payload: {
        name: updated.name,
        students: updated.students,
      },
      createdAt: new Date().toISOString(),
    });
  }

  await writeVault(vault);
  return updated;
}

export async function markLocalClassDeleted(
  userCode: string,
  classId: string,
  queueSyncMutation = false
): Promise<void> {
  const vault = await readVault(userCode);
  if (!vault.deletedClassIds.includes(classId)) {
    vault.deletedClassIds.push(classId);
  }
  const wasOnlyLocal = vault.pendingUploadClassIds.includes(classId);
  vault.pendingUploadClassIds = vault.pendingUploadClassIds.filter((id) => id !== classId);
  vault.pendingMutations = vault.pendingMutations.filter(
    (m) => !(m.type === 'update_class' && m.classId === classId)
  );

  if (queueSyncMutation && !wasOnlyLocal) {
    if (!vault.pendingMutations.some((m) => m.type === 'delete_class' && m.classId === classId)) {
      vault.pendingMutations.push({
        id: crypto.randomUUID(),
        type: 'delete_class',
        classId,
        createdAt: new Date().toISOString(),
      });
    }
  }

  delete vault.classes[classId];
  for (const t of Object.values(vault.tests)) {
    if (t.class_id === classId) {
      t.class_id = null;
      t.class_name = null;
    }
  }
  for (const d of Object.values(vault.details)) {
    if (d.test.class_id === classId) {
      d.test.class_id = null;
      d.test.class_name = null;
    }
  }
  await writeVault(vault);
}

export async function getLocalClassesFallback(userCode: string): Promise<ClassGroup[]> {
  const vault = await readVault(userCode);
  const deleted = new Set(vault.deletedClassIds);
  return Object.values(vault.classes)
    .filter((c) => !deleted.has(c.id))
    .sort((a, b) => a.name.localeCompare(b.name, 'uz'));
}

export async function getPendingMutations(userCode: string): Promise<PendingMutation[]> {
  const vault = await readVault(userCode);
  return vault.pendingMutations;
}

export async function removePendingMutation(userCode: string, mutationId: string): Promise<void> {
  const vault = await readVault(userCode);
  vault.pendingMutations = vault.pendingMutations.filter((m) => m.id !== mutationId);
  await writeVault(vault);
}

export async function clearPendingUploads(
  userCode: string,
  uploadedTestIds: string[],
  uploadedResultIds: string[],
  uploadedClassIds: string[] = []
): Promise<void> {
  if (
    uploadedTestIds.length === 0 &&
    uploadedResultIds.length === 0 &&
    uploadedClassIds.length === 0
  ) {
    return;
  }
  const vault = await readVault(userCode);
  const testSet = new Set(uploadedTestIds);
  const resultSet = new Set(uploadedResultIds);
  const classSet = new Set(uploadedClassIds);
  vault.pendingUploadTestIds = vault.pendingUploadTestIds.filter((id) => !testSet.has(id));
  vault.pendingUploadResultIds = vault.pendingUploadResultIds.filter((id) => !resultSet.has(id));
  vault.pendingUploadClassIds = vault.pendingUploadClassIds.filter((id) => !classSet.has(id));
  await writeVault(vault);
}

/**
 * Returns classes, tests and results present in local IndexedDB that are missing on the server
 * (e.g., created/scanned offline, or after a server cold start / container restart).
 */
export async function getMissingLocalBackupForServer(
  userCode: string,
  serverTests: TestSummary[],
  serverClasses: ClassGroup[] = []
): Promise<{ classes: ClassGroup[]; tests: TestItem[]; results: StudentResult[] }> {
  const vault = await readVault(userCode);
  const deletedTests = new Set(vault.deletedTestIds);
  const deletedResults = new Set(vault.deletedResultIds);
  const deletedClasses = new Set(vault.deletedClassIds);
  const pendingResultSet = new Set(vault.pendingUploadResultIds);
  const serverById = new Map(serverTests.map((t) => [t.id, t]));
  const serverClassIds = new Set(serverClasses.map((c) => c.id));

  const missingClasses: ClassGroup[] = [];
  for (const [classId, cls] of Object.entries(vault.classes)) {
    if (deletedClasses.has(classId)) continue;
    if (!serverClassIds.has(classId)) {
      missingClasses.push(cls);
    }
  }

  const missingTests: TestItem[] = [];
  const missingResults: StudentResult[] = [];
  const addedResultIds = new Set<string>();

  for (const [testId, detail] of Object.entries(vault.details)) {
    if (deletedTests.has(testId)) continue;
    const serverSummary = serverById.get(testId);
    const localResults = (detail.results ?? []).filter((r) => !deletedResults.has(r.id));

    if (!serverSummary) {
      missingTests.push(detail.test);
      for (const r of localResults) {
        if (!addedResultIds.has(r.id)) {
          missingResults.push(r);
          addedResultIds.add(r.id);
        }
      }
    } else if (
      localResults.length > serverSummary.student_count ||
      localResults.some((r) => pendingResultSet.has(r.id))
    ) {
      for (const r of localResults) {
        if (!addedResultIds.has(r.id)) {
          missingResults.push(r);
          addedResultIds.add(r.id);
        }
      }
    }
  }

  for (const [testId, summary] of Object.entries(vault.tests)) {
    if (deletedTests.has(testId)) continue;
    if (!serverById.has(testId) && !missingTests.some((t) => t.id === testId)) {
      missingTests.push({
        id: summary.id,
        title: summary.title,
        number_of_questions: summary.number_of_questions,
        test_format: summary.test_format,
        class_id: summary.class_id,
        class_name: summary.class_name,
        answer_key: summary.answer_key,
        question_points: summary.question_points,
        created_date: summary.created_date,
        owner_id: summary.owner_id,
        owner_name: summary.owner_name,
      });
    }
  }

  return { classes: missingClasses, tests: missingTests, results: missingResults };
}

export async function getLocalStorageStats(userCode: string): Promise<LocalStorageStats> {
  const vault = await readVault(userCode);
  const deletedTests = new Set(vault.deletedTestIds);
  const deletedResults = new Set(vault.deletedResultIds);
  const deletedClasses = new Set(vault.deletedClassIds);

  let testCount = 0;
  let resultCount = 0;
  for (const [testId, summary] of Object.entries(vault.tests)) {
    if (deletedTests.has(testId)) continue;
    testCount++;
    const detail = vault.details[testId];
    if (detail) {
      resultCount += detail.results.filter((r) => !deletedResults.has(r.id)).length;
    } else {
      resultCount += summary.student_count;
    }
  }

  const classCount = Object.keys(vault.classes).filter((id) => !deletedClasses.has(id)).length;

  return {
    testCount,
    resultCount,
    classCount,
    imageCount: Object.keys(vault.images).length,
    pendingCount:
      vault.pendingUploadTestIds.length +
      vault.pendingUploadResultIds.length +
      vault.pendingUploadClassIds.length +
      vault.pendingMutations.length,
  };
}

export async function buildLocalExportPayload(
  userCode: string
): Promise<BackupExportPayload> {
  const vault = await readVault(userCode);
  const deletedTests = new Set(vault.deletedTestIds);
  const deletedResults = new Set(vault.deletedResultIds);
  const deletedClasses = new Set(vault.deletedClassIds);

  const tests: TestItem[] = [];
  const results: StudentResult[] = [];
  const classes: ClassGroup[] = [];

  for (const [classId, cls] of Object.entries(vault.classes)) {
    if (!deletedClasses.has(classId)) {
      classes.push(cls);
    }
  }

  for (const [testId, detail] of Object.entries(vault.details)) {
    if (deletedTests.has(testId)) continue;
    tests.push(detail.test);
    for (const r of detail.results ?? []) {
      if (!deletedResults.has(r.id)) {
        results.push(r);
      }
    }
  }

  return {
    version: 1,
    exported_at: new Date().toISOString(),
    user_code: vault.userCode,
    tests,
    results,
    classes,
    settings: vault.settings,
  };
}

const META_KEY_GUEST_TRIAL = 'guest_trial_used';
const LS_GUEST_TRIAL_KEY = 'testscan_guest_trial_used_v1';
const META_KEY_GUEST_RASCH_TEST = 'guest_rasch_test_id';
const LS_GUEST_RASCH_TEST_KEY = 'testscan_guest_rasch_test_v1';

export async function getGuestTrialUsed(): Promise<number> {
  let lsCount = 0;
  try {
    const raw = window.localStorage.getItem(LS_GUEST_TRIAL_KEY);
    if (raw) {
      const n = Number.parseInt(raw, 10);
      if (Number.isFinite(n) && n > 0) lsCount = Math.min(GUEST_TRIAL_LIMIT, n);
    }
  } catch {
    // ignore localStorage read failures
  }

  const db = await openDb();
  if (!db) return lsCount;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_META, 'readonly');
      const store = tx.objectStore(STORE_META);
      const req = store.get(META_KEY_GUEST_TRIAL);
      req.onsuccess = () => {
        const val = req.result as { count?: number } | undefined;
        db.close();
        const idbCount =
          typeof val?.count === 'number' && Number.isFinite(val.count)
            ? Math.max(0, Math.min(GUEST_TRIAL_LIMIT, Math.floor(val.count)))
            : 0;
        resolve(Math.max(lsCount, idbCount));
      };
      req.onerror = () => {
        db.close();
        resolve(lsCount);
      };
    } catch {
      db.close();
      resolve(lsCount);
    }
  });
}

export async function setGuestTrialUsed(count: number): Promise<void> {
  const clamped = Math.max(0, Math.min(GUEST_TRIAL_LIMIT, Math.floor(count)));
  try {
    window.localStorage.setItem(LS_GUEST_TRIAL_KEY, String(clamped));
  } catch {
    // ignore localStorage write failures
  }

  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_META, 'readwrite');
      const store = tx.objectStore(STORE_META);
      store.put({
        key: META_KEY_GUEST_TRIAL,
        count: clamped,
        updatedAt: new Date().toISOString(),
      });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function getGuestRaschTestId(): Promise<string | null> {
  let lsId: string | null = null;
  try {
    const raw = window.localStorage.getItem(LS_GUEST_RASCH_TEST_KEY);
    if (raw && raw.trim()) lsId = raw.trim();
  } catch {
    // ignore localStorage read failures
  }

  const db = await openDb();
  if (!db) return lsId;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_META, 'readonly');
      const store = tx.objectStore(STORE_META);
      const req = store.get(META_KEY_GUEST_RASCH_TEST);
      req.onsuccess = () => {
        const val = req.result as { testId?: string | null } | undefined;
        db.close();
        const idbId = typeof val?.testId === 'string' && val.testId.trim() ? val.testId.trim() : null;
        resolve(idbId || lsId);
      };
      req.onerror = () => {
        db.close();
        resolve(lsId);
      };
    } catch {
      db.close();
      resolve(lsId);
    }
  });
}

export async function setGuestRaschTestId(testId: string | null): Promise<void> {
  const normalized = testId && testId.trim() ? testId.trim() : null;
  try {
    if (normalized) {
      window.localStorage.setItem(LS_GUEST_RASCH_TEST_KEY, normalized);
    } else {
      window.localStorage.removeItem(LS_GUEST_RASCH_TEST_KEY);
    }
  } catch {
    // ignore localStorage write failures
  }

  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_META, 'readwrite');
      const store = tx.objectStore(STORE_META);
      store.put({
        key: META_KEY_GUEST_RASCH_TEST,
        testId: normalized,
        updatedAt: new Date().toISOString(),
      });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function importLocalBackupToVault(
  userCode: string,
  payload: {
    classes?: ClassGroup[];
    tests?: TestItem[];
    results?: StudentResult[];
  }
): Promise<{ restoredTests: number; restoredResults: number }> {
  const vault = await readVault(userCode);
  let restoredTests = 0;
  let restoredResults = 0;

  for (const cls of payload.classes ?? []) {
    if (!cls || typeof cls.id !== 'string' || typeof cls.name !== 'string') continue;
    if (!vault.classes[cls.id]) {
      vault.classes[cls.id] = cls;
      vault.deletedClassIds = vault.deletedClassIds.filter((id) => id !== cls.id);
      if (!vault.pendingUploadClassIds.includes(cls.id)) {
        vault.pendingUploadClassIds.push(cls.id);
      }
    }
  }

  for (const t of payload.tests ?? []) {
    if (!t || typeof t.id !== 'string' || typeof t.title !== 'string') continue;
    vault.deletedTestIds = vault.deletedTestIds.filter((id) => id !== t.id);
    if (!vault.details[t.id]) {
      vault.details[t.id] = recomputeDetailRasch(t, []);
      restoredTests++;
    }
    if (!vault.tests[t.id]) {
      vault.tests[t.id] = summarizeDetail(vault.details[t.id]);
    }
    if (!vault.pendingUploadTestIds.includes(t.id)) {
      vault.pendingUploadTestIds.push(t.id);
    }
  }

  for (const r of payload.results ?? []) {
    if (!r || typeof r.id !== 'string' || typeof r.test_id !== 'string') continue;
    const detail = vault.details[r.test_id];
    if (!detail) continue;
    vault.deletedResultIds = vault.deletedResultIds.filter((id) => id !== r.id);
    if (!detail.results.some((existing) => existing.id === r.id)) {
      detail.results.push(r);
      restoredResults++;
      if (!vault.pendingUploadResultIds.includes(r.id)) {
        vault.pendingUploadResultIds.push(r.id);
      }
    }
  }

  for (const testId of Object.keys(vault.details)) {
    const detail = vault.details[testId];
    const recomputed = recomputeDetailRasch(detail.test, detail.results);
    vault.details[testId] = recomputed;
    vault.tests[testId] = summarizeDetail(recomputed);
  }

  await writeVault(vault);
  return { restoredTests, restoredResults };
}

export async function migrateGuestVaultToUser(
  targetUserCode: string
): Promise<{ migratedTests: number; migratedClasses: number; migratedResults: number }> {
  const normalizedTarget = targetUserCode.trim().toUpperCase();
  if (!normalizedTarget || normalizedTarget === 'GUEST') {
    return { migratedTests: 0, migratedClasses: 0, migratedResults: 0 };
  }

  const guestVault = await readVault('GUEST');
  const deletedClasses = new Set(guestVault.deletedClassIds);
  const deletedTests = new Set(guestVault.deletedTestIds);
  const deletedResults = new Set(guestVault.deletedResultIds);

  const guestClasses = Object.values(guestVault.classes).filter((c) => !deletedClasses.has(c.id));
  const guestDetails = Object.values(guestVault.details).filter(
    (d) => !deletedTests.has(d.test.id)
  );
  const orphanTests = Object.values(guestVault.tests).filter(
    (t) => !deletedTests.has(t.id) && !guestVault.details[t.id]
  );

  if (guestClasses.length === 0 && guestDetails.length === 0 && orphanTests.length === 0) {
    return { migratedTests: 0, migratedClasses: 0, migratedResults: 0 };
  }

  const targetVault = await readVault(normalizedTarget);
  let migratedClasses = 0;
  let migratedTests = 0;
  let migratedResults = 0;

  for (const cls of guestClasses) {
    if (!targetVault.classes[cls.id]) {
      targetVault.classes[cls.id] = cls;
      migratedClasses++;
    }
    targetVault.deletedClassIds = targetVault.deletedClassIds.filter((id) => id !== cls.id);
    if (!targetVault.pendingUploadClassIds.includes(cls.id)) {
      targetVault.pendingUploadClassIds.push(cls.id);
    }
  }

  for (const detail of guestDetails) {
    const testId = detail.test.id;
    targetVault.deletedTestIds = targetVault.deletedTestIds.filter((id) => id !== testId);
    const validResults = (detail.results ?? []).filter((r) => !deletedResults.has(r.id));

    if (!targetVault.details[testId]) {
      targetVault.details[testId] = {
        ...detail,
        results: validResults,
      };
      migratedTests++;
      migratedResults += validResults.length;
    } else {
      for (const r of validResults) {
        if (!targetVault.details[testId].results.some((existing) => existing.id === r.id)) {
          targetVault.details[testId].results.push(r);
          migratedResults++;
        }
      }
    }

    if (!targetVault.pendingUploadTestIds.includes(testId)) {
      targetVault.pendingUploadTestIds.push(testId);
    }
    for (const r of validResults) {
      targetVault.deletedResultIds = targetVault.deletedResultIds.filter((id) => id !== r.id);
      if (!targetVault.pendingUploadResultIds.includes(r.id)) {
        targetVault.pendingUploadResultIds.push(r.id);
      }
    }

    const resList = targetVault.details[testId].results;
    const avg =
      resList.length > 0
        ? Math.round((resList.reduce((s, item) => s + item.score_percent, 0) / resList.length) * 10) /
          10
        : null;
    targetVault.tests[testId] = {
      ...targetVault.details[testId].test,
      student_count: resList.length,
      average_score_percent: avg,
    };
  }

  for (const summary of orphanTests) {
    if (!targetVault.tests[summary.id]) {
      targetVault.tests[summary.id] = summary;
      migratedTests++;
    }
    targetVault.deletedTestIds = targetVault.deletedTestIds.filter((id) => id !== summary.id);
    if (!targetVault.pendingUploadTestIds.includes(summary.id)) {
      targetVault.pendingUploadTestIds.push(summary.id);
    }
  }

  for (const [resultId, imgs] of Object.entries(guestVault.images)) {
    if (!targetVault.images[resultId] && Array.isArray(imgs) && imgs.length > 0) {
      targetVault.images[resultId] = imgs;
    }
  }

  await writeVault(targetVault);
  await writeVault(emptyVault('GUEST'));

  return { migratedTests, migratedClasses, migratedResults };
}

export async function renameLocalVaultCode(oldCode: string, newCode: string): Promise<void> {
  const fromCode = oldCode.trim().toUpperCase();
  const toCode = newCode.trim().toUpperCase();
  if (!fromCode || !toCode || fromCode === toCode) return;

  const sourceVault = await readVault(fromCode);
  const hasContent =
    Object.keys(sourceVault.classes).length > 0 ||
    Object.keys(sourceVault.tests).length > 0 ||
    Object.keys(sourceVault.details).length > 0 ||
    Object.keys(sourceVault.images).length > 0 ||
    sourceVault.pendingMutations.length > 0;

  if (!hasContent) return;

  const destVault = await readVault(toCode);
  destVault.classes = { ...sourceVault.classes, ...destVault.classes };
  destVault.tests = { ...sourceVault.tests, ...destVault.tests };
  destVault.details = { ...sourceVault.details, ...destVault.details };
  destVault.images = { ...sourceVault.images, ...destVault.images };
  destVault.pendingUploadClassIds = Array.from(
    new Set([...sourceVault.pendingUploadClassIds, ...destVault.pendingUploadClassIds])
  );
  destVault.pendingUploadTestIds = Array.from(
    new Set([...sourceVault.pendingUploadTestIds, ...destVault.pendingUploadTestIds])
  );
  destVault.pendingUploadResultIds = Array.from(
    new Set([...sourceVault.pendingUploadResultIds, ...destVault.pendingUploadResultIds])
  );
  destVault.pendingMutations = [...sourceVault.pendingMutations, ...destVault.pendingMutations];
  if (sourceVault.settings.center_name || sourceVault.settings.center_logo_data_url || sourceVault.settings.save_scanned_images) {
    destVault.settings = { ...sourceVault.settings, ...destVault.settings };
  }
  await writeVault(destVault);
}

