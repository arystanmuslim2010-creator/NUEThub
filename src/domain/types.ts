/** Shared frontend domain models. Demo service intentionally contains answer keys.
 * Production APIs must return public question projections until grading/submission. */
export interface Question {
  id: string;
  subject: number;
  topic: string;
  difficulty: string;
  prompt: string;
  options: string[];
  answer: number;
  explanation: string;
  published: boolean;
  number?: number;
}
export type PublicQuestion = Omit<Question, "answer" | "explanation">;
export interface Stage {
  id: string;
  subject: number;
  topic?: string;
  title: string;
  desc: string;
  questions: Question[];
  order?: number;
}
export interface ExamSection {
  title: string;
  duration: number;
  questions: Question[];
}
export interface MockPaper {
  id: string;
  title: string;
  kind?: string;
  published?: boolean;
  sections: ExamSection[];
}
export interface Word {
  id: string;
  word: string;
  translation: string;
  definition: string;
  sentence: string;
  answer: string;
  options: string[];
  published: boolean;
}
export interface WordProgress {
  known: boolean;
  context: boolean;
  seen: number;
  due: number;
}
export interface Attempt {
  id: string;
  subject: number;
  topic: string;
  correct: boolean;
  source: string;
  date: string;
  seconds: number | null;
}
export interface PracticeAnswer {
  choice: number;
  checked: boolean;
  correct?: boolean;
}
export interface PracticeSession {
  qs: Question[];
  title: string;
  origin: "path" | "bank";
  type: string;
  stageId: string | null;
  index: number;
  browse: boolean;
  answers: Record<number, PracticeAnswer>;
  started: number;
  finished: boolean;
  result?: { right: number; answered: number; total: number };
}
export interface ExamSession {
  id: string;
  mockId: string;
  title: string;
  sections: ExamSection[];
  section: number;
  index: number;
  status: "active" | "between" | "results";
  deadline: number | null;
  answers: Record<number, number>[];
  flags: number[][];
  started: number;
  finished?: number;
  results?: {
    title: string;
    total: number;
    correct: number;
    answered: number;
  }[];
  correct?: number;
  total?: number;
}
export interface VocabularySession {
  mode: string;
  minutes: number;
  words: Word[];
  index: number;
  flipped: boolean;
  answer: number | null;
  checked: boolean;
  count: number;
  right: number;
  cardDone: number;
  deadline: number;
  phase: "cards" | "context";
  finished: boolean;
}
export interface Profile {
  name: string;
  date: string;
  goal: number;
  target: number;
  dark: boolean;
}
export interface DemoState {
  adaptive: boolean;
  subject: number;
  attempts: Attempt[];
  bookmarks: string[];
  done: string[];
  words: Record<string, WordProgress>;
  custom: Question[];
  customStages: Stage[];
  customMocks: MockPaper[];
  customWords: Word[];
  archived: string[];
  pendingPractice: PracticeSession | null;
  reports: { id: string; reason: string; date: string }[];
  mocks: ExamSession[];
  exam: ExamSession | null;
  profile: Profile;
  daily: unknown[];
}
export interface BankFilters {
  subject: string;
  topic: string;
  difficulty: string;
  status: string;
  search: string;
}
export type Page =
  | "dashboard"
  | "path"
  | "bank"
  | "mocks"
  | "analytics"
  | "vocab"
  | "profile"
  | "practice"
  | "exam"
  | "vsession"
  | "admin";
export type AdminTab =
  | "overview"
  | "bank"
  | "path"
  | "mocks"
  | "vocab"
  | "students"
  | "archive"
  | "settings";
