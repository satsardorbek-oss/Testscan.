export type OptionLetter = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
export type AnswerValue = OptionLetter | '1' | '0';

// Standard 4-option letters for 15/20/25/30/50/100 tests
export const ANSWER_LETTERS: readonly OptionLetter[] = ['A', 'B', 'C', 'D'] as const;
export const MILLIY_4_LETTERS: readonly OptionLetter[] = ['A', 'B', 'C', 'D'] as const;
export const MILLIY_6_LETTERS: readonly OptionLetter[] = ['A', 'B', 'C', 'D', 'E', 'F'] as const;

export type QuestionCount = number;
export const MIN_QUESTION_COUNT = 1;
export const MAX_QUESTION_COUNT = 150;
export const QUESTION_COUNTS: readonly number[] = [15, 20, 25, 30, 45, 50, 100] as const;

export type TestFormat = 'standard' | 'milliy_45';

export interface ClassStudent {
  id: string;
  student_id: string;
  last_name: string;
  first_name: string;
}

export interface ClassGroup {
  id: string;
  name: string;
  students: ClassStudent[];
  created_at: string;
  owner_id?: string;
  owner_name?: string;
}

export type UserRole = 'admin' | 'user';
export type PromoDuration = '1_month' | '1_year';

export interface PromoCodeItem {
  id: string;
  code: string;
  duration: PromoDuration;
  created_at: string;
  created_by: string;
  redeemed_at: string | null;
  redeemed_by_id: string | null;
  redeemed_by_code: string | null;
  redeemed_by_name: string | null;
  expires_at_after_redeem: string | null;
}

export interface PublicUser {
  id: string;
  code: string;
  full_name: string;
  role: UserRole;
  active: boolean;
  branding_enabled?: boolean;
  created_at: string;
  last_login_at: string | null;
  subscription_expires_at?: string | null;
  subscription_plan?: PromoDuration | null;
  subscription_activated_at?: string | null;
}

export const GUEST_USER_CODE = 'GUEST';
export const GUEST_TRIAL_LIMIT = 20;

export interface AuthStatusResponse {
  authenticated: boolean;
  user: PublicUser | null;
  needsAdminSetup: boolean;
  hasDatabase?: boolean;
  telegramContact?: string;
  guestTrialUsed?: number;
  guestTrialLimit?: number;
}

export interface TestItem {
  id: string;
  title: string;
  number_of_questions: QuestionCount;
  test_format?: TestFormat;
  class_id?: string | null;
  class_name?: string | null;
  // For standard tests: length === number_of_questions ('A'-'D').
  // For milliy_45 (Milliy sertifikat): length === 55 (indices 0..34 are 'A'-'F', indices 35..54 are '1' for 36a..45b).
  answer_key: AnswerValue[];
  question_points?: number[];
  created_date: string;
  owner_id?: string;
  owner_name?: string;
}

export interface TestSummary extends TestItem {
  student_count: number;
  average_score_percent: number | null;
}

export interface StudentResult {
  id: string;
  test_id: string;
  student_name: string;
  student_last_name?: string;
  student_first_name?: string;
  student_id: string;
  answers: Array<AnswerValue | null>;
  correct_count: number;
  points_earned?: number;
  max_points?: number;
  score_percent: number;
  theta: number | null;
  theta_se?: number | null;
  needs_review: boolean;
  uncertain_questions?: number[];
  image_url?: string | null;
  image_urls?: string[];
  identity_crop_url?: string | null;
  created_at: string;
}

export interface RaschItemStat {
  question_number: number;
  item_label: string;
  correct_answer: AnswerValue;
  correct_count: number;
  total_students: number;
  correct_percent: number;
  difficulty: number | null;
  se: number | null;
  excluded_reason: 'all_correct' | 'all_wrong' | 'insufficient_data' | null;
}

export interface RaschAnalysis {
  total_students: number;
  estimated_students: number;
  excluded_students: number;
  estimated_items: number;
  excluded_items: number;
  converged: boolean;
  iterations: number;
  low_sample_warning: boolean;
  mean_theta: number | null;
  sd_theta: number | null;
  items: RaschItemStat[];
}

export interface TestDetailPayload {
  test: TestItem;
  results: StudentResult[];
  rasch: RaschAnalysis;
}

export interface ScanExtractionResult {
  student_name: string;
  student_last_name?: string;
  student_first_name?: string;
  student_id: string;
  answers: Array<AnswerValue | null>;
  uncertain_questions: number[];
  omr_mode?: 'instant' | 'ai';
  name_crop_data_url?: string;
  identity_crop_data_url?: string;
}

export interface CenterBranding {
  centerName: string;
  centerPhone: string;
  centerLogoDataUrl: string | null;
}

export interface AppSettings {
  save_scanned_images: boolean;
  center_name?: string;
  center_phone?: string;
  center_logo_data_url?: string | null;
}
